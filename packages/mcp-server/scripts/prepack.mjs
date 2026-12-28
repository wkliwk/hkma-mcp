#!/usr/bin/env node
/**
 * npm only packs README/LICENSE from the package directory, but the single
 * source of truth for both lives at the repo root. Copy them in just before
 * packing (#45). The copies are gitignored.
 */
import { copyFileSync } from 'node:fs';

for (const name of ['README.md', 'LICENSE']) {
  copyFileSync(
    new URL(`../../../${name}`, import.meta.url),
    new URL(`../${name}`, import.meta.url),
  );
}
