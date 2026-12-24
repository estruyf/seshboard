import { readdir, stat } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import type { BackgroundTask, SessionServer, TerminalInfo } from '@seshboard/protocol';
import { readTaskOutput } from '../host/taskOutput.ts';

/**
 * The dev servers of one session on this computer, for a paired one that forwards them (#551): what its running
 * terminals and background commands printed, one per port. Anything that prints a local address gets it listed, so this
 * is a convenience, never the limit on what may be reached: Full access is.
 */
export async function sessionServers(sessionId: string, terminals: readonly TerminalInfo[], tasks: readonly BackgroundTask[], roots: readonly string[]): Promise<SessionServer[]> {
  // Newest first, as the browser panel offers them.
  const found: Array<{ title: string; urls: readonly string[] }> = terminals.filter((t) => t.sessionId === sessionId && t.exitCode === null).sort((a, b) => b.startedAt - a.startedAt).map((t) => ({ title: t.title, urls: t.urls ?? [] }));
  for (const task of tasks) {
    // An agent's output is its transcript, which can name any address.
    const file = task.type === 'local_bash' ? await taskOutputFile(sessionId, task.taskId, roots) : null;
    if (file) found.push({ title: task.description, urls: readTaskOutput(file).urls });
  }
  const servers = new Map<number, SessionServer>();
  for (const { title, urls } of found) {
    for (const url of urls) {
      const port = portOf(url);
      if (!servers.has(port)) servers.set(port, { port, url, title });
    }
  }
  return [...servers.values()];
}

export function portOf(url: string): number {
  const { port, protocol } = new URL(url);
  return port ? Number(port) : protocol === 'https:' ? 443 : 80;
}

/** Where Claude Code writes what a background command prints: `<temp>/claude-<user>/<project>/<session>/tasks/<id>.output`. */
async function taskOutputFile(sessionId: string, taskId: string, roots: readonly string[]): Promise<string | null> {
  if (!/^[\w-]+$/.test(taskId)) return null;
  const folders = (path: string) => readdir(path).catch(() => [] as string[]);
  for (const root of roots) {
    for (const claude of await folders(root)) {
      if (!/^claude(-\d+)?$/.test(claude)) continue;
      for (const project of await folders(join(root, claude))) {
        const file = join(root, claude, project, sessionId, 'tasks', `${taskId}.output`);
        if (await stat(file).then((s) => s.isFile(), () => false)) return file;
      }
    }
  }
  return null;
}

/** Connects to a server on this computer. It may listen on only one of `127.0.0.1` and `::1` (Vite does), whatever address it printed. */
export async function connectLocal(port: number, url: string): Promise<Socket> {
  const hosts = new URL(url).hostname === '[::1]' ? ['::1', '127.0.0.1'] : ['127.0.0.1', '::1'];
  return dial(port, hosts[0]!).catch(() => dial(port, hosts[1]!));
}

function dial(port: number, host: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ port, host, allowHalfOpen: true, noDelay: true });
    // Stays on: an error before whoever asked listens for it mustn't take the engine down.
    socket.on('error', reject);
    socket.once('connect', () => resolve(socket));
  });
}
