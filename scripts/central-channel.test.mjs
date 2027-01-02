import {test} from 'node:test';
import assert from 'node:assert/strict';
import { candidate, endpoint, publish } from './central-channel.mjs';
import channel from '../desktop/src/distribution.js';

const url='https://dfixture.cloudfront.net/windows/update-manifest.json';
import { assessManifest } from '../server/src/updates/manifest.ts';
test('0.2.6 supports direct upgrade from 0.2.3 through 0.2.5',()=>{
  const offer=candidate(url,'0.2.6',123,'a'.repeat(64));
  const status=installedVersion=>assessManifest(offer,{installedVersion,platform:'win32-x64',allowHttp:false}).status;
  for(const v of ['0.2.3','0.2.4','0.2.5']) assert.equal(status(v),'available');
  for(const v of ['0.2.2','0.2.6']) assert.notEqual(status(v),'available');
});
const bytes=Buffer.from('metadata');
const doc={version:'0.2.5'};
test('packaged fallback is credential-free and never overrides a custom channel',()=>{
  assert.equal(channel.channelEnvironment({},()=>null).NDG_UPDATE_FEED_URL,
    'https://d239z3v0ovmj0k.cloudfront.net/windows/update-manifest.json');
  assert.equal(channel.channelEnvironment({},()=>url).NDG_UPDATE_FEED_URL,url);
  for (const name of ['NDG_UPDATE_FEED_URL','NDG_UPDATE_FEED_TOKEN'])
    assert.deepEqual(channel.channelEnvironment({[name]:'existing'},()=>url),{});
  for (const bad of [url+'?token=x',url.replace('https','http'),url.replace('.net/','.net.example/'),url+'#x'])
    assert.throws(()=>endpoint(bad));
  assert.throws(()=>candidate(url,'0.2.5',1,'0'.repeat(64)));
});
test('initial publication reads the CDN before the conditional switch',async()=>{
  const log=[];
  await publish(doc,bytes,{current:()=>null,ensureInstaller:()=>log.push('put'),
    switchManifest:etag=>log.push(etag)},()=>log.push('hash'),()=>log.push('live'));
  assert.deepEqual(log,['put','hash',undefined,'live']);
});
test('failed CDN read or downgrade never switches the manifest',async()=>{
  let writes=0;
  const origin={current:()=>null,ensureInstaller:()=>{},switchManifest:()=>writes++};
  await assert.rejects(publish(doc,bytes,origin,()=>{throw Error('truncated')}));
  origin.current=()=>({version:'0.2.7'});
  await assert.rejects(publish(doc,bytes,origin,()=>{},()=>{}));
  assert.equal(writes,0);
});
test('subsequent promotion requires the previous ETag and detects races',async()=>{
  let etag;
  await assert.rejects(publish({version:'0.2.6'},bytes,{
    current:()=>({version:'0.2.5',etag:'previous'}),ensureInstaller:()=>{},
    switchManifest:value=>{etag=value;throw Error('precondition failed');}
  },()=>{},()=>{}),/precondition/);
  assert.equal(etag,'previous');
});
