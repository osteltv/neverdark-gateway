import Fastify, { type FastifyError } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { config } from './env.ts';
import { db } from './db.ts';
import { registerAuthRoutes } from './admin/auth.ts';
import { registerProviderRoutes } from './admin/providers.ts';
import { registerObservabilityRoutes } from './admin/observability.ts';
import { registerMcpRoutes } from './admin/mcp.ts';
import { registerSystemRoutes } from './admin/system.ts';
import { registerPlaygroundRoutes } from './admin/playground.ts';
import { registerClientRoutes } from './admin/clients.ts';
import { registerUpdateRoutes } from './admin/updates.ts';
import { getUpdateManager, startUpdateAutoCheck } from './updates/index.ts';
import { reconcileClientRegistrations } from './clients/store.ts';
import { registerCapabilitiesRoute } from './gateway/capabilities.ts';
import { registerExtensions } from './gateway/extensions.ts';
import { registerOpenAiRoutes } from './gateway/openai.ts';
import { registerAnthropicRoutes } from './gateway/anthropic.ts';
import { applyPendingRestore, scheduleTick } from './backups.ts';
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

  app.get('/api/health', async () => ({
    ok: true, version: config.version,
    ...(process.env.NDG_DESKTOP_INSTANCE ? { instance: process.env.NDG_DESKTOP_INSTANCE, pid: process.pid } : {}),
  }));

  // A key issued to a client before client registrations existed still names its
  // client. Make those visible as registrations, without re-keying anything.
  reconcileClientRegistrations();

  await registerAuthRoutes(app);
  await registerProviderRoutes(app);
  await registerObservabilityRoutes(app);
  await registerMcpRoutes(app);
  await registerSystemRoutes(app);
  await registerPlaygroundRoutes(app);
  await registerClientRoutes(app);
  await registerUpdateRoutes(app);
  await registerCapabilitiesRoute(app);
  await registerOpenAiRoutes(app);
  await registerExtensions(app);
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
  await applyPendingRestore();
  const app = await buildServer();
  const backupTimer = setInterval(() => void scheduleTick().catch(() => app.log.error('Scheduled backup failed')), 60000);
  backupTimer.unref();
  app.addHook('onClose', async () => { clearInterval(backupTimer); });
  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(`Neverdark Gateway listening on http://${config.host}:${config.port}`);
    // Retention applies at startup and then hourly, so a configured window takes
    // effect on an instance that was already running.
    const pruned = pruneRequests();
    if (pruned > 0) app.log.info(`retention removed ${pruned} request records older than the configured window`);
    startRetentionSweep((message, removed) => app.log.info(removed > 0 ? `${message}: ${removed}` : message));

    // A pending installation becomes a confirmed one only here, in the process
    // that actually came back on the new version.
    const update = getUpdateManager().reconcileOnStart();
    if (update.state === 'updated' && update.confirmed) {
      app.log.info(`updated to ${update.confirmed.version}`);
    } else if (update.state === 'failed' && update.error?.code === 'install_interrupted') {
      app.log.warn(update.error.message);
    }
    // Off unless the operator enabled it; a check never downloads or installs.
    startUpdateAutoCheck({ info: (message) => app.log.info(message), warn: (message) => app.log.warn(message) });

    // The desktop application keeps this process alive for as long as its window is
    // open and asks it to stop through stdin. If that application ever disappears,
    // stdin closes and the gateway stops with it instead of lingering in the
    // background. Opt-in, so a normal `npm start` is unaffected.
    if (process.env.NDG_SHUTDOWN_ON_STDIN === '1') {
      let stopping = false;
      const shutdown = (reason: string) => {
        if (stopping) return;
        stopping = true;
        app.log.info(`shutting down (${reason})`);
        // A stuck close must not keep the application waiting.
        const failsafe = setTimeout(() => process.exit(0), 4_000);
        failsafe.unref();
        void app.close().then(
          () => {
            // Closing the database checkpoints the WAL, so the next start finds a
            // consistent file instead of replaying it.
            try {
              db.close();
            } catch {
              /* already closed */
            }
            process.exit(0);
          },
          () => process.exit(0),
        );
      };
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk: string) => {
        if (chunk.includes('shutdown')) shutdown('stop requested by the desktop application');
      });
      process.stdin.on('end', () => shutdown('the desktop application closed'));
      process.stdin.on('error', () => undefined);
      process.stdin.resume();
    }
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}
