@echo off
REM ============================================================
REM  Deploy the modernized Warudo MediaPipe tracker.
REM  Mirrors the packaged Electron build over Warudo's win-x64.
REM  Re-run any time Steam "Verify integrity" reverts it.
REM  Close Warudo first (the running tracker locks the exe).
REM ============================================================
setlocal

REM --- locate the packaged build (dev tree .\out\ or a release folder) ---
set "SRC=%~dp0out\warudo-mediapipe-electron-win32-x64"
if not exist "%SRC%\warudo-mediapipe-electron.exe" set "SRC=%~dp0warudo-mediapipe-electron-win32-x64"
if not exist "%SRC%\warudo-mediapipe-electron.exe" (
  echo [ERROR] Packaged build not found next to this script or in .\out\
  echo         Build from source with: npm install ^&^& npm run package
  exit /b 1
)

REM --- locate Warudo's tracker folder (env override, else auto-detect) ---
set "DST=%WARUDO_MEDIAPIPE_DIR%"
if not defined DST (
  for /f "usebackq delims=" %%P in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\find-warudo.ps1" 2^>nul`) do set "DST=%%P"
)
if not defined DST (
  echo [ERROR] Could not find Warudo automatically. Set the path yourself:
  echo           set "WARUDO_MEDIAPIPE_DIR=D:\SteamLibrary\steamapps\common\Warudo\Warudo_Data\StreamingAssets\Binaries\MediaPipeGPU\win-x64"
  echo         then re-run deploy.bat
  exit /b 1
)
if not exist "%DST%\warudo-mediapipe-electron.exe" (
  echo [ERROR] Warudo tracker not found at:
  echo         %DST%
  exit /b 1
)

set "BAK=%~dp0backup\win-x64.orig"

REM Back up the pristine original ONCE (guarded so a good backup is never overwritten).
if not exist "%BAK%\warudo-mediapipe-electron.exe" (
  echo [deploy] Backing up original tracker to backup\win-x64.orig ...
  robocopy "%DST%" "%BAK%" /MIR /NFL /NDL /NJH /NJS /NP >nul
  if errorlevel 8 (
    echo [ERROR] Backup failed. Aborting so the original is not lost.
    exit /b 1
  )
)

echo [deploy] Target: %DST%
echo [deploy] Mirroring new tracker into Warudo ...
robocopy "%SRC%" "%DST%" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo [ERROR] Deploy failed ^(robocopy error^). Close Warudo and try again.
  exit /b 1
)

echo [deploy] Done. Restart Warudo ^(GPU acceleration ON^) to use the new tracker.
endlocal
