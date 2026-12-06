# Se ejecuta despues de `tauri build`: publica el instalador junto con su
# verificacion (checksums, certificado publico, script para TI e instrucciones).

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$nsisDir = Join-Path $root 'src-tauri\target\release\bundle\nsis'
$appExe = Join-Path $root 'src-tauri\target\release\app.exe'
$outDir = Join-Path $root 'distribucion'

$installer = Get-ChildItem $nsisDir -Filter '*-setup.exe' -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1
if (-not $installer) { throw "No se encontro instalador en $nsisDir" }

if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

$shaInst = (Get-FileHash $installer.FullName -Algorithm SHA256).Hash
$firma = Get-AuthenticodeSignature $installer.FullName

# Nota: Tauri restaura target/release/app.exe sin la firma despues de
# empaquetar, por lo que su hash NO representa el ejecutable instalado.
# El hash de app.exe debe tomarse del equipo donde se instale.

Copy-Item $installer.FullName -Destination $outDir -Force
Copy-Item (Join-Path $root 'certs\biomed-reb-codesign.cer') -Destination $outDir -Force
Copy-Item (Join-Path $PSScriptRoot 'verificar-instalador.ps1') -Destination $outDir -Force

"$shaInst  $($installer.Name)" | Set-Content -Path (Join-Path $outDir 'checksums.sha256') -Encoding ASCII

$info = @"
BIOMED-REB - DATOS DE FIRMA Y DISTRIBUCION
==========================================
Instalador: $($installer.Name)
Version:    1.0.0
Tamano:     $($installer.Length) bytes
SHA256:     $shaInst
SHA256 app: Get-FileHash "<ruta real de app.exe en el equipo>" -Algorithm SHA256
Firma:      $($firma.Status)
Firmante:   $(if ($firma.SignerCertificate) { $firma.SignerCertificate.Subject } else { '(sin firmar)' })

IMPORTANTE
----------
El certificado incluido (biomed-reb-codesign.cer) es AUTOFIRMADO y de uso
interno. Para que Windows lo acepte como valido, TI debe instalarlo en
Trusted Root y Trusted Publisher (script certs/instalar-certificado-confianza.ps1
o GPO). Un certificado autofirmado NO mejora la reputacion de SmartScreen ni
sustituye una excepcion autorizada por el equipo de seguridad.

VERIFICACION
------------
powershell -ExecutionPolicy Bypass -File verificar-instalador.ps1 -Instalador .\$($installer.Name) -Checksums .\checksums.sha256

ACTUALIZACION
-------------
Ejecute el instalador sobre la version anterior: cierra la aplicacion abierta,
conserva los datos y reinstala sin necesidad de desinstalar primero.
"@
$info | Set-Content -Path (Join-Path $outDir 'INFORMACION_FIRMA.txt') -Encoding UTF8

Write-Host "Publicado en: $outDir"
Write-Host "SHA256 instalador: $shaInst"
