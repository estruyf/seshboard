import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canvasIdleMs, type CanvasPref } from '@seshboard/protocol';
import { CanvasHost, findCanvasesIn, MY_TRUST, myFolderProblem, syncFolder, type CanvasRunner } from './canvasHost.ts';
import { createHash } from 'node:crypto';
import { githubRemotes, normalizeRemote, originRemote } from './originRemote.ts';

const sdk = resolve(import.meta.dirname, '../../../canvas/src');
const runner: CanvasRunner = { command: process.execPath, args: [join(sdk, 'runner.ts'), join(sdk, 'index.ts')], env: {} };

/** A canvas that says where it runs and what it was given. */
const WHERE = `
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';
let server = null;
let seen = null;
serve(canvas({
  api: 1,
  name: 'Where',
  description: 'Says where it runs',
  settings: { type: 'object', properties: { tag: { type: 'string', title: 'Default tag' } } },
  async open(ctx) {
    seen = { folder: ctx.folder, dataDir: ctx.dataDir, projects: ctx.projects, settings: ctx.settings };
    if (!server) {
      server = createServer((req, res) => res.end('where'));
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
    }
    return { url: 'http://127.0.0.1:' + server.address().port + '/' };
  },
  close() { server?.close(); },
  actions: { seen: { description: 'What open was given', run: () => seen } },
}));
`;

let home: string;
let mine: string;
let blog: string;
let site: string;
let host: CanvasHost;
let trusted: Set<string>;
let prefs: Record<string, CanvasPref>;
let off: Record<string, string[]>;
/** Sync's project links on this computer, by project id. */
let links: Record<string, string>;

/** One of your canvases, with its settings.json when given. */
const writeMine = (name: string, source = WHERE, settings?: unknown) => {
  mkdirSync(join(mine, name), { recursive: true });
  writeFileSync(join(mine, name, 'canvas.mjs'), source);
  if (settings !== undefined) writeFileSync(join(mine, name, 'settings.json'), JSON.stringify(settings));
};
const writeProject = (root: string, name: string, source = WHERE) => {
  mkdirSync(join(root, '.seshboard', 'canvases', name), { recursive: true });
  writeFileSync(join(root, '.seshboard', 'canvases', name, 'canvas.mjs'), source);
};
const trustMine = (id: string) => host.trust(null, id, host.listMine().canvases.find((c) => c.id === id)!.hash);
const projectOf = (folder: string) => (folder.startsWith(blog) ? blog : folder.startsWith(site) ? site : folder);

const make = (idle = 5_000, extra: Partial<ConstructorParameters<typeof CanvasHost>[0]> = {}) =>
  new CanvasHost({
    runner: () => runner,
    projectRoot: projectOf,
    checkout: (cwd) => projectOf(cwd),
    remote: (root) => (root === blog ? 'github.com/me/blog' : null),
    linkedFolder: (id) => links[id] ?? null,
    projectByRemote: (remote) => (remote === 'github.com/me/blog' ? blog : null),
    isTrusted: (root, hash) => trusted.has(`${root}:${hash}`),
    trust: (root, hash) => void trusted.add(`${root}:${hash}`),
    changed: () => {},
    myFolder: () => mine,
    myPref: (id) => ({ on: prefs[id]?.on !== false, idleMs: canvasIdleMs(prefs[id], 5) === null ? null : idle }),
    projectOff: (root) => off[root] ?? [],
    dataRoot: join(home, 'app-data', 'canvases'),
    timeouts: { ready: 5_000, call: 5_000, idle },
    home,
    ...extra,
  });

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-mine-')));
  mine = join(home, '.seshboard', 'canvases');
  blog = join(home, 'blog');
  site = join(home, 'site');
  for (const folder of [mine, blog, site]) mkdirSync(folder, { recursive: true });
  trusted = new Set();
  prefs = {};
  off = {};
  links = {};
  host = make();
});

