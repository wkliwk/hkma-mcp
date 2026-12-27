/**
 * Start-up guard. Deliberately has no imports: it must be loadable and runnable on
 * a Node too old for the rest of the bundle, so it can explain the problem instead
 * of the process dying opaquely (MCP clients usually hide stderr, leaving only
 * "Failed to connect").
 */

/** Keep in step with `engines.node` in package.json and `.nvmrc`. */
export const MIN_NODE_MAJOR = 22;

/** Returns a one-line problem description, or null when the version is acceptable. */
export function nodeVersionProblem(version: string): string | null {
  const clean = version.replace(/^v/, '');
  const major = Number.parseInt(clean.split('.')[0] ?? '', 10);
  // An unparseable version string must not block start-up.
  if (Number.isNaN(major) || major >= MIN_NODE_MAJOR) return null;
  return `hkma-mcp needs Node >= ${MIN_NODE_MAJOR} (found ${clean}). Upgrade Node, see https://github.com/wkliwk/hkma-mcp#install`;
}

/** One line by default; the stack (which exposes local paths) only when debugging. */
export function formatFatal(error: unknown, debug: boolean): string {
  if (debug && error instanceof Error && error.stack) return `fatal: ${error.stack}\n`;
  return `fatal: ${error instanceof Error ? error.message : String(error)}\n`;
}

export interface BootstrapOptions {
  version: string;
  debug: boolean;
  /** Loads and runs the real server; only called once the Node version is acceptable. */
  load: () => Promise<void>;
  stderr: (text: string) => void;
  exit: (code: number) => void;
}

export async function bootstrap(options: BootstrapOptions): Promise<void> {
  const problem = nodeVersionProblem(options.version);
  if (problem) {
    options.stderr(`${problem}\n`);
    options.exit(1);
    return;
  }
  try {
    await options.load();
  } catch (error: unknown) {
    options.stderr(formatFatal(error, options.debug));
    options.exit(1);
  }
}
