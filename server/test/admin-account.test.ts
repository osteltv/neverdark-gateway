import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

// A throwaway data directory, set before any module reads config, so this file
// starts with no administrator at all — the state a fresh install is in.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-admin-test-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

const run = promisify(execFile);
const serverDir = fileURLToPath(new URL('..', import.meta.url));
const cliPath = fileURLToPath(new URL('../src/scripts/admin.ts', import.meta.url));

interface Jar {
  cookie: string;
  csrf: string;
}

async function call(base: string, path: string, options: { method?: string; body?: unknown; jar?: Jar } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.jar) {
    headers.cookie = options.jar.cookie;
    if ((options.method ?? 'GET') !== 'GET') headers['x-csrf-token'] = options.jar.csrf;
  }
  const res = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, text, setCookie };
}

function cookieJar(setCookie: string[], csrf: string): Jar {
  return { cookie: setCookie.map((entry) => entry.split(';')[0]).join('; '), csrf };
}

function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return run(process.execPath, ['--import', 'tsx', cliPath, ...args], {
    cwd: serverDir,
    env: { ...process.env, NDG_DATA_DIR: dataDir },
  }).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    (error: { code?: number; stdout?: string; stderr?: string }) => ({
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    }),
  );
}

describe('administrator account lifecycle', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let jar: Jar;

  beforeAll(async () => {
    const { buildServer } = await import('../src/index.ts');
    app = await buildServer();
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports that first-run setup is required before any administrator exists', async () => {
    const res = await call(base, '/api/auth/session');
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ authenticated: false, setupRequired: true });
  });

  it('rejects a password below the shared policy', async () => {
    const res = await call(base, '/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'short' } });
    expect(res.status).toBe(400);
    expect(res.json.error.message).toBe('Password must be at least 10 characters.');
  });

  it('creates the administrator from the setup form and signs in', async () => {
    const setup = await call(base, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'first-passphrase' },
    });
    expect(setup.status).toBe(200);
    jar = cookieJar(setup.setCookie, setup.json.csrfToken);

    const session = await call(base, '/api/auth/session', { jar });
    expect(session.json).toEqual({ authenticated: true, setupRequired: false, username: 'admin' });
  });

  it('refuses a second setup once the account exists', async () => {
    const res = await call(base, '/api/auth/setup', { method: 'POST', body: { username: 'other', password: 'another-passphrase' } });
    expect(res.status).toBe(409);
  });

  it('rejects a wrong password', async () => {
    const res = await call(base, '/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'wrong-passphrase' } });
    expect(res.status).toBe(401);
  });

  it('recovers a lost password with the operator CLI and invalidates old sessions', async () => {
    const cli = await runCli(['--username', 'admin', '--password', 'recovered-passphrase']);
    expect(cli.code).toBe(0);
    expect(cli.stdout).toContain('Password for "admin" updated');

    // The session issued at setup was deleted by the reset.
    const session = await call(base, '/api/auth/session', { jar });
    expect(session.json.authenticated).toBe(false);

    const oldPassword = await call(base, '/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'first-passphrase' } });
    expect(oldPassword.status).toBe(401);

    const login = await call(base, '/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'recovered-passphrase' } });
    expect(login.status).toBe(200);
    jar = cookieJar(login.setCookie, login.json.csrfToken);
    const signedIn = await call(base, '/api/auth/session', { jar });
    expect(signedIn.json.authenticated).toBe(true);
  });

  it('refuses a weak password from the CLI without touching the account', async () => {
    const weak = await runCli(['--username', 'root', '--password', 'tooshort']);
    expect(weak.code).toBe(1);
    expect(weak.stderr).toContain('Password must be at least 10 characters.');

    const login = await call(base, '/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'recovered-passphrase' } });
    expect(login.status).toBe(200);
  });
});
