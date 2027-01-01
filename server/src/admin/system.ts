import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { verifyPassword } from '../crypto.ts';
import { db, nowMs, setSetting } from '../db.ts';
import { requireAdmin, getAdmin, adminExists } from './auth.ts';
import { listProviders, listModels } from '../providers/index.ts';
import { listCircuits } from '../routing.ts';
import {
  gatewayBaseUrl,
  readSettings,
  validateSettingsPatch,
  writeSettings,
  RETENTION_MAX_DAYS,
  SESSION_TTL_MAX_HOURS,
  SESSION_TTL_MIN_HOURS,
  DEFAULT_KEY_BUDGET_MAX_USD,
} from '../settings.ts';
import { pruneRequests } from '../retention.ts';
import { validatedBackup, backupPath, createBackup, databaseSize, deleteBackup, listBackups } from '../backups.ts';

export { gatewayBaseUrl };

const STARTED_AT = Date.now();

function count(table: string, where = ''): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table} ${where}`).get() as { count: number };
  return row.count;
}

function sessionCount(): number {
  return count('sessions', 'WHERE expires_at > ' + nowMs());
}

/**
 * The first-run checklist is derived entirely from stored state, so a step is
 * only ever marked complete by evidence the gateway actually holds. Nothing here
 * creates configuration, and no step is assumed from a previous visit.
 */
function onboardingSteps() {
  const providers = listProviders();
  const enabledProviders = providers.filter((provider) => Boolean(provider.enabled));
  const verified = enabledProviders.filter((provider) => provider.last_test_ok === 1);
  const lastVerified = verified.reduce<number | null>(
    (latest, provider) => (provider.last_test_at && (!latest || provider.last_test_at > latest) ? provider.last_test_at : latest),
    null,
  );
  const failed = enabledProviders.filter((provider) => provider.last_test_ok === 0);
  const models = listModels();
  const routeRows = db.prepare('SELECT alias FROM routes ORDER BY created_at ASC LIMIT 3').all() as { alias: string }[];
  const routeCount = count('routes');
  const clientKeys = db.prepare('SELECT name FROM api_keys WHERE client IS NOT NULL ORDER BY created_at ASC').all() as { name: string }[];
  const successRow = db.prepare("SELECT COUNT(*) AS count, MAX(ts) AS at FROM requests WHERE status = 'success'").get() as {
    count: number;
    at: number | null;
  };

  return [
    {
      id: 'administrator',
      done: adminExists(),
      count: count('admins'),
      at: null,
      note: null,
    },
    {
      id: 'provider',
      // Done only when a provider has actually answered its connection test.
      // Adding a provider row is not evidence that its credentials work, so an
      // untested provider — like one whose last test failed — leaves the step
      // incomplete until a test passes. Nothing here marks a provider verified.
      done: verified.length > 0,
      count: enabledProviders.length,
      at: lastVerified,
      note:
        enabledProviders.length > 0 && verified.length === 0
          ? failed.length > 0
            ? 'The connection test failed. Check the key and base URL, then test again.'
            : 'Not tested yet. Run the connection test on the provider to confirm it answers.'
          : failed.length > 0
            ? `${failed.length} of ${enabledProviders.length} enabled providers failed their last connection test.`
            : null,
    },
    {
      id: 'models',
      done: models.length > 0,
      count: models.length,
      at: null,
      note: enabledProviders.length > 0 && models.length === 0 ? 'No models discovered yet. Refresh the provider catalogue.' : null,
    },
    {
      id: 'route',
      done: routeCount > 0,
      count: routeCount,
      at: null,
      note: models.length > 0 && routeCount === 0 ? 'Give the models you use a stable alias so clients can name one route.' : null,
    },
    {
      id: 'client',
      done: clientKeys.length > 0,
      count: clientKeys.length,
      at: null,
      note: null,
    },
    {
      id: 'request',
      done: successRow.count > 0,
      count: successRow.count,
      at: successRow.at,
      note:
        successRow.count === 0 && !readSettings().requestLogging
          ? 'Request recording is switched off, so a successful request cannot be detected. Turn it on in Settings.'
          : null,
    },
  ];
}

export async function registerSystemRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/system/info', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const providers = listProviders();
    const models = listModels();
    const database = databaseSize();
    const backups = listBackups();
    return reply.send({
      version: config.version,
      uptimeMs: Date.now() - STARTED_AT,
      baseUrl: gatewayBaseUrl(),
      counts: {
        providers: providers.length,
        models: models.length,
        routes: count('routes'),
        keys: count('api_keys'),
        requests: count('requests'),
        sessions: sessionCount(),
      },
      endpoints: {
        openai: '/v1/chat/completions',
        models: '/v1/models',
        anthropic: '/v1/messages',
      },
      circuits: listCircuits(),
      runtime: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        host: config.host,
        port: config.port,
        dataDir: config.dataDir,
        dbPath: config.dbPath,
        dbBytes: database.bytes,
        walBytes: database.walBytes,
        startedAt: STARTED_AT,
      },
      settings: readSettings(),
      backups: { count: backups.length, bytes: backups.reduce((sum, entry) => sum + entry.bytes, 0) },
    });
  });

  app.get('/api/system/settings', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    return reply.send({
      settings: readSettings(),
      limits: {
        retentionMaxDays: RETENTION_MAX_DAYS,
        sessionTtlMinHours: SESSION_TTL_MIN_HOURS,
        sessionTtlMaxHours: SESSION_TTL_MAX_HOURS,
        defaultKeyBudgetMaxUsd: DEFAULT_KEY_BUDGET_MAX_USD,
      },
    });
  });

  app.patch('/api/system/settings', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { values, error } = validateSettingsPatch(request.body);
    if (error) return reply.code(400).send({ error: { message: error } });
    if (Object.keys(values).length === 0) {
      return reply.code(400).send({ error: { message: 'Nothing to update.' } });
    }
    writeSettings(values);
    // A shortened retention window takes effect immediately instead of waiting
    // for the next sweep.
    const pruned = values.retentionDays !== undefined ? pruneRequests() : 0;
    return reply.send({ settings: readSettings(), pruned });
  });

  app.get('/api/system/health', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const providers = listProviders().map((provider) => ({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      enabled: Boolean(provider.enabled),
      models: listModels(provider.id).length,
      lastTestOk: provider.last_test_ok === null ? null : Boolean(provider.last_test_ok),
      lastTestAt: provider.last_test_at,
    }));
    return reply.send({
      ok: true,
      uptimeMs: Date.now() - STARTED_AT,
      database: config.dbPath.replace(/^.*\//, ''),
      providers,
      circuits: listCircuits(),
    });
  });

  app.get('/api/system/diagnostics', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const database = databaseSize();
    const backups = listBackups();
    const recentErrors = db
      .prepare(
        "SELECT ts, endpoint, provider_name, model, http_status, error FROM requests WHERE status = 'error' ORDER BY ts DESC LIMIT 10",
      )
      .all() as { ts: number; endpoint: string; provider_name: string | null; model: string | null; http_status: number | null; error: string | null }[];
    return reply.send({
      version: config.version,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      uptimeMs: Date.now() - STARTED_AT,
      startedAt: STARTED_AT,
      database: { path: config.dbPath, bytes: database.bytes, walBytes: database.walBytes },
      dataDir: config.dataDir,
      backups: { count: backups.length, bytes: backups.reduce((sum, entry) => sum + entry.bytes, 0) },
      counts: {
        providers: count('providers'),
        models: count('models'),
        routes: count('routes'),
        keys: count('api_keys'),
        requests: count('requests'),
        sessions: sessionCount(),
      },
      circuits: listCircuits(),
      recentErrors: recentErrors.map((row) => ({
        ts: row.ts,
        endpoint: row.endpoint,
        providerName: row.provider_name,
        model: row.model,
        httpStatus: row.http_status,
        error: row.error,
      })),
      settings: readSettings(),
    });
  });

  app.get('/api/system/onboarding', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const admin = getAdmin(request);
    const steps = onboardingSteps();
    const completed = steps.filter((step) => step.done).length;
    const wizard = readSettings().onboardingWizard;
    const done = (id: string) => steps.some((step) => step.id === id && step.done);
    // An installation that already serves traffic (or already has a provider, a
    // route and a client key) is configured: the wizard never opens by itself
    // there, so an upgrade cannot force a working gateway through setup again.
    const configured = done('request') || (done('provider') && done('route') && done('client'));
    const finished = wizard.completedAt !== null;
    const left = wizard.dismissedAt !== null;
    return reply.send({
      steps,
      completed,
      total: steps.length,
      dismissed: readSettings().onboardingDismissed,
      username: admin?.username ?? null,
      wizard: {
        step: wizard.step,
        skipped: wizard.skipped,
        completedAt: wizard.completedAt,
        dismissedAt: wizard.dismissedAt,
        configured,
        /** Open the wizard by itself: a fresh install nobody has finished or left. */
        autoLaunch: !finished && !left && !configured,
        /** Offer a way back in: unfinished setup the operator started or has not seen. */
        resumable: !finished && (left || !configured),
      },
    });
  });

  app.get('/api/system/backups', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    return reply.send({ backups: listBackups(), database: databaseSize() });
  });

  app.post('/api/system/backups', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    try {
      const backup = await createBackup();
      return reply.code(201).send({ backup, backups: listBackups() });
    } catch (error) {
      return reply.code(500).send({ error: { message: error instanceof Error ? error.message : String(error) } });
    }
  });

  app.get('/api/system/backups/:name', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { name } = request.params as { name: string };
    const path = backupPath(name);
    if (!path) return reply.code(404).send({ error: { message: 'Backup not found.' } });
    return reply
      .header('content-type', 'application/vnd.sqlite3')
      .header('content-disposition', `attachment; filename="${name}"`)
      .send(readFileSync(path));
  });

  app.post('/api/system/restore', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const admin = getAdmin(request);
    const body = request.body as { name?: string; password?: string; confirm?: string } | undefined;
    if (!admin || typeof body?.password !== 'string' || !verifyPassword(body.password, admin.password_hash))
      return reply.code(403).send({ error: { message: 'Confirm your current administrator password.' } });
    if (typeof body.name !== 'string' || body.confirm !== body.name)
      return reply.code(400).send({ error: { message: 'The backup name must match.' } });
    if (body.name) {
      try { await validatedBackup(body.name); }
      catch { return reply.code(400).send({ error: { message: 'Choose an intact local backup made with this version and master key.' } }); }
    }
    setSetting('pendingRestore', body.name);
    setSetting('restoreStatus', body.name ? 'Restore scheduled for next gateway start.' : 'Restore cancelled.');
    return reply.send({ settings: readSettings() });
  });

  app.delete('/api/system/backups/:name', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { name } = request.params as { name: string };
    if (!deleteBackup(name)) return reply.code(404).send({ error: { message: 'Backup not found.' } });
    return reply.send({ ok: true, backups: listBackups() });
  });
}
