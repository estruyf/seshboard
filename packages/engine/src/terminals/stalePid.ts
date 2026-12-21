/** The part of node-pty's Windows agent the guard needs. Private to node-pty, so `stalePid.test.ts` checks it against the installed version. */
interface WindowsAgent {
  _innerPid: number;
  /** Set once node-pty has seen the shell exit, which is also when Windows may give its pid to another process. */
  _exitCode?: number;
  _getConsoleProcessList(): Promise<number[]>;
}

/**
 * Keeps node-pty on Windows from killing a process that is not the terminal's. To close a terminal, it asks a helper
 * process which processes run in the shell's console, and kills those. When the shell is gone before the helper looks,
 * the helper crashes, and 5 seconds later node-pty kills the shell's pid anyway. Windows hands out pids again quickly, so
 * that can be any process started since: a window's page, a git command. A shell that exited is left out of the list here;
 * what it started and still runs stays in it. node-pty 1.2 handles the helper's crash itself: drop this once it is stable.
 *
 * Does nothing to a pty without these fields (macOS, Linux, another node-pty).
 */
export function skipExitedShell<T extends object>(pty: T): T {
  const agent = (pty as { _agent?: Partial<WindowsAgent> })._agent;
  const list = agent?._getConsoleProcessList;
  if (!agent || typeof list !== 'function') return pty;
  agent._getConsoleProcessList = async () => {
    const pids = await list.call(agent);
    return agent._exitCode === undefined ? pids : pids.filter((pid) => pid !== agent._innerPid);
  };
  return pty;
}
