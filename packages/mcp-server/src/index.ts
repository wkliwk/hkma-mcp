#!/usr/bin/env node
import { bootstrap } from './startup.js';

// Only startup.ts is imported statically: it has no dependencies, so the Node
// version check runs before the MCP SDK and the rest of the server are evaluated.
// The dynamic import is bundled by esbuild into the same single file.
await bootstrap({
  version: process.versions.node,
  debug: process.env.HKMA_MCP_DEBUG === '1',
  load: async () => {
    const { run } = await import('./main.js');
    await run();
  },
  stderr: (text) => process.stderr.write(text),
  exit: (code) => process.exit(code),
});
