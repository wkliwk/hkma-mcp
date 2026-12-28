#!/usr/bin/env node
/**
 * Removes build output so a stale file from an earlier build can never ship (#45).
 * Also removes tsbuildinfo: with `tsc --build`, deleting dist but keeping the
 * incremental info makes tsc believe the output is up to date and emit nothing.
 */
import { readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pkgDir = fileURLToPath(new URL('..', import.meta.url));

rmSync(new URL('../dist', import.meta.url), { recursive: true, force: true });
for (const name of readdirSync(pkgDir)) {
  if (name.endsWith('.tsbuildinfo'))
    rmSync(new URL(`../${name}`, import.meta.url), { force: true });
}
