#!/usr/bin/env node
/**
 * Fails if the npm tarball contains anything other than the allow-list, or if
 * the bundle still references the workspace-only package (#45).
 *
 * Run after `pnpm --filter hkma-mcp build:publish`:
 *   node packages/mcp-server/scripts/check-pack.mjs
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pkgDir = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = ['LICENSE', 'README.md', 'dist/index.js', 'package.json'];
const MAX_BYTES = 1_500_000;

const out = execFileSync('npm', ['pack', '--dry-run', '--json'], {
  cwd: pkgDir,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'ignore'],
});
const [info] = JSON.parse(out);
const actual = info.files.map((f) => f.path).sort();
const problems = [];

for (const f of actual) if (!ALLOWED.includes(f)) problems.push(`unexpected file: ${f}`);
for (const f of ALLOWED) if (!actual.includes(f)) problems.push(`missing file: ${f}`);
if (info.unpackedSize > MAX_BYTES)
  problems.push(`unpacked size ${info.unpackedSize} > ${MAX_BYTES}`);

const bundle = readFileSync(new URL('../dist/index.js', import.meta.url), 'utf8');
if (bundle.includes('@hkma-mcp/hkma-client')) {
  problems.push('dist/index.js still imports @hkma-mcp/hkma-client (not bundled)');
}
if (!bundle.startsWith('#!')) problems.push('dist/index.js does not start with a shebang');

if (problems.length > 0) {
  console.error(`check-pack FAILED:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`check-pack ok: ${actual.length} files, ${info.unpackedSize} bytes unpacked`);
