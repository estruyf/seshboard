import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isCanvasPartition } from '@seshboard/protocol';
import { CanvasCalls, type CanvasCaller } from './canvasCalls.ts';
import type { CanvasActor } from './canvasSend.ts';
import { CanvasHost, canvasExitText, canvasFolder, canvasNameFromId, canvasTrustKey, composeItems, findCanvases, type CanvasRunner } from './canvasHost.ts';

const sdk = resolve(import.meta.dirname, '../../../canvas/src');
// As the app starts one, with plain Node in place of its own binary.
const runner: CanvasRunner = { command: process.execPath, args: [join(sdk, 'runner.ts'), join(sdk, 'index.ts')], env: {} };

/** A canvas that serves one page and counts its opens. */
const PAGE = `
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';
let server = null;
let opens = 0;
const host = serve(canvas({
  api: 1,
  name: 'Notes',
  description: 'The notes of this project',
  async open(ctx) {
    opens++;
    console.log('opening in ' + ctx.folder);
    ctx.host.log('instance ' + ctx.instance);
    if (!server) {
      server = createServer((req, res) => res.end('<h1>Notes</h1>'));
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
    }
    return { url: 'http://127.0.0.1:' + server.address().port + '/', title: 'Notes of ' + opens };
  },
  close() { server?.close(); },
  actions: {
    count: { description: 'How often it was opened', run: (input) => ({ opens, input }) },
    fail: { description: 'Always fails', run: () => { throw new Error('No luck'); } },
  },
}));
`;

let home: string;
let project: string;
let host: CanvasHost;
let trusted: Set<string>;
let changes: string[];
let composed: Array<{ folder: string; id: string; text: string; items: unknown[]; target: unknown }>;
let openedUrls: Array<{ folder: string; id: string; url: string }>;

const write = (id: string, source: string, root = project) => {
  mkdirSync(join(root, '.seshboard', 'canvases', id), { recursive: true });
  writeFileSync(join(root, '.seshboard', 'canvases', id, 'canvas.mjs'), source);
};
/** The canvas's own lines, as `[level] text`. */
const lines = (id: string) => host.log(project, id).filter((l) => l.from === 'canvas').map((l) => `[${l.level}] ${l.text}`);
const trust = (id: string) => host.trust(project, id, findCanvases(project).find((c) => c.id === id)!.hash);

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-canvas-')));
  project = join(home, 'project');
  mkdirSync(project);
  trusted = new Set();
  changes = [];
  composed = [];
  openedUrls = [];
  host = new CanvasHost({
    runner: () => runner,
    projectRoot: () => project,
    isTrusted: (root, hash) => trusted.has(`${root}:${hash}`),
    trust: (root, hash) => void trusted.add(`${root}:${hash}`),
    changed: (folder) => void changes.push(folder),
    compose: (folder, id, message) => void composed.push({ folder, id, ...message }),
    openUrl: (folder, id, url) => void openedUrls.push({ folder, id, url }),
    branch: () => 'main',
    timeouts: { ready: 5_000, call: 5_000 },
    home,
  });
});