afterEach(async () => {
  // Every canvas has exited before its folder goes: Windows won't delete a process's working folder.
  await host.dispose();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('your canvases on a session\'s rail', () => {
  it('shows them in every project, after the project\'s own, and the project\'s wins on a name', () => {
    writeMine('where');
    writeMine('notes');
    writeProject(blog, 'notes');
    const listed = host.list(join(blog, 'src')).canvases.map((c) => [c.id, c.source, c.folder]);
    expect(listed).toEqual([
      ['notes', 'project', blog],
      ['~where', 'user', blog],
    ]);
    expect(host.list(site).canvases.map((c) => c.id)).toEqual(['~notes', '~where']);
  });

  it('leaves out a canvas that is off, and a project canvas its project turned off', () => {
    writeMine('where');
    writeProject(blog, 'notes');
    prefs['~where'] = { on: false };
    off[blog] = ['notes'];
    expect(host.list(blog).canvases).toEqual([]);
    expect(() => host.trust(null, '~where', 'x')).toThrowError(/off in Settings/);
  });

  it('trusts one of yours once, for every project', async () => {
    writeMine('where');
    trustMine('~where');
    expect(host.list(blog).canvases[0]!.trusted).toBe(true);
    expect(host.list(site).canvases[0]!.trusted).toBe(true);
    expect([...trusted][0]!.startsWith(`${MY_TRUST}:`)).toBe(true);
  });

  it('runs once per project it is opened on, in that checkout, with a data folder outside the canvas', async () => {
    writeMine('where');
    trustMine('~where');
    const first = await host.open(blog, '~where');
    const second = await host.open(site, '~where');
    expect(first.url).not.toBe(second.url);
    const seen = (await host.action(blog, '~where', 'seen', null)) as { folder: string; dataDir: string; projects: string[] };
    expect(seen.folder).toBe(blog);
    expect(seen.projects).toEqual([]);
    expect(seen.dataDir.startsWith(join(home, 'app-data', 'canvases'))).toBe(true);
    expect(existsSync(seen.dataDir)).toBe(true);
    expect(seen.dataDir.startsWith(mine)).toBe(false);
  });

  it('needs a project picked when there is no session', async () => {
    writeMine('where');
    trustMine('~where');
    await expect(host.open(null, '~where')).rejects.toMatchObject({ code: 'NEEDS_PROJECT' });
  });
});

describe('which projects one of yours works on', () => {
  it('runs in its own folder with no project, from anywhere', async () => {
    writeMine('prs', WHERE, { projects: 'none' });
    trustMine('~prs');
    await host.open(null, '~prs');
    const seen = (await host.action(null, '~prs', 'seen', null)) as { folder: string };
    expect(seen.folder).toBe(join(mine, 'prs'));
    // From a session it is the same canvas, in the same folder.
    expect(host.list(blog).canvases[0]).toMatchObject({ id: '~prs', folder: join(mine, 'prs'), state: 'running' });
  });

  it('shows only on its projects, found by folder or by remote, and runs on its one project without a session', async () => {
    writeMine('dash', WHERE, { projects: [{ folder: join(home, 'elsewhere', 'blog'), remote: 'github.com/me/blog' }] });
    trustMine('~dash');
    expect(host.list(blog).canvases.map((c) => c.id)).toEqual(['~dash']);
    expect(host.list(site).canvases).toEqual([]);
    await expect(host.open(site, '~dash')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    writeMine('one', WHERE, { projects: [{ folder: site, remote: null }] });
    trustMine('~one');
    await host.open(null, '~one');
    expect(((await host.action(null, '~one', 'seen', null)) as { folder: string; projects: string[] })).toMatchObject({ folder: site, projects: [site] });
  });

  it('asks for a project with several, and passes its own settings', async () => {
    writeMine('multi', WHERE, { projects: [{ folder: blog }, { folder: site }], values: { tag: 'ai' } });
    trustMine('~multi');
    await expect(host.open(null, '~multi')).rejects.toMatchObject({ code: 'NEEDS_PROJECT' });
    await host.open(site, '~multi');
    expect(await host.action(site, '~multi', 'seen', null)).toMatchObject({ folder: site, projects: [blog, site], settings: { tag: 'ai' } });
  });

  it('finds a project synced as seshboard-project:<id> by its link here, or by its remote', async () => {
    links['github.com/me/site'] = site;
    writeMine('ids', WHERE, {
      projects: [
        { folder: 'seshboard-project:github.com/me/site', remote: 'github.com/me/site' },
        { folder: 'seshboard-project:github.com/me/blog', remote: 'github.com/me/blog' },
        { folder: 'seshboard-project:github.com/me/gone', remote: 'github.com/me/gone' },
      ],
    });
    trustMine('~ids');
    const listed = host.listMine().canvases.find((c) => c.id === '~ids')!;
    expect(listed).toMatchObject({ folder: null, projectFolders: [site, blog], projectsNotHere: ['github.com/me/gone'] });
    // No session: two projects here, so one must be picked, and both are its projects.
    await expect(host.open(null, '~ids')).rejects.toMatchObject({ code: 'NEEDS_PROJECT' });
    expect(host.list(site).canvases.map((c) => c.id)).toEqual(['~ids']);
    await host.open(site, '~ids');
    expect(await host.action(site, '~ids', 'seen', null)).toMatchObject({ folder: site, projects: [site, blog] });
    // The file keeps the id form: it is only read.
    expect(readFileSync(join(mine, 'ids', 'settings.json'), 'utf8')).toContain('seshboard-project:github.com/me/site');
  });

  it('runs on its one project synced by id once it is linked here, and says it is not here before', async () => {
    writeMine('one', WHERE, { projects: [{ folder: 'seshboard-project:github.com/me/site', remote: null }] });
    trustMine('~one');
    expect(host.listMine().canvases.find((c) => c.id === '~one')).toMatchObject({ folder: null, projectFolders: [], projectsNotHere: ['github.com/me/site'] });
    links['github.com/me/site'] = site;
    expect(host.listMine().canvases.find((c) => c.id === '~one')).toMatchObject({ folder: site, projectFolders: [site], projectsNotHere: [] });
    await host.open(null, '~one');
    expect(await host.action(null, '~one', 'seen', null)).toMatchObject({ folder: site, projects: [site] });
  });

  it('reads a broken settings.json as the defaults, and says why', () => {
    writeMine('broken');
    writeFileSync(join(mine, 'broken', 'settings.json'), '{ nope');
    const listed = host.listMine().canvases[0]!;
    expect(listed.settings.projects).toBeUndefined();
    expect(listed.settingsError).toMatch(/^settings\.json:/);
  });
});

describe('Settings › Canvases', () => {
  it('lists every canvas of yours, off ones too, with its settings schema after a run', async () => {
    writeMine('where', WHERE, { projects: 'none' });
    writeMine('quiet');
    prefs['~quiet'] = { on: false };
    expect(host.listMine().canvases.map((c) => [c.id, c.schema])).toEqual([
      ['~quiet', null],
      ['~where', null],
    ]);
    trustMine('~where');
    await host.open(null, '~where');
    const where = host.listMine().canvases.find((c) => c.id === '~where')!;
    expect(where).toMatchObject({ name: 'Where', running: true, folder: join(mine, 'where'), schema: { properties: { tag: { type: 'string' } } } });
    await host.stop(null, '~where');
    // What it said about itself is kept for the form.
    expect(host.listMine().canvases.find((c) => c.id === '~where')!.schema).toMatchObject({ properties: { tag: {} } });
  });

  it('refuses a canvases folder in or around the sync folder', () => {
    const own = join(home, '.seshboard-dev');
    expect(myFolderProblem(join(home, 'code', 'canvases'), own, home)).toBeNull();
    expect(myFolderProblem(join(syncFolder(own), 'canvases'), own, home)).toMatch(/sync folder/);
    expect(myFolderProblem(own, own, home)).toMatch(/sync folder/);
    expect(myFolderProblem('canvases', own, home)).toMatch(/full path/);
    expect(myFolderProblem(home, own, home)).toMatch(/home folder/);
  });

  it('copies a project\'s canvas to yours, without node_modules, under a free name', () => {
    writeProject(blog, 'notes');
    mkdirSync(join(blog, '.seshboard', 'canvases', 'notes', 'node_modules', 'x'), { recursive: true });
    writeMine('notes');
    expect(host.copyToMine(blog, 'notes')).toBe('~notes-2');
    expect(existsSync(join(mine, 'notes-2', 'canvas.mjs'))).toBe(true);
    expect(existsSync(join(mine, 'notes-2', 'node_modules'))).toBe(false);
    expect(host.listMine().canvases.find((c) => c.id === '~notes-2')!.trusted).toBe(false);
    expect(() => host.copyToMine(blog, '~notes')).toThrow();
  });

  it('promotes a project\'s canvas with a settings.json that keeps it on that project', () => {
    writeProject(blog, 'board');
    expect(host.copyToMine(blog, 'board')).toBe('~board');
    const settings = JSON.parse(readFileSync(join(mine, 'board', 'settings.json'), 'utf8'));
    expect(settings).toMatchObject({ version: 1, projects: [{ folder: blog, remote: 'github.com/me/blog' }], companions: [] });
  });

  it('writes a default settings.json into one of yours that has none', () => {
    writeMine('plain');
    expect(existsSync(join(mine, 'plain', 'settings.json'))).toBe(false);
    expect(host.listMine().canvases.find((c) => c.id === '~plain')!.settings.companions).toEqual([]);
    expect(JSON.parse(readFileSync(join(mine, 'plain', 'settings.json'), 'utf8'))).toMatchObject({ version: 1, companions: [] });
    // One you wrote stays as it is.
    writeMine('kept', WHERE, { companions: ['Nova'] });
    host.listMine();
    expect(JSON.parse(readFileSync(join(mine, 'kept', 'settings.json'), 'utf8'))).toEqual({ companions: ['Nova'] });
  });
});

describe('a canvas hands work to a companion', () => {
  const HANDS = `
import { canvas, serve } from '@seshboard/canvas';
const host = serve(canvas({
  api: 1,
  name: 'Hand out',
  description: 'Work for a companion',
  open: () => ({ url: 'http://127.0.0.1:9/' }),
  actions: {
    give: { description: 'Give it', run: (input) => (host.compose({ text: 'Take this one.', chips: [{ title: 'Task', text: 'Fix the footer' }], target: { companion: input.to } }), 'ok') },
  },
}));
`;
  it('sends it to a companion its settings.json attaches, and tells the canvas why not for any other', async () => {
    await host.dispose();
    const composed: Array<Record<string, unknown>> = [];
    const team = [
      { id: 'c1', name: 'Nova' },
      { id: 'c2', name: 'Atlas' },
    ];
    host = make(5_000, { compose: (folder, id, message) => void composed.push({ folder, id, ...message }), companionNamed: (name) => team.find((c) => c.id === name || c.name.toLowerCase() === name.toLowerCase()) ?? null });
    writeMine('hands', HANDS, { projects: 'none', companions: ['Nova'] });
    trustMine('~hands');
    await host.open(null, '~hands');
    await host.action(null, '~hands', 'give', { to: 'nova' });
    await host.action(null, '~hands', 'give', { to: 'Atlas' });
    await host.action(null, '~hands', 'give', { to: 'Nobody' });
    const log = () => host.log(null, '~hands').map((l) => l.text).join('\n');
    const done = () => composed.length === 1 && log().includes('Atlas is not one of this canvas') && log().includes('no companion called "Nobody"');
    for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(log()).toContain('Atlas is not one of this canvas');
    expect(composed).toHaveLength(1);
    expect(composed[0]).toMatchObject({ text: 'Take this one.', items: [{ kind: 'text', label: 'Task', text: 'Fix the footer' }], target: { folder: null, repo: null, companion: { id: 'c1', name: 'Nova' } } });
  });
});

describe('stopping one of yours', () => {
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
    return check();
  };

  it('keeps a canvas set to never stop running, and starts it with the app', async () => {
    await host.dispose();
    host = make(100);
    writeMine('prs', WHERE, { projects: 'none' });
    writeMine('dash', WHERE, { projects: 'none' });
    prefs['~prs'] = { idle: 'never' };
    trustMine('~prs');
    trustMine('~dash');
    await host.startKept();
    expect(host.listMine().canvases.map((c) => [c.id, c.running])).toEqual([
      ['~dash', false],
      ['~prs', true],
    ]);
    await host.open(null, '~dash');
    expect(await until(() => !host.listMine().canvases.find((c) => c.id === '~dash')!.running)).toBe(true);
    expect(host.listMine().canvases.find((c) => c.id === '~prs')!.running).toBe(true);
  });

  it('stops a canvas you turn off', async () => {
    writeMine('prs', WHERE, { projects: 'none' });
    trustMine('~prs');
    await host.open(null, '~prs');
    prefs['~prs'] = { on: false };
    await host.prefsChanged();
    expect(host.listMine().canvases[0]!.running).toBe(false);
  });
});

describe('git remotes', () => {
  it('reads origin from a repository\'s config, a worktree\'s too', () => {
    const git = join(home, 'repo', '.git');
    mkdirSync(join(git, 'worktrees', 'w1'), { recursive: true });
    writeFileSync(join(git, 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:Me/Blog.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n');
    writeFileSync(join(git, 'worktrees', 'w1', 'commondir'), '../..\n');
    expect(originRemote(git)).toBe('github.com/Me/Blog');
    expect(originRemote(join(git, 'worktrees', 'w1'))).toBe('github.com/Me/Blog');
    expect(originRemote(join(home, 'nothing'))).toBeNull();
    expect(normalizeRemote('https://GitHub.com/me/blog')).toBe('github.com/me/blog');
    expect(normalizeRemote('not a remote')).toBeNull();
    expect(readFileSync(join(git, 'config'), 'utf8')).toContain('origin');
    expect(findCanvasesIn(join(home, 'none'))).toEqual([]);
  });

  it('reads every GitHub remote as owner/name, for a companion’s gh check', () => {
    const git = join(home, 'fork', '.git');
    mkdirSync(git, { recursive: true });
    writeFileSync(join(git, 'config'), '[remote "origin"]\n\turl = git@github.com:Me/Blog.git\n[remote "upstream"]\n\turl = https://github.com/Owner/Blog\n[remote "gitlab"]\n\turl = git@gitlab.com:me/blog.git\n');
    expect(githubRemotes(git)).toEqual(['me/blog', 'owner/blog']);
    expect(githubRemotes(join(home, 'nothing'))).toEqual([]);
  });
});

describe('saving one of your canvases\' settings', () => {
  /** A canvas that reads its settings from what it hears. */
  const HEARS = WHERE.replace("actions: { seen: { description: 'What open was given', run: () => seen } },", "actions: { seen: { description: 'What open was given', run: () => seen }, heard: { description: 'Its settings now', run: () => host.context()?.settings ?? null } },").replace('serve(canvas({', 'const host = serve(canvas({');

  it('writes settings.json with each project\'s remote, and refuses a project\'s canvas', async () => {
    writeMine('dash');
    await host.saveSettings('~dash', { projects: [{ folder: blog }], session: { instructions: 'Short posts.' } });
    const saved = JSON.parse(readFileSync(join(mine, 'dash', 'settings.json'), 'utf8'));
    expect(saved).toMatchObject({ version: 1, projects: [{ folder: blog, remote: 'github.com/me/blog' }], session: { instructions: 'Short posts.', permissionMode: null } });
    await expect(host.saveSettings('~dash', { session: { permissionMode: 'bypassPermissions' } } as never)).rejects.toMatchObject({ code: 'INVALID' });
    writeProject(blog, 'notes');
    await expect(host.saveSettings('notes', {})).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('passes its own settings to it while it runs, and stops it when its projects change', async () => {
    writeMine('dash', HEARS, { projects: 'none' });
    trustMine('~dash');
    await host.open(null, '~dash');
    host.shown(null, '~dash', null, 'light');
    await host.saveSettings('~dash', { projects: 'none', values: { tag: 'ai' } });
    let heard: unknown = null;
    for (let i = 0; i < 100 && JSON.stringify(heard) !== '{"tag":"ai"}'; i++) {
      heard = await host.action(null, '~dash', 'heard', null);
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(heard).toEqual({ tag: 'ai' });
    await host.saveSettings('~dash', { projects: [{ folder: site }], values: { tag: 'ai' } });
    expect(host.listMine().canvases[0]!.running).toBe(false);
  });
});

describe('a canvas\'s icon', () => {
  const SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16"/></svg>';

  it('draws its icon.svg, and an icon.svg change asks for no trust', () => {
    writeMine('dash', WHERE, { projects: 'none' });
    trustMine('~dash');
    writeFileSync(join(mine, 'dash', 'icon.svg'), SVG);
    const canvas = host.listMine().canvases[0]!;
    expect(canvas.icon).toMatchObject({ kind: 'svg' });
    expect(canvas.trusted).toBe(true);
    expect(host.list(blog).canvases[0]!.icon).toMatchObject({ kind: 'svg' });
  });

  it('takes the name in its settings, else in its definition once it ran, else none', async () => {
    writeMine('named', WHERE.replace("name: 'Where',", "name: 'Where',\n  icon: 'newspaper',"), { projects: 'none' });
    expect(host.listMine().canvases[0]!.icon).toBeNull();
    trustMine('~named');
    await host.open(null, '~named');
    expect(host.listMine().canvases[0]!.icon).toEqual({ kind: 'lucide', name: 'newspaper' });
    await host.saveSettings('~named', { projects: 'none', icon: 'rocket' });
    expect(host.listMine().canvases[0]!.icon).toEqual({ kind: 'lucide', name: 'rocket' });
  });

  it('falls back to its letter for an icon.svg that fails the check, and says why in its log', async () => {
    writeMine('bad', WHERE, { projects: 'none' });
    writeFileSync(join(mine, 'bad', 'icon.svg'), '<svg viewBox="0 0 24 24"><script>x()</script></svg>');
    expect(host.listMine().canvases[0]!.icon).toBeNull();
    trustMine('~bad');
    await host.open(null, '~bad');
    expect(host.log(null, '~bad').some((l) => l.from === 'seshboard' && l.level === 'warn' && l.text.includes('<script>') && l.text.includes('letter'))).toBe(true);
  });
});

describe('the trust hash of one of your canvases', () => {
  it('covers its Node scripts beside canvas.mjs, not its page, data or dependencies', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-hash-')));
    try {
      const dir = join(root, 'posts');
      const put = (rel: string, text: string) => {
        mkdirSync(join(dir, rel, '..'), { recursive: true });
        writeFileSync(join(dir, rel), text);
      };
      put('canvas.mjs', 'export {}');
      const hashOf = () => findCanvasesIn(root, true)[0]!.hash;
      // canvas.mjs alone: the same hash as a project's canvas, so trust given before still holds.
      expect(hashOf()).toBe(createHash('sha256').update('export {}').digest('hex'));
      expect(findCanvasesIn(root)[0]!.hash).toBe(hashOf());
      const before = hashOf();
      put('web/app.js', 'page');
      put('settings.json', '{}');
      put('icon.svg', '<svg/>');
      put('node_modules/x/index.js', 'dep');
      expect(hashOf()).toBe(before);
      put('lib/load.mjs', 'one');
      const withLib = hashOf();
      expect(withLib).not.toBe(before);
      put('lib/load.mjs', 'two');
      expect(hashOf()).not.toBe(withLib);
      // A project's canvas keeps canvas.mjs alone.
      expect(findCanvasesIn(root)[0]!.hash).toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
