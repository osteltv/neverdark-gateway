import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { db, getSetting, setSetting } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { listProviders, listModels } from '../providers/index.ts';
import { listCircuits } from '../routing.ts';

const STARTED_AT = Date.now();

export function gatewayBaseUrl(): string {
  return getSetting('publicBaseUrl') ?? `http://localhost:${config.port}`;
}

export async function registerSystemRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/system/info', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const providers = listProviders();
    const models = listModels();
    const keys = db.prepare('SELECT COUNT(*) AS count FROM api_keys').get() as { count: number };
    const routes = db.prepare('SELECT COUNT(*) AS count FROM routes').get() as { count: number };
    const requests = db.prepare('SELECT COUNT(*) AS count FROM requests').get() as { count: number };
    return reply.send({
      version: config.version,
      uptimeMs: Date.now() - STARTED_AT,
      baseUrl: gatewayBaseUrl(),
      counts: {
        providers: providers.length,
        models: models.length,
        routes: routes.count,
        keys: keys.count,
        requests: requests.count,
      },
      endpoints: {
        openai: '/v1/chat/completions',
        models: '/v1/models',
        anthropic: '/v1/messages',
      },
      circuits: listCircuits(),
    });
  });

  app.patch('/api/system/settings', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as { baseUrl?: string };
    if (typeof body.baseUrl === 'string') {
      const value = body.baseUrl.trim().replace(/\/+$/, '');
      if (!/^https?:\/\/.+/.test(value)) {
        return reply.code(400).send({ error: { message: 'Base URL must start with http:// or https://' } });
      }
      setSetting('publicBaseUrl', value);
    }
    return reply.send({ ok: true, baseUrl: gatewayBaseUrl() });
  });

  app.get('/api/system/health', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const providers = listProviders().map((provider) => ({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      enabled: Boolean(provider.enabled),
      models: listModels(provider.id).length,
    }));
    return reply.send({
      ok: true,
      uptimeMs: Date.now() - STARTED_AT,
      database: config.dbPath.replace(/^.*\//, ''),
      providers,
      circuits: listCircuits(),
    });
  });
}
