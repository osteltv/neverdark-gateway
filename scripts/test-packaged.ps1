# Only run on a disposable Windows runner. Never open a developer's profile.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Use an isolated GitHub-hosted runner.'
}
$exe = (Resolve-Path 'releases/windows/win-unpacked/Neverdark Gateway.exe').Path
$data = Join-Path $env:APPDATA 'Neverdark Gateway/data'
if (Test-Path $data) { throw 'Expected a fresh application profile' }
$check = Start-Process -FilePath $exe -ArgumentList '--ndg-install-check' -Wait -PassThru
if ($check.ExitCode -ne 42 -or (Test-Path $data)) { throw 'Isolated startup check failed' }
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
  if ($launch -eq 1) {
    $account = @{username='runner-admin'; password=[guid]::NewGuid().ToString('N'); remember=$true} | ConvertTo-Json
    if (!(Invoke-RestMethod "$url/api/auth/session").setupRequired) { throw 'Expected first-run setup' }
    $session = Invoke-RestMethod "$url/api/auth/setup" -Method Post -ContentType 'application/json' -Body $account -SessionVariable cookies
    if (!$session.ok) { throw 'Administrator setup failed' }
    $headers = @{'x-csrf-token'=$session.csrfToken}
    $progress = @{onboardingWizard=@{step='complete'; skipped=@('provider','models','route','client','request'); completedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); dismissedAt=$null}} | ConvertTo-Json -Depth 4
    $saved = Invoke-RestMethod "$url/api/system/settings" -Method Patch -ContentType 'application/json' -Body $progress -Headers $headers -WebSession $cookies
    if (!$saved.settings.onboardingWizard.completedAt) { throw 'Optional onboarding failed' }
  } else {
    if (!(Invoke-RestMethod "$url/api/auth/session" -WebSession $cookies).authenticated) { throw 'Session did not persist' }
    $state = Invoke-RestMethod "$url/api/system/onboarding" -WebSession $cookies
    if (!$state.wizard.completedAt -or $state.wizard.autoLaunch) { throw 'Setup did not persist' }
    $null = Invoke-RestMethod "$url/api/auth/logout" -Method Post -Headers $headers -WebSession $cookies -Body '{}' -ContentType 'application/json'
    if ((Invoke-RestMethod "$url/api/auth/session" -WebSession $cookies).authenticated) { throw 'Logout failed' }
    $login = Invoke-RestMethod "$url/api/auth/login" -Method Post -ContentType 'application/json' -Body $account -WebSession $cookies
    if (!$login.ok) { throw 'Login failed' }
  }
  $second = Start-Process -FilePath $exe -PassThru
  if (!$second.WaitForExit(15000) -or $app.HasExited -or $child.HasExited) { throw 'Single instance check failed' }
  if (!$app.CloseMainWindow() -or !$app.WaitForExit(20000) -or !$child.WaitForExit(5000) -or (Test-Path $record)) {
    throw 'Desktop did not stop cleanly'
  }
  Write-Output "Packaged launch $launch passed with gateway $($health.version)"
}
