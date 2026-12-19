$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Get-Process -Name "TabCraft" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

$instDir = Join-Path $env:LOCALAPPDATA "Programs\TabCraft"
New-Item -ItemType Directory -Path $instDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $instDir "dist") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $instDir "assets") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $instDir "ui") -Force | Out-Null

Copy-Item "index.html", "manifest.json", "sw.js", "TabCraft.exe" -Destination $instDir -Force
Copy-Item "dist\*" -Destination (Join-Path $instDir "dist") -Recurse -Force
Copy-Item "assets\*" -Destination (Join-Path $instDir "assets") -Recurse -Force
Copy-Item "ui\*" -Destination (Join-Path $instDir "ui") -Recurse -Force
if (Test-Path (Join-Path $instDir "js")) { Remove-Item (Join-Path $instDir "js") -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path (Join-Path $instDir "styles.css")) { Remove-Item (Join-Path $instDir "styles.css") -Force -ErrorAction SilentlyContinue }

# The old mirror file is no longer used (the app keeps scores in its own database).
if (Test-Path (Join-Path $instDir "cloud-data")) { Remove-Item (Join-Path $instDir "cloud-data") -Recurse -Force -ErrorAction SilentlyContinue }

$dlDir = Join-Path $env:USERPROFILE "Downloads"
if (Test-Path $dlDir) {
  Copy-Item "TabCraft-Setup.exe" -Destination (Join-Path $dlDir "TabCraft-Setup.exe") -Force -ErrorAction SilentlyContinue
}

Write-Host "SYNC_SUCCESS: Installed desktop app updated at $instDir"
