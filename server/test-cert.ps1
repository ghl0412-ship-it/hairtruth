# 테스트 전용 인증서. Windows 신뢰 저장소를 변경하지 않는다.
$ErrorActionPreference = 'Stop'
$rsa=[Security.Cryptography.RSA]::Create(2048)
$request=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=127.0.0.1',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
$san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$san.AddIpAddress([Net.IPAddress]::Loopback)
$request.CertificateExtensions.Add($san.Build())
$cert=$request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5),[DateTimeOffset]::UtcNow.AddDays(2))
try {
  [Console]::WriteLine($cert.ExportCertificatePem().ReplaceLineEndings('|'))
  [Console]::WriteLine($rsa.ExportPkcs8PrivateKeyPem().ReplaceLineEndings('|'))
} finally {
  $cert.Dispose()
  $rsa.Dispose()
}
