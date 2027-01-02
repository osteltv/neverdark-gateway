// Disposable Windows CI only. The two real CLIs use separate homes and keys.
// No provider secrets or inherited account environment reach either process.
export async function exerciseClient(id, base, jar, call, dir, upstream) {
  const { spawn } = await import('node:child_process');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { randomUUID } = await import('node:crypto');
  const claude = id === 'claude-code';
  const home = join(dir, id);
  mkdirSync(home);
  const admin = (path, method='GET', body) => call(base, '/api/clients'+path, {jar,method,body});
  const client = async () => (await admin('')).json.clients.find(c=>c.id===id);
  const profile = await client();
  if (!profile?.body) throw Error('Missing client configuration');
  const { key } = (await admin('/'+id+'/provision','POST',{budgetUsd:'unlimited'})).json;
  if (!key?.startsWith('ndg_')) throw Error('Provision failed');
  const marker = randomUUID();
  upstream.marker = marker;
  const env = { SystemRoot:process.env.SystemRoot, PATH:process.env.PATH, TEMP:home, TMP:home, HOME:home, USERPROFILE:home,
    APPDATA:home, LOCALAPPDATA:home, NO_PROXY:'127.0.0.1,localhost', HTTP_PROXY:'http://127.0.0.1:1', HTTPS_PROXY:'http://127.0.0.1:1' };
  if (claude) Object.assign(env,{CLAUDE_CONFIG_DIR:home, ANTHROPIC_BASE_URL:base, ANTHROPIC_AUTH_TOKEN:key,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1', DISABLE_AUTOUPDATER:'1'});
  else {
    writeFileSync(join(home,'config.toml'),profile.body,{flag:'wx'});
    Object.assign(env,{GROK_HOME:home,NEVERDARK_API_KEY:key});
  }
  const args = claude ? ['-p','hello','--model','mock/alpha','--tools','','--no-session-persistence'] :
    ['-m','neverdark','-p','hello'];
  let output = '';
  try {
    const code = await new Promise((resolve,reject)=>{
      const child = spawn(claude ? process.env.NDG_CLAUDE : process.env.NDG_GROK,args,
        {cwd:home,env,windowsHide:true,timeout:75000,stdio:['ignore','pipe','pipe']});
      for (const pipe of [child.stdout,child.stderr]) pipe.on('data',d=>{output=(output+d).slice(-65536)});
      child.once('error',reject);
      child.once('close',resolve);
    });
    const state = await client();
    console.log(id,'exit',code,'requests',state.usage.requests,'marker',output.includes(marker),
      'diagnostics',output.match(/unauthorized|invalid model|config error|unknown option|unknown argument|not found|invalid api key|login required|not logged in|timed out|unsupported|permission denied|connection refused|\b[45]\d\d\b/gi)?.slice(0,8));
    if (code !== 0 || !output.includes(marker) || !state.usage.requests || state.usage.promptTokens < 10)
      throw Error('Missing authenticated output or usage');
  } finally {
    delete upstream.marker;
    if ((await admin('/'+id,'DELETE')).status !== 200) throw Error('Revocation failed');
  }
  const check = await call(base,claude?'/v1/messages':'/v1/chat/completions',{method:'POST',bearer:key,body:{}});
  if (check.status!==401) throw Error('Revoked credential accepted');
}
