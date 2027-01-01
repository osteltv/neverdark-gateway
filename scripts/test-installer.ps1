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
$files = @('Neverdark Gateway.exe','resources\app.asar','resources\payload\node.exe',
  'resources\payload\app\server\index.mjs','resources\payload\app\web\dist\index.html',
  'resources\payload\update-public-key.txt')
New-Item -ItemType Directory -Force -Path $data | Out-Null
$marker = Join-Path $data 'acceptance-marker.txt'
Set-Content $marker 'keep'
foreach ($pass in 1,2,3) {
  foreach ($file in $files) {
    $path = Join-Path $stage $file
    New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
    Set-Content $path "fixture-$pass"
  }
  if ($pass -eq 2) { Remove-Item -LiteralPath (Join-Path $stage 'resources\app.asar') }
  $out = Join-Path $root "fixture-$pass.exe"
  & $nsis /V2 "/DICON=$icon" "/DOUTFILE=$out" "/DSTAGE=$stage" "/DAPP_VERSION=0.0.$pass" $script
  if ($LASTEXITCODE) { throw 'NSIS compile failed' }
  $proc = Start-Process -FilePath $out -ArgumentList '/S' -PassThru -Wait
  if (($proc.ExitCode -eq 0) -eq ($pass -eq 2)) { throw "Unexpected setup result $pass ($($proc.ExitCode))" }
  $expected = if ($pass -eq 2) { 1 } else { $pass }
  foreach ($file in $files) {
    if ((Get-Content (Join-Path $target $file)) -ne "fixture-$expected") { throw "Mixed application files on pass $pass" }
  }
  if ((Get-ItemProperty 'HKCU:\Software\Neverdark Gateway').Version -ne "0.0.$expected") { throw 'Wrong registered version' }
  if ((Get-Content $marker) -ne 'keep') { throw 'Profile was changed' }
}
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Neverdark Gateway\Neverdark Gateway.lnk'
if (!(Test-Path $shortcut)) { throw 'Missing Start menu entry' }
$uninstall = Join-Path $target 'Uninstall.exe'
$proc = Start-Process -FilePath $uninstall -ArgumentList '/S' -PassThru -Wait
if ($proc.ExitCode -or (Test-Path $shortcut) -or (Test-Path $target) -or (Test-Path 'HKCU:\Software\Neverdark Gateway') -or (Get-Content $marker) -ne 'keep') {
  throw 'Removal or retention failed'
}
Write-Output 'NSIS fixture passed fresh setup, failed staging, upgrade, removal and data retention.'
