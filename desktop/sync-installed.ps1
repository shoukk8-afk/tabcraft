$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Get-Process -Name "TabCraft" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

$instDir = Join-Path $env:LOCALAPPDATA "Programs\TabCraft"
New-Item -ItemType Directory -Path $instDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $instDir "dist") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $instDir "assets") -Force | Out-Null

Copy-Item "index.html", "manifest.json", "sw.js", "TabCraft.exe" -Destination $instDir -Force
Copy-Item "dist\*" -Destination (Join-Path $instDir "dist") -Recurse -Force
Copy-Item "assets\*" -Destination (Join-Path $instDir "assets") -Recurse -Force
if (Test-Path (Join-Path $instDir "js")) { Remove-Item (Join-Path $instDir "js") -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path (Join-Path $instDir "styles.css")) { Remove-Item (Join-Path $instDir "styles.css") -Force -ErrorAction SilentlyContinue }

$storeFile = Join-Path $env:LOCALAPPDATA "TabCraft\CloudStore\cloud-store.json"
if (Test-Path $storeFile) {
  $raw = Get-Content $storeFile -Raw -Encoding UTF8
  if ($raw -match "SPARK") {
    Set-Content -Path $storeFile -Value '{"items":{},"deleted":{},"activeScore":null,"activeUpdatedAt":0}' -Encoding UTF8
  }
}
$instSyncJs = Join-Path $instDir "cloud-data\cloud-sync.js"
if (Test-Path $instSyncJs) {
  Set-Content -Path $instSyncJs -Value "window.__TABCRAFT_SHARED_CLOUD__ = {};" -Encoding UTF8
}

$dlDir = Join-Path $env:USERPROFILE "Downloads"
if (Test-Path $dlDir) {
  Copy-Item "TabCraft-Setup.exe" -Destination (Join-Path $dlDir "TabCraft-Setup.exe") -Force -ErrorAction SilentlyContinue
}

Write-Host "SYNC_SUCCESS: Installed desktop app updated at $instDir"
