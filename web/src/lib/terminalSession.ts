// Encode only public TOML. Provider/model text must never become PowerShell source.
export function terminalSession(profile: string) {
  const encoded = btoa(Array.from(new TextEncoder().encode(profile), byte => String.fromCharCode(byte)).join(''));
  // Preflight only direct loopback profiles. Never send the credential to a redirect or a proxy.
  const base=profile.match(/^base_url = ("[^"]+")$/m)?.[1];
  const local=base && /^"https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?\/v1"$/i.test(base);
  return [
  '& {',
  '$ErrorActionPreference = "Stop"',
  '$root = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME ".codex" }',
  'if ($root -notmatch "^[A-Za-z]:[\\\\/]") { throw "Use an absolute local CODEX_HOME" }',
  '$file = Join-Path $root "neverdark.config.toml"',
  '$expected = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("' + encoded + '"))',
  'if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Save the profile first: $file" }',
  '$saved = [IO.File]::ReadAllText($file).Replace([string][char]13 + [char]10, [string][char]10).TrimEnd()',
  'if (![string]::Equals($saved, $expected.TrimEnd(), [StringComparison]::Ordinal)) { throw "Profile differs. Check the gateway URL and model. No files changed." }',
  '$secret = $null',
  '$prior = $env:NEVERDARK_API_KEY',
  'try {',
  '  $secret = Read-Host "Neverdark client key" -AsSecureString',
  '  if (!$secret.Length) { throw "A client key is required" }',
  '  $env:NEVERDARK_API_KEY = [System.Net.NetworkCredential]::new("", $secret).Password',
  ...(local ? [
    '  Add-Type -AssemblyName System.Net.Http',
    '  $handler = [Net.Http.HttpClientHandler]::new()',
    '  $handler.UseProxy = $false',
    '  $handler.AllowAutoRedirect = $false',
    '  $http = [Net.Http.HttpClient]::new($handler)',
    '  $http.Timeout = [TimeSpan]::FromSeconds(5)',
    '  $response = $null',
    '  try {',
    '    $http.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new("Bearer", $env:NEVERDARK_API_KEY)',
    '    $response = $http.GetAsync("'+base.slice(1,-1)+'/gateway/agent").GetAwaiter().GetResult()',
    '    if (!$response.IsSuccessStatusCode) { throw "Gateway rejected client preflight" }',
    '    $info = ConvertFrom-Json -InputObject ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())',
    '    $model = ConvertFrom-Json -InputObject (($expected.Split([char]10)[1]).Substring(8))',
    '    if ($info.client -cne "codex-cli" -or $info.budgetUsd -cne "unlimited" -or $info.responseModels -cnotcontains $model) { throw "Check Codex client, budget and Responses model" }',
    '  } catch { throw "Gateway preflight failed. Check the Codex key, budget, URL and model." } finally {',
    '    if ($response) { $response.Dispose() }',
    '    $http.Dispose()',
    '  }',
  ] : []),
  '  codex --profile neverdark',
  '} finally {',
  '  $env:NEVERDARK_API_KEY = $prior',
  '  if ($secret) { $secret.Dispose() }',
  '}',
  '}',
].join('\n');
}
