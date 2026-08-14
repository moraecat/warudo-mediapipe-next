// Warudo MediaPipe Tracker (next) — protocol-compatible rewrite
// - @mediapipe/tasks-vision 1.x (GPU delegate)
// - camera-rate tracking, capped at 60fps (original: 30fps hard cap)
// - talks to Warudo at ws://localhost:19063 with {action, data} JSON envelope

import {
  FilesetResolver,
  FaceLandmarker,
  HandLandmarker,
  DrawingUtils,
} from './vendor/vision_bundle.mjs';

const ENDPOINT = 'ws://localhost:19063';
const TARGET_FRAME_MS = 1000 / 60;

// ---------------------------------------------------------------------------
// WebSocket client (port of the original MediaPipeClient)
// ---------------------------------------------------------------------------
class WarudoClient {
  constructor(endpoint) {
    this.endpoint = endpoint;
    this.socket = null;
    this.connected = false;
    this.handlers = {};
  }

  on(action, handler) {
    this.handlers[action] = handler;
  }

  connect() {
    this.socket = new WebSocket(this.endpoint);
    this.socket.onmessage = (e) => {
      let message;
      try {
        message = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!message.action) return;
      const handler = this.handlers[message.action];
      if (handler) handler(message.data);
    };
    this.socket.onopen = () => {
      this.connected = true;
      console.log(`Connected to ${this.endpoint}`);
      this.send('initialize');
    };
    this.socket.onclose = () => {
      this.connected = false;
      setTimeout(() => {
        console.log(`Reconnecting to ${this.endpoint}`);
        this.connect();
      }, 3000);
    };
    this.socket.onerror = () => {};
  }

  send(action, data = null) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ action, data }));
  }
}

// ---------------------------------------------------------------------------
// Head pose math (faithful port of Kalidokit's calcHead used by the original)
// ---------------------------------------------------------------------------
const PI = Math.PI;

class Vec {
  constructor(x, y, z) {
    if (typeof x === 'object') {
      this.x = x.x;
      this.y = x.y;
      this.z = x.z;
    } else {
      this.x = x;
      this.y = y;
      this.z = z;
    }
  }
  subtract(v) {
    return new Vec(this.x - v.x, this.y - v.y, this.z - v.z);
  }
  cross(v) {
    return new Vec(
      this.y * v.z - this.z * v.y,
      this.z * v.x - this.x * v.z,
      this.x * v.y - this.y * v.x
    );
  }
  magnitude() {
    return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z);
  }
  unit() {
    const m = this.magnitude();
    return new Vec(this.x / m, this.y / m, this.z / m);
  }
  lerp(v, f) {
    return new Vec(
      this.x * (1 - f) + v.x * f,
      this.y * (1 - f) + v.y * f,
      this.z * (1 - f) + v.z * f
    );
  }
  distance(v) {
    return this.subtract(v).magnitude();
  }
}

function normalizeAngle(radians) {
  let angle = radians % (2 * PI);
  angle = angle > PI ? angle - 2 * PI : angle < -PI ? 2 * PI + angle : angle;
  return angle / PI;
}

function rollPitchYaw(a, b, c) {
  const qb = b.subtract(a);
  const qc = c.subtract(a);
  const n = qb.cross(qc);
  const unitZ = n.unit();
  const unitX = qb.unit();
  const unitY = unitZ.cross(unitX);
  const beta = Math.asin(unitZ.x) || 0;
  const alpha = Math.atan2(-unitZ.y, unitZ.z) || 0;
  const gamma = Math.atan2(-unitY.x, unitX.x) || 0;
  return { x: normalizeAngle(alpha), y: normalizeAngle(beta), z: normalizeAngle(gamma) };
}

