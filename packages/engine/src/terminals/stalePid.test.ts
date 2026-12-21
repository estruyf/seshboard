import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { skipExitedShell } from './stalePid.ts';

// node-pty's own Windows agent, which loads on every platform: its kill() is what the guard has to hold back.
const { WindowsPtyAgent } = createRequire(import.meta.url)('node-pty/lib/windowsPtyAgent.js') as { WindowsPtyAgent: { prototype: object } };

const SHELL = 4_000_001;
const CHILD = 4_000_002;

/** A terminal whose console list comes back as `pids`, with the shell exited by then or still running. */
function terminal(pids: number[], exitCode: number | undefined) {
  const agent = Object.create(WindowsPtyAgent.prototype, {
    // Instead of the real one, which starts the helper process and waits 5 seconds when that crashes.
    _getConsoleProcessList: { value: async () => pids, writable: true },
  }) as { kill(): void };
  Object.assign(agent, {
    _useConpty: true,
    _useConptyDll: false,
    _innerPid: SHELL,
    _exitCode: undefined,
    _inSocket: {},
    _outSocket: {},
    _ptyNative: { kill: () => Object.assign(agent, { _exitCode: exitCode }) },
    _conoutSocketWorker: { dispose: () => {} },
  });
  return { _agent: agent };
}

async function killed(pty: { _agent: { kill(): void } }): Promise<number[]> {
  const pids: number[] = [];
  vi.spyOn(process, 'kill').mockImplementation((pid) => (pids.push(pid), true));
  pty._agent.kill();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return pids;
}

describe('skipExitedShell', () => {
  afterEach(() => vi.restoreAllMocks());

  it('node-pty alone kills the pid of a shell that already exited', async () => {
    // When this fails, node-pty has fixed it (or moved it): see whether the guard can go.
    expect(await killed(terminal([SHELL], 0))).toEqual([SHELL]);
  });

  it('leaves the pid of a shell that exited alone: another process may have it by now', async () => {
    expect(await killed(skipExitedShell(terminal([SHELL], 0)))).toEqual([]);
  });

  it('still ends what an exited shell left running in its console', async () => {
    expect(await killed(skipExitedShell(terminal([SHELL, CHILD], 1)))).toEqual([CHILD]);
  });

  it('still ends a shell that did not exit by itself', async () => {
    expect(await killed(skipExitedShell(terminal([SHELL, CHILD], undefined)))).toEqual([SHELL, CHILD]);
  });

  it('finds the fields it needs in the installed node-pty', () => {
    const { prototype } = WindowsPtyAgent as { prototype: Record<string, unknown> };
    expect(typeof prototype._getConsoleProcessList).toBe('function');
    expect(String(prototype._$onProcessExit)).toContain('this._exitCode = exitCode');
    expect(String(prototype._getConsoleProcessList)).toContain('_innerPid');
  });

  it('leaves a pty without a Windows agent as it is', () => {
    const pty = { pid: 1 };
    expect(skipExitedShell(pty)).toBe(pty);
  });
});
