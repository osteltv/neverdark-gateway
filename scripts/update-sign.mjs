#!/usr/bin/env node
/**
 * Signs an update manifest with the Ed25519 private key.
 *
 *   npm run update:sign -- --manifest release/update-manifest.json --key ~/neverdark-update-signing-key.pem
 *
 * Run through `node --import tsx` (the `update:sign` script does that) so the
 * canonical bytes are produced by the same code that verifies them — a signer
 * that re-serialises a document differently from the verifier is how signed
 * manifests end up unusable.
 *
 * The manifest is read, its `signature` field (if any) is dropped, the remaining
 * document is canonicalised (sorted keys, compact JSON, UTF-8) and signed. The
 * signed document is written back with the base64 signature in `signature`.
 */

import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { canonicalManifestBytes } from '../server/src/updates/manifest.ts';

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : fallback;
}

function fail(message) {
  console.error(`update-sign: ${message}`);
  process.exit(1);
}

const manifestPath = argument('--manifest');
const keyPath = argument('--key');
if (!manifestPath) fail('--manifest <file> is required.');
if (!keyPath) fail('--key <private-key.pem> is required.');

let document;
try {
  document = JSON.parse(readFileSync(resolve(manifestPath), 'utf8'));
} catch (error) {
  fail(`cannot read ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
}
if (!document || typeof document !== 'object' || Array.isArray(document)) fail('the manifest must be a JSON object.');

let privateKey;
try {
  privateKey = createPrivateKey(readFileSync(resolve(keyPath), 'utf8'));
} catch (error) {
  fail(`cannot read the private key: ${error instanceof Error ? error.message : String(error)}`);
}
if (privateKey.asymmetricKeyType !== 'ed25519') fail('the private key is not an Ed25519 key.');

const signature = sign(null, canonicalManifestBytes(document), privateKey).toString('base64');
const output = { ...document, signature };
const target = resolve(argument('--out', manifestPath));
writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(`Signed ${target} (version ${output.version ?? 'unknown'}).`);
