import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';

export const MIN_PASSWORD_LENGTH = 10;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const derived = scryptSync(password, Buffer.from(saltB64, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hashB64, 'base64');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

// Compare the previous hash inside the transaction so an older prompt
// cannot overwrite another operator's more recent change.
export function rotatePassword(db:Database.Database, id:string, previous:string, password:string) {
  if (typeof password!=='string' || password.length<MIN_PASSWORD_LENGTH) throw new Error('Invalid password length');
  const hash=hashPassword(password);
  db.transaction(()=>{
    const changed=db.prepare('UPDATE admins SET password_hash = ? WHERE id = ? AND password_hash = ?').run(hash,id,previous);
    if (changed.changes!==1) throw new Error('Administrator changed');
    db.prepare('DELETE FROM sessions').run();
  }).immediate();
}
