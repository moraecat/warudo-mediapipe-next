# Prints the Warudo MediaPipe (GPU) win-x64 directory, searching every Steam library.
# Called by deploy.bat / restore.bat with -ExecutionPolicy Bypass so it works
# regardless of the machine's default PowerShell execution policy.
$ErrorActionPreference = 'SilentlyContinue'
$sub = 'steamapps\common\Warudo\Warudo_Data\StreamingAssets\Binaries\MediaPipeGPU\win-x64'
$exe = 'warudo-mediapipe-electron.exe'

$steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam' -Name SteamPath).SteamPath
if (-not $steam) { $steam = (Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam' -Name InstallPath).InstallPath }
if (-not $steam) { exit 1 }

$libs = New-Object System.Collections.Generic.List[string]
$libs.Add($steam)
$vdf = Join-Path $steam 'steamapps\libraryfolders.vdf'
if (Test-Path $vdf) {
  foreach ($line in Get-Content $vdf) {
    if ($line -match '"path"\s+"(.+?)"') { $libs.Add(($matches[1] -replace '\\\\', '\')) }
  }
}

foreach ($lib in $libs) {
  $dir = Join-Path $lib $sub
  if (Test-Path (Join-Path $dir $exe)) { Write-Output $dir; exit 0 }
}
exit 1
