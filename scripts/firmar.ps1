# Wrapper de firma usado por Tauri (bundle.windows.signCommand).
# Tauri invoca este script una vez por cada binario y una vez por el instalador.
# Parametro -Path lo reemplaza Tauri por %1.

param(
  [Parameter(Mandatory = $true)]
  [string]$Path
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$certDir = Join-Path $root 'certs'
$pfxPath = Join-Path $certDir 'biomed-reb-codesign.pfx'
$passwordPath = Join-Path $certDir 'biomed-reb-codesign.password'

if (-not (Test-Path $pfxPath)) {
  throw "No se encontro el PFX en $pfxPath. Ejecute certs/generar-certificado.ps1 primero."
}

$password = if ($env:BIOMED_CODESIGN_PASSWORD) { $env:BIOMED_CODESIGN_PASSWORD } else { (Get-Content $passwordPath -Raw).Trim() }
$timestamp = if ($env:BIOMED_TIMESTAMP_URL) { $env:BIOMED_TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }

$signtool = Get-ChildItem -Path "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending |
  Select-Object -First 1
if (-not $signtool) {
  $signtool = Get-ChildItem -Path "$env:ProgramFiles\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -First 1
}
if (-not $signtool) {
  throw 'No se encontro signtool.exe del Windows SDK 10 (x64).'
}

$secure = ConvertTo-SecureString -String $password -Force -AsPlainText
Write-Host "Firmando: $Path"

& $signtool.FullName sign `
  /f $pfxPath `
  /p $password `
  /fd sha256 `
  /tr $timestamp `
  /td sha256 `
  /d 'biomed-reb - Sistema de Evaluacion y Reemplazo de Equipos Biomedicales' `
  /du 'https://intranet.univalle.edu.co/biomed-reb' `
  $Path

if ($LASTEXITCODE -ne 0) {
  throw "signtool fallo con codigo $LASTEXITCODE al firmar $Path"
}
