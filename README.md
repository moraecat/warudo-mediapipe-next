[한국어](README.md) · [English](README.en.md) · [日本語](README.ja.md)

# warudo-mediapipe-next

Warudo의 MediaPipe(GPU) 모션 캡처가 쓰는 웹캠 트래커(`warudo-mediapipe-electron`)를 대체하는 프로그램입니다. Warudo 내장 MediaPipe 리시버와 같은 프로토콜을 쓰기 때문에 트래커 실행 파일만 갈아끼우면 되고, Warudo 자체는 건드리지 않습니다.

> Warudo 제작사 HakuyaLabs와는 무관합니다. 본인 Warudo 설치 폴더의 파일 하나를 교체하는 방식이라 사용은 본인 책임입니다. `restore.bat`이나 Steam의 "게임 파일 무결성 검사"로 원래대로 되돌릴 수 있습니다.

## 내장 트래커와 뭐가 다른가

내장 트래커도 잘 돌아가지만, 실사용에서 걸리는 습성이 두 가지 있습니다.

- 트래커 창이 Warudo 창에 가려지면 프레임률이 15fps 근처로 떨어집니다. 프레임을 `requestVideoFrameCallback`으로 받는데, 브라우저가 가려진 창에서는 이걸 스로틀링하기 때문입니다.
- 상한이 30fps이고, 어두운 곳에서는 웹캠 자동 노출이 캡처 프레임률을 조용히 반토막냅니다.

이 버전은 `MediaStreamTrackProcessor`로 카메라 트랙에서 프레임을 직접 읽습니다. 그래서 창이 어디에 있든 프레임률이 유지되고, 지원하는 카메라에서는 최대 60fps까지 나옵니다. 어두운 곳에서는 노출을 짧게 잡아 30fps 정도를 지키며, 트래커 창의 슬라이더로 밝기와 속도 균형을 직접 맞출 수 있습니다.

| | 내장 | 이 버전 |
|---|---|---|
| 런타임 | Electron 19 (2022) | Electron 43 |
| MediaPipe | tasks-vision 0.10.x | tasks-vision 1.0.1 |
| 창 가림 | ~15fps로 하락 | 카메라 레이트 유지 |
| 프레임 상한 | 30fps | 최대 60fps |
| 저조도 | 15fps로 하락 | ~30fps + 노출 슬라이더 |

트래킹 모델은 동일해서 랜드마크 정확도는 그대로입니다. 좋아진 건 프레임률과 지연이지 인식 성능이 아닙니다.

## 설치 (빌드 불필요)

1. 릴리스 페이지에서 `warudo-mediapipe-next-vX.Y.Z-win-x64.zip`을 받아 압축을 풉니다.
2. Warudo를 끄고 `deploy.bat`을 실행합니다. Steam 라이브러리 전체에서 Warudo 설치 위치를 찾아, 원본을 한 번 백업하고 새 트래커를 복사합니다.
3. MediaPipe 트래커의 GPU 가속을 켠 채로 Warudo를 실행합니다.

Steam "무결성 검사"가 교체를 되돌리면 `deploy.bat`을 다시 실행하면 됩니다. Warudo를 못 찾으면 경로를 직접 지정하고 다시 실행하세요.

```
set "WARUDO_MEDIAPIPE_DIR=D:\SteamLibrary\steamapps\common\Warudo\Warudo_Data\StreamingAssets\Binaries\MediaPipeGPU\win-x64"
deploy.bat
```

## 노출 조절

트래커 창 왼쪽 아래에 `EXP` 버튼이 있습니다. 자동 노출을 끄면 슬라이더가 나옵니다. 왼쪽은 어둡고 빠르며 모션 블러가 적고, 오른쪽은 밝고 느립니다. 실시간 FPS를 보면서 손이 아직 잡히는 지점까지 낮추면 됩니다. 설정은 다음 실행 때도 유지됩니다.

## 원래대로 되돌리기

`restore.bat`을 실행하거나, Steam에서 Warudo → 속성 → 설치된 파일 → 게임 파일 무결성 검사를 쓰면 됩니다.

## 소스에서 빌드

```
npm install
npm run package
deploy.bat
```

`npm run package`는 먼저 MediaPipe 런타임을 `app/vendor/`로 복사한 뒤(`prepackage` 단계) 빌드합니다. `.task` 모델은 `app/models/`에 들어 있습니다.

## 호환 방식

Warudo의 MediaPipe 에셋이 `ws://localhost:19063`에 WebSocket 서버를 열고 이 프로그램을 띄운 다음, `{action, data}` JSON 봉투를 주고받습니다. 이 트래커는 `initialize`를 보낸 뒤 카메라 프레임마다 `tracking` 프레임을 보내고, Warudo는 `setDevice`·`setVideoVisibility`·`setEnableFaceTracking` 등을 보냅니다. `tracking` 페이로드 형태가 내장 것과 정확히 같아서 Warudo는 수정이 필요 없습니다. 카메라 영상은 Warudo가 "Show Camera"를 켰을 때만 트래커 창에 나옵니다.

## 크레딧과 라이선스

- 트래커 코드: MIT (이 저장소)
- [MediaPipe Tasks](https://github.com/google-ai-edge/mediapipe)와 모델: Apache-2.0, Google LLC
- [Electron](https://www.electronjs.org/): MIT
- Warudo와 원본 웹캠 트래커 설계: HakuyaLabs (무관)
