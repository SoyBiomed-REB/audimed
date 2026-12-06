# Verificador para TI: comprueba hash SHA256 y firma Authenticode del instalador.
# Uso:
#   powershell -ExecutionPolicy Bypass -File verificar-instalador.ps1 -Instalador .\biomed-reb_1.0.0_x64-setup.exe
#   (opcional) -Checksums .\checksums.sha256

param(
  [Parameter(Mandatory = $true)]
  [string]$Instalador,
  [string]$Checksums
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $Instalador)) { throw "No existe: $Instalador" }

$archivo = Get-Item $Instalador
$hash = (Get-FileHash $archivo.FullName -Algorithm SHA256).Hash
$firma = Get-AuthenticodeSignature $archivo.FullName

Write-Host '=== VERIFICACION DEL INSTALADOR ==='
Write-Host "Archivo:    $($archivo.Name)"
Write-Host "Tamano:     $($archivo.Length) bytes"
Write-Host "SHA256:     $hash"
Write-Host "Firma:      $($firma.Status)"
Write-Host "Mensaje:    $($firma.StatusMessage)"
if ($firma.SignerCertificate) {
  Write-Host "Firmante:   $($firma.SignerCertificate.Subject)"
  Write-Host "Vence:      $($firma.SignerCertificate.NotAfter.ToString('yyyy-MM-dd'))"
}

$ok = $true

if ($firma.Status -ne 'Valid') {
  Write-Host '[!] La firma no es "Valid". Si es autofirmada, instale el .cer en Trusted Root y Trusted Publisher.'
  $ok = $false
} else {
  Write-Host '[OK] Firma Authenticode valida.'
}

if ($Checksums -and (Test-Path $Checksums)) {
  $esperado = Get-Content $Checksums |
    Where-Object { $_ -match '\s+' + [regex]::Escape($archivo.Name) + '\s*$' } |
    ForEach-Object { ($_ -split '\s+')[0] } |
    Select-Object -First 1
  if ($esperado) {
    if ($esperado -ieq $hash) {
      Write-Host '[OK] SHA256 coincide con el publicado.'
    } else {
      Write-Host "[FALLO] SHA256 publicado: $esperado"
      $ok = $false
    }
  } else {
    Write-Host '[!] No hay entrada para este archivo en el archivo de checksums.'
    $ok = $false
  }
}

if ($ok) {
  Write-Host 'RESULTADO: VERIFICADO'
  exit 0
}
Write-Host 'RESULTADO: NO VERIFICADO'
exit 1
