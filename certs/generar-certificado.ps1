# Genera un certificado AUTOFIRMADO de firma de codigo para uso INTERNO.
# No equivale a un certificado OV/EV: no reduce la reputacion de SmartScreen
# ni evita por si solo clasificaciones de antivirus. Para que Windows lo
# considere valido debe distribuirse el .cer a los almacenes de confianza
# (ver instalar-certificado-confianza.ps1).

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$certDir = Join-Path $root 'certs'
$tauriDir = Join-Path $root 'src-tauri'
$pfxPath = Join-Path $certDir 'biomed-reb-codesign.pfx'
$cerPath = Join-Path $certDir 'biomed-reb-codesign.cer'
$passwordPath = Join-Path $certDir 'biomed-reb-codesign.password'
$infoPath = Join-Path $tauriDir 'codesign-info.json'

$password = 'Biomed-Reb-Internal-2026!'
$subject = 'CN=BIOMED-REB Code Signing (Interno), O=Hospital Universitario Univalle, OU=Ingenieria Biomedica, C=BO'

Write-Host 'Generando certificado autofirmado de firma de codigo...'

$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject $subject `
  -FriendlyName 'BIOMED-REB Code Signing (autofirmado)' `
  -KeyUsage DigitalSignature `
  -KeyAlgorithm RSA `
  -KeyLength 2048 `
  -KeyExportPolicy Exportable `
  -NotAfter (Get-Date).AddYears(5) `
  -CertStoreLocation 'Cert:\CurrentUser\My'

$secure = ConvertTo-SecureString -String $password -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $secure | Out-Null
Export-Certificate -Cert $cert -FilePath $cerPath -Type CERT | Out-Null
Set-Content -Path $passwordPath -Value $password -Encoding ASCII -NoNewline

$info = [ordered]@{
  tipo        = 'autofirmado'
  subject     = $cert.Subject
  thumbprint  = $cert.Thumbprint
  notAfter    = $cert.NotAfter.ToString('yyyy-MM-dd')
  advertencia = 'Certificado autofirmado: requiere instalar el .cer en Trusted Root y Trusted Publisher en cada equipo.'
}
$info | ConvertTo-Json -Depth 4 | Set-Content -Path $infoPath -Encoding UTF8

Write-Host "PFX:        $pfxPath"
Write-Host "CER:        $cerPath"
Write-Host "Thumbprint: $($cert.Thumbprint)"
Write-Host "Info:       $infoPath"
Write-Host 'Listo. No compartir el PFX ni la contrasena fuera del equipo de compilacion.'
