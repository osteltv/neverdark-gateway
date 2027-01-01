// Encode only public TOML. Provider/model text must never become PowerShell source.
export function terminalSession(profile: string) {
  const encoded = btoa(Array.from(new TextEncoder().encode(profile), byte => String.fromCharCode(byte)).join(''));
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
  '  codex --profile neverdark',
  '} finally {',
  '  $env:NEVERDARK_API_KEY = $prior',
  '  if ($secret) { $secret.Dispose() }',
  '}',
  '}',
].join('\n');
}
