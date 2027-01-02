# Only on a disposable hosted runner. No publication, private keys or release artifacts.
param([switch]$Build,[switch]$Previous)
$ErrorActionPreference = 'Stop'
if (!$Build -or !$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Requires disposable hosted Windows'
}
if ($Previous) { Set-Location prior }
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -ne (Get-Content desktop/package.json -Raw | ConvertFrom-Json).version) { throw 'Version mismatch' }
if ($Previous -and $version -ne '0.2.2') { throw 'Unexpected baseline' }
$nsis = Join-Path ${env:ProgramFiles(x86)} 'NSIS\makensis.exe'
if (!(Test-Path $nsis)) {
  choco install nsis --version=3.11 -y --no-progress
  if ($LASTEXITCODE) { throw 'NSIS unavailable' }
}
npm ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'Workspace dependencies failed' }
if ($Previous) {
  # Git Bash /d/... is not a Windows Node path. Use the current staging script's
  # relative require in a throwaway sibling script, leaving 0.2.2 sources intact.
  $legacy = Get-Content packaging/windows/stage.sh -Raw
  $legacy.Replace('$ROOT/package.json','./package.json').Replace("`r`n","`n") |
    Set-Content packaging/windows/accept-stage.sh -Encoding utf8NoBOM -NoNewline
  bash packaging/windows/accept-stage.sh
} else {
  bash packaging/windows/stage.sh
}
if ($LASTEXITCODE) { throw 'Staging failed' }
Push-Location desktop
npm ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'Desktop dependencies failed' }
npm run dist
if ($LASTEXITCODE) { throw 'Desktop build failed' }
Pop-Location
$stage = (Resolve-Path releases/windows/win-unpacked).Path
# Refuse new runtime files that would block later upgrades or reinstall.
if (!$Previous) {
  $rules = Get-Content packaging/windows/installer.nsi -Raw
  foreach ($entry in Get-ChildItem -LiteralPath $stage) {
    if (!$rules.Contains(('"${directory}\' + $entry.Name + '"'))) { throw "Missing cleanup rule for $($entry.Name)" }
  }
}
$icon = (Resolve-Path desktop/build-resources/icon.ico).Path
$script = (Resolve-Path packaging/windows/installer.nsi).Path
$out = Join-Path $env:RUNNER_TEMP "Neverdark-Gateway-Setup-$version.exe"
$key = (Get-FileHash packaging/update-public-key.txt).Hash
if ((Get-FileHash "$stage\resources\payload\update-public-key.txt").Hash -ne $key) { throw 'Trust anchor mismatch' }
& $nsis /V2 "/DICON=$icon" "/DOUTFILE=$out" "/DSTAGE=$stage" "/DAPP_VERSION=$version" $script
if ($LASTEXITCODE) { throw 'Installer build failed' }
$digest = (Get-FileHash $out -Algorithm SHA256).Hash
Write-Output "BUILT Neverdark-Gateway-Setup-$version.exe bytes=$((Get-Item $out).Length) SHA256=$digest"
Set-Content -LiteralPath "$out.sha256" -Value $digest -Encoding ascii
