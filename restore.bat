@echo off
REM ============================================================
REM  Restore Warudo's ORIGINAL MediaPipe tracker from backup.
REM  Alternative: Steam -> Warudo -> Properties -> Installed
REM  Files -> Verify integrity of game files.
REM ============================================================
setlocal

set "BAK=%~dp0backup\win-x64.orig"
if not exist "%BAK%\warudo-mediapipe-electron.exe" (
  echo [ERROR] No backup found at:
  echo         %BAK%
  echo         Use Steam "Verify integrity of game files" instead.
  exit /b 1
)

REM --- locate Warudo's tracker folder (env override, else auto-detect) ---
set "DST=%WARUDO_MEDIAPIPE_DIR%"
if not defined DST (
  for /f "usebackq delims=" %%P in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\find-warudo.ps1" 2^>nul`) do set "DST=%%P"
)
if not defined DST (
  echo [ERROR] Could not find Warudo automatically. Set the path yourself:
  echo           set "WARUDO_MEDIAPIPE_DIR=...\MediaPipeGPU\win-x64"
  echo         then re-run restore.bat
  exit /b 1
)

echo [restore] Target: %DST%
echo [restore] Restoring original tracker from backup ...
robocopy "%BAK%" "%DST%" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo [ERROR] Restore failed ^(robocopy error^). Close Warudo and try again.
  exit /b 1
)

echo [restore] Done. Original tracker restored.
endlocal
