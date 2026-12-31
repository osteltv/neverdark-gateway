// Fails the build if test code or fixtures ended up in a production artifact.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FORBIDDEN = ['NEVERDARK_TEST_FIXTURE', 'chatcmpl-fixture', 'msg_fixture', 'fixture-model', 'fixture-echo'];

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });

export function findViolations(dir, inputs = []) {
  const violations = inputs.filter((i) => /(^|\/)test\//.test(i)).map((i) => `bundled test file: ${i}`);
  for (const file of files(dir)) {
    const content = readFileSync(file, 'utf8');
    for (const marker of FORBIDDEN) if (content.includes(marker)) violations.push(`${file} contains "${marker}"`);
  }
  return violations;
}
