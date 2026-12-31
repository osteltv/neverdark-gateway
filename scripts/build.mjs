// Bundles the CLI/server and the Electron main process, then verifies the output.
import { writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { findViolations } from './verify-build.mjs';

const common = { bundle: true, platform: 'node', target: 'node22', metafile: true, logLevel: 'warning' };
const results = await Promise.all([
  build({
    ...common, entryPoints: ['src/cli/main.ts'], outfile: 'dist/cli.js', format: 'esm',
    banner: { js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);" },
  }),
  build({ ...common, entryPoints: ['src/desktop/main.ts'], outfile: 'dist/desktop.cjs', format: 'cjs', external: ['electron'] }),
]);
writeFileSync('dist/package.json', JSON.stringify({ type: 'module' }));

const violations = findViolations('dist', results.flatMap((r) => Object.keys(r.metafile.inputs)));
if (violations.length) {
  console.error(`Build rejected, test fixtures in production output:\n  ${violations.join('\n  ')}`);
  process.exit(1);
}
console.log('Build verified: no test files or fixtures in dist/.');
