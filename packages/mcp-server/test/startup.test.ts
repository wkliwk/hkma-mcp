import { describe, expect, it, vi } from 'vitest';
import { bootstrap, formatFatal, MIN_NODE_MAJOR, nodeVersionProblem } from '../src/startup.js';

describe('nodeVersionProblem', () => {
  it('accepts the minimum and newer versions', () => {
    expect(nodeVersionProblem(`${MIN_NODE_MAJOR}.0.0`)).toBeNull();
    expect(nodeVersionProblem('v25.8.1')).toBeNull();
  });

  it.each(['18.20.4', 'v20.11.0', '21.9.0'])(
    'rejects %s with a one-line message naming the required and found versions',
    (version) => {
      const message = nodeVersionProblem(version);
      expect(message).not.toBeNull();
      expect(message).toContain(`Node >= ${MIN_NODE_MAJOR}`);
      expect(message).toContain(version.replace(/^v/, ''));
      expect(message).not.toContain('\n');
    },
  );

  it('does not block start-up when the version string cannot be parsed', () => {
    expect(nodeVersionProblem('weird')).toBeNull();
  });
});

describe('formatFatal', () => {
  const error = new Error('boom');

  it('prints one line without a stack or local paths by default', () => {
    const text = formatFatal(error, false);
    expect(text).toBe('fatal: boom\n');
    expect(text).not.toContain(' at ');
  });

  it('includes the stack when debug is on', () => {
    expect(formatFatal(error, true)).toContain('Error: boom');
    expect(formatFatal(error, true)).toContain(' at ');
  });

  it('handles non-Error values', () => {
    expect(formatFatal('plain', false)).toBe('fatal: plain\n');
  });
});

describe('bootstrap', () => {
  it('on an unsupported Node: writes one line, exits 1 and never loads the server', async () => {
    const load = vi.fn(async () => {});
    const stderr = vi.fn();
    const exit = vi.fn();
    await bootstrap({ version: '20.11.0', debug: false, load, stderr, exit });
    expect(load).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(stderr.mock.calls[0]?.[0]).toMatch(/needs Node >= 22 \(found 20\.11\.0\)/);
  });

  it('on a supported Node: loads the server and does not exit', async () => {
    const load = vi.fn(async () => {});
    const exit = vi.fn();
    await bootstrap({ version: '22.1.0', debug: false, load, stderr: vi.fn(), exit });
    expect(load).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
  });

  it('reports a load failure without a stack, then exits 1', async () => {
    const stderr = vi.fn();
    const exit = vi.fn();
    const load = async () => {
      throw new Error('cannot start');
    };
    await bootstrap({ version: '22.1.0', debug: false, load, stderr, exit });
    expect(stderr).toHaveBeenCalledWith('fatal: cannot start\n');
    expect(exit).toHaveBeenCalledWith(1);
  });
});
