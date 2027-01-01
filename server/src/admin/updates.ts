import type { FastifyInstance } from 'fastify';
import { requireAdmin } from './auth.ts';
import { getUpdateManager } from '../updates/index.ts';
import type { UpdateStatus } from '../updates/manager.ts';

export function matchesOffer(body:unknown,offer:UpdateStatus['available']) {
  if (!body || typeof body !== 'object' || !offer) return false;
  const requested=body as Record<string,unknown>;
  return requested.version===offer.version && requested.sha256===offer.sha256;
}

/**
 * The update API.
 *
 * Reading the status is free; every step that reaches the network or touches the
 * installation is a separate POST, so nothing downloads or installs as a side
 * effect of looking at the screen.
 */
export async function registerUpdateRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/system/updates', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    return reply.send({ update: getUpdateManager().status() });
  });

  app.post('/api/system/updates/check', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const status: UpdateStatus = await getUpdateManager().check();
    return reply.send({ update: status });
  });

  app.post('/api/system/updates/download', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const update = getUpdateManager();
    if (update.status().state !== 'available') {
      return reply.code(409).send({
        error: { message: 'There is no verified update waiting to be downloaded.', code: 'no_update_available' },
        update: update.status(),
      });
    }
    if (!matchesOffer(request.body,update.status().available)) {
      return reply.code(409).send({error:{code:'offer_changed',message:'Refresh and review the current update before proceeding.'}});
    }
    // The transfer runs on its own; this answers immediately with the state it
    // just entered, and the interface polls the status for the bytes it has
    // actually received. Awaiting the whole download here would leave the
    // progress invisible until it had already finished.
    void update.download().catch(() => undefined);
    return reply.code(202).send({ update: update.status() });
  });

  app.post('/api/system/updates/cancel', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const update = getUpdateManager();
    update.cancel();
    return reply.send({ update: update.status() });
  });

  app.post('/api/system/updates/install', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const update = getUpdateManager();
    const before = update.status();
    if (before.state !== 'downloaded') {
      return reply.code(409).send({
        error: { message: 'The installer has not been downloaded and verified yet.', code: 'no_verified_artifact' },
        update: before,
      });
    }
    if (!matchesOffer(request.body,update.status().available)) {
      return reply.code(409).send({error:{code:'offer_changed',message:'Refresh and review the current update before proceeding.'}});
    }
    if (!before.canInstall) {
      return reply.code(409).send({
        error: {
          message: 'Installing from inside the interface needs the Neverdark Gateway desktop application.',
          code: 'installer_unavailable',
        },
        update: before,
      });
    }
    const status = await update.install();
    return reply.send({ update: status });
  });
}
