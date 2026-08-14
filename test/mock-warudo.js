// Mock Warudo receiver — mimics MediaPipeTrackerAsset's WS server on 19063.
// Verifies: initialize handshake, tracking Hz, data-shape compatibility, ShowCamera toggle.
const { WebSocketServer } = require('ws');
const fs = require('fs');
const path = require('path');

const PORT = 19063;
const RUN_MS = Number(process.env.RUN_MS || 9000);
const DEVICE = process.env.DEVICE || '*'; // '*' => tracker picks first camera

const report = {
  connected: false,
  initializeReceived: false,
  trackingCount: 0,
  firstTrackingMs: null,
  lastTrackingMs: null,
  hz: 0,
  sampleShape: null,
  shapeOk: false,
  showCameraToggles: [],
  errors: [],
};

function send(ws, action, data = null) {
  ws.send(JSON.stringify({ action, data }));
}

function validateShape(d) {
  const issues = [];
  if (!('hands' in d) || !('face' in d)) issues.push('missing hands/face keys');
  if (d.hands) {
    if (!Array.isArray(d.hands)) issues.push('hands not array');
    else
      d.hands.forEach((h, i) => {
        if (!['Left', 'Right'].includes(h.handedness)) issues.push(`hand[${i}].handedness`);
        if (!Array.isArray(h.landmarks) || h.landmarks.length !== 21)
          issues.push(`hand[${i}].landmarks len`);
        if (!Array.isArray(h.normalizedLandmarks) || h.normalizedLandmarks.length !== 21)
          issues.push(`hand[${i}].normalizedLandmarks len`);
        const p = h.landmarks[0];
        if (!p || typeof p.x !== 'number') issues.push(`hand[${i}].landmark xyz`);
      });
  }
  if (d.face) {
    const f = d.face;
    if (!f.headPosition || typeof f.headPosition.x !== 'number') issues.push('face.headPosition');
    if (!f.headRotation || typeof f.headRotation.x !== 'number') issues.push('face.headRotation');
    // Must equal ARKitBlendShapeNames.Count (52) so C# reads blendshapes[0..51] safely
    if (!Array.isArray(f.blendshapes) || f.blendshapes.length !== 52)
      issues.push(`face.blendshapes len=${f.blendshapes && f.blendshapes.length} (expected 52)`);
  }
  return issues;
}

const wss = new WebSocketServer({ host: '127.0.0.1', port: PORT });
console.log(`[mock] listening on ws://localhost:${PORT}`);

let shutdownTimer = null;

wss.on('connection', (ws) => {
  report.connected = true;
  console.log('[mock] tracker connected');

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const now = Date.now();
    switch (msg.action) {
      case 'initialize': {
        report.initializeReceived = true;
        console.log('[mock] <- initialize; sending config (OnTrackerInitialize)');
        // Order mirrors MediaPipeTrackerAsset.OnTrackerInitialize
        send(ws, 'setDevice', DEVICE);
        send(ws, 'setDeviceId', -1);
        send(ws, 'setVideoVisibility', true); // ShowCamera ON first
        report.showCameraToggles.push({ at: now, value: true });
        send(ws, 'setEnableFaceTracking', true);
        send(ws, 'setEnablePoseTracking', true);
        // Flip ShowCamera OFF at 4s and back ON at 6s to exercise the contract
        setTimeout(() => {
          send(ws, 'setVideoVisibility', false);
          report.showCameraToggles.push({ at: Date.now(), value: false });
          console.log('[mock] -> setVideoVisibility false');
        }, 4000);
        setTimeout(() => {
          send(ws, 'setVideoVisibility', true);
          report.showCameraToggles.push({ at: Date.now(), value: true });
          console.log('[mock] -> setVideoVisibility true');
        }, 6000);
        // begin measurement window
        shutdownTimer = setTimeout(finish, RUN_MS);
        break;
      }
      case 'tracking': {
        report.trackingCount++;
        if (report.firstTrackingMs === null) {
          report.firstTrackingMs = now;
          console.log('[mock] first tracking frame received');
        }
        report.lastTrackingMs = now;
        if (report.trackingCount % 60 === 0) {
          const dt = (now - report.firstTrackingMs) / 1000;
          console.log(
            `[mock] ${report.trackingCount} frames, ~${(report.trackingCount / dt).toFixed(1)} Hz`
          );
        }
        if (!report.sampleShape && (msg.data.hands || msg.data.face)) {
          report.sampleShape = {
            hands: msg.data.hands ? msg.data.hands.length : 0,
            face: !!msg.data.face,
            blendshapeCount: msg.data.face ? msg.data.face.blendshapes.length : 0,
          };
          const issues = validateShape(msg.data);
          report.shapeOk = issues.length === 0;
          report.errors.push(...issues);
          console.log('[mock] sample shape:', JSON.stringify(report.sampleShape), 'issues:', issues);
        }
        break;
      }
    }
  });

  ws.on('close', () => console.log('[mock] tracker disconnected'));
});

function finish() {
  if (report.firstTrackingMs && report.lastTrackingMs && report.trackingCount > 1) {
    const dt = (report.lastTrackingMs - report.firstTrackingMs) / 1000;
    report.hz = dt > 0 ? Number((report.trackingCount / dt).toFixed(2)) : 0;
  }
  const out = path.join(__dirname, 'mock-report.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log('[mock] === REPORT ===');
  console.log(JSON.stringify(report, null, 2));
  console.log('[mock] report written to', out);
  wss.close();
  process.exit(0);
}

// hard safety timeout even if no tracker connects
setTimeout(() => {
  if (!report.connected) {
    console.log('[mock] no tracker connected; giving up');
    finish();
  }
}, RUN_MS + 6000);
