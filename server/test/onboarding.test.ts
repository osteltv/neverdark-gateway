import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// A clean data directory is the whole point of this file: a brand-new install
// with nothing configured but the administrator account.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-onboarding-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

interface Jar {
  cookie: string;
  csrf: string;
}

async function call(base: string, path: string, options: { method?: string; body?: unknown; jar?: Jar } = {}) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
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

interface OnboardingState {
  steps: { id: string; done: boolean; count: number }[];
  completed: number;
  total: number;
  dismissed: boolean;
  username: string | null;
  wizard: {
    step: string;
    skipped: string[];
    completedAt: number | null;
    dismissedAt: number | null;
    configured: boolean;
    autoLaunch: boolean;
    resumable: boolean;
  };
}

/** The five configuration screens of the guided setup; the rest are not optional. */
const OPTIONAL_STEPS = ['provider', 'models', 'route', 'client', 'request'];

describe('optional, non-blocking onboarding', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let jar: Jar;

  async function onboarding(): Promise<OnboardingState> {
    const res = await call(base, '/api/system/onboarding', { jar });
    expect(res.status).toBe(200);
    return res.json as OnboardingState;
  }

  beforeAll(async () => {
    const { buildServer } = await import('../src/index.ts');
    app = await buildServer();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as AddressInfo;
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('asks for the administrator account before anything else, with no seeded account', async () => {
    const session = await call(base, '/api/auth/session');
    expect(session.status).toBe(200);
    expect(session.json.authenticated).toBe(false);
    expect(session.json.setupRequired).toBe(true);

    const setup = await call(base, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase' },
    });
    expect(setup.status).toBe(200);
    jar = { cookie: setup.setCookie.map((entry) => entry.split(';')[0]).join('; '), csrf: setup.json.csrfToken };

    // A second claim is refused: there is exactly one administrator.
    const second = await call(base, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'intruder', password: 'another-passphrase' },
    });
    expect(second.status).toBe(409);
  });

  it('opens the guided setup once on a fresh install', async () => {
    const state = await onboarding();
    expect(state.wizard.autoLaunch).toBe(true);
    expect(state.wizard.resumable).toBe(true);
    expect(state.wizard.completedAt).toBeNull();
    expect(state.wizard.dismissedAt).toBeNull();
    expect(state.username).toBe('admin');
  });

  it('describes exactly the steps the dashboard checklist tracks', async () => {
    const state = await onboarding();
    // The six evidence-backed items, in the order the checklist shows them.
    expect(state.steps.map((step) => step.id)).toEqual(['administrator', 'provider', 'models', 'route', 'client', 'request']);
    expect(state.total).toBe(6);
    // Only the administrator account exists; nothing else has been configured.
    expect(state.steps.filter((step) => step.done).map((step) => step.id)).toEqual(['administrator']);
    expect(state.completed).toBe(1);
    // The optional configuration screens are the other five.
    expect(state.steps.map((step) => step.id).filter((id) => OPTIONAL_STEPS.includes(id))).toEqual(OPTIONAL_STEPS);
  });

  it('lets the operator skip every optional step and finish without configuring anything', async () => {
    const before = await onboarding();
    expect(before.steps.find((step) => step.id === 'provider')?.done).toBe(false);

    const finished = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: {
        onboardingWizard: {
          step: 'complete',
          skipped: OPTIONAL_STEPS,
          completedAt: Date.now(),
          dismissedAt: null,
        },
      },
    });
    expect(finished.status).toBe(200);
    expect(finished.json.settings.onboardingWizard.completedAt).toBeGreaterThan(0);
    expect(finished.json.settings.onboardingWizard.skipped).toEqual(OPTIONAL_STEPS);

    // Finishing onboarding is not the same as configuring the gateway.
    const state = await onboarding();
    expect(state.wizard.completedAt).not.toBeNull();
    expect(state.wizard.configured).toBe(false);
    expect(state.completed).toBe(1);
    expect(state.steps.find((step) => step.id === 'provider')?.done).toBe(false);
    expect(state.steps.find((step) => step.id === 'client')?.done).toBe(false);

    // Nothing was created on the operator's behalf: no provider, no key, no route.
    const providers = await call(base, '/api/providers', { jar });
    expect(providers.json.providers).toHaveLength(0);
    const keys = await call(base, '/api/keys', { jar });
    expect(keys.json.keys).toHaveLength(0);
    const routes = await call(base, '/api/routes', { jar });
    expect(routes.json.routes).toHaveLength(0);
    const requests = await call(base, '/api/requests', { jar });
    expect(requests.json.requests).toHaveLength(0);
  });

  it('never opens the guided setup again after it was finished', async () => {
    const state = await onboarding();
    expect(state.wizard.autoLaunch).toBe(false);
    expect(state.wizard.resumable).toBe(false);
  });

  it('keeps the dashboard checklist available after onboarding is finished', async () => {
    const state = await onboarding();
    expect(state.dismissed).toBe(false);
    expect(state.total).toBe(6);
    // The unfinished items are still listed for the dashboard to show.
    expect(state.steps.filter((step) => !step.done)).toHaveLength(5);
  });

  it('stops reopening after the operator leaves setup, and offers a way back in', async () => {
    const left = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'route', skipped: ['provider', 'models'], completedAt: null, dismissedAt: Date.now() } },
    });
    expect(left.status).toBe(200);

    const state = await onboarding();
    expect(state.wizard.completedAt).toBeNull();
    expect(state.wizard.dismissedAt).not.toBeNull();
    expect(state.wizard.autoLaunch).toBe(false);
    expect(state.wizard.resumable).toBe(true);
    expect(state.wizard.step).toBe('route');
    // The operator's own progress is kept, so resuming returns to that screen.
    expect(state.wizard.skipped).toEqual(['provider', 'models']);
  });

  it('refuses progress that would mark a required step as skippable', async () => {
    const rejected = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'provider', skipped: ['administrator'], completedAt: null, dismissedAt: null } },
    });
    expect(rejected.status).toBe(400);

    const unknownStep = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'not-a-screen', skipped: [], completedAt: null, dismissedAt: null } },
    });
    expect(unknownStep.status).toBe(400);
  });

  it('leaves a gateway that already serves traffic alone', async () => {
    // An installation that is already wired must not be pulled back into setup,
    // even with no saved wizard progress — this is what an upgrade looks like.
    const { db } = await import('../src/db.ts');
    db.prepare('DELETE FROM settings WHERE key = ?').run('onboardingWizard');
    db.prepare('DELETE FROM settings WHERE key = ?').run('onboardingDismissed');
    const inserted = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'mock', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1' },
    });
    expect(inserted.status).toBe(201);
    db.prepare(
      "INSERT INTO routes (id, alias, strategy, targets, enabled, description, created_at, updated_at) VALUES ('route_1','fast','priority',?,1,NULL,?,?)",
    ).run(JSON.stringify([{ providerId: inserted.json.provider.id, model: 'alpha' }]), Date.now(), Date.now());
    const key = await call(base, '/api/clients/curl/provision', { method: 'POST', jar, body: {} });
    expect(key.status).toBe(201);
    db.prepare(
      "INSERT INTO requests (id, ts, endpoint, status, http_status) VALUES ('req_seed', ?, '/v1/chat/completions', 'success', 200)",
    ).run(Date.now());

    const state = await onboarding();
    expect(state.wizard.configured).toBe(true);
    expect(state.wizard.autoLaunch).toBe(false);
  });
});
