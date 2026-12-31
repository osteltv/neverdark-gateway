import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
// @ts-ignore plain JavaScript build script
import { findViolations } from '../scripts/verify-build.mjs';

test('the build check rejects fixtures and accepts clean output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nd-build-'));
  writeFileSync(join(dir, 'a.js'), 'console.log("clean")');
  assert.deepEqual(findViolations(dir, ['src/core/gateway.ts']), []);
  assert.equal(findViolations(dir, ['test/fixtures/mock-provider.ts']).length, 1);
  writeFileSync(join(dir, 'b.js'), '// NEVERDARK_TEST_FIXTURE');
  assert.equal(findViolations(dir).length, 1);
});
