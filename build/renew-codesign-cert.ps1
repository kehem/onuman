# Regenerate the self-signed Windows code-signing certificate (build/codesign.pfx).
# Native Windows alternative to renew-codesign-cert.sh (no openssl needed).
# The PFX password must match electron-builder.yml > win.signtoolOptions.certificatePassword.
$ErrorActionPreference = "Stop"
$pfxPassword = ConvertTo-SecureString "17d851d7-251f-4aec-9bc5-ae1e498f9988" -AsPlainText -Force
$outFile = Join-Path $PSScriptRoot "codesign.pfx"

$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject "CN=com.kehem.onuman, O=KEHEM IT, OU=Onuman, L=Sylhet, S=Sylhet, C=BD" `
  -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 `
  -CertStoreLocation "Cert:\CurrentUser\My" `
  -NotAfter (Get-Date).AddYears(10) `
  -KeyExportPolicy Exportable

Export-PfxCertificate -Cert $cert -FilePath $outFile -Password $pfxPassword | Out-Null
Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)"
Write-Host "Wrote $outFile (valid 10 years)"
