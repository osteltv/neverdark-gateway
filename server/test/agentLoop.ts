import { codexProfile, listClientDefinitions } from '../src/clients/registry.ts';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

export async function agentLoop(base:string,key:string) {
  const pi=process.env.NDG_LOOP==='pi';
  const cwd=mkdtempSync(join(tmpdir(),'ndg-loop-'));
  const endpoint=base+'/v1/gateway/agent';
  const prompt='Read marker.txt and second.txt and reply with the final marker.';
  writeFileSync(join(cwd,'marker.txt'),'fixture-marker-581');
  writeFileSync(join(cwd,'second.txt'),'second-marker-792');
  const model='autocode';
  const cli=process.env.NDG_LOOP!;
  const native=['codex','claude','grok'].includes(cli);
  const config=pi ? {providers:{ndg:{baseUrl:endpoint,api:'openai-completions',apiKey:'NDG_LOOP_KEY',
    models:[{id:model,name:model,contextWindow:4096,maxTokens:1024,reasoning:false,input:['text']}]}}}
    : {enabled_providers:['ndg'],share:'disabled',autoupdate:false,
      provider:{ndg:{npm:'@ai-sdk/openai-compatible',name:'ndg',options:{baseURL:endpoint,apiKey:'{env:NDG_LOOP_KEY}'},
        models:{autocode:{name:model,limit:{context:4096,output:1024}}}}},permission:{'*':'deny',read:'allow'}};
  if (!native) writeFileSync(join(cwd,pi?'models.json':'opencode.json'),JSON.stringify(config));
  const env={HOME:cwd,PATH:process.env.PATH,NDG_LOOP_KEY:key,PI_CODING_AGENT_DIR:cwd,
    PI_SKIP_VERSION_CHECK:'1',OPENCODE_DISABLE_MODELS_FETCH:'true',OPENCODE_DISABLE_AUTOUPDATE:'true',
    OPENCODE_DISABLE_DEFAULT_PLUGINS:'true',OPENCODE_DISABLE_LSP_DOWNLOAD:'true'};
  if (cli==='codex') writeFileSync(join(cwd,'config.toml'),codexProfile(base+'/v1',model)!);
  if (cli==='grok') writeFileSync(join(cwd,'config.toml'),listClientDefinitions(base,{exampleModel:model}).find(c=>c.id==='grok-build')!.body!);
  if(native) Object.assign(env,{NEVERDARK_API_KEY:key,CODEX_HOME:cwd,GROK_HOME:cwd,
    NO_PROXY:'localhost,127.0.0.1',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'});
  if(cli==='claude') Object.assign(env,{ANTHROPIC_AUTH_TOKEN:key,ANTHROPIC_BASE_URL:base,
    CLAUDE_CONFIG_DIR:cwd,CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_AUTOUPDATER:'1',
    CLAUDE_CODE_MAX_OUTPUT_TOKENS:'1024',ANTHROPIC_DEFAULT_HAIKU_MODEL:model});
  const args=cli==='codex'?['exec','--skip-git-repo-check','--sandbox','read-only',prompt]:
    cli==='claude'?['-p',prompt,'--model',model,'--tools','Read','--allowedTools','Read','--no-session-persistence']:
    cli==='grok'?['-m','neverdark','-p',prompt]:pi?['-p','--no-session','--provider','ndg','--model',model,'--tools','read',prompt]:
    ['run','--model','ndg/'+model,prompt];
  const run=promisify(execFile);
  try {
    const child=run(cli,args,{cwd,env,timeout:40000,killSignal:'SIGKILL'});
    child.child.stdin?.end();
    const result=await child;
    return result.stdout.includes('second-marker-792');
  } catch (e:any) {
    console.log('client exit',e.code,e.signal,String(e.stderr).match(/invalid|unsupported|not found|configuration|timeout|unauthorized|error|4\d\d|5\d\d/gi)?.slice(0,8));
    return false;
  }
}
