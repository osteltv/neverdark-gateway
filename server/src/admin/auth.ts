import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { constantTimeEquals, hashPassword, randomToken, sha256, verifyPassword } from '../crypto.ts';
import { readSessionTtlHours } from '../settings.ts';

export const SESSION_COOKIE = 'ndg_session';
export const CSRF_COOKIE = 'ndg_csrf';
/**
 * Default session: a browser-session cookie that the server also expires. The
 * lifetime is the operator's `sessionTtlHours` setting (12 hours unless changed),
 * read when the session is issued — existing sessions keep the expiry they got.
 */
function sessionTtlMs(): number {
  return readSessionTtlHours() * 60 * 60 * 1000;
}
/** "Stay signed in": a persistent cookie for an admin console on your own host. */
const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface AdminRow {
  id: string;
  username: string;
  password_hash: string;
  created_at: number;
}

interface SessionRow {
  token_hash: string;
  expires_at: number;
}

function parseCookies(request: FastifyRequest): Record<string, string> {
  const header = request.headers.cookie;
  if (typeof header !== 'string') return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return result;
}

export const MIN_USERNAME_LENGTH = 3;
export const MIN_PASSWORD_LENGTH = 10;

/** Shared credential policy for the setup endpoint and the operator CLI. */
export function validateCredentials(username: string, password: string): string | null {
  if (username.length < MIN_USERNAME_LENGTH) return `Username must be at least ${MIN_USERNAME_LENGTH} characters.`;
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  return null;
}

/**
 * Create the administrator account, or replace its credentials if one already
 * exists. Used by first-run setup, the operator CLI and password rotation; every
 * existing session is invalidated so old cookies stop working immediately.
 */
export function setAdministrator(username: string, password: string): { created: boolean } {
  const existing = db.prepare('SELECT * FROM admins LIMIT 1').get() as AdminRow | undefined;
  const hash = hashPassword(password);
  if (existing) {
    db.prepare('UPDATE admins SET username = ?, password_hash = ? WHERE id = ?').run(username, hash, existing.id);
  } else {
    db.prepare('INSERT INTO admins (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(
      id('adm'),
      username,
      hash,
      nowMs(),
    );
  }
  db.prepare('DELETE FROM sessions').run();
  return { created: !existing };
}

export function adminExists(): boolean {
  const row = db.prepare('SELECT COUNT(*) AS count FROM admins').get() as { count: number };
  return row.count > 0;
}

export function getAdmin(request: FastifyRequest): AdminRow | null {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const session = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token)) as SessionRow | undefined;
  if (!session) return null;
  if (session.expires_at < nowMs()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash);
    return null;
  }
  return db.prepare('SELECT * FROM admins LIMIT 1').get() as AdminRow;
}

export function requireAdmin(request: FastifyRequest, reply: FastifyReply): boolean {
  const admin = getAdmin(request);
  if (!admin) {
    reply.code(401).send({ error: { message: 'Sign in to continue.', code: 'unauthorised' } });
    return false;
  }
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    const cookies = parseCookies(request);
    const header = request.headers['x-csrf-token'];
    const token = typeof header === 'string' ? header : '';
    if (!cookies[CSRF_COOKIE] || !token || !constantTimeEquals(cookies[CSRF_COOKIE], token)) {
      reply.code(403).send({ error: { message: 'Missing or invalid CSRF token.', code: 'csrf_failed' } });
      return false;
    }
  }
  return true;
}

const loginAttempts = new Map<string, { count: number; blockedUntil: number }>();

function throttleKey(request: FastifyRequest): string {
  return request.ip ?? 'local';
}

function isThrottled(key: string): number {
  const entry = loginAttempts.get(key);
  if (!entry) return 0;
  if (entry.blockedUntil > Date.now()) return Math.ceil((entry.blockedUntil - Date.now()) / 1000);
  return 0;
}