function calcHead(lm) {
  const p1 = new Vec(lm[21]);
  const p2 = new Vec(lm[251]);
  const p3 = new Vec(lm[397]);
  const p4 = new Vec(lm[172]);
  const p3mid = p3.lerp(p4, 0.5);
  const rotate = rollPitchYaw(p1, p2, p3mid);
  const midPoint = p1.lerp(p2, 0.5);
  const width = p1.distance(p2);
  rotate.x *= -1;
  rotate.z *= -1;
  return {
    width,
    position: midPoint.lerp(p3mid, 0.5),
    degrees: { x: rotate.x * 180, y: rotate.y * 180, z: rotate.z * 180 },
  };
}

// ---------------------------------------------------------------------------
// App state
// ---------------------------------------------------------------------------
const inputVideo = document.getElementById('input-video');
const canvasElement = document.getElementById('output-canvas');
const canvasCtx = canvasElement.getContext('2d');
const drawingUtils = new DrawingUtils(canvasCtx);

const client = new WarudoClient(ENDPOINT);

let deviceName = '';
let videoVisible = false;
let enableFaceTracking = false;
let enablePoseTracking = false;

let faceLandmarker = null;
let handLandmarker = null;
let modelsReady = false;

let streamGeneration = 0; // increments per device switch; stops stale loops
let fps = 0;
let inferenceMs = 0;
let statusLine = 'Loading models...';

// Frames are pulled straight from the camera track via MediaStreamTrackProcessor,
// NOT from a <video> element. requestVideoFrameCallback / requestAnimationFrame /
// video.currentTime are all tied to the compositor and throttle to ~15fps when
// Warudo's window occludes our tiny tracker window. The track processor runs off the
// capture pipeline, so it delivers the camera's true rate regardless of window state.
let currentStream = null;
let currentReader = null;

