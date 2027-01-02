// Run only in the release environment. AWS CLI uses the operator's scoped SSO profile.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, realpath, mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { join, relative, isAbsolute, sep, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { canonicalManifestBytes, verifyManifestSignature, publicKeyFingerprint, assessManifest,
  parseManifestDocument, MAX_MANIFEST_BYTES } from '../server/src/updates/manifest.ts';
import { EMBEDDED_UPDATE_PUBLIC_KEY as trust } from '../server/src/updates/trust.ts';
import { isNewerVersion } from '../server/src/updates/version.ts';
import channel from '../desktop/src/distribution.js';
import { plan } from './private-channel.mjs';

function check(ok) { if (!ok) throw Error('Channel check failed'); }
export const endpoint = channel.distribution;
export function candidate(feed, version, size, sha256) {
  endpoint(feed);
  check(/^\d+\.\d+\.\d+$/.test(version) && isNewerVersion(version,'0.2.4'));
  const base = plan(feed);
  if (version==='0.2.5') check(base.size===size && base.sha256===sha256);
  check(Number.isSafeInteger(size) && size>0 && /^[a-f0-9]{64}$/.test(sha256));
  const minimumVersion = version==='0.2.6' ? '0.2.3' : base.minimumVersion;
  return {...base,minimumVersion,version,size,sha256,downloadUrl:new URL('Neverdark-Gateway-Setup-'+version+'.exe',feed).href};
}
function trusted(doc, feed) {
  check(verifyManifestSignature(doc,trust).ok);
  check(assessManifest(doc,{platform:'win32-x64',installedVersion:'0.2.4',allowHttp:false}).status==='available');
  check(doc.downloadUrl===candidate(feed,doc.version,doc.size,doc.sha256).downloadUrl);
}
async function digest(stream, limit=2**32) {
  let size=0;
  const hash=createHash('sha256');
  for await (const chunk of stream) {
    size+=chunk.length;
    check(size<=limit);
    hash.update(chunk);
  }
  return {size,sha256:hash.digest('hex')};
}
async function get(url) {
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(600000),headers:{'accept-encoding':'identity'}});
  check(res.status===200 && res.body);
  return res.body;
}
async function verifyInstaller(doc) {
  const actual=await digest(await get(doc.downloadUrl),doc.size);
  check(actual.size===doc.size && actual.sha256===doc.sha256);
}
async function verifyLive(feed, bytes) {
  const parts=[];
  let length=0;
  for await (const chunk of await get(feed)) {
    length+=chunk.length;
    check(length<=MAX_MANIFEST_BYTES);
    parts.push(chunk);
  }
  check(Buffer.concat(parts).equals(bytes));
}

export async function publish(doc, bytes, origin, readInstaller=verifyInstaller, readManifest=verifyLive) {
  const current=await origin.current();
  if (current) check(current.version===doc.version ? current.bytes.equals(bytes) :
    isNewerVersion(doc.version,current.version));
  else check(doc.version==='0.2.5');
  await origin.ensureInstaller();
  await readInstaller(doc);
  if (current?.version!==doc.version) await origin.switchManifest(current?.etag);
  await readManifest(origin.feed,bytes);
}
function aws(...args) {
  const result=execFileSync('aws',[...args,'--output','json','--no-cli-pager'],{
    windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8',
    env:{...process.env,AWS_IGNORE_CONFIGURED_ENDPOINT_URLS:'true'}
  });
  return result.trim()?JSON.parse(result):{};
}
function originFor(feed,doc,installer,stage,bytes) {
  const stack=process.env.NDG_STACK_ID;
  check(/^arn:aws:cloudformation:[a-z0-9-]+:\d{12}:stack\/[\w-]+\/[a-f0-9-]+$/.test(stack));
  const [s]=aws('cloudformation','describe-stacks','--stack-name',stack).Stacks;
  check(s.StackId===stack && ['CREATE_COMPLETE','UPDATE_COMPLETE'].includes(s.StackStatus));
  const outputs=Object.fromEntries(s.Outputs.map(o=>[o.OutputKey,o.OutputValue]));
  check(feed===outputs.Feed && outputs.Bucket);
  const file=new URL(doc.downloadUrl).pathname.slice(1);
  const manifest='windows/update-manifest.json';
  const s3=(op,key,...args)=>aws('s3api',op,'--bucket',outputs.Bucket,'--expected-bucket-owner',stack.split(':')[4],'--key',key,...args);
  function put(key,path,hash,condition,type,cache) {
    s3('put-object',key,'--body',path,'--checksum-sha256',Buffer.from(hash,'hex').toString('base64'),
      '--content-type',type,'--cache-control',cache,...condition);
  }
  return {
    feed,
    async current() {
      if (process.argv[2]==='bootstrap') return null; // Conditional creation only.
      const temp=await mkdtemp(join(tmpdir(),'ndg-channel-'));
      const path=join(temp,'previous.json');
      try {
        const {ETag}=s3('get-object',manifest,path);
        const previous=await readFile(path);
        check(ETag && previous.length<=MAX_MANIFEST_BYTES);
        const old=parseManifestDocument(previous.toString('utf8'));
        trusted(old,feed);
        return {version:old.version,bytes:previous,etag:ETag};
      } finally {
        await unlink(path).catch(()=>{});
        await rmdir(temp);
      }
    },
    async ensureInstaller() {
      try {
        put(file,installer,doc.sha256,['--if-none-match','*'],'application/octet-stream','public,max-age=31536000,immutable');
      } catch {
        // A retry is safe only if the immutable object already matches.
        const head=s3('head-object',file,'--checksum-mode','ENABLED');
        check(head.ContentLength===doc.size && head.ChecksumSHA256===Buffer.from(doc.sha256,'hex').toString('base64'));
      }
    },
    async switchManifest(etag) {
      put(manifest,join(stage,'update-manifest.json'),createHash('sha256').update(bytes).digest('hex'),
        etag?['--if-match',etag]:['--if-none-match','*'],'application/json','no-store,max-age=0');
    }
  };
}

