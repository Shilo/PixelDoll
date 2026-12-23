$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Run the installed compatibility test on a fresh GitHub-hosted Windows runner.'
}

$root = Join-Path $env:RUNNER_TEMP 'pixeldoll-pages-compatibility'
$install = Join-Path $root 'install'
$state = Join-Path $env:LOCALAPPDATA 'PixelDoll MCP'
$studioProfiles = 'dev.shilogic.pixeldoll', 'app.pixeldoll.desktop' | ForEach-Object { Join-Path $env:LOCALAPPDATA $_ }
foreach ($path in @($root, $state) + $studioProfiles) {
  if (Test-Path -LiteralPath $path) { throw "Expected a fresh fixture path at $path." }
}
if (Get-Process -Name pixeldoll,pixeldoll-mcp -ErrorAction SilentlyContinue) {
  throw 'Expected a clean runner with no PixelDoll processes.'
}

$hostsPath = Join-Path $env:SystemRoot 'System32/drivers/etc/hosts'
$hostsOriginal = [IO.File]::ReadAllBytes($hostsPath)
if ([Text.Encoding]::ASCII.GetString($hostsOriginal) -match '(?im)^\s*[^#\r\n]+\s+pixeldoll\.app(?:\s|$)') {
  throw 'Expected no existing pixeldoll.app host override.'
}

$hostsChanged = $false
$certificate = $null
New-Item -ItemType Directory -Path $root | Out-Null
try {
  $setup = Join-Path $env:RUNNER_TEMP 'pixeldoll-baseline.exe'
  $installer = Start-Process -FilePath $setup -ArgumentList '/S', "/D=$install" -WindowStyle Hidden -Wait -PassThru
  if ($installer.ExitCode -ne 0) { throw "Windows baseline setup exited with code $($installer.ExitCode)." }
  $env:BASELINE_COMPANION = (Get-Item -LiteralPath (Join-Path $install 'pixeldoll-mcp.exe')).FullName
  $shell = Get-Item -LiteralPath (Join-Path $install 'pixeldoll.exe')
  if ($shell.VersionInfo.ProductVersion -notin @($env:BASELINE_VERSION, "$env:BASELINE_VERSION.0")) {
    throw "Installed shell version $($shell.VersionInfo.ProductVersion) did not match baseline $env:BASELINE_VERSION."
  }

  # Pre-authorize MCP only in the disposable runner profile. The native IPC handshake still runs normally.
  New-Item -ItemType Directory -Path $state | Out-Null
  $acl = Get-Acl -LiteralPath $state
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $acl.SetSecurityDescriptorSddlForm("D:P(A;OICI;GA;;;$sid)", [Security.AccessControl.AccessControlSections]::Access)
  Set-Acl -LiteralPath $state -AclObject $acl
  New-Item -ItemType File -Path (Join-Path $state 'enabled-v1') | Out-Null

  # Preserve the production HTTPS origin and WebView2 capabilities with a runner-local certificate and DNS override.
  $certificate = New-SelfSignedCertificate -DnsName 'pixeldoll.app' -CertStoreLocation 'Cert:\LocalMachine\My' -NotAfter (Get-Date).AddHours(1)
  $publicCert = Join-Path $root 'pages.cer'
  Export-Certificate -Cert $certificate -FilePath $publicCert | Out-Null
  Import-Certificate -FilePath $publicCert -CertStoreLocation 'Cert:\LocalMachine\Root' | Out-Null
  $env:BASELINE_TLS_PFX = Join-Path $root 'pages.pfx'
  $env:BASELINE_TLS_PASSWORD = [Guid]::NewGuid().ToString()
  $password = ConvertTo-SecureString $env:BASELINE_TLS_PASSWORD -AsPlainText -Force
  Export-PfxCertificate -Cert $certificate -FilePath $env:BASELINE_TLS_PFX -Password $password -CryptoAlgorithmOption AES256_SHA256 | Out-Null

  $hostsChanged = $true
  $override = [Text.Encoding]::ASCII.GetBytes("`r`n127.0.0.1 pixeldoll.app`r`n")
  [IO.File]::WriteAllBytes($hostsPath, [byte[]]($hostsOriginal + $override))
  Clear-DnsClientCache
  $resolved = [Net.Dns]::GetHostAddresses('pixeldoll.app')
  if ($resolved.Count -ne 1 -or $resolved[0].ToString() -ne '127.0.0.1') {
    throw 'The production origin did not resolve exclusively to the local fixture.'
  }
  node "$PSScriptRoot/pages-compatibility-mcp.mjs"
  if ($LASTEXITCODE) {
    $diagnostic = Join-Path $state 'last-error.log'
    if (Test-Path -LiteralPath $diagnostic) { Get-Content -LiteralPath $diagnostic }
    throw "Installed MCP test exited with code $LASTEXITCODE."
  }
} finally {
  # Stop the installed shell before restoring the production hostname.
  Get-Process -Name pixeldoll,pixeldoll-mcp -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -in @($shell.FullName, $env:BASELINE_COMPANION) } |
    Stop-Process -Force -ErrorAction Continue
  if ($hostsChanged) {
    [IO.File]::WriteAllBytes($hostsPath, $hostsOriginal)
    Clear-DnsClientCache
  }
  if ($certificate) {
    Remove-Item -LiteralPath "Cert:\LocalMachine\Root\$($certificate.Thumbprint)" -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath "Cert:\LocalMachine\My\$($certificate.Thumbprint)" -ErrorAction SilentlyContinue
  }
}