function lerpNum(v, a, b, c, d) {
  return c + ((d - c) * (v - a)) / (b - a);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const T0 = performance.now();
const tlog = (msg) => console.log(`[t+${((performance.now() - T0) / 1000).toFixed(2)}s] ${msg}`);

// ---------------------------------------------------------------------------
// Exposure control — user-tunable UI (the tracker is an Electron page, so we can
// expose real camera controls). "Auto" = continuous auto-exposure + the dim-light
// frame-rate rescue. "Manual" = the user's slider value is law. Persisted to
// localStorage so it survives Warudo relaunching the tracker.
// exposureTime is in 100us units per spec: 1 unit = 0.1ms. 30fps needs < ~333.
// ---------------------------------------------------------------------------
let currentTrack = null;
let exposureRescued = false;

function loadExposureCfg() {
  try {
    const auto = localStorage.getItem('expAuto');
    const et = localStorage.getItem('expTime');
    return { auto: auto === null ? true : auto === '1', et: et ? Number(et) : 150 };
  } catch {
    return { auto: true, et: 150 };
  }
}
const exposureCfg = loadExposureCfg();

function saveExposureCfg() {
  try {
    localStorage.setItem('expAuto', exposureCfg.auto ? '1' : '0');
    localStorage.setItem('expTime', String(exposureCfg.et));
  } catch {}
}

const etToMs = (et) => (et * 0.1).toFixed(0) + 'ms';

async function applyExposureToTrack(track) {
  if (!track) return;
  try {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (exposureCfg.auto) {
      if (caps.exposureMode && caps.exposureMode.includes('continuous')) {
        await track.applyConstraints({ advanced: [{ exposureMode: 'continuous' }] });
      }
    } else if (caps.exposureMode && caps.exposureMode.includes('manual') && caps.exposureTime) {
      const et = Math.max(caps.exposureTime.min, Math.min(exposureCfg.et, caps.exposureTime.max));
      await track.applyConstraints({ advanced: [{ exposureMode: 'manual', exposureTime: et }] });
    }
  } catch (e) {
    tlog('applyExposure failed: ' + e.message);
  }
}

function setupExposureUI() {
  const gear = document.getElementById('gear');
  const controls = document.getElementById('controls');
  const autoChk = document.getElementById('auto-exp');
  const slider = document.getElementById('exp-slider');
  const expVal = document.getElementById('exp-val');
  if (!gear || !controls || !autoChk || !slider || !expVal) return;

  const refresh = () => {
    autoChk.checked = exposureCfg.auto;
    slider.disabled = exposureCfg.auto;
    slider.value = exposureCfg.et;
    expVal.textContent = exposureCfg.auto ? 'auto' : etToMs(exposureCfg.et);
  };
  refresh();

  gear.onclick = () => controls.classList.toggle('collapsed');
  autoChk.onchange = () => {
    exposureCfg.auto = autoChk.checked;
    exposureRescued = false; // let the dim-light rescue re-evaluate under auto
    saveExposureCfg();
    refresh();
    applyExposureToTrack(currentTrack);
  };
  let expDebounce = null;
  slider.oninput = () => {
    exposureCfg.et = Number(slider.value);
    expVal.textContent = etToMs(exposureCfg.et);
    // Debounce the actual camera reconfig: applying constraints on every drag tick can
    // repeatedly reset the capture stream. Update the label live, reconfigure at rest.
    if (!exposureCfg.auto) {
      if (expDebounce) clearTimeout(expDebounce);
      expDebounce = setTimeout(() => applyExposureToTrack(currentTrack), 150);
    }
  };
  slider.onchange = () => {
    saveExposureCfg();
    if (!exposureCfg.auto) applyExposureToTrack(currentTrack);
  };
}

function updateMiniStatus() {
  const el = document.getElementById('status-mini');
  if (!el) return;
  const mode = exposureCfg.auto ? 'auto' : etToMs(exposureCfg.et);
  el.innerHTML = `<span class="val">${Math.round(fps)}fps</span> · exp ${mode}`;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function draw(handResults, frame) {
  const w = canvasElement.width;
  const h = canvasElement.height;
  canvasCtx.save();
  canvasCtx.translate(w, 0);
  canvasCtx.scale(-1, 1);
  canvasCtx.clearRect(0, 0, w, h);
  // Show Camera 계약: 카메라 픽셀은 오직 videoVisible(=Warudo ShowCamera)가 true일 때만 화면에 나온다.
  // 이것이 카메라 이미지를 캔버스에 올리는 유일한 지점이며, 기본값 false로 명시 전까지 절대 노출 안 됨.
  if (videoVisible && frame) {
    canvasCtx.drawImage(frame, 0, 0, w, h);
  }
  if (handResults && handResults.landmarks) {
    for (let i = 0; i < handResults.landmarks.length; i++) {
      const isRightHand = handResults.handednesses[i][0].categoryName === 'Right';
      const color = isRightHand ? '#00FF00' : '#FF0000';
      const fillColor = isRightHand ? '#FF0000' : '#00FF00';
      const landmarks = handResults.landmarks[i];
      drawingUtils.drawConnectors(landmarks, HandLandmarker.HAND_CONNECTIONS, {
        color,
        lineWidth: 4,
      });
      drawingUtils.drawLandmarks(landmarks, {
        color,
        fillColor,
        // Clamp to >=1: z can extrapolate out of range and yield a NEGATIVE radius,
        // which makes canvas arc() throw IndexSizeError (tasks-vision 1.x DrawingUtils
        // passes it straight through). An unhandled throw here would kill the loop.
        radius: (data) => Math.max(1, lerpNum(data.from.z, -0.15, 0.1, 10, 1)),
      });
    }
  }
  canvasCtx.restore();
  canvasCtx.fillStyle = '#ffffff';
  canvasCtx.font = '20px Consolas';
  canvasCtx.textAlign = 'left';
  canvasCtx.fillText('FPS: ' + Math.round(fps), 20, 35);
  canvasCtx.fillText('Inference time: ' + inferenceMs + 'ms', 20, 65);
  canvasCtx.font = '14px Consolas';
  canvasCtx.fillText(statusLine, 20, h - 20);
}

function drawIdle() {
  canvasCtx.save();
  canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
  canvasCtx.restore();
  canvasCtx.fillStyle = '#ffffff';
  canvasCtx.font = '20px Consolas';
  canvasCtx.textAlign = 'center';
  canvasCtx.fillText(statusLine, canvasElement.width / 2, canvasElement.height / 2);
}

// ---------------------------------------------------------------------------
// Tracking data conversion (must match the original app exactly)
// ---------------------------------------------------------------------------
function buildTrackingData(handResults, faceResults) {
  const trackingData = { hands: null, face: null };
  if (handResults && handResults.landmarks && handResults.handednesses) {
    trackingData.hands = [];
    for (let index = 0; index < handResults.landmarks.length; index++) {
      trackingData.hands.push({
        // tasks-vision 1.x FLIPPED the Left/Right handedness convention vs the 0.10.x
        // the stock tracker was built against (verified A/B on the same frame: world
        // landmarks identical, only the label inverted). The stock app swapped L<->R here
        // for a non-mirrored webcam; with 1.x that swap is already baked in, so we send
        // the raw label. Warudo's InvertHands then applies its own swap, same as before.
        handedness: handResults.handednesses[index][0].categoryName,
        landmarks: handResults.worldLandmarks[index].map((l) => ({
          x: -l.x,
          y: l.y,
          z: l.z,
        })),
        normalizedLandmarks: handResults.landmarks[index].map((l) => ({
          x: 1 - l.x,
          y: l.y,
          z: l.z,
        })),
      });
    }
  }
  if (faceResults && faceResults.faceBlendshapes && faceResults.faceBlendshapes.length > 0) {
    const headData = calcHead(faceResults.faceLandmarks[0]);
    trackingData.face = {
      headPosition: {
        x: headData.position.x,
        y: headData.position.y,
        z: headData.width,
      },
      headRotation: headData.degrees,
      blendshapes: [
        ...faceResults.faceBlendshapes[0].categories.slice(1).map((it) => it.score),
        0,
      ],
    };
  }
  return trackingData;
}

// ---------------------------------------------------------------------------
// Main loop — free-running, capped at 60fps, inference gated on new frames
// ---------------------------------------------------------------------------
let fpsTimestamp = 0;
function updateFPS() {
  const now = performance.now();
  const diff = now - fpsTimestamp;
  if (diff > 0) {
    const newFps = 1000 / diff;
    const smoothing = Math.pow(0.9, (diff * 60) / 1000);
    fps = newFps * smoothing + fps * (1 - smoothing);
  }
  fpsTimestamp = now;
}

let loopFrameCount = 0;
function runInferenceAndSend(frame) {
  const ts = performance.now();
  let handResults = null;
  let faceResults = null;
  try {
    if (enablePoseTracking && handLandmarker) {
      handResults = handLandmarker.detectForVideo(frame, ts);
    }
    if (enableFaceTracking && faceLandmarker) {
      faceResults = faceLandmarker.detectForVideo(frame, ts);
    }
  } catch (e) {
    console.error('inference error', e);
  }
  inferenceMs = Math.round(performance.now() - ts);
  // Drawing must never be able to stop tracking: a thrown error here (e.g. a bad canvas
  // radius) would otherwise reject the async loop and freeze everything.
  try {
    draw(handResults, frame);
  } catch (e) {
    console.error('draw error', e);
  }
  if (client.connected) {
    client.send('tracking', buildTrackingData(handResults, faceResults));
  }
  updateFPS();
  loopFrameCount++;
  if (loopFrameCount % 90 === 0) {
    console.log(`LOOPFPS fps=${fps.toFixed(1)} inference=${inferenceMs}ms`);
  }
  if (loopFrameCount % 6 === 0) updateMiniStatus();
}

// Force short-enough exposure to sustain 30fps. exposureTime is in 100us units per spec;
// the 30fps frame period is 33.3ms (~315 units), so exposure MUST stay below that. 150
// (~15ms) holds a rock-solid 30fps with margin (verified on a C270: 15fps->30fps). The
// short exposure also cuts motion blur, so a moving hand tracks with less jitter. Image
// goes dark, which is fine: we only need enough for MediaPipe to find the hand.
async function enableFrameRatePriorityExposure(track) {
  try {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (!caps.exposureMode || !caps.exposureMode.includes('manual') || !caps.exposureTime) {
      tlog('camera has no manual exposure; cannot rescue frame rate');
      return;
    }
    const et = Math.max(caps.exposureTime.min, Math.min(150, caps.exposureTime.max));
    await track.applyConstraints({ advanced: [{ exposureMode: 'manual', exposureTime: et }] });
    // NOTE: deliberately no digital brightness boost. A short exposure yields a dark
    // image, but pushing brightness up amplifies sensor noise and washes out contrast,
    // which makes the hand landmarks jitter. Dark-but-clean tracks far more stably; we
    // only need enough signal for MediaPipe to localize the hand, not a pretty picture.
    tlog(`frame-rate-priority exposure applied (exposureTime=${et}, no brightness boost)`);
  } catch (e) {
    tlog('exposure rescue failed: ' + e.message);
  }
}

// Read one VideoFrame with a stall watchdog. Resolves {__timeout:true} if no frame
// arrives within `ms`, so a stalled camera (e.g. after an exposure reconfig ends the
// stream) can't hang the loop forever.
function readFrame(reader, ms) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ __timeout: true });
      }
    }, ms);
    reader.read().then(
      (r) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(r);
        } else if (r && r.value) {
          r.value.close(); // arrived after timeout; release it
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ done: true });
        }
      }
    );
  });
}

