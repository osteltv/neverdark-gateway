# Only run on a disposable Windows runner. Never open a developer's profile.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Use an isolated GitHub-hosted runner.'
}
$exe = (Resolve-Path 'releases/windows/win-unpacked/Neverdark Gateway.exe').Path
$data = Join-Path $env:APPDATA 'Neverdark Gateway/data'
if (Test-Path $data) { throw 'Expected a fresh application profile' }
$record = Join-Path $data 'desktop-gateway.pid'
foreach ($launch in 1,2) {
  $app = Start-Process -FilePath $exe -PassThru
  $deadline = [DateTime]::UtcNow.AddSeconds(60)
  do {
    Start-Sleep -Milliseconds 300
    $app.Refresh()
    if ($app.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw 'Desktop failed to start' }
  } until ($app.MainWindowTitle -like '*Neverdark Gateway*' -and (Test-Path $record))
  $info = Get-Content -Raw $record | ConvertFrom-Json
  $child = Get-Process -Id $info.pid
  $url = "http://127.0.0.1:$($info.port)"
  $health = Invoke-RestMethod "$url/api/health" -TimeoutSec 10
  if (!$health.ok -or $health.pid -ne $child.Id -or $health.instance -ne $info.instance) { throw 'Wrong gateway' }
  if ((Invoke-WebRequest $url).Content -notmatch 'Neverdark Gateway') { throw 'Missing UI' }
  $second = Start-Process -FilePath $exe -PassThru
  if (!$second.WaitForExit(15000) -or $app.HasExited -or $child.HasExited) { throw 'Single instance check failed' }
  if (!$app.CloseMainWindow() -or !$app.WaitForExit(20000) -or !$child.WaitForExit(5000) -or (Test-Path $record)) {
    throw 'Desktop did not stop cleanly'
  }
  Write-Output "Packaged launch $launch passed with gateway $($health.version)"
}
