[한국어](README.md) · [English](README.en.md) · [日本語](README.ja.md)

# warudo-mediapipe-next

A replacement for the webcam tracker that Warudo's MediaPipe (GPU) motion capture uses (`warudo-mediapipe-electron`). It talks to Warudo over the same protocol as the built-in MediaPipe receiver, so you only swap the tracker program. Warudo itself stays untouched.

> Not affiliated with HakuyaLabs, the makers of Warudo. This swaps a file inside your own Warudo install, so you do it at your own risk. `restore.bat` or Steam's "Verify integrity of game files" puts the original back.

## What it does differently

The built-in tracker works, but two habits hurt it in normal use.

- Its frame rate drops to about 15fps whenever Warudo's window covers the small tracker window. It drives itself from `requestVideoFrameCallback`, which the browser throttles for hidden windows.
- It caps at 30fps, and in dim light the webcam's auto-exposure quietly halves the capture rate.

This version reads frames straight from the camera track with `MediaStreamTrackProcessor`, so the rate holds wherever the window sits. It runs up to 60fps on cameras that support it. In dim light it shortens the exposure to keep about 30fps, and the tracker window has a slider so you can set the brightness and speed balance yourself.

| | Built-in | This |
|---|---|---|
| Runtime | Electron 19 (2022) | Electron 43 |
| MediaPipe | tasks-vision 0.10.x | tasks-vision 1.0.1 |
| Window covered | throttles to ~15fps | holds camera rate |
| Frame cap | 30fps | up to 60fps |
| Dim light | drops to 15fps | ~30fps + exposure slider |

The tracking model is the same, so landmark accuracy is unchanged. The gains are in frame rate and latency, not the machine learning.

## Install (no build needed)

1. Download `warudo-mediapipe-next-vX.Y.Z-win-x64.zip` from the releases page and extract it.
2. Close Warudo, then run `deploy.bat`. It finds your Warudo install across your Steam libraries, backs up the original once, and copies the new tracker in.
3. Start Warudo with GPU acceleration on for the MediaPipe tracker.

Run `deploy.bat` again any time Steam's "Verify integrity" reverts the swap. If it cannot find Warudo, set the path yourself and rerun:

```
set "WARUDO_MEDIAPIPE_DIR=D:\SteamLibrary\steamapps\common\Warudo\Warudo_Data\StreamingAssets\Binaries\MediaPipeGPU\win-x64"
deploy.bat
```

## Exposure controls

The tracker window has an `EXP` button in the bottom-left. Turn off auto exposure to show a slider: left is darker and faster with less motion blur, right is brighter and slower. Watch the live FPS and stop where your hand is still tracked. The setting is saved for next time.

## Restore the original

Run `restore.bat`, or use Steam: Warudo, Properties, Installed Files, Verify integrity of game files.

## Build from source

```
npm install
npm run package
deploy.bat
```

`npm run package` copies the MediaPipe runtime into `app/vendor/` first (the `prepackage` step), then builds. The `.task` models live in `app/models/`.

## How it stays compatible

Warudo's MediaPipe asset runs a WebSocket server on `ws://localhost:19063`, launches this program, and trades a `{action, data}` JSON envelope with it. This tracker sends `initialize` and then a `tracking` frame per camera frame; Warudo sends `setDevice`, `setVideoVisibility`, `setEnableFaceTracking`, and so on. The `tracking` payload matches the built-in shape exactly, so Warudo needs no changes. Camera pixels appear in the tracker window only when Warudo turns on "Show Camera".

## Credits and licenses

- Tracker code: MIT (this repo)
- [MediaPipe Tasks](https://github.com/google-ai-edge/mediapipe) and the models: Apache-2.0, Google LLC
- [Electron](https://www.electronjs.org/): MIT
- Warudo and the original webcam-tracker design: HakuyaLabs (not affiliated)
