import { useEffect, useRef, useState } from 'react';
import { Button, CopyButton, Select } from '../components/ui.tsx';
import { agentCollection } from '../lib/agentCollection.ts';
import { patch } from '../lib/api.ts';
import { formatUsd } from '../lib/format.ts';
import { requestCount, t } from '../i18n/index.ts';
import type { GatewayClient } from '../lib/types.ts';

const collectionFormat='Postman v2.1';
const configurationKey='NEVERDARK_API_KEY';

type Target = {id:string;source:'route'|'provider';priced:boolean};
type Check = {client:string;credentialVerified:boolean;models:Target[];remainingUsd:number|null;
  budgetUsd:number|'unlimited';requestsPerMinute:number;model:string|null};

export function AgentSetup({client,onChanged}:{client:GatewayClient;onChanged:()=>Promise<void>}) {
  const password=useRef<HTMLInputElement>(null);
  const active=useRef<AbortController|null>(null);
  const [status,setStatus]=useState(0);
  const [check,setCheck]=useState<Check>();
  const [model,setModel]=useState(client.agentTarget??'');
  const [saving,setSaving]=useState(false);
  const [failed,setFailed]=useState(false);
  async function save(value:string|null) {
    setSaving(true);
    setFailed(false);
    try {
      await patch('/api/clients/'+encodeURIComponent(client.id)+'/agent-target',{model:value});
      setModel(value??'');
      await onChanged();
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }
  const [stamp,setStamp]=useState('');
  const local=['127.0.0.1','localhost','[::1]'].includes(location.hostname) &&
    ['http:','https:'].includes(location.protocol);
  const base=location.origin+'/v1/gateway/agent';
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if (!check) return;
    const timer=setTimeout(()=>{setCheck(undefined);setStatus(0);},60000);
    return ()=>clearTimeout(timer);
  },[check]);
  async function verify() {
    const key=password.current!.value.trim();
    password.current!.value='';
    if (!local || active.current) return;
    if (!key) { setCheck(undefined); setStatus(401); return; }
    const controller=new AbortController();
    active.current=controller;
    setStatus(-1);
    setCheck(undefined);
    try {
      const response=await fetch(base+'/verify',{method:'POST',credentials:'omit',redirect:'error',
        cache:'no-store',mode:'same-origin',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]),
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({client:client.id,model:model||undefined})});
      if (!response.ok) {
        if (response.status===404) setModel('');
        setStatus(response.status);
        return;
      }
      const result:Check=await response.json();
      if (result.client!==client.id || result.credentialVerified!==true || !Array.isArray(result.models)) throw Error();
      setStamp(new Date().toISOString());
      setCheck(result);
      setStatus(200);
    } catch { setStatus(503); }
    finally { active.current=null; }
  }
  if (!local) return <p>{t('Check the key and base URL.')}</p>;
  const target=check?.models.find(item=>item.id===model);
  const configured=target?.id ?? (!check && model===client.agentTarget ? model : undefined);
  const collection=agentCollection(location.origin,client.id,configured);
  const configuration=JSON.stringify({client:client.id,discovery:base,verify:base+'/verify',
    endpoint:base+'/chat/completions',headers:{Authorization:'Bearer <'+configurationKey+'>','Content-Type':'application/json'},
    ...(configured?{body:{model:configured,stream:true,messages:[{role:'user',content:'<TEXT>'}]}}:{})},null,2);
  return <details className="min-w-0 space-y-3 rounded-lg border border-line p-3 text-xs text-slate-300"
    onToggle={event=>{if (!event.currentTarget.open && password.current) password.current.value='';}}>
    <summary className="cursor-pointer">{t('AI client')} · {t('Configuration')} · {t('Test connection')}</summary>
    {client.agentTarget && <div className="flex flex-wrap items-center gap-2">
      {t('Configuration')} · {t('Saved')} · <bdi className="break-all">{client.agentTarget}</bdi>
      <Button size="sm" variant="ghost" disabled={saving} onClick={()=>void save(null)}>{t('Clear')}</Button>
    </div>}
    {failed && <p role="alert">{t('Save failed')} · {t('Refresh')}</p>}
    <p>{t('Test only the client key locally. No provider request is sent.')}</p>
    <label className="block">{t('Client')} · <bdi>{client.id}</bdi> · {t('API key')}
      <input type="password" dir="ltr" ref={password} autoComplete="off" spellCheck={false}
        className="mt-1 block w-full rounded-lg border border-line bg-sunken p-2" />
    </label>
    <Button size="sm" loading={status===-1} onClick={()=>void verify()}>{t('Test connection')}</Button>
    <div role="status" className="break-words">
      {check ? <>{t('API key')} · {t('Verified')} · <bdi>{stamp}</bdi>
        <p>{t('Budget')} · {check.remainingUsd===0?t('Budget reached'):check.budgetUsd==='unlimited'?t('Unlimited'):
          <bdi>{formatUsd(check.remainingUsd!)}</bdi>}</p>
        <p>{t('Usage and limits')} · <bdi>{requestCount(check.requestsPerMinute)}</bdi> · {t('All endpoints share one limit per key. Resets every minute.')}</p>
      </> : status===401||status===403 ? t('Check the key and base URL.') :
        status===429 ? t('Usage and limits')+' · 429 · '+t('Retry') :
        status===404 ? t('Routes are unavailable')+' · '+t('Refresh') :
        status>=400 ? t('Cannot reach the gateway API') : t('Not verified')}
    </div>
    {check && (check.models.length ? <label className="block">{t('Model')} / {t('Alias')}
      <Select dir="ltr" value={model} onChange={event=>setModel(event.target.value)}>
        <option value="">—</option>
        {check.models.map(item=><option key={item.id} value={item.id}>
          {item.source==='route'?t('Route aliases'):t('Provider models')} · {item.id}
        </option>)}
      </Select>
    </label> : <p>{t('No models available yet')} · {t('Providers')} / {t('Routes')}</p>)}
    {target && target.id!==client.agentTarget &&
      <Button size="sm" loading={saving} onClick={()=>void save(target.id)}>{t('Save')} · {t('Configuration')}</Button>}
    {target && !target.priced && <p>{t('Price unknown')} · {t('Limited keys require known prices and enough credit for the full context of every fallback target.')}</p>}
    <p>{t('API key')} → <bdi dir="ltr">{configurationKey}</bdi> · {t('Client')} → <bdi>{client.id}</bdi></p>
    <div className="flex flex-wrap items-center gap-2">{t('Configuration')} · {t('API key')} ✕
      <CopyButton value={configuration} />
      <a className="text-ember-400 underline" download="neverdark.postman_collection.json"
        href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(collection,null,2))}>
        {t('Download')} · <bdi>{collectionFormat}</bdi>
      </a>
    </div>
    <pre className="max-w-full overflow-auto bg-sunken p-2" dir="ltr">{configuration}</pre>
  </details>;
}
