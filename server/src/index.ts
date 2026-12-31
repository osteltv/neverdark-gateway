import Fastify, { type FastifyError } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { config } from './env.ts';
import './db.ts';
import { registerAuthRoutes } from './admin/auth.ts';
import { registerProviderRoutes } from './admin/providers.ts';
import { registerObservabilityRoutes } from './admin/observability.ts';
import { registerMcpRoutes } from './admin/mcp.ts';
import { registerSystemRoutes } from './admin/system.ts';
import { registerPlaygroundRoutes } from './admin/playground.ts';
import { registerClientRoutes } from './admin/clients.ts';
import { registerCapabilitiesRoute } from './gateway/capabilities.ts';
import { registerOpenAiRoutes } from './gateway/openai.ts';
import { registerAnthropicRoutes } from './gateway/anthropic.ts';
import { pruneRequests, startRetentionSweep } from './retention.ts';

function originAllowed(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return true;
    const suffix = process.env.BASE44_PUBLIC_HOST_SUFFIX;
    if (suffix && url.hostname.endsWith(suffix)) return true;
    const domain = process.env.BASE44_SANDBOX_HOST_DOMAIN;
    if (domain && url.hostname.endsWith(domain)) return true;
    return origin === config.adminOrigin;
  } catch {
    return false;
  }
}

export async function buildServer() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 16 * 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      callback(null, originAllowed(origin));
    },
    credentials: true,
    allowedHeaders: ['content-type', 'authorization', 'x-api-key', 'x-csrf-token', 'anthropic-version', 'anthropic-beta', 'x-goog-api-key'],
    exposedHeaders: ['mcp-session-id'],
  });

  app.get('/api/health', async () => ({ ok: true, version: config.version }));

  await registerAuthRoutes(app);
  await registerProviderRoutes(app);
  await registerObservabilityRoutes(app);
  await registerMcpRoutes(app);
  await registerSystemRoutes(app);
  await registerPlaygroundRoutes(app);
  await registerClientRoutes(app);
  await registerCapabilitiesRoute(app);
  await registerOpenAiRoutes(app);
  await registerAnthropicRoutes(app);

  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.method !== 'GET' || request.url.startsWith('/api') || request.url.startsWith('/v1')) {
        return reply.code(404).send({ error: { message: 'Not found' } });
      }
      return reply.sendFile('index.html');
    });
  }

  app.setErrorHandler((error: FastifyError, request, reply) => {
    request.log.error({ err: error }, 'request failed');
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    reply.code(status).send({ error: { message: error.message || 'Internal error', code: error.code ?? 'internal_error' } });
  });

  return app;
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain || process.env.NDG_START === '1') {
  const app = await buildServer();
  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(`Neverdark Gateway listening on http://${config.host}:${config.port}`);
    // Retention applies at startup and then hourly, so a configured window takes
    // effect on an instance that was already running.
    const pruned = pruneRequests();
    if (pruned > 0) app.log.info(`retention removed ${pruned} request records older than the configured window`);
    startRetentionSweep((message, removed) => app.log.info(removed > 0 ? `${message}: ${removed}` : message));
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}
