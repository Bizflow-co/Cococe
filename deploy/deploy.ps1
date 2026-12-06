<#
  Builds Max Computer on this PC and uploads it to your server.

  First time (sets up the server, uploads your .env, deploys):
    .\deploy\deploy.ps1 -Server ubuntu@YOUR.SERVER.IP -Key C:\path\to\ssh-key.key -Domain yourname.duckdns.org -Setup -UploadEnv

  Every update after that:
    .\deploy\deploy.ps1 -Server ubuntu@YOUR.SERVER.IP -Key C:\path\to\ssh-key.key
#>
param(
  [Parameter(Mandatory = $true)] [string]$Server,
  [Parameter(Mandatory = $true)] [string]$Key,
  [string]$Domain,
  [switch]$Setup,
  [switch]$UploadEnv
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

if ($Setup -and -not $Domain) { throw 'Use -Domain yourname.duckdns.org together with -Setup' }
if (-not (Test-Path $Key)) { throw "SSH key not found: $Key" }

# Windows' ssh refuses keys that other users can read - lock the key file down.
icacls $Key /inheritance:r /grant:r "$($env:USERNAME):R" | Out-Null

function Remote([string]$cmd) {
  ssh -i $Key -o StrictHostKeyChecking=accept-new $Server $cmd
  if ($LASTEXITCODE -ne 0) { throw "Command failed on server: $cmd" }
}

Write-Host '==> Building the app' -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }

Write-Host '==> Packing release' -ForegroundColor Cyan
$tgz = Join-Path $env:TEMP 'maxcomputer-release.tgz'
if (Test-Path $tgz) { Remove-Item $tgz }
tar -czf $tgz server.js auth.js db.js notifier.js reports.js shop.js util.js package.json package-lock.json scripts deploy client/dist
if ($LASTEXITCODE -ne 0) { throw 'Packing failed' }

Write-Host '==> Uploading' -ForegroundColor Cyan
scp -i $Key -o StrictHostKeyChecking=accept-new $tgz "${Server}:/tmp/maxcomputer-release.tgz"
if ($LASTEXITCODE -ne 0) { throw 'Upload failed' }

if ($Setup) {
  Write-Host '==> Setting up the server (first time only, ~5-10 minutes)' -ForegroundColor Cyan
  Remote "rm -rf /tmp/kn-setup && mkdir -p /tmp/kn-setup && tar -xzf /tmp/maxcomputer-release.tgz -C /tmp/kn-setup deploy && sudo bash /tmp/kn-setup/deploy/setup-server.sh $Domain"
}

if ($UploadEnv) {
  if (-not (Test-Path '.env')) { throw '.env not found in the project folder' }
  Write-Host '==> Uploading email settings (.env)' -ForegroundColor Cyan
  scp -i $Key .env "${Server}:/tmp/maxcomputer.env"
  if ($LASTEXITCODE -ne 0) { throw 'Upload of .env failed' }
  Remote "sudo install -m 640 -o root -g maxcomputer /tmp/maxcomputer.env /etc/maxcomputer.env && rm -f /tmp/maxcomputer.env"
}

Write-Host '==> Installing the new version' -ForegroundColor Cyan
Remote "rm -rf /tmp/kn-update && mkdir -p /tmp/kn-update && tar -xzf /tmp/maxcomputer-release.tgz -C /tmp/kn-update deploy/update.sh && sudo bash /tmp/kn-update/deploy/update.sh /tmp/maxcomputer-release.tgz"

Remove-Item $tgz -ErrorAction SilentlyContinue
Remove-Item client/dist -Recurse -Force -ErrorAction SilentlyContinue
if ($Domain) { Write-Host "`nDone! Open https://$Domain" -ForegroundColor Green } else { Write-Host "`nDone!" -ForegroundColor Green }
