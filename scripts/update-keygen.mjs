#!/usr/bin/env node
/**
 * Creates the Ed25519 key pair that signs update manifests.
 *
 *   npm run update:keygen -- --out /path/outside/the/repo/neverdark-update-signing-key.pem
 *
 * The private key is written once, with owner-only permissions, to a path the
 * operator chooses — and the script refuses to write it inside this repository,
 * because a committed signing key can never be un-leaked. Keep it offline (a
 * password manager entry or an encrypted volume), never copy it onto a machine
 * that builds or runs the application, and never send it to anyone.
 *
 * The public key is printed in both forms the application accepts: base64 of the
 * raw 32 bytes (one line, for `EMBEDDED_UPDATE_PUBLIC_KEY` or
 * `packaging/update-public-key.txt`) and PEM.
 */

import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : fallback;
}

function fail(message) {
  console.error(`update-keygen: ${message}`);
  process.exit(1);
}

function insideRepository(target) {
  const relativePath = relative(repoRoot, target);
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath));
}

const output = resolve(argument('--out', resolve(process.env.HOME ?? process.cwd(), 'neverdark-update-signing-key.pem')));

if (insideRepository(output)) {
  fail(
    'refusing to write the private signing key inside the repository. Choose a path outside it, e.g. ' +
      '--out "$HOME/neverdark-update-signing-key.pem".',
  );
}
if (existsSync(output)) {
  fail(`${output} already exists. Move it away first — an existing signing key is never overwritten.`);
}

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
writeFileSync(output, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });

const spki = publicKey.export({ format: 'der', type: 'spki' });
const raw = spki.subarray(spki.length - 32);
const fingerprint = createHash('sha256').update(spki).digest('hex').slice(0, 16);

console.log(`Private signing key written to ${output} (owner-only permissions).`);
console.log('');
console.log('Keep it offline. Never commit it, never put it in the installer, never paste it into a ticket.');
console.log('');
console.log('Public verification key — base64 of the raw 32 bytes (one line):');
console.log('');
console.log(`  ${raw.toString('base64')}`);
console.log('');
console.log('Public verification key — PEM:');
console.log('');
console.log(
  publicKey
    .export({ format: 'pem', type: 'spki' })
    .toString()
    .trim()
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n'),
);
console.log('');
console.log(`Key fingerprint (SHA-256 of the SPKI, first 16 hex): ${fingerprint}`);
console.log('');
console.log('Where the public key goes (either is enough):');
console.log('  • server/src/updates/trust.ts — set EMBEDDED_UPDATE_PUBLIC_KEY to the base64 line above.');
console.log('  • packaging/update-public-key.txt — the packaging scripts ship it with the application.');
console.log('');
console.log('Until one of those is in place, the application reports that it cannot verify updates.');
