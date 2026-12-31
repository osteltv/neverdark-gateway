// One-time sign-in codes for the dashboard, so the admin token never appears in a URL.
import { randomBytes } from 'node:crypto';

export function loginCodes(ttlMs = 5 * 60_000) {
  const codes = new Map<string, number>();
  return {
    create() {
      const code = randomBytes(18).toString('base64url');
      codes.set(code, Date.now() + ttlMs);
      return code;
    },
    /** Each code works once. */
    redeem(code: unknown): boolean {
      const expires = typeof code === 'string' ? codes.get(code) : undefined;
      if (expires === undefined) return false;
      codes.delete(code as string);
      return expires > Date.now();
    },
  };
}
