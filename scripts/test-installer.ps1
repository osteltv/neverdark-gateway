# Disposable NSIS logic test. No application payload, keys or release artifacts.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Hosted Windows only' }
$nsis = Join-Path ${env:ProgramFiles(x86)} 'NSIS\makensis.exe'
if (!(Test-Path $nsis)) {
  choco install nsis --version=3.11 -y --no-progress
  if ($LASTEXITCODE) { throw 'NSIS unavailable' }
}
$root = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString())
$stage = Join-Path $root 'stage'
$target = Join-Path $env:LOCALAPPDATA 'Programs\Neverdark Gateway'
$data = Join-Path $env:APPDATA 'Neverdark Gateway\data'
if ((Test-Path $target) -or (Test-Path 'HKCU:\Software\Neverdark Gateway')) { throw 'Expected no existing installation' }
$icon = (Resolve-Path desktop/build-resources/icon.ico).Path
$script = (Resolve-Path packaging/windows/installer.nsi).Path
$files = @('Neverdark Gateway.exe','electron_wer.dll','resources\app.asar','resources\payload\node.exe',
  'resources\payload\app\server\index.mjs','resources\payload\app\server\recover.mjs','resources\payload\app\web\dist\index.html',
  'resources\payload\update-public-key.txt')
New-Item -ItemType Directory -Force -Path $data | Out-Null
$marker = Join-Path $data 'acceptance-marker.txt'
Set-Content $marker 'keep'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Neverdark Gateway'
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'Neverdark Gateway\Neverdark Gateway.lnk'
$shell = New-Object -ComObject WScript.Shell
foreach ($pass in 0,1,2,3,4,5,6,7,8) {
  if ($pass -eq 7) {
    # Power loss between the two renames. A bad retry must still restore version 3.
    Move-Item -LiteralPath $target -Destination "$target.ndg-previous"
  }
  if ($pass -eq 6) {
    # Interrupt the swap after rename but before the health probe returns.
    Move-Item -LiteralPath $target -Destination "$target.ndg-previous"
    New-Item -ItemType Directory -Path $target | Out-Null
    Set-Content -LiteralPath (Join-Path $target '.ndg-pending') -Value 'pending'
    Set-Content -LiteralPath (Join-Path $target 'unverified.txt') -Value 'preserve'
  }
  foreach ($file in $files) {
    $path = Join-Path $stage $file
    New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
    if ($file -eq 'Neverdark Gateway.exe') {
      $exit = if ($pass -in 0,4) { 1 } else { 42 }
      $cs = Join-Path $root 'probe.cs'
      Set-Content $cs "class Probe { static int Main(string[] args) { return args.Length == 1 && args[0] == `"--ndg-install-check`" ? $exit : 1; } }"
      & $compiler /nologo "/out:$path" $cs
      if ($LASTEXITCODE) { throw 'Fixture compilation failed' }
    } else { Set-Content $path "fixture-$pass" }
  }
  if ($pass -in 2,6) { Remove-Item -LiteralPath (Join-Path $stage 'resources\app.asar') }
  if ($pass -eq 7) { Remove-Item -LiteralPath (Join-Path $stage 'resources\payload\app\server\recover.mjs') }
  $out = Join-Path $root "fixture-$pass.exe"
  $flags = @()
  if ($pass -eq 5) { $flags += '/DNDG_TEST_ACTIVATION_FAILURE' }
  & $nsis /V2 @flags "/DICON=$icon" "/DOUTFILE=$out" "/DSTAGE=$stage" "/DAPP_VERSION=0.0.$pass" $script
  if ($LASTEXITCODE) { throw 'NSIS compile failed' }
  $proc = Start-Process -FilePath $out -ArgumentList '/S' -PassThru -Wait
  if (($proc.ExitCode -eq 0) -eq ($pass -in 0,2,4,5,6,7)) { throw "Unexpected setup result $pass ($($proc.ExitCode))" }
  if ($pass -eq 0) {
    if ((Test-Path $registration) -or (Test-Path $shortcutPath)) { throw 'Failed fresh install registered a broken application' }
    if ((Test-Path $target) -or (Test-Path 'HKCU:\Software\Neverdark Gateway') -or (Get-Content $marker) -ne 'keep') { throw 'Broken fresh setup' }
    continue
  }
  if (Test-Path (Join-Path $target '.ndg-pending')) { throw 'Unconfirmed program left active' }
  if ($pass -ge 6 -and (Get-Content -LiteralPath "$target.ndg-interrupted\unverified.txt") -ne 'preserve') {
    throw 'Interrupted files were lost'
  }
  # A complete retry must activate after both interrupted swap cases.
  $expected = if ($pass -le 2) { 1 } elseif ($pass -eq 8) { 8 } else { 3 }
  if ($pass -eq 8 -and (Test-Path -LiteralPath "$target.ndg-previous")) {
    throw 'Successful retry left a stale rollback directory'
  }
  foreach ($file in $files) {
    if ($file -eq 'Neverdark Gateway.exe') {
      if ((Start-Process -FilePath (Join-Path $target $file) -ArgumentList '--ndg-install-check' -Wait -PassThru).ExitCode -ne 42) { throw 'Broken executable' }
      continue
    }
    if ((Get-Content (Join-Path $target $file)) -ne "fixture-$expected") { throw "Mixed application files on pass $pass" }
  }
  if ((Get-ItemProperty 'HKCU:\Software\Neverdark Gateway').Version -ne "0.0.$expected") { throw 'Wrong registered version' }
  $entry = Get-ItemProperty -LiteralPath $registration
  $uninstaller = Join-Path $target 'Uninstall.exe'
  if ($entry.DisplayVersion -ne "0.0.$expected" -or $entry.DisplayName -ne 'Neverdark Gateway' -or
      $entry.InstallLocation -ne $target -or $entry.UninstallString -ne ('"' + $uninstaller + '"') -or
      !(Test-Path -LiteralPath $uninstaller -PathType Leaf)) { throw "Stale uninstall registration on pass $pass" }
  if (!(Test-Path -LiteralPath $shortcutPath) -or
      $shell.CreateShortcut($shortcutPath).TargetPath -ne (Join-Path $target 'Neverdark Gateway.exe')) {
    throw "Broken Start menu target on pass $pass"
  }
  if ((Get-Content $marker) -ne 'keep') { throw 'Profile was changed' }
}
function Test-FixtureRemoval {
  $uninstall = Join-Path $target 'Uninstall.exe'
  $proc = Start-Process -FilePath $uninstall -ArgumentList '/S' -PassThru -Wait
  if ($proc.ExitCode -or (Test-Path $shortcutPath) -or (Test-Path $registration) -or (Test-Path $target) -or (Test-Path 'HKCU:\Software\Neverdark Gateway') -or (Get-Content $marker) -ne 'keep') {
    throw 'Removal or retention failed'
  }
}
Test-FixtureRemoval
# Reuse the last inert binary. No application or production installer is built here.
$proc = Start-Process -FilePath $out -ArgumentList '/S' -PassThru -Wait
if ($proc.ExitCode -or (Get-Content $marker) -ne 'keep' -or
    (Get-ItemProperty -LiteralPath $registration).DisplayVersion -ne '0.0.8' -or
    !(Test-Path -LiteralPath $shortcutPath) -or
    (Get-Content -LiteralPath "$target.ndg-interrupted\unverified.txt") -ne 'preserve') {
  throw 'Reinstall failed to preserve profile or recovery material'
}
$program = Join-Path $target 'Neverdark Gateway.exe'
if ($shell.CreateShortcut($shortcutPath).TargetPath -ne $program -or
    (Start-Process -FilePath $program -ArgumentList '--ndg-install-check' -Wait -PassThru).ExitCode -ne 42) {
  throw 'Reinstalled fixture failed its launch probe'
}
Test-FixtureRemoval
Write-Output 'NSIS fixture passed fresh setup, failed staging, upgrade, rollback, interrupted swap retry, removal, reinstall and data retention.'