async function trackingLoop(generation, stream) {
  const track = stream.getVideoTracks()[0];
  currentTrack = track;
  // Apply the user's saved exposure preference (manual slider value or continuous auto).
  await applyExposureToTrack(track);

  if (typeof MediaStreamTrackProcessor === 'undefined') {
    console.warn('MediaStreamTrackProcessor unavailable; using rVFC fallback');
    return trackingLoopFallback(generation);
  }

  let lastProcessMs = 0;
  let localFrames = 0;

  // Outer loop: some UVC cameras END the track-processor stream when constraints change
  // (exposure/framerate), which would otherwise freeze tracking permanently. If the
  // stream ends or stalls while the camera is still live, we rebuild the processor and
  // carry on, so a reconfig is at most a brief hiccup instead of a freeze.
  while (generation === streamGeneration && track.readyState === 'live') {
    const processor = new MediaStreamTrackProcessor({ track });
    const reader = processor.readable.getReader();
    currentReader = reader;
    tlog('MSTP reader started');

    while (generation === streamGeneration) {
      const result = await readFrame(reader, 1500);
      if (result.__timeout) {
        tlog('frame stall (>1.5s) - rebuilding track processor');
        break;
      }
      if (result.done) {
        tlog('track stream ended - rebuilding if still live');
        break;
      }
      const frame = result.value;
      if (generation !== streamGeneration) {
        frame.close();
        break;
      }
      // Cap at 60fps: if the camera runs faster, drop the surplus so we don't flood
      // Warudo's main thread (it runs Kalman + IK per received frame). <=60fps pass through.
      const now = performance.now();
      if (now - lastProcessMs < TARGET_FRAME_MS - 1) {
        frame.close();
        continue;
      }
      lastProcessMs = now;
      canvasElement.width = frame.displayWidth;
      canvasElement.height = frame.displayHeight;
      runInferenceAndSend(frame);
      frame.close(); // VideoFrame holds GPU memory; must be released every frame

      // Adaptive frame-rate rescue (auto mode only): if auto-exposure has throttled the
      // camera below ~22fps (long exposure in dim light), cap exposure so the sensor can
      // sustain ~30fps. Only engages when needed; manual exposure skips this.
      if (exposureCfg.auto && !exposureRescued && ++localFrames >= 25) {
        exposureRescued = true;
        if (fps < 22) await enableFrameRatePriorityExposure(track);
      }
    }

    try {
      await reader.cancel();
    } catch {}
    if (currentReader === reader) currentReader = null;
    if (generation !== streamGeneration || track.readyState !== 'live') break;
    await sleep(60); // let the camera settle after a reconfig, then re-acquire
  }
  tlog('tracking loop exited');
}

