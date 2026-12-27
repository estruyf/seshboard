import { lstat, readdir, stat } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { SessionServer, type BackgroundTask, type TerminalInfo } from '@seshboard/protocol';
import { readTaskOutput } from '../host/taskOutput.ts';

/**
 * The dev servers of one session on this computer, for a paired one that forwards them (#551): what its running
 * terminals and background commands printed, one per port. Anything that prints a local address gets it listed, so this
 * is a convenience, never the limit on what may be reached: Full access is. `earlier` are the ids the session had before
 * /clear: a command that went on over it still writes under the id it started with.
 */
export async function sessionServers(sessionId: string, earlier: readonly string[], terminals: readonly TerminalInfo[], tasks: readonly BackgroundTask[], roots: readonly string[]): Promise<SessionServer[]> {
  // Newest first, as the browser panel offers them.
  const found: Array<{ title: string; urls: readonly string[] }> = terminals.filter((t) => t.sessionId === sessionId && t.exitCode === null).sort((a, b) => b.startedAt - a.startedAt).map((t) => ({ title: t.title, urls: t.urls ?? [] }));
  for (const task of tasks) {
    // An agent's output is its transcript, which can name any address.
    const file = task.type === 'local_bash' ? await taskOutputFile([sessionId, ...earlier], task.taskId, roots) : null;
    if (file) found.push({ title: task.description, urls: urlsIn(file) });
  }
  const servers = new Map<number, SessionServer>();
  for (const { title, urls } of found) {
    for (const url of urls) {
      const port = portOf(url);
      if (servers.has(port)) continue;
      // An address too long for the list (a sign-in link) still names its port. Port 0 is one that was asked for, not a server.
      const server = [url, new URL(url).origin].map((address) => SessionServer.safeParse({ port, url: address, title: shortTitle(title) })).find((s) => s.success);
      if (server) servers.set(port, server.data);
    }
  }
  return [...servers.values()];
}

/** What a background command printed. One that can't be read (gone, not allowed, a link elsewhere) is left out, not the whole list. */
function urlsIn(file: string): readonly string[] {
  try {
    return readTaskOutput(file).urls;
  } catch {
    return [];
  }
}

/** The longest title a server gets, in characters: the log on that computer names it. Even in emoji (two units each) it fits `SessionServer`'s 200. */
const TITLE_MAX = 100;

/** A title for the list and the log: one line without control characters, cut between characters. */
function shortTitle(title: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = [...title.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()];
  return flat.length > TITLE_MAX ? `${flat.slice(0, TITLE_MAX - 1).join('')}…` : flat.join('');
}

export function portOf(url: string): number {
  const { port, protocol } = new URL(url);
  return port ? Number(port) : protocol === 'https:' ? 443 : 80;
}

/** Where Claude Code writes what a background command prints: `<temp>/claude-<user>/<project>/<session>/tasks/<id>.output`. */
async function taskOutputFile(sessionIds: readonly string[], taskId: string, roots: readonly string[]): Promise<string | null> {
  if (!/^[\w-]+$/.test(taskId)) return null;
  const folders = (path: string) => readdir(path).catch(() => [] as string[]);
  // Only this user's: a shared temp folder has other users' too, under any name. A folder, never a link to one.
  const uid = process.getuid?.();
  const named = (name: string) => name === 'claude' || (uid === undefined ? /^claude-\d+$/.test(name) : name === `claude-${uid}`);
  const owned = (path: string) => lstat(path).then((s) => s.isDirectory() && (uid === undefined || s.uid === uid), () => false);
  for (const root of roots) {
    for (const claude of await folders(root)) {
      if (!named(claude) || !(await owned(join(root, claude)))) continue;
      for (const project of await folders(join(root, claude))) {
        for (const sessionId of sessionIds) {
          const file = join(root, claude, project, sessionId, 'tasks', `${taskId}.output`);
          if (await stat(file).then((s) => s.isFile(), () => false)) return file;
        }
      }
    }
  }
  return null;
}

/**
 * Connects to a server on this computer. It may listen on only one of `127.0.0.1` and `::1` (Vite does), whatever address
 * it printed. `localhost` is `::1` first, as in a browser there: another project's server can have the port on `127.0.0.1`.
 * The second address is tried once the first says no or after a moment: Windows takes 2 seconds to say no.
 */
export async function connectLocal(port: number, url: string, signal?: AbortSignal): Promise<Socket> {
  const hosts = [
    { address: '::1', family: 6 },
    { address: '127.0.0.1', family: 4 },
  ];
  if (!/^\[::1\]$|(^|\.)localhost$/.test(new URL(url).hostname)) hosts.reverse();
  return new Promise((resolve, reject) => {
    const socket = connect({ port, host: 'localhost', lookup: (_host, _options, found) => found(null, hosts), autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 250, allowHalfOpen: true, noDelay: true, ...(signal ? { signal } : {}) });
    // Stays on: an error before whoever asked listens for it mustn't take the engine down.
    socket.on('error', reject);
    socket.once('connect', () => resolve(socket));
  });
}
