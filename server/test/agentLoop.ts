import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

export async function agentLoop(base:string,key:string) {
  const pi=process.env.NDG_LOOP==='pi';
  const cwd=mkdtempSync(join(tmpdir(),'ndg-loop-'));
  const endpoint=base+'/v1/gateway/agent';
  const prompt='Read marker.txt and reply with its contents.';
  writeFileSync(join(cwd,'marker.txt'),'fixture-marker-581');
  const model='autocode';
  const config=pi ? {providers:{ndg:{baseUrl:endpoint,api:'openai-completions',apiKey:'NDG_LOOP_KEY',
    models:[{id:model,name:model,contextWindow:4096,maxTokens:1024,reasoning:false,input:['text']}]}}}
    : {enabled_providers:['ndg'],share:'disabled',autoupdate:false,
      provider:{ndg:{npm:'@ai-sdk/openai-compatible',name:'ndg',options:{baseURL:endpoint,apiKey:'{env:NDG_LOOP_KEY}'},
        models:{autocode:{name:model,limit:{context:4096,output:1024}}}}},permission:{'*':'deny',read:'allow'}};
  writeFileSync(join(cwd,pi?'models.json':'opencode.json'),JSON.stringify(config));
  const env={HOME:cwd,PATH:process.env.PATH,NDG_LOOP_KEY:key,PI_CODING_AGENT_DIR:cwd,
    PI_SKIP_VERSION_CHECK:'1',OPENCODE_DISABLE_MODELS_FETCH:'true',OPENCODE_DISABLE_AUTOUPDATE:'true',
    OPENCODE_DISABLE_DEFAULT_PLUGINS:'true',OPENCODE_DISABLE_LSP_DOWNLOAD:'true'};
  const args=pi?['-p','--no-session','--provider','ndg','--model',model,'--tools','read',prompt]:
    ['run','--model','ndg/'+model,prompt];
  const run=promisify(execFile);
  try {
    const child=run(pi?'pi':'opencode',args,{cwd,env,timeout:40000,killSignal:'SIGKILL'});
    child.child.stdin?.end();
    const result=await child;
    console.log('marker',result.stdout.includes('fixture-marker-581'),result.stderr.includes('fixture-marker-581'));
    return result.stdout.includes('fixture-marker-581');
  } catch (e:any) {
    console.log('client exit',e.code,e.signal,String(e.stderr).match(/invalid|unsupported|not found|configuration|timeout|unauthorized|error|4\d\d|5\d\d/gi)?.slice(0,8));
    return false;
  }
}