// Fallback only if MediaStreamTrackProcessor is missing (older Chromium). Uses the
// <video> element; may throttle when the window is occluded — the MSTP path above is
// the intended one.
async function trackingLoopFallback(generation) {
  inputVideo.srcObject = currentStream;
  await inputVideo.play().catch(() => {});
  const step = () => {
    if (generation !== streamGeneration) return;
    if (inputVideo.videoWidth > 0) {
      canvasElement.width = inputVideo.videoWidth;
      canvasElement.height = inputVideo.videoHeight;
      runInferenceAndSend(inputVideo);
    }
    if ('requestVideoFrameCallback' in inputVideo) {
      inputVideo.requestVideoFrameCallback(step);
    } else {
      requestAnimationFrame(step);
    }
  };
  step();
}

// ---------------------------------------------------------------------------
// Camera device management
// ---------------------------------------------------------------------------
async function listVideoInputs() {
  let devices = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === 'videoinput'
  );
  // labels are hidden until a camera permission is exercised at least once
  if (devices.length > 0 && devices.every((d) => !d.label)) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach((t) => t.stop());
      devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === 'videoinput'
      );
    } catch (e) {
      console.warn('label unlock failed', e);
    }
  }
  return devices;
}

async function useDevice(name) {
  streamGeneration++;
  const generation = streamGeneration;

  if (currentReader) {
    try {
      await currentReader.cancel();
    } catch {}
    currentReader = null;
  }
  if (currentStream) {
    currentStream.getTracks().forEach((t) => t.stop());
    currentStream = null;
  }
  currentTrack = null;
  exposureRescued = false;
  if (inputVideo.srcObject) {
    inputVideo.srcObject = null;
  }
  if (!name) {
    statusLine = 'No camera selected';
    drawIdle();
    return;
  }

  tlog(`useDevice("${name}") begin`);
  const devices = await listVideoInputs();
  tlog(`listVideoInputs -> ${devices.length} devices: ${devices.map((d) => d.label).join(' | ')}`);
  let device = devices.find((it) => it.label === name);
  if (!device) {
    device = devices.find((it) => it.label.startsWith(name));
    if (device) {
      console.log(`Cannot find device with exact name ${name}, using ${device.label}`);
    }
  }
  if (!device && name === '*') {
    device = devices[0]; // test helper: '*' picks the first camera (Warudo never sends this)
  }
  if (!device) {
    statusLine = 'Camera not found: ' + name;
    drawIdle();
    return;
  }

  try {
    tlog(`getUserMedia("${device.label}") begin`);
    // Request up to 60fps; the camera returns its best (30 on a C270, 60 on capable cams).
    // Low-light frame-rate drops are handled after open by the adaptive exposure rescue.
    currentStream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: { exact: device.deviceId },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 60 },
      },
    });
    tlog('getUserMedia resolved');
  } catch (e) {
    statusLine = 'Camera open failed: ' + e.message;
    drawIdle();
    return;
  }
  if (generation !== streamGeneration) {
    currentStream.getTracks().forEach((t) => t.stop());
    return;
  }

  const track = currentStream.getVideoTracks()[0];
  const settings = track.getSettings();
  statusLine = `${device.label} (${settings.width}x${settings.height}@${settings.frameRate || '?'})`;
  console.log('Using device: ' + statusLine);

  if (window.electronAPI && settings.width && settings.height) {
    window.electronAPI.setAspectRatio(settings.width / settings.height);
  }
  trackingLoop(generation, currentStream);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function boot() {
  drawIdle();
  setupExposureUI();
  tlog('boot: resolving wasm fileset');
  const vision = await FilesetResolver.forVisionTasks('./vendor/wasm');
  tlog('boot: creating HandLandmarker (GPU)');
  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: './models/hand_landmarker.task', delegate: 'GPU' },
    numHands: 2,
    runningMode: 'VIDEO',
  });
  tlog('boot: creating FaceLandmarker (GPU)');
  faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: './models/face_landmarker.task', delegate: 'GPU' },
    numFaces: 1,
    outputFaceBlendshapes: true,
    runningMode: 'VIDEO',
  });
  tlog('boot: models ready');
  modelsReady = true;
  statusLine = 'Waiting for Warudo...';
  drawIdle();

  // --- deterministic detection self-test (gated; never active in normal use) ---
  // Load with app://bundle/index.html?test=portrait|pointing_up to run detection
  // on a static image instead of the camera. Files live in app/_testassets and are
  // excluded from packaging.
  const testName = new URLSearchParams(location.search).get('test');
  if (testName) {
    runImageSelfTest(testName);
    return;
  }

  client.on('setDevice', (device) => {
    console.log('Device is now ' + device);
    deviceName = device;
    useDevice(device);
  });
  client.on('setDeviceId', () => {}); // matched by name; id is for the CPU tracker
  client.on('setVideoVisibility', (visible) => {
    console.log('Video is now ' + (visible ? 'visible' : 'hidden'));
    videoVisible = visible;
  });
  client.on('setEnableFaceTracking', (enabled) => {
    console.log('Face tracking is now ' + (enabled ? 'enabled' : 'disabled'));
    enableFaceTracking = enabled;
  });
  client.on('setEnablePoseTracking', (enabled) => {
    console.log('Pose tracking is now ' + (enabled ? 'enabled' : 'disabled'));
    enablePoseTracking = enabled;
  });
  client.connect();
}