function registerFailure(key: string): void {
  const entry = loginAttempts.get(key) ?? { count: 0, blockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= 5) {
    entry.blockedUntil = Date.now() + 60_000;
    entry.count = 0;
  }
  loginAttempts.set(key, entry);
}

function issueSession(reply: FastifyReply, remember = false): string {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const ttl = remember ? REMEMBER_TTL_MS : sessionTtlMs();
  db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)').run(
    sha256(token),
    nowMs(),
    nowMs() + ttl,
  );
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  // Without "stay signed in" the cookie carries no Max-Age, so closing the
  // browser ends the session; the server-side expiry still bounds it either way.
  const maxAge = remember ? `; Max-Age=${ttl / 1000}` : '';
  reply.header('set-cookie', [
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${maxAge}${secure}`,
    `${CSRF_COOKIE}=${csrf}; Path=/; SameSite=Lax${maxAge}${secure}`,
  ]);
  return csrf;
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/session', async (request, reply) => {
    const admin = getAdmin(request);
    if (!admin) return reply.send({ authenticated: false, setupRequired: !adminExists() });
    return reply.send({ authenticated: true, setupRequired: false, username: admin.username });
  });

  app.post('/api/auth/setup', async (request, reply) => {
    if (adminExists()) {
      return reply.code(409).send({ error: { message: 'An administrator account already exists.' } });
    }
    const body = (request.body ?? {}) as { username?: string; password?: string; remember?: boolean };
    const username = (body.username ?? '').trim();
    const password = body.password ?? '';
    const invalid = validateCredentials(username, password);
    if (invalid) return reply.code(400).send({ error: { message: invalid } });
    setAdministrator(username, password);
    const csrf = issueSession(reply, body.remember === true);
    return reply.send({ ok: true, username, csrfToken: csrf });
  });

  app.post('/api/auth/login', async (request, reply) => {
    const key = throttleKey(request);
    const wait = isThrottled(key);
    if (wait > 0) {
      return reply.code(429).send({ error: { message: `Too many attempts. Try again in ${wait}s.` } });
    }
    const body = (request.body ?? {}) as { username?: string; password?: string; remember?: boolean };
    const admin = db.prepare('SELECT * FROM admins LIMIT 1').get() as AdminRow | undefined;
    if (!admin || admin.username !== (body.username ?? '').trim() || !verifyPassword(body.password ?? '', admin.password_hash)) {
      registerFailure(key);
      return reply.code(401).send({ error: { message: 'Incorrect username or password.' } });
    }
    loginAttempts.delete(key);
    const csrf = issueSession(reply, body.remember === true);
    return reply.send({ ok: true, username: admin.username, csrfToken: csrf });
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = parseCookies(request)[SESSION_COOKIE];
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    reply.header('set-cookie', [
      `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      `${CSRF_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`,
    ]);
    return reply.send({ ok: true });
  });

  /** Sign out every session except the one making the request. */
  app.post('/api/auth/sessions/revoke-others', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const token = parseCookies(request)[SESSION_COOKIE];
    const current = token ? sha256(token) : null;
    const result = current
      ? db.prepare('DELETE FROM sessions WHERE token_hash != ?').run(current)
      : db.prepare('DELETE FROM sessions').run();
    return reply.send({ ok: true, revoked: result.changes });
  });

  app.post('/api/auth/password', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as { currentPassword?: string; newPassword?: string };
    const admin = db.prepare('SELECT * FROM admins LIMIT 1').get() as AdminRow;
    if (!verifyPassword(body.currentPassword ?? '', admin.password_hash)) {
      return reply.code(401).send({ error: { message: 'Current password is incorrect.' } });
    }
    if ((body.newPassword ?? '').length < MIN_PASSWORD_LENGTH) {
      return reply.code(400).send({ error: { message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` } });
    }
    db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hashPassword(body.newPassword!), admin.id);
    db.prepare('DELETE FROM sessions').run();
    return reply.send({ ok: true });
  });
}
