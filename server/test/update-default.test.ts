import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

it('enables checks on first creation only and preserves legacy defaults and explicit choices on restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ndg-update-default-'));
  vi.doMock('../src/env.ts', () => ({ config: { dbPath: join(dir, 'test.db') } }));
  try {
    for (const [expected, next] of [[true, '0'], [false, '1'], [true, null], [false, null]] as const) {
      vi.resetModules();
      const { db, setSetting } = await import('../src/db.ts');
      try {
        const { readUpdateAutoCheck } = await import('../src/settings.ts');
        expect(readUpdateAutoCheck()).toBe(expected);
        if (next === null) db.prepare("DELETE FROM settings WHERE key = 'updateAutoCheck'").run();
        else setSetting('updateAutoCheck', next);
      } finally {
        db.close();
      }
    }
  } finally {
    vi.doUnmock('../src/env.ts');
    vi.resetModules();
    rmSync(dir, { recursive: true, force: true });
  }
});
