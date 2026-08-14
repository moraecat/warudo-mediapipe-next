[한국어](README.md) · [English](README.en.md) · [日本語](README.ja.md)

# warudo-mediapipe-next

Warudo の MediaPipe（GPU）モーションキャプチャが使うウェブカメラトラッカー（`warudo-mediapipe-electron`）を置き換えるプログラムです。Warudo 内蔵の MediaPipe レシーバーと同じプロトコルで通信するため、トラッカーの実行ファイルを差し替えるだけで済み、Warudo 本体には手を加えません。

> Warudo の開発元である HakuyaLabs とは無関係です。自分の Warudo インストール内のファイルを差し替える方式なので、利用は自己責任でお願いします。`restore.bat` か Steam の「ゲームファイルの整合性を確認」で元に戻せます。

## 内蔵トラッカーとの違い

内蔵トラッカーも問題なく動きますが、普段使いで気になる挙動が二つあります。

- トラッカーのウィンドウが Warudo のウィンドウに隠れると、フレームレートが 15fps 前後まで落ちます。フレームを `requestVideoFrameCallback` で受け取っており、ブラウザが隠れたウィンドウではこれを抑制するためです。
- 上限が 30fps で、暗い場所ではウェブカメラの自動露出がキャプチャのフレームレートを静かに半分へ落とします。

このバージョンは `MediaStreamTrackProcessor` でカメラトラックから直接フレームを読み取ります。そのためウィンドウの位置に関係なくフレームレートを保ち、対応するカメラなら最大 60fps まで出ます。暗い場所では露出を短く抑えて 30fps 程度を維持し、トラッカーのウィンドウのスライダーで明るさと速度のバランスを自分で調整できます。

| | 内蔵 | このバージョン |
|---|---|---|
| ランタイム | Electron 19 (2022) | Electron 43 |
| MediaPipe | tasks-vision 0.10.x | tasks-vision 1.0.1 |
| ウィンドウが隠れた時 | ~15fps に低下 | カメラのレートを維持 |
| フレーム上限 | 30fps | 最大 60fps |
| 暗所 | 15fps に低下 | ~30fps + 露出スライダー |

トラッキングのモデルは同じなので、ランドマークの精度は変わりません。良くなったのはフレームレートと遅延であって、認識性能ではありません。

## インストール（ビルド不要）

1. リリースページから `warudo-mediapipe-next-vX.Y.Z-win-x64.zip` をダウンロードして展開します。
2. Warudo を終了してから `deploy.bat` を実行します。Steam ライブラリ全体から Warudo のインストール場所を探し、オリジナルを一度バックアップして新しいトラッカーをコピーします。
3. MediaPipe トラッカーの GPU アクセラレーションをオンにしたまま Warudo を起動します。

Steam の「整合性の確認」で差し替えが戻された場合は、`deploy.bat` をもう一度実行してください。Warudo が見つからないときはパスを直接指定して再実行します。

```
set "WARUDO_MEDIAPIPE_DIR=D:\SteamLibrary\steamapps\common\Warudo\Warudo_Data\StreamingAssets\Binaries\MediaPipeGPU\win-x64"
deploy.bat
```

## 露出の調整

トラッカーのウィンドウの左下に `EXP` ボタンがあります。自動露出をオフにするとスライダーが現れます。左は暗くて速く、モーションブラーが少なめ、右は明るくて遅めです。ライブの FPS を見ながら、手がまだ認識される位置まで下げてください。設定は次回も保持されます。

## 元に戻す

`restore.bat` を実行するか、Steam で Warudo →プロパティ→インストール済みファイル→ゲームファイルの整合性を確認、を使います。

## ソースからビルド

```
npm install
npm run package
deploy.bat
```

`npm run package` は先に MediaPipe ランタイムを `app/vendor/` へコピーし（`prepackage` 段階）、その後ビルドします。`.task` モデルは `app/models/` にあります。

## 互換性の仕組み

Warudo の MediaPipe アセットが `ws://localhost:19063` に WebSocket サーバーを立て、このプログラムを起動して `{action, data}` の JSON エンベロープをやり取りします。このトラッカーは `initialize` を送ってからカメラのフレームごとに `tracking` フレームを送り、Warudo は `setDevice`・`setVideoVisibility`・`setEnableFaceTracking` などを送ります。`tracking` のペイロード形式が内蔵のものと完全に同じなので、Warudo 側の変更は不要です。カメラ映像は Warudo が「Show Camera」をオンにしたときだけトラッカーのウィンドウに表示されます。

## クレジットとライセンス

- トラッカーのコード: MIT（このリポジトリ）
- [MediaPipe Tasks](https://github.com/google-ai-edge/mediapipe) とモデル: Apache-2.0, Google LLC
- [Electron](https://www.electronjs.org/): MIT
- Warudo と元のウェブカメラトラッカーの設計: HakuyaLabs（無関係）
