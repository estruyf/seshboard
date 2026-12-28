import { appendFileSync } from 'node:fs';
import type { TerminalInfo } from '@seshboard/protocol';
import { noTerminal, type SharedTerminals } from '../packages/engine/src/remote/terminalStream.ts';
import { TerminalManager, type SpawnPty } from '../packages/engine/src/terminals/terminalManager.ts';

/**
 * The made-up computer's terminals (scripts/remote-demo.ts): each session's dev server, and the shells opened from
 * another computer. They are the engine's own terminals around a made-up shell, the same on every platform: it shows
 * what is typed, `link` clears the screen and prints a page of the dev server on the first row, and anything else is
 * said back; `drop` cuts the connection for a moment (`onDrop`). No command runs. With a `log`, each line entered goes there.
 * In a dev server's tab, `n` opens a shell as someone on that computer would, and `x` takes Full access away for a moment (`onSessionsOnly`).
 */
export function demoTerminals({ cwd, site, sessions, log, onChange, onDrop, onSessionsOnly }: { cwd: string; site: string | null; sessions(): readonly string[]; log: string | null; onChange(): void; onDrop(): void; onSessionsOnly(): void }): SharedTerminals & { ran(sessionId: string, title: string): string } {
  const spawn: SpawnPty = () => {
    let print: (data: string) => void = () => {};
    let line = '';
    const pty = {
      pid: 999_990_000 + Math.floor(Math.random() * 1_000),
      onData: (listener: typeof print) => {
        print = listener;
        setTimeout(() => print('$ '), 20);
        return { dispose() {} };
      },
      onExit: () => ({ dispose() {} }),
      write: (data: string) => {
        for (const char of data) {
          if (char !== '\r') {
            line += char;
            print(char);
            continue;
          }
          if (log) appendFileSync(log, `${line}\n`);
          print(line === 'link' ? `\x1b[2J\x1b[3J\x1b[H${site ?? ''}limits\r\n$ ` : `\r\nYou typed: ${line}\r\n$ `);
          if (line === 'drop') onDrop();
          line = '';
        }
      },
      resize() {},
      kill() {},
    };
    return pty;
  };
  const manager = new TerminalManager({ spawn: async () => spawn, env: async () => ({ PATH: '', SHELL: '/bin/sh' }), claudePath: async () => undefined, onData: () => {}, onChange, log: () => {} });
  const servers = (): TerminalInfo[] => (site ? sessions().map((id) => ({ id: `docs-${id}`, sessionId: id, kind: 'shell', title: 'npm run docs', cwd, pid: 1, cols: 80, rows: 24, exitCode: null, startedAt: 1, urls: [site] })) : []);
  /** Git steps that ran: each a tab whose command ended well. */
  const ended: TerminalInfo[] = [];
  const serverOf = (id: string) => servers().find((t) => t.id === id);
  const endedOf = (id: string) => ended.find((t) => t.id === id);
  return {
    list: () => [...servers(), ...ended, ...manager.list()],
    ran: (sessionId, title) => {
      const id = `git-${ended.length + 1}`;
      ended.push({ id, sessionId, kind: 'action', title, cwd, pid: 1, cols: 80, rows: 24, exitCode: 0, startedAt: Date.now(), urls: [] });
      onChange();
      return id;
    },
    open: (sessionId, cols, rows) => manager.open({ sessionId, cwd, kind: 'shell', cols, rows, fork: false }),
    restart: (id) => manager.restart(id),
    stop: async (id) => manager.stop(id),
    close: async (id) => {
      if (serverOf(id)) throw noTerminal();
      if (endedOf(id)) return ended.splice(ended.indexOf(endedOf(id)!), 1), onChange();
      manager.close(id);
    },
    replay: (id) => {
      const info = serverOf(id);
      const git = endedOf(id);
      if (git) return { info: git, replay: `$ git ${git.title.toLowerCase()}\r\nDone.\r\n` };
      return info ? { info, replay: `$ npm run docs\r\n\r\n  Harbor docs on ${site}\r\n` } : manager.replay(id);
    },
    watch: (id, listener) => (serverOf(id) || endedOf(id) ? () => {} : manager.watch(id, listener)),
    write: (id, data) => {
      const server = serverOf(id);
      if (!server) return manager.write(id, data);
      if (data === 'n') void manager.open({ sessionId: server.sessionId!, cwd, kind: 'shell', cols: 80, rows: 24, fork: false });
      if (data === 'x') onSessionsOnly();
    },
    resize: (id, cols, rows) => manager.resize(id, cols, rows),
  };
}