afterEach(async () => {
  // Every canvas has exited before its folder goes: Windows won't delete a process's working folder.
  await host.dispose();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('finding canvases', () => {
  it('lists the folders with a canvas.mjs, and runs nothing', () => {
    write('notes', 'throw new Error("never run")');
    write('post-workbench', '// empty');
    mkdirSync(join(project, '.seshboard', 'canvases', 'no-entry'));
    write('Bad Name', '// not an id');
    expect(findCanvases(project).map((c) => c.id)).toEqual(['notes', 'post-workbench']);
    const listed = host.list(project);
    expect(listed.folder).toBe(project);
    expect(listed.canvases.map((c) => [c.name, c.state, c.trusted])).toEqual([['Notes', 'stopped', false], ['Post workbench', 'stopped', false]]);
    expect(listed.canvases.every((c) => isCanvasPartition(c.partition))).toBe(true);
    expect(listed.canvases[0]!.partition).not.toBe(listed.canvases[1]!.partition);
  });

  it('uses the nearest folder up from the session, never the home folder', () => {
    write('notes', '// here');
    mkdirSync(join(project, 'src', 'deep'), { recursive: true });
    expect(canvasFolder(join(project, 'src', 'deep'), home)).toBe(project);
    write('mine', '// in home', home);
    const other = join(home, 'other');
    mkdirSync(other);
    expect(canvasFolder(other, home)).toBeNull();
    expect(host.list(other)).toEqual({ folder: null, canvases: [] });
  });

  it('names a canvas by its folder until it runs', () => {
    expect(canvasNameFromId('post-workbench')).toBe('Post workbench');
    expect(canvasTrustKey('a', 'x')).not.toBe(canvasTrustKey('a', 'y'));
  });
});

describe('trust', () => {
  it('refuses to run a canvas before you trusted it', async () => {
    write('notes', PAGE);
    await expect(host.open(project, 'notes')).rejects.toMatchObject({ code: 'UNTRUSTED' });
    expect(host.list(project).canvases[0]!.state).toBe('stopped');
  });

  it('trusts only the file you saw, and asks again when it changes', async () => {
    write('notes', PAGE);
    expect(() => host.trust(project, 'notes', 'another hash')).toThrowError(/changed/);
    trust('notes');
    expect(host.list(project).canvases[0]!.trusted).toBe(true);
    write('notes', `${PAGE}\n// edited`);
    expect(host.list(project).canvases[0]!.trusted).toBe(false);
    await expect(host.open(project, 'notes')).rejects.toMatchObject({ code: 'UNTRUSTED' });
  });
});

describe('running a canvas', () => {
  it('starts it, opens its page once for the folder, and stops it', async () => {
    write('notes', PAGE);
    trust('notes');
    const [first, second] = await Promise.all([host.open(project, 'notes'), host.open(join(project), 'notes')]);
    expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(first.title).toBe('Notes of 1');
    expect(second).toEqual(first);
    expect(await (await fetch(first.url)).text()).toBe('<h1>Notes</h1>');
    // The same page again: open() is not called a second time.
    expect(await host.open(project, 'notes')).toEqual(first);
    const listed = host.list(project).canvases[0]!;
    expect(listed).toMatchObject({ state: 'running', name: 'Notes', description: 'The notes of this project', url: first.url, error: null });
    expect(lines('notes')).toContain(`[info] opening in ${project}`);
    expect(lines('notes').some((line) => /^\[info\] instance notes:[0-9a-f]{12}$/.test(line))).toBe(true);
    expect(host.log(project, 'notes').filter((l) => l.from === 'seshboard').map((l) => l.text)).toEqual(['Started notes', `Opened ${first.url}`]);
    expect(changes).toContain(project);

    await host.stop(project, 'notes');
    expect(host.list(project).canvases[0]).toMatchObject({ state: 'stopped', held: false, url: null, error: null });
    // What it wrote stays readable after it stopped.
    expect(host.log(project, 'notes').at(-1)).toMatchObject({ from: 'seshboard', text: 'Stopped, to start again' });
    await expect(fetch(first.url)).rejects.toThrow();
  });

  it('runs an action and passes its error on', async () => {
    write('notes', PAGE);
    trust('notes');
    await expect(host.action(project, 'notes', 'count', {})).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await host.open(project, 'notes');
    expect(await host.action(project, 'notes', 'count', { a: 1 })).toEqual({ opens: 1, input: { a: 1 } });
    await expect(host.action(project, 'notes', 'fail', null)).rejects.toThrowError('No luck');
    await expect(host.action(project, 'notes', 'missing', null)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a page that is not on this computer', async () => {
    write('away', `import { canvas, serve } from '@seshboard/canvas';\nserve(canvas({ api: 1, name: 'Away', description: 'Elsewhere', open: () => ({ url: 'https://example.com/' }) }));`);
    trust('away');
    await expect(host.open(project, 'away')).rejects.toThrowError(/on this computer/);
    expect(host.list(project).canvases[0]).toMatchObject({ state: 'failed' });
    expect(host.list(project).canvases[0]!.error).toMatch(/on this computer/);
  });

  it('says why a canvas that throws, or is written for another API, failed', async () => {
    write('broken', `throw new Error('Broken on purpose');`);
    write('future', `import { canvas, serve } from '@seshboard/canvas';\nserve(canvas({ api: 2, name: 'Future', description: 'Too new', open: () => ({ url: 'http://127.0.0.1:1/' }) }));`);
    trust('broken');
    trust('future');
    await expect(host.open(project, 'broken')).rejects.toThrowError(/stopped by itself \(exit code 1\)/);
    const broken = host.list(project).canvases.find((c) => c.id === 'broken')!;
    expect(broken.state).toBe('failed');
    expect(host.log(project, 'broken').map((l) => l.text).join('\n')).toContain('Broken on purpose');
    await expect(host.open(project, 'future')).rejects.toThrowError(/API 2/);
    // Stop clears the failure, so the panel can try again.
    await host.stop(project, 'broken');
    expect(host.list(project).canvases.find((c) => c.id === 'broken')!.state).toBe('stopped');
  });

  it('says when something outside Seshboard stopped the canvas, apart from a canvas that exited by itself', () => {
    expect(canvasExitText(false, 1, null)).toBe('The canvas stopped by itself (exit code 1).');
    expect(canvasExitText(false, 0, null)).toBe('The canvas stopped by itself (exit code 0).');
    expect(canvasExitText(false, null, 'SIGTERM')).toBe('Something outside Seshboard stopped the canvas (SIGTERM). Another process may have ended it; Try again starts it.');
    expect(canvasExitText(false, null, 'SIGTERM')).not.toContain('by itself');
    expect(canvasExitText(true, null, 'SIGTERM')).toBe('The canvas stopped.');
  });

  // Windows has no signals between processes: a killed process ends with an exit code there.
  it.skipIf(process.platform === 'win32')('blames a signal from another process, not the canvas', async () => {
    write('notes', PAGE.replace("count: {", "pid: { description: 'Its process', run: () => process.pid },\n    count: {"));
    trust('notes');
    await host.open(project, 'notes');
    const pid = (await host.action(project, 'notes', 'pid', null)) as number;
    process.kill(pid, 'SIGTERM');
    await vi.waitFor(() => expect(host.list(project).canvases[0]!.state).toBe('failed'), { timeout: 5_000 });
    expect(host.list(project).canvases[0]!.error).toBe('Something outside Seshboard stopped the canvas (SIGTERM). Another process may have ended it; Try again starts it.');
  });

  it.skipIf(process.platform === 'win32')('leaves a canvas stopped from outside to its open panel to start again, once a minute at most', async () => {
    write('notes', PAGE.replace("count: {", "pid: { description: 'Its process', run: () => process.pid },\n    count: {"));
    trust('notes');
    host.view(project, 'notes', 'window', true);
    const kill = async (state: string) => {
      await host.open(project, 'notes');
      process.kill((await host.action(project, 'notes', 'pid', null)) as number, 'SIGTERM');
      await vi.waitFor(() => expect(host.list(project).canvases[0]!.state).toBe(state), { timeout: 5_000 });
    };
    // Stopped, not failed: the panel starts a stopped canvas by itself.
    await kill('stopped');
    expect(host.log(project, 'notes').map((l) => l.text)).toContain('Something outside Seshboard stopped the canvas (SIGTERM). Its panel is open, so it starts again.');
    // Again within the minute: it waits for Try again.
    await kill('failed');
    expect(host.list(project).canvases[0]!.error).toMatch(/^Something outside Seshboard stopped the canvas \(SIGTERM\)\. Another process/);
  });

  it('starts a fresh process once a changed file is trusted again', async () => {
    write('notes', PAGE);
    trust('notes');
    const first = await host.open(project, 'notes');
    write('notes', PAGE.replace("'Notes of '", "'Second notes of '"));
    trust('notes');
    const second = await host.open(project, 'notes');
    expect(second.title).toBe('Second notes of 1');
    expect(second.url).not.toBe(first.url);
  });
});

/** A canvas that says what it hears and asks for the message box. */
const TALKS = `
import { canvas, serve } from '@seshboard/canvas';
const host = serve(canvas({
  api: 1,
  name: 'Talks',
  description: 'Says what it hears',
  open: () => ({ url: 'http://127.0.0.1:9/' }),
  actions: {
    context: { description: 'What Seshboard said', run: () => host.context() },
    ask: { description: 'Fills the message box', run: () => (host.compose({ text: 'Tighten this.', chips: [{ file: 'notes/a.md', lines: [2, 4] }, { title: 'Selection', text: 'some words' }, { nonsense: true }] }), 'asked') },
  },
}));
host.onContext((context) => host.log('theme ' + context.theme));
`;

describe('a canvas and the session beside it', () => {
  const settled = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  };

  it('hears where it shows, and when that changes', async () => {
    write('talks', TALKS);
    trust('talks');
    await host.open(project, 'talks');
    expect(await host.action(project, 'talks', 'context', null)).toBeNull();
    host.shown(project, 'talks', { id: 's1', title: 'Write the post' }, 'dark');
    await settled(() => lines('talks').includes('[info] theme dark'));
    expect(await host.action(project, 'talks', 'context', null)).toEqual({ folder: project, branch: 'main', theme: 'dark', session: { id: 's1', title: 'Write the post' }, settings: {} });
    host.shown(project, 'talks', { id: 's1', title: 'Write the post' }, 'dark');
    host.shown(project, 'talks', { id: 's1', title: 'Write the post' }, 'light');
    await settled(() => lines('talks').includes('[info] theme light'));
    expect(lines('talks').filter((line) => line.startsWith('[info] theme'))).toEqual(['[info] theme dark', '[info] theme light']);
  });

  it('fills the message box with text and chips, and never sends', async () => {
    write('talks', TALKS);
    trust('talks');
    expect(host.actions(project, 'talks')).toBeNull();
    await host.open(project, 'talks');
    expect(host.actions(project, 'talks')!.map((a) => a.name)).toEqual(['context', 'ask']);
    expect(await host.action(project, 'talks', 'ask', null)).toBe('asked');
    await settled(() => composed.length > 0);
    expect(composed).toEqual([
      {
        folder: project,
        id: 'talks',
        text: 'Tighten this.',
        items: [
          { kind: 'file', path: join(project, 'notes', 'a.md'), directory: false, range: { start: 2, end: 4 } },
          { kind: 'text', source: 'selection', label: 'Selection', text: 'some words' },
        ],
        target: null,
      },
    ]);
  });

  it('opens web pages in the browser, only http and https, at most five in ten seconds', async () => {
    write(
      'links',
      `
import { canvas, serve } from '@seshboard/canvas';
serve(canvas({
  api: 1,
  name: 'Links',
  description: 'Opens pages',
  open: () => ({ url: 'http://127.0.0.1:9/' }),
  actions: {
    bad: { description: 'Pages that are not web pages', run: (_input, ctx) => { for (const url of ['file:///etc/hosts', 'javascript:alert(1)', 'vscode://open', 'not a url', 'https://']) ctx.host.openUrl(url); return 'bad'; } },
    many: { description: 'Seven pages', run: (_input, ctx) => { for (let i = 1; i <= 7; i++) ctx.host.openUrl('https://github.com/me/blog/pull/' + i); return 'many'; } },
  },
}));
`,
    );
    trust('links');
    await host.open(project, 'links');
    expect(await host.action(project, 'links', 'bad', null)).toBe('bad');
    expect(await host.action(project, 'links', 'many', null)).toBe('many');
    await settled(() => host.log(project, 'links').some((l) => l.text.includes('pull/7 did not open')));
    expect(openedUrls).toEqual([1, 2, 3, 4, 5].map((n) => ({ folder: project, id: 'links', url: `https://github.com/me/blog/pull/${n}` })));
    const said = host.log(project, 'links').filter((l) => l.from === 'seshboard').map((l) => l.text);
    expect(said).toContain('Opened https://github.com/me/blog/pull/1 in the browser');
    expect(said.filter((text) => text.includes('did not open'))).toHaveLength(2);
  });

  it('sends with what you did in its page, its companions and the code it runs', async () => {
    const callers: CanvasCaller[] = [];
    const calls = new CanvasCalls({ send: async (caller: CanvasCaller) => (callers.push(caller), Promise.reject(Object.assign(new Error('x')))) } as never);
    const attached = ['c1'];
    const sender = new CanvasHost({ runner: () => runner, projectRoot: () => project, isTrusted: () => true, trust: () => {}, changed: () => {}, calls, projectCompanions: (root, id) => (root === project && id === 'sends' ? attached : []), timeouts: { ready: 5_000, call: 5_000 }, home });
    try {
      write('sends', `
import { canvas, serve } from '@seshboard/canvas';
const host = serve(canvas({
  api: 1,
  name: 'Sends',
  description: 'Sends a message',
  open: () => ({ url: 'http://127.0.0.1:9/page' }),
  actions: { send: { description: 'Sends', run: () => host.send({ text: 'Hi', target: { companion: 'MsHealth' } }).catch((e) => e.message) } },
}));
`);
      writeFileSync(join(project, '.seshboard', 'canvases', 'sends', 'lib.mjs'), 'export const a = 1;');
      await sender.open(project, 'sends');
      expect(await sender.action(project, 'sends', 'send', null)).toBe('x');
      expect(callers[0]).toMatchObject({ id: 'sends', trustRoot: project, projects: [project], companions: ['c1'], touched: null });
      const code = callers[0]!.code!();
      expect(code).toBe(sender.sendScope(project, 'sends').code);
      const actor = {} as CanvasActor;
      expect(sender.touched('http://127.0.0.1:10', actor)).toBe(false);
      expect(sender.touched('http://127.0.0.1:9', actor)).toBe(true);
      attached.push('c2');
      await sender.action(project, 'sends', 'send', null);
      expect(callers[1]!.touched!.actor).toBe(actor);
      expect(callers[1]!.companions).toEqual(['c1', 'c2']);
      // A script beside canvas.mjs changed, which a project's trust doesn't see: what you allowed no longer counts.
      writeFileSync(join(project, '.seshboard', 'canvases', 'sends', 'lib.mjs'), 'export const a = 2;');
      expect(callers[1]!.code!()).toBeNull();
      await sender.stop(project, 'sends');
      await sender.open(project, 'sends');
      await sender.action(project, 'sends', 'send', null);
      expect(callers[2]!.touched).toBeNull();
      expect(callers[2]!.code!()).not.toBe(code);
    } finally {
      await sender.dispose();
    }
  });

  it('keeps running after a request fails without a handler, and logs why', async () => {
    write(
      'sloppy',
      `
import { canvas, serve } from '@seshboard/canvas';
serve(canvas({
  api: 1,
  name: 'Sloppy',
  description: 'Forgets to await',
  open: () => ({ url: 'http://127.0.0.1:9/' }),
  actions: {
    // A handler that starts work and never waits for it, as \`return this.sendFile(...)\` without await does.
    reject: { description: 'Rejects with nobody waiting', run: () => { void Promise.reject(new Error('favicon.ico not found')); return 'sent'; } },
    throw: { description: 'Throws later', run: () => { setTimeout(() => { throw new Error('late failure'); }, 0); return 'sent'; } },
    alive: { description: 'Still here', run: () => 'alive' },
  },
}));
`,
    );
    trust('sloppy');
    await host.open(project, 'sloppy');
    expect(await host.action(project, 'sloppy', 'reject', null)).toBe('sent');
    expect(await host.action(project, 'sloppy', 'throw', null)).toBe('sent');
    await settled(() => host.log(project, 'sloppy').some((l) => l.text.includes('late failure')));
    expect(await host.action(project, 'sloppy', 'alive', null)).toBe('alive');
    const errors = host.log(project, 'sloppy').filter((l) => l.level === 'error').map((l) => l.text);
    expect(errors.some((text) => text.startsWith('Unhandled rejection: Error: favicon.ico not found'))).toBe(true);
    expect(errors.some((text) => text.startsWith('Uncaught exception: Error: late failure'))).toBe(true);
    expect(host.list(project).canvases.find((c) => c.id === 'sloppy')?.state).toBe('running');
  });

  it('keeps only chips that are a file or text', () => {
    expect(composeItems(project, undefined)).toEqual([]);
    expect(composeItems(project, [{ file: '' }, { file: 'a.md', lines: [4, 2] }, { title: '', text: 'x' }] as never)).toEqual([{ kind: 'text', source: 'selection', label: 'From a canvas', text: 'x' }]);
    expect(composeItems(project, Array.from({ length: 30 }, () => ({ file: 'a.md' })))).toHaveLength(10);
  });
});

describe('stopping a canvas', () => {
  const idleHost = (idle: number) =>
    new CanvasHost({
      runner: () => runner,
      projectRoot: () => project,
      isTrusted: () => true,
      trust: () => {},
      changed: (folder) => void changes.push(folder),
      timeouts: { ready: 5_000, call: 5_000, idle },
      home,
    });
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    return check();
  };

  it('stays stopped when you stopped it, until it is opened again', async () => {
    write('notes', PAGE);
    trust('notes');
    await host.open(project, 'notes');
    await host.stop(project, 'notes', true);
    expect(host.list(project).canvases[0]).toMatchObject({ state: 'stopped', held: true });
    expect(host.log(project, 'notes').some((l) => l.text === 'Stopped by you')).toBe(true);
    await host.open(project, 'notes');
    expect(host.list(project).canvases[0]).toMatchObject({ state: 'running', held: false });
  });

  it('stops by itself once no window has it open, and not while one has', async () => {
    await host.dispose();
    host = idleHost(150);
    write('notes', PAGE);
    const window = {};
    host.view(project, 'notes', window, true);
    await host.open(project, 'notes');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(host.list(project).canvases[0]!.state).toBe('running');
    // The window closes the canvas (or goes away): the wait starts.
    host.dropViewer(window);
    expect(await until(() => host.list(project).canvases[0]!.state === 'stopped')).toBe(true);
    expect(host.list(project).canvases[0]!.held).toBe(false);
    expect(host.log(project, 'notes').some((l) => l.text === 'Stopped: nobody has it open')).toBe(true);
  });

  it('counts an agent\'s use: an action starts the wait over', async () => {
    await host.dispose();
    const state = () => host.list(project).canvases[0]!.state;
    // The wait ran out when the host wrote this (the stop itself takes a moment longer).
    const idled = () => host.log(project, 'notes').some((l) => l.text === 'Stopped: nobody has it open');
    // The host's timers are fake, so the wait is counted exactly however slow the machine is; the process and its
    // messages still run for real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      host = idleHost(60_000);
      write('notes', PAGE);
      await host.open(project, 'notes');
      vi.advanceTimersByTime(59_000);
      expect(idled()).toBe(false);
      await host.action(project, 'notes', 'count', null);
      // Past the minute since it opened, short of the minute since the action.
      vi.advanceTimersByTime(59_000);
      expect(idled()).toBe(false);
      expect(state()).toBe('running');
      vi.advanceTimersByTime(1_000);
      expect(idled()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    expect(await until(() => state() === 'stopped')).toBe(true);
  });

  it('ends an open still waiting for the canvas when it is stopped first', async () => {
    // It calls serve() only after a while: the open waits for it.
    write('slow', `await new Promise((done) => setTimeout(done, 3000));\n${PAGE}`);
    trust('slow');
    // Caught at once: it fails while the stop is awaited.
    const opening = host.open(project, 'slow').then(() => null, (error: unknown) => error);
    expect(host.list(project).canvases[0]!.state).toBe('starting');
    await host.stop(project, 'slow');
    expect(await opening).toMatchObject({ code: 'UNAVAILABLE' });
    expect(host.list(project).canvases[0]!.state).toBe('stopped');
  });

  it('never stops a canvas while it opens, however slow its start', async () => {
    await host.dispose();
    host = idleHost(50);
    // Its open() takes far longer than the wait.
    write('notes', PAGE.replace('opens++;', 'opens++;\n    await new Promise((done) => setTimeout(done, 400));'));
    const page = await host.open(project, 'notes');
    expect(page.title).toBe('Notes of 1');
    // The wait starts from the page: then it stops.
    expect(await until(() => host.list(project).canvases[0]!.state === 'stopped')).toBe(true);
  });

  it('tells when the log has new lines', async () => {
    await host.dispose();
    const logged: string[] = [];
    host = new CanvasHost({ runner: () => runner, projectRoot: () => project, isTrusted: () => true, trust: () => {}, changed: () => {}, logged: (_folder, id) => void logged.push(id), home });
    write('notes', PAGE);
    await host.open(project, 'notes');
    expect(await until(() => logged.includes('notes'))).toBe(true);
  });
});

describe('host.compose for another project', () => {
  const ASKS = `
import { canvas, serve } from '@seshboard/canvas';
const host = serve(canvas({
  api: 1,
  name: 'Reviews',
  description: 'Pull requests',
  open: () => ({ url: 'http://127.0.0.1:9/' }),
  actions: {
    review: { description: 'Start review', run: (input) => (host.compose({ text: 'Review it.', chips: [{ github: { repo: input.repo, number: 12 } }, { github: { repo: 'bad repo', number: 1 } }], target: { repo: input.repo } }), 'ok') },
  },
}));
`;
  it('finds the repository among your projects and looks the pull request up', async () => {
    await host.dispose();
    host = new CanvasHost({
      runner: () => runner,
      projectRoot: () => project,
      isTrusted: () => true,
      trust: () => {},
      changed: () => {},
      compose: (folder, id, message) => void composed.push({ folder, id, ...message }),
      projectByRepo: (repo) => (repo === 'me/blog' ? '/code/blog' : null),
      githubItem: async (repo, number) => (repo === 'me/blog' ? { type: 'pr', title: 'Add a post', url: `https://github.com/${repo}/pull/${number}` } : null),
      home,
    });
    write('reviews', ASKS);
    await host.open(project, 'reviews');
    await host.action(project, 'reviews', 'review', { repo: 'me/blog' });
    await host.action(project, 'reviews', 'review', { repo: 'me/elsewhere' });
    for (let i = 0; i < 100 && composed.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    expect(composed[0]).toMatchObject({ text: 'Review it.', items: [{ kind: 'github', type: 'pr', repo: 'me/blog', number: 12, title: 'Add a post' }], target: { folder: '/code/blog', repo: 'me/blog' } });
    // Not among your projects: the repository is kept, to offer a clone; gh did not know it, so its chip is a guess.
    expect(composed[1]).toMatchObject({ items: [{ kind: 'github', type: 'pr', repo: 'me/elsewhere', number: 12, title: 'me/elsewhere#12', url: 'https://github.com/me/elsewhere/pull/12' }], target: { folder: null, repo: 'me/elsewhere' } });
  });
});

describe('a canvas calls Seshboard', () => {
  const CALLS = `
import { canvas, serve } from '@seshboard/canvas';
let heard = 0;
const host = serve(canvas({
  api: 1,
  name: 'Board',
  description: 'A dashboard',
  open: () => ({ url: 'http://127.0.0.1:9/' }),
  actions: {
    sessions: { description: 'The sessions', run: (input) => host.sessions(input) },
    badge: { description: 'A badge', run: async (input) => (await host.badge(input), 'ok') },
    bad: { description: 'A call this Seshboard lacks', run: async () => { try { await host.activity({ from: '2026-11-02', to: '2026-11-01' }); return 'no'; } catch (error) { return error.message; } } },
    watch: { description: 'Hear sessions change', run: () => (host.onSessions(() => { heard++; }), 'watching') },
    heard: { description: 'How often', run: () => heard },
  },
}));
`;
  it('reads sessions, sets its badge, hears sessions change, and gets the reason for a refusal', async () => {
    await host.dispose();
    let changed = 0;
    host = new CanvasHost({
      runner: () => runner,
      projectRoot: () => project,
      isTrusted: () => true,
      trust: () => {},
      changed: () => void changed++,
      calls: new CanvasCalls({
        sessions: () => [{ id: 's1', title: 'Fix the build', cwd: project, projectRoot: project, branch: 'fix', status: 'needs-you', updatedAt: 5, inApp: true }],
        repoOf: () => 'me/blog',
        prsOf: () => [],
        showSession: () => {},
        openFile: async () => {},
        profiles: () => [],
        hasProfile: () => false,
        defaultProfile: () => 'p1',
        planUsage: async () => null,
        tokens: () => ({}),
        activity: async () => [],
        notify: () => {},
        timeZone: () => 'UTC',
        now: () => Date.now(),
        projectByRepo: () => null,
        projectRoot: (folder) => folder,
        projectName: () => 'project',
        pullRequest: async () => null,
        askStart: async () => false,
        start: async () => 's',
      }),
      home,
    });
    write('board', CALLS);
    await host.open(project, 'board');
    expect(await host.action(project, 'board', 'sessions', { repo: 'me/blog' })).toEqual([{ id: 's1', title: 'Fix the build', folder: project, project, repo: 'me/blog', branch: 'fix', status: 'needs-you', updatedAt: 5, inApp: true, pullRequests: [] }]);
    expect(await host.action(project, 'board', 'sessions', { repo: 'me/other' })).toEqual([]);

    const before = changed;
    expect(await host.action(project, 'board', 'badge', 3)).toBe('ok');
    expect(host.list(project).canvases.find((c) => c.id === 'board')?.badge).toBe('3');
    expect(changed).toBe(before + 1);
    await host.action(project, 'board', 'badge', 250);
    expect(host.list(project).canvases.find((c) => c.id === 'board')?.badge).toBe('99+');
    await host.action(project, 'board', 'badge', 0);
    expect(host.list(project).canvases.find((c) => c.id === 'board')?.badge).toBeNull();

    expect(await host.action(project, 'board', 'bad', null)).toBe('host.activity: from is after to.');
    expect(host.log(project, 'board').some((l) => l.from === 'seshboard' && l.text === 'host.activity: from is after to.')).toBe(true);

    // Only after it asked, and a burst of changes is one message.
    host.sessionsChanged();
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(await host.action(project, 'board', 'heard', null)).toBe(0);
    expect(await host.action(project, 'board', 'watch', null)).toBe('watching');
    await new Promise((resolve) => setTimeout(resolve, 50));
    host.sessionsChanged();
    host.sessionsChanged();
    for (let i = 0; i < 100 && (await host.action(project, 'board', 'heard', null)) === 0; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await host.action(project, 'board', 'heard', null)).toBe(1);
  });
});
