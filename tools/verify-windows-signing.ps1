param([string]$Version = (Get-Content (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).version)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version' }
$root = Join-Path $PSScriptRoot "../release/$Version"
$signers = foreach ($file in @('win-unpacked/MossLauncher.exe', "MossLauncher-Setup-$Version-x64.exe", "MossLauncher-Portable-$Version-x64.exe")) {
  $path = Join-Path $root $file
  $sig = Get-AuthenticodeSignature -LiteralPath $path
  Write-Host "$file   $($sig.Status)"
  if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate) {
    throw "Expected a trusted Windows signature and timestamp on $file"
  }
  $sig.SignerCertificate.Thumbprint
}
if (($signers | Select-Object -Unique | Measure-Object).Count -ne 1) { throw 'Publisher certificates do not match' }
if ($env:MOSS_SIGN_THUMBPRINT -and $signers[0] -ne ($env:MOSS_SIGN_THUMBPRINT -replace '\s', '')) {
  throw 'Unexpected publisher certificate'
}
Write-Host "Verified Windows code signing and timestamps for $Version"