async function runImageSelfTest(name) {
  const img = new Image();
  img.src = `./_testassets/${name}.jpg`;
  await img.decode();
  tlog(`self-test image loaded: ${name} ${img.naturalWidth}x${img.naturalHeight}`);
  canvasElement.width = img.naturalWidth;
  canvasElement.height = img.naturalHeight;
  // Warudo hasn't necessarily flipped enable flags yet; force both on for the test.
  enableFaceTracking = true;
  enablePoseTracking = true;
  let ts = 0;
  const timer = setInterval(() => {
    ts += 33;
    let handResults = null;
    let faceResults = null;
    try {
      handResults = handLandmarker.detectForVideo(img, ts);
      faceResults = faceLandmarker.detectForVideo(img, ts);
    } catch (e) {
      console.error('self-test inference error', e);
      return;
    }
    const data = buildTrackingData(handResults, faceResults);
    if (ts === 33 * 5) {
      // report a concrete snapshot on the 5th frame (detectors warmed up)
      console.log(
        'SELFTEST_RESULT ' +
          JSON.stringify({
            name,
            hands: data.hands ? data.hands.length : 0,
            handLandmarks: data.hands && data.hands[0] ? data.hands[0].landmarks.length : 0,
            handedness: data.hands && data.hands[0] ? data.hands[0].handedness : null,
            face: !!data.face,
            blendshapeCount: data.face ? data.face.blendshapes.length : 0,
            headRotation: data.face ? data.face.headRotation : null,
          })
      );
    }
    if (client.connected) client.send('tracking', data);
  }, 33);
  setTimeout(() => clearInterval(timer), 8000);
}

boot().catch((e) => {
  statusLine = 'Boot failed: ' + e.message;
  drawIdle();
  console.error(e);
});
