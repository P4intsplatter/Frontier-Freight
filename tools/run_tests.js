// tools/run_tests.js: run every tests/*.test.js and validate.js, one process each (works on any OS).
//   npm test            or            node tools/run_tests.js [--quiet]
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const quiet = process.argv.includes('--quiet');
const files = fs.readdirSync(new URL('tests/', root)).filter((f) => f.endsWith('.test.js')).sort().map((f) => `tests/${f}`);
files.push('validate.js');

let failed = 0;
for (const f of files) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [f], { cwd: root, encoding: 'utf8' });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${f}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (!ok && !quiet) console.log((r.stdout + r.stderr).split('\n').map((l) => `      ${l}`).join('\n'));
}
console.log(`\n${files.length - failed}/${files.length} passed`);
process.exit(failed ? 1 : 0);
