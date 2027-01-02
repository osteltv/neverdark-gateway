// Private 0.2.4 bootstrap. No provider SDK, credential file, public fallback or test trust.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, readFile, realpath, writeFile, constants, link, unlink } from 'node:fs/promises';
import { join, relative, isAbsolute, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EMBEDDED_UPDATE_PUBLIC_KEY as trust } from '../server/src/updates/trust.ts';
import { canonicalManifestBytes, verifyManifestSignature, assessManifest, parseManifestDocument,
  publicKeyFingerprint, MAX_MANIFEST_BYTES } from '../server/src/updates/manifest.ts';

const file = 'Neverdark-Gateway-Setup-0.2.5.exe';
const size = 139995492;
const sha256 = '8e5b29e25806b6e8454db0c3a099163cf65a3485b5f924d033f98c4fea3c4597';
const channel = 'update-manifest.json';
const root = resolve(import.meta.dirname, '..');
function requireCheck(ok, reason) {
  if (!ok) throw new ChannelError(reason);
}
class ChannelError extends Error {}

export function plan(endpoint) {
  const url = new URL(endpoint);
  requireCheck(url.protocol === 'https:' && !url.username && !url.password &&
    !url.search && !url.hash && url.pathname.endsWith('/'+channel) &&
    !['localhost','127.0.0.1','[::1]'].includes(url.hostname), 'Expected a stable private HTTPS manifest URL.');
  return { manifestVersion:1, product:'neverdark-gateway', version:'0.2.5', platform:'win32-x64',
    minimumVersion:'0.2.4', downloadUrl:new URL(file, url).href, size, sha256, notes:null, releasedAt:null };
}

export function verify(document, expected) {
  requireCheck(verifyManifestSignature(document, trust).ok, 'Missing or invalid production signature.');
  requireCheck(canonicalManifestBytes(document).equals(canonicalManifestBytes(expected)), 'Signed metadata differs from candidate.');
  requireCheck(assessManifest(document, { installedVersion:'0.2.4', platform:'win32-x64', allowHttp:false }).status === 'available',
    'Offer incompatible with 0.2.4.');
}

async function checkBytes(stream) {
  let count = 0;
  const hash = createHash('sha256');
  for await (const chunk of stream) {
    count += chunk.length;
    requireCheck(count <= size, 'Oversized installer.');
    hash.update(chunk);
  }
  requireCheck(count === size && hash.digest('hex') === sha256, 'Installer size or SHA-256 mismatch.');
}
async function get(url) {
  // No bearer headers, cookies, custom trust or redirects, matching the bootstrap access requirement.
  const res = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(300000),
    headers:{'cache-control':'no-cache','user-agent':'neverdark-gateway-updater'}});
  requireCheck(res.status === 200 && res.body, 'Private HTTPS read failed.');
  return res.body;
}
async function outsideRepo(path) {
  const dir = await realpath(path);
  const rel = relative(await realpath(root),dir);
  requireCheck(isAbsolute(rel) || rel.startsWith('..'+sep), 'Use a private directory outside the checkout.');
  return dir;
}

async function main() {
  const [action, installer, stage] = process.argv.slice(2);
  requireCheck(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'TLS verification required.');
  const shipped = (await readFile(join(root,'packaging/update-public-key.txt'),'utf8')).trim();
  requireCheck(publicKeyFingerprint(trust)==='0a9c24546d6460de' &&
    publicKeyFingerprint(shipped)===publicKeyFingerprint(trust),'Unexpected trust anchor.');
  await checkBytes(createReadStream(installer));
  console.log('PASS pinned 0.2.5 installer and production trust fingerprint');
  if (action === 'inspect') return;
  const endpoint = process.env.NDG_UPDATE_FEED_URL;
  const expected = plan(endpoint);
  const work = await outsideRepo(stage);
  const signed = join(work,channel);
  const save = (path,data) => writeFile(path,data,{flag:'wx',mode:0o600});
  if (action === 'prepare') {
    await save(join(work,'unsigned.json'),JSON.stringify(expected,null,2));
    await save(join(work,'canonical.bin'),canonicalManifestBytes(expected));
    console.log('Prepared unsigned input only.');
    return;
  }
  if (action === 'attach') {
    const signature = await readFile(join(work,'signature.bin'));
    const doc = {...expected,signature:signature.toString('base64')};
    verify(doc,expected);
    await save(signed,JSON.stringify(doc,null,2));
    return;
  }
  const bytes = await readFile(signed);
  requireCheck(bytes.length <= MAX_MANIFEST_BYTES, 'Oversized manifest.');
  verify(parseManifestDocument(bytes.toString('utf8')),expected);
  console.log('PASS production signature, exact metadata and 0.2.4 compatibility');
  if (action === 'verify') return;
  requireCheck(['publish','check'].includes(action),'Unknown action.');
  let dest;
  if (action === 'publish') {
    requireCheck(process.env.NDG_PRIVATE_ORIGIN_CONFIRMED === 'yes','Private read restrictions must be confirmed first.');
    dest = await outsideRepo(process.env.NDG_PRIVATE_ORIGIN_DIR);
    const outside = relative(dest,work);
    requireCheck(isAbsolute(outside) || outside.startsWith('..'+sep),'Keep signing files outside the origin.');
    const source = relative(dest,await realpath(installer));
    requireCheck(isAbsolute(source) || source.startsWith('..'+sep),'Keep installer source outside the origin.');
    const out = join(dest,file);
    const incoming = join(dest,'.installer-'+randomUUID());
    await copyFile(installer,incoming,constants.COPYFILE_EXCL);
    try {
      await checkBytes(createReadStream(incoming));
      try { await link(incoming,out); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    } finally { await unlink(incoming); }
    await checkBytes(createReadStream(out));
  }
  await checkBytes(await get(expected.downloadUrl));
  console.log('PASS HTTPS installer readback');
  if (dest) {
    const temp = join(dest,'.manifest-'+randomUUID());
    await writeFile(temp,bytes,{flag:'wx',mode:0o644});
    try { await link(temp,join(dest,channel)); }
    finally { await unlink(temp); }
    console.log('Manifest switched. Checking served bytes.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of await get(endpoint)) {
    length += chunk.length;
    requireCheck(length <= MAX_MANIFEST_BYTES,'Oversized served manifest.');
    chunks.push(chunk);
  }
  const served = Buffer.concat(chunks);
  verify(parseManifestDocument(served.toString('utf8')),expected);
  requireCheck(served.equals(bytes),'Served manifest changed.');
  console.log('PASS HTTPS manifest readback');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error=>{
    console.error(error instanceof ChannelError ? error.message : 'Channel operation failed. Check private configuration, files, access and TLS.');
    process.exitCode=1;
  });
}
