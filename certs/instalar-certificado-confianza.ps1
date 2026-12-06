# Instala el certificado PUBLICO (.cer) en los almacenes de confianza.
# Debe ejecutarlo TI con privilegios de administrador (o desplegarlo por GPO).
# Esto NO elude controles: es una decision de confianza autorizada de la organizacion.
# Para pruebas sin administrador: -Scope CurrentUser

param(
  [ValidateSet('LocalMachine', 'CurrentUser')]
  [string]$Scope = 'LocalMachine'
)

$ErrorActionPreference = 'Stop'
$cerPath = Join-Path $PSScriptRoot 'biomed-reb-codesign.cer'

if (-not (Test-Path $cerPath)) {
  throw "No se encontro $cerPath"
}
$id = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($cerPath)
$location = [System.Security.Cryptography.X509Certificates.StoreLocation]::$Scope

$rootStore = New-Object System.Security.Cryptography.X509Certificates.X509Store(
  [System.Security.Cryptography.X509Certificates.StoreName]::Root, $location)
$rootStore.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
$rootStore.Add($id)
$rootStore.Close()
Write-Host "Certificado agregado a Trusted Root ($Scope)."

$pubStore = New-Object System.Security.Cryptography.X509Certificates.X509Store(
  [System.Security.Cryptography.X509Certificates.StoreName]::TrustedPublisher, $location)
$pubStore.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
$pubStore.Add($id)
$pubStore.Close()
Write-Host "Certificado agregado a Trusted Publisher ($Scope)."

Write-Host "Subject:    $($id.Subject)"
Write-Host "Thumbprint: $($id.Thumbprint)"
Write-Host 'Verificar con: Get-AuthenticodeSignature "<ruta al instalador>" | Format-List Status,StatusMessage,SignerCertificate'
