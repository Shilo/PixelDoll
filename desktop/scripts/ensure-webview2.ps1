$runtimeId = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$runtimeKeys = @(
  "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$runtimeId",
  "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$runtimeId"
)
function Get-WebView2Version {
  foreach ($path in $runtimeKeys) {
    $value = (Get-ItemProperty -LiteralPath $path -Name pv -ErrorAction SilentlyContinue).pv
    $version = [version]'0.0.0.0'
    if ([version]::TryParse([string]$value, [ref]$version) -and $version -gt [version]'0.0.0.0') {
      return $version
    }
  }
}
$version = Get-WebView2Version
if (!$version) {
  # The no-bundle build skips the runtime check in the NSIS installer.
  $installer = Join-Path $env:RUNNER_TEMP 'MicrosoftEdgeWebview2Setup.exe'
  Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $installer
  $signature = Get-AuthenticodeSignature -LiteralPath $installer
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
    throw 'WebView2 bootstrapper signature could not be verified.'
  }
  $install = Start-Process -FilePath $installer -ArgumentList '/silent', '/install' -WindowStyle Hidden -Wait -PassThru
  if ($install.ExitCode -ne 0) { throw "WebView2 installer exited with code $($install.ExitCode)." }
  $version = Get-WebView2Version
  if (!$version) { throw 'WebView2 Runtime was not detected after installation.' }
}
Write-Output "WebView2 Runtime $version"
