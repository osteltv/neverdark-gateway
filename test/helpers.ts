import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from '../src/core/config/schema.ts';
import { Gateway } from '../src/core/gateway.ts';
import { startServer } from '../src/core/server/http.ts';

export const cliPath = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url));
export const runtime = { command: process.execPath, cliPath };

/** A real gateway on a random port with a throwaway data directory. */
export async function testGateway(configure: (c: Config) => void = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nd-test-'));
  const gw = new Gateway(dir);
  gw.config.update((c) => {
    c.retry.baseDelayMs = 5;
    configure(c);
  });
  const server = await startServer(gw, { runtime, port: 0 });
  const token = gw.adminToken();
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(server.url + path, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(server.url + path, { headers: { authorization: `Bearer ${token}`, ...headers } });
  return {
    gw, dir, server, token, post, get,
    /** The log row is written just after the response ends. */
    async lastRequest() {
      await new Promise((r) => setTimeout(r, 30));
      return gw.db.requests(1)[0];
    },
    async close() {
      await server.close();
      await gw.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const sseData = (text: string) =>
  text.split('\n').filter((l) => l.startsWith('data: ') && l !== 'data: [DONE]').map((l) => JSON.parse(l.slice(6)));
