import { existsSync, readFileSync } from 'node:fs';
import { validateConfig } from './config/schema.ts';
import { type Runtime, wiringState } from './agents/wire.ts';
import type { Gateway } from './gateway.ts';
import { discoverModels } from './providers/upstream.ts';
import { redactSecrets } from './security/redact.ts';

export type Check = { name: string; status: 'ok' | 'warning' | 'error'; detail: string };

/** Each check performs a real inspection; nothing is assumed healthy. */
export async function diagnose(gw: Gateway, runtime: Runtime): Promise<Check[]> {
  const out: Check[] = [];
  const add = (name: string, status: Check['status'], detail: string) => out.push({ name, status, detail: redactSecrets(detail) });

  let errors: string[];
  try {
    errors = validateConfig(JSON.parse(readFileSync(gw.config.file, 'utf8')));
  } catch (e) {
    errors = [(e as Error).message];
  }
  add('Configuration', errors.length ? 'error' : 'ok', errors.join('; ') || gw.config.file);
  add('Node runtime', 'ok', process.version);
  add(
    'Secret storage',
    gw.vault.protection === 'dpapi' ? 'ok' : 'warning',
    gw.vault.protection === 'dpapi' ? 'Master key protected by Windows DPAPI' : `Master key from ${gw.vault.protection}, without OS-level protection`,
  );
  const host = gw.boundHost || gw.config.get().server.host;
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
  add('Network exposure', loopback ? 'ok' : 'warning', loopback ? 'Listening on this computer only' : `Listening on ${host}: other machines can reach the gateway`);

  const providers = Object.entries(gw.config.get().providers).filter(([, p]) => p.enabled !== false);
  if (!providers.length) add('Providers', 'warning', 'No provider configured yet');
  await Promise.all(
    providers.map(async ([id, p]) => {
      try {
        const models = await discoverModels(p, gw.vault);
        add(`Provider ${id}`, 'ok', `Answered with ${models.length} model(s)`);
      } catch (e: any) {
        add(`Provider ${id}`, 'error', e.cause?.message ? `${e.message}: ${e.cause.message}` : e.message);
      }
    }),
  );
  for (const [id, record] of Object.entries(wiringState(gw))) {
    const missing = record.files.filter((f) => !existsSync(f) || !readFileSync(f, 'utf8').includes('neverdark'));
    const stale = record.command !== `${runtime.command} ${runtime.cliPath}`;
    add(`Agent ${id}`, missing.length ? 'error' : stale ? 'warning' : 'ok',
      missing.length ? `Connection missing from ${missing.join(', ')}; connect again` : stale ? 'Connected from a different installation path' : 'Config entries present');
  }
  return out;
}
