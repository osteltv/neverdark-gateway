import {test} from 'node:test';
import assert from 'node:assert/strict';
import { plan, verify } from './private-channel.mjs';
import { assessManifest } from '../server/src/updates/manifest.ts';

test('bootstrap plan targets 0.2.4 with a direct sibling Windows installer',()=>{
  const offer=plan('https://private.example.invalid/windows/update-manifest.json');
  assert.equal(offer.downloadUrl,'https://private.example.invalid/windows/Neverdark-Gateway-Setup-0.2.5.exe');
  assert.equal(assessManifest(offer,{installedVersion:'0.2.4',platform:'win32-x64',allowHttp:false}).status,'available');
  assert.throws(()=>verify(offer,offer),/signature/);
  assert.throws(()=>verify({...offer,signature:Buffer.alloc(64).toString('base64')},offer),/signature/);
});
test('insecure, temporary and credential-bearing endpoints fail closed',()=>{
  for(const url of ['http://private.invalid','https://localhost','https://user@private.invalid'])
    assert.throws(()=>plan(url+'/update-manifest.json'));
  for(const suffix of ['?token=invalid','#fragment','/other'])
    assert.throws(()=>plan('https://private.invalid/update-manifest.json'+suffix));
});
