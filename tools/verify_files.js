// Checks that your folder matches the files the assistant last delivered.
//   node tools/verify_files.js           lists MISSING / DIFFERENT files (exit code 1 if any)
//   node tools/verify_files.js --write   rewrites MANIFEST.json from the current folder
// Text files are compared with line endings normalised, so Windows CRLF does not cause false alarms.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(root, 'MANIFEST.json');
const SKIP = new Set(['node_modules', '.git']);
const TEXT = /\.(js|json|css|html|md|txt|svg|webmanifest)$/;

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, out);
    else out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out;
}

function hash(rel) {
  let buf = fs.readFileSync(path.join(root, rel));
  if (TEXT.test(rel)) buf = Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'));
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

if (process.argv.includes('--write')) {
  const m = {};
  for (const rel of walk(root).sort()) if (rel !== 'MANIFEST.json') m[rel] = hash(rel);
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 1) + '\n');
  console.log(`wrote MANIFEST.json (${Object.keys(m).length} files)`);
} else {
  if (!fs.existsSync(MANIFEST)) { console.error('MANIFEST.json is missing from the root folder.'); process.exit(1); }
  const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const bad = [];
  for (const [rel, h] of Object.entries(m)) {
    if (!fs.existsSync(path.join(root, rel))) bad.push(`MISSING    ${rel}`);
    else if (hash(rel) !== h) bad.push(`DIFFERENT  ${rel}`);
  }
  if (bad.length) { console.log(bad.join('\n')); console.log(`\n${bad.length} of ${Object.keys(m).length} files do not match.`); process.exit(1); }
  console.log(`All ${Object.keys(m).length} files match.`);
}
