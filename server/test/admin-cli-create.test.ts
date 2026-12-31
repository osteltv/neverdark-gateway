import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

// A second, independent data directory so the CLI's create path runs against a
// database that really has no administrator (vitest isolates files).
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-admin-cli-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

const run = promisify(execFile);
const serverDir = fileURLToPath(new URL('..', import.meta.url));
const cliPath = fileURLToPath(new URL('../src/scripts/admin.ts', import.meta.url));

describe('operator CLI first-run creation', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';

  beforeAll(async () => {
    const { buildServer } = await import('../src/index.ts');
    app = await buildServer();
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates the administrator from the shell and the UI then asks to sign in', async () => {
    const created = await run(process.execPath, ['--import', 'tsx', cliPath, '--username', 'root', '--password', 'cli-created-passphrase'], {
      cwd: serverDir,
      env: { ...process.env, NDG_DATA_DIR: dataDir },
    });
    expect(created.stdout).toContain('Administrator "root" created');

    const session = await fetch(`${base}/api/auth/session`);
    expect(await session.json()).toEqual({ authenticated: false, setupRequired: false });

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'root', password: 'cli-created-passphrase' }),
    });
    expect(login.status).toBe(200);

    const claim = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'intruder', password: 'another-passphrase' }),
    });
    expect(claim.status).toBe(409);
  });
});
