$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$netDir = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"

# ビルド前に既存の TabCraft プロセスがあれば停止してロックを解除
Get-Process -Name "TabCraft" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

Write-Host "0. Running Terser production bundle & obfuscation (scripts/build-prod.mjs)..."
& node "scripts\build-prod.mjs"

Write-Host "1. Building icon generator and generating icons..."
& $csc /nologo /codepage:65001 /target:exe /out:"desktop\MakeIcon.exe" /r:"$netDir\System.Drawing.dll" "desktop\MakeIcon.cs"
& "desktop\MakeIcon.exe" "assets"

Write-Host "2. Building TabCraft.exe (Desktop App Executable + Cloud Sync Server)..."
& $csc /nologo /codepage:65001 /target:winexe /out:"TabCraft.exe" /win32icon:"assets\icon.ico" /r:"$netDir\System.Windows.Forms.dll" /r:"$netDir\System.Drawing.dll" /r:"$netDir\System.Web.Extensions.dll" "desktop\TabCraftLauncher.cs"

Write-Host "3. Packaging embedded payload zip for standalone installer..."
$stageDir = Join-Path $PSScriptRoot "stage"
$zipPath = Join-Path $PSScriptRoot "TabCraftPayload.zip"
if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
New-Item -ItemType Directory -Path $stageDir | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageDir "dist") | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageDir "assets") | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageDir "cloud-data") | Out-Null

Copy-Item "index.html", "manifest.json", "sw.js", "TabCraft.exe" -Destination $stageDir -Force
Copy-Item "dist\*" -Destination (Join-Path $stageDir "dist") -Recurse -Force
Copy-Item "assets\*" -Destination (Join-Path $stageDir "assets") -Recurse -Force

# 公開配布用パッケージ・ソースフォルダには個人の楽譜データを一切含めず、初期状態の空オブジェクトのみを同梱
New-Item -ItemType Directory -Path "cloud-data" -Force | Out-Null
Set-Content -Path "cloud-data\cloud-sync.js" -Value "window.__TABCRAFT_SHARED_CLOUD__ = {};" -Encoding UTF8
Remove-Item "cloud-data\cloud-store.json" -Force -ErrorAction SilentlyContinue
Set-Content -Path (Join-Path $stageDir "cloud-data\cloud-sync.js") -Value "window.__TABCRAFT_SHARED_CLOUD__ = {};" -Encoding UTF8

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath)
Remove-Item $stageDir -Recurse -Force

Write-Host "4. Building TabCraft-Setup.exe (Standalone Windows GUI Installer)..."
& $csc /nologo /codepage:65001 /target:winexe /out:"TabCraft-Setup.exe" /win32icon:"assets\icon.ico" `
  /r:"$netDir\Microsoft.CSharp.dll" `
  /r:"$netDir\System.Core.dll" `
  /r:"$netDir\System.Windows.Forms.dll" `
  /r:"$netDir\System.Drawing.dll" `
  /r:"$netDir\System.IO.Compression.dll" `
  /r:"$netDir\System.IO.Compression.FileSystem.dll" `
  /resource:"$zipPath,TabCraftPayload.zip" `
  "desktop\TabCraftInstaller.cs"

Remove-Item "desktop\MakeIcon.exe" -ErrorAction SilentlyContinue
Remove-Item $zipPath -ErrorAction SilentlyContinue

$instDir = Join-Path $env:LOCALAPPDATA "Programs\TabCraft"
if (Test-Path $instDir) {
  try {
    Write-Host "5. Syncing updated files to installed app directory ($instDir)..."
    New-Item -ItemType Directory -Path (Join-Path $instDir "dist") -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $instDir "assets") -Force | Out-Null
    Copy-Item "index.html", "manifest.json", "sw.js", "TabCraft.exe" -Destination $instDir -Force
    Copy-Item "dist\*" -Destination (Join-Path $instDir "dist") -Recurse -Force
    Copy-Item "assets\*" -Destination (Join-Path $instDir "assets") -Recurse -Force
    if (Test-Path (Join-Path $instDir "js")) { Remove-Item (Join-Path $instDir "js") -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path (Join-Path $instDir "styles.css")) { Remove-Item (Join-Path $instDir "styles.css") -Force -ErrorAction SilentlyContinue }
  } catch {
    Write-Host "   (Skipped local installed directory sync: $($_.Exception.Message))"
  }
}

Write-Host "BUILD_SUCCESS: Production bundle (dist/), TabCraft.exe and TabCraft-Setup.exe generated."
