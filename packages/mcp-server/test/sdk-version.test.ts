import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The published package is a single bundle, so consumers cannot upgrade the
 * MCP SDK themselves. Guard against the lockfile resolving a version older
 * than the first release that carries the security fixes.
 */
const MIN_SDK = [1, 32, 0] as const;

function resolvedSdkVersion(): string {
  const require = createRequire(import.meta.url);
  const entry = require.resolve('@modelcontextprotocol/sdk/server/mcp.js');
  let dir = dirname(entry);
  for (let i = 0; i < 8; i += 1) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (pkg.name === '@modelcontextprotocol/sdk' && pkg.version) return pkg.version;
    } catch {
      // keep walking up
    }
    dir = dirname(dir);
  }
  throw new Error('SDK package.json not found');
}

describe('bundled MCP SDK version', () => {
  it('resolves to a patched release', () => {
    const [major, minor, patch] = resolvedSdkVersion().split('.').map(Number);
    expect(major).toBe(MIN_SDK[0]);
    const atLeast =
      (minor ?? 0) > MIN_SDK[1] || ((minor ?? 0) === MIN_SDK[1] && (patch ?? 0) >= MIN_SDK[2]);
    expect(atLeast).toBe(true);
  });
});