async function main() {
  const [action,version,source,dir]=process.argv.slice(2);
  const feed=endpoint(process.env.NDG_DISTRIBUTION_URL);
  check(process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0');
  if (action==='enroll') {
    // Generate outside the checkout for delivery via a trusted administrator.
    const output = await realpath(version);
    const loc = relative(await realpath(resolve(import.meta.dirname,'..')),output);
    check(isAbsolute(loc)||loc.startsWith('..'+sep));
    return writeFile(join(output,'Enable-Neverdark-Updates.ps1'),[
      "$ErrorActionPreference = 'Stop'",
      "$url = '"+feed+"'",
      "foreach ($scope in 'User','Machine','Process') {",
      "  $current = [Environment]::GetEnvironmentVariable('NDG_UPDATE_FEED_URL',$scope)",
      "  if (($current -and $current -cne $url) -or [Environment]::GetEnvironmentVariable('NDG_UPDATE_FEED_TOKEN',$scope)) { throw 'Existing managed channel. No changes made.' }",
      "}",
      "[Environment]::SetEnvironmentVariable('NDG_UPDATE_FEED_URL',$url,'User')",
      "Write-Output 'Sign out of Windows and back in, then open Gateway and check for updates.'"
    ].join('\r\n'),{flag:'wx'});
  }
  check(publicKeyFingerprint(trust)==='0a9c24546d6460de');
  const stage=await realpath(dir);
  const rel=relative(await realpath(resolve(import.meta.dirname,'..')),stage);
  check(isAbsolute(rel)||rel.startsWith('..'+sep));
  const installer=await realpath(source);
  check(installer.endsWith(sep+'Neverdark-Gateway-Setup-'+version+'.exe'));
  const {size,sha256}=await digest(createReadStream(installer));
  const doc=candidate(feed,version,size,sha256);
  const save=(name,data)=>writeFile(join(stage,name),data,{flag:'wx',mode:0o600});
  if (action==='prepare') {
    await save('unsigned.json',JSON.stringify(doc,null,2));
    await save('canonical.bin',canonicalManifestBytes(doc));
    return;
  }
  if (action==='attach') {
    const signature=await readFile(join(stage,'signature.bin'));
    const signed={...doc,signature:signature.toString('base64')};
    trusted(signed,feed);
    return save('update-manifest.json',JSON.stringify(signed,null,2));
  }
  const bytes=await readFile(join(stage,'update-manifest.json'));
  check(bytes.length<=MAX_MANIFEST_BYTES);
  const signed=parseManifestDocument(bytes.toString('utf8'));
  trusted(signed,feed);
  check(canonicalManifestBytes(signed).equals(canonicalManifestBytes(doc)));
  if (action==='verify') return;
  if (action==='check') {
    await verifyInstaller(doc);
    return verifyLive(feed,bytes);
  }
  check(['bootstrap','publish'].includes(action) && process.env.NDG_APPROVED_SHA256===sha256);
  await publish(doc,bytes,originFor(feed,doc,installer,stage,bytes));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  main().then(()=>console.log('Channel step passed.')).catch(()=>{
    console.error('Channel step failed. Check inputs, production signature, stack, access and CDN readback. Verify live state before retrying.');
    process.exitCode=1;
  });
}
