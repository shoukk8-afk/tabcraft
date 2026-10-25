$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Get-Process -Name "TabCraft" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

$instDir = Join-Path $env:LOCALAPPDATA "Programs\TabCraft"
New-Item -ItemType Directory -Path $instDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $instDir "js") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $instDir "assets") -Force | Out-Null

Copy-Item "index.html", "styles.css", "manifest.json", "sw.js", "TabCraft.exe" -Destination $instDir -Force
Copy-Item "js\*" -Destination (Join-Path $instDir "js") -Recurse -Force
Copy-Item "assets\*" -Destination (Join-Path $instDir "assets") -Recurse -Force

$dlDir = Join-Path $env:USERPROFILE "Downloads"
if (Test-Path $dlDir) {
  Copy-Item "TabCraft-Setup.exe" -Destination (Join-Path $dlDir "TabCraft-Setup.exe") -Force -ErrorAction SilentlyContinue
}

Write-Host "SYNC_SUCCESS: Installed desktop app updated at $instDir"
