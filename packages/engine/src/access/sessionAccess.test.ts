import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ANY_FOLDER } from '@seshboard/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { parseLiveAccess, readFolderAccess, rulePath } from './sessionAccess.ts';

const temp: string[] = [];
afterEach(() => temp.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A profile's config folder, a project and a home folder, with the settings given. */
function setup(files: { user?: unknown; project?: unknown; local?: unknown } = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'seshboard-access-')));
  temp.push(root);
  const [configDir, cwd, home] = [join(root, 'config'), join(root, 'app'), join(root, 'home')];
  mkdirSync(configDir);
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  const write = (path: string, value: unknown) => value !== undefined && writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  write(join(configDir, 'settings.json'), files.user);
  write(join(cwd, '.claude', 'settings.json'), files.project);
  write(join(cwd, '.claude', 'settings.local.json'), files.local);
  return { root, configDir, cwd, home };
}

describe('rulePath', () => {
  const base = { cwd: '/work/app', source: '/work/app', home: '/Users/me', platform: 'darwin' };

  it('reads a path as Claude Code does: // from the disk, ~/ from home, / from the settings, else from the session', () => {
    expect(rulePath('//Users/me/docs/**', base)).toBe('/Users/me/docs');
    expect(rulePath('~/notes/*', { ...base })).toBe(join('/Users/me', 'notes'));
    expect(rulePath('/src/**', { ...base, source: '/work/other' })).toBe(join('/work/other', 'src'));
    expect(rulePath('**', base)).toBe('/work/app');
  });

  it('keeps another pattern as it is written, and starts a plain path at the session, never at the settings', () => {
    expect(rulePath('//Users/me/docs/*.md', base)).toBe('/Users/me/docs/*.md');
    expect(rulePath('../docs/**', { ...base, source: '/Users/me/.claude' })).toBe(resolve('/work/docs'));
  });

  it('takes a tool alone and the root of the disk as any folder, and a star alone as the session’s own', () => {
    for (const any of [undefined, ' ', '//', '//**', '//*', '//**/*', '//**/', '//tmp/../**']) expect([any, rulePath(any, base)]).toEqual([any, ANY_FOLDER]);
    expect(rulePath('*', base)).toBe('/work/app');
    expect(rulePath('/**', { ...base, source: '/work/other' })).toBe(join('/work/other'));
    expect(rulePath('~', base)).toBe(join('/Users/me'));
  });

  it('writes one folder one way', () => {
    for (const same of ['//docs/**', '//docs/', '//docs/**/*', '//work/../docs/**', '//docs//**']) expect([same, rulePath(same, base)]).toEqual([same, '/docs']);
  });

  it('puts the drive back on Windows', () => {
    expect(rulePath('//c/Users/me/docs/**', { ...base, platform: 'win32' })).toBe('C:\\Users\\me\\docs');
  });
});

describe('readFolderAccess', () => {
  it('lists the folders each settings file adds, and says which', () => {
    // As Claude Code writes it: from the disk's root, on Windows with the drive as the first folder.
    const other = join(tmpdir(), 'x');
    const fromRoot = other.replace(/^([A-Za-z]):/, '/$1').replaceAll('\\', '/');
    const { root, home, ...at } = setup({
      user: { permissions: { additionalDirectories: ['~/shared'] } },
      project: { permissions: { additionalDirectories: ['../docs'] } },
      local: { permissions: { allow: ['Bash(npm test:*)', 'Read(*)', 'Write(~/w/**)', `Read(/${fromRoot}/**)`] } },
    });
    const { folders } = readFolderAccess({ ...at, home, granted: [] });
    expect(folders).toContainEqual({ path: join(home, 'shared'), can: 'folder', from: 'user' });
    expect(folders).toContainEqual({ path: join(root, 'docs'), can: 'folder', from: 'project' });
    expect(folders).toContainEqual({ path: other, can: 'read', from: 'local' });
    // A command rule names no folder, a star is the session's own, and Claude Code never matches Write(path).
    expect(folders).toHaveLength(3);
  });

  it('adds what you allowed for the session, once each with the most it allows, without its own folder', () => {
    const { root, home, ...at } = setup();
    const docs = join(root, 'docs');
    const { folders } = readFolderAccess({
      ...at,
      home,
      granted: [
        { type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Read', ruleContent: `${docs}/**`.replace(/^\//, '//') }, { toolName: 'Read', ruleContent: 'src/**' }] },
        { type: 'addDirectories', destination: 'session', directories: [docs, at.cwd] },
        { type: 'addRules', behavior: 'deny', destination: 'session', rules: [{ toolName: 'Read', ruleContent: '//secret/**' }] },
        { type: 'addDirectories', destination: 'session', directories: [join(root, 'secret')] },
        { type: 'addRules', behavior: 'deny', destination: 'session', rules: [{ toolName: 'Read', ruleContent: '../secret/**' }] },
      ],
    });
    expect(folders).toEqual([{ path: docs, can: 'folder', from: 'session' }]);
  });

  it('puts any folder first for a file tool allowed without a path', () => {
    const { root, ...at } = setup({ user: { permissions: { allow: ['Write', 'Read'], additionalDirectories: ['~', 'extra'] } } });
    expect(readFolderAccess({ ...at, granted: [] }).folders).toEqual([
      { path: ANY_FOLDER, can: 'edit', from: 'user' },
      { path: join(at.configDir, 'extra'), can: 'folder', from: 'user' },
      { path: join(root, 'home'), can: 'folder', from: 'user' },
    ]);
  });

  it('counts the other file tools only without a path, and no tool with an odd name', () => {
    const any = (...allow: string[]) => readFolderAccess({ ...setup({ user: { permissions: { allow } } }), granted: [] }).folders.map((f) => `${f.path} ${f.can}`);
    expect(any('NotebookEdit')).toEqual(['* edit']);
    for (const tool of ['Grep', 'Glob']) expect(any(tool)).toEqual(['* read']);
    expect(any('Glob(~/x/**)', 'NotebookEdit(~/x/**)', 'constructor', 'toString(x)', '__proto__')).toEqual([]);
  });

  it('leaves out what a deny or ask rule covers, in whichever file', () => {
    const { root, ...at } = setup({
      user: { permissions: { allow: ['Read', 'Read(~/a/**)', 'Edit(~/b/**)', 'Edit(~/c/**)'], additionalDirectories: ['~/d', '~/e'] } },
      project: { permissions: { ask: ['Read(~/a/**)', 'Edit(~/d/**)'] } },
      local: { permissions: { deny: ['Edit(~/b/**)', 'Read(~/c/private/**)', 'Write', 'Read(~/e)'] } },
    });
    const home = (name: string) => join(root, 'home', name);
    expect(readFolderAccess({ ...at, granted: [] }).folders).toEqual([
      { path: ANY_FOLDER, can: 'read', from: 'user' },
      { path: home('c'), can: 'edit', from: 'user' },
      { path: home('d'), can: 'read', from: 'user' },
    ]);
  });

  it('keeps an added folder that only asks before it reads, and drops an edit rule where reading is denied', () => {
    const { root, ...at } = setup({ user: { permissions: { allow: ['Edit(~/b/**)'], additionalDirectories: ['~/a/../a/', '~/c'], ask: ['Read(~/a/**)', 'Read(~/c)', 'Edit(~/c)'], deny: ['Read(~/b)'] } } });
    expect(readFolderAccess({ ...at, granted: [] }).folders).toEqual([{ path: join(root, 'home', 'a'), can: 'folder', from: 'user' }]);
  });

  it('reads your settings for the project at the main checkout too, from a worktree and a folder inside it', () => {
    const { root, configDir, cwd, home } = setup({ local: { permissions: { additionalDirectories: ['../docs'] }, sandbox: { enabled: true } } });
    const worktree = join(cwd, '.claude', 'worktrees', 'one');
    mkdirSync(join(cwd, '.git', 'worktrees', 'one'), { recursive: true });
    mkdirSync(join(worktree, 'sub'), { recursive: true });
    mkdirSync(join(cwd, 'inner'));
    writeFileSync(join(worktree, '.git'), `gitdir: ${join(cwd, '.git', 'worktrees', 'one')}\n`);
    const read = (folder: string, platform = 'darwin') => readFolderAccess({ configDir, cwd: folder, home, granted: [], platform });
    expect(read(cwd).folders).toEqual([{ path: join(root, 'docs'), can: 'folder', from: 'local' }]);
    for (const folder of [worktree, join(worktree, 'sub'), join(cwd, 'inner')]) {
      expect(read(folder).folders.map((f) => f.from)).toEqual(['local']);
      expect(read(folder).sandbox).toBe(true);
      expect(read(folder, 'win32')).toEqual({ folders: [], rules: [], sandbox: false });
    }
    // A single slash starts at the session's folder there too, and the main checkout's file wins over an older one.
    writeFileSync(join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: ['Read(/../two/**)'] }, sandbox: { enabled: false } }));
    mkdirSync(join(worktree, '.claude'));
    writeFileSync(join(worktree, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['../old'] }, sandbox: { enabled: true } }));
    expect(read(worktree)).toEqual({
      folders: [{ path: join(cwd, '.claude', 'worktrees', 'old'), can: 'folder', from: 'local' }, { path: join(cwd, '.claude', 'worktrees', 'two'), can: 'read', from: 'local' }],
      rules: [{ rule: 'Read(/../two/**)', behavior: 'allow', from: 'local', ignored: false }],
      sandbox: false,
    });
    // Not when the repository is the home folder.
    expect(readFolderAccess({ configDir, cwd: join(cwd, 'inner'), home: cwd, granted: [], platform: 'darwin' }).folders).toEqual([]);
    expect(readFolderAccess({ configDir, cwd: worktree, home: cwd, granted: [], platform: 'darwin' }).folders.map((f) => f.path)).toEqual([join(cwd, '.claude', 'worktrees', 'old')]);
  });

  it('lists what you added in the panel with where, and keeps the row when a rule blocks it', () => {
    const { root, ...at } = setup({ user: { permissions: { additionalDirectories: ['~/both'], allow: ['Edit(~/more/**)'], deny: ['Read(~/no/**)'], ask: ['Edit(~/look)', 'Read(~/ask)', 'Edit(~/ask)'] } } });
    const home = (name: string) => join(root, 'home', name);
    const { folders } = readFolderAccess({ ...at, granted: [], added: { session: [home('both'), home('no'), home('look'), home('ask')], project: [home('more'), at.cwd] } });
    expect(folders).toEqual([
      { path: home('ask'), can: 'asks', from: 'added', added: 'session' },
      { path: home('both'), can: 'folder', from: 'added', added: 'session' },
      { path: home('look'), can: 'read', from: 'added', added: 'session' },
      // A rule gives more than you added: the row says so, and what you added can still go.
      { path: home('more'), can: 'edit', from: 'user', added: 'project' },
      { path: home('no'), can: 'blocked', from: 'added', added: 'session' },
    ]);
  });

  it('lists every rule of the settings files and of the cards', () => {
    const { root: _root, ...at } = setup({ user: { permissions: { allow: ['Bash(npm test:*)'], deny: ['WebFetch'] } }, project: { permissions: { ask: ['Bash(git push:*)'] } } });
    const granted = [{ type: 'addRules' as const, behavior: 'allow' as const, destination: 'session' as const, rules: [{ toolName: 'Bash', ruleContent: 'ls' }, { toolName: 'WebSearch' }] }];
    expect(readFolderAccess({ ...at, granted }).rules.map((r) => `${r.behavior} ${r.rule} ${r.from}`)).toEqual([
      'allow Bash(npm test:*) user',
      'deny WebFetch user',
      'ask Bash(git push:*) project',
      'allow Bash(ls) session',
      'allow WebSearch session',
    ]);
  });

  it('takes the rules from the running Claude Code, with the organisation’s own', () => {
    const { root, ...at } = setup({ user: { permissions: { allow: ['Read(~/a/**)'], additionalDirectories: ['~/b'] } } });
    const home = (name: string) => join(root, 'home', name);
    const answer = (managedOnly: boolean) =>
      parseLiveAccess({
        state: {
          rules: [
            { rule: 'Read(~/a/**)', behavior: 'allow', source: 'userSettings', editability: 'persistent', ...(managedOnly ? { notInEffect: true } : {}) },
            { rule: 'Read(~/b/**)', behavior: 'deny', source: 'policySettings', editability: 'readonly' },
            { rule: 'mcp__browser__open', behavior: 'allow', source: 'cliArg', editability: 'session' },
            { rule: 'x', behavior: 'allow', source: 'mcpMount', editability: 'readonly' },
            { rule: 7, behavior: 'allow', source: 'session' },
            { rule: 'y', behavior: 'maybe', source: 'session' },
          ],
          workspaceDirectories: [{ path: home('org'), source: 'policySettings' }, { path: home('b'), source: 'userSettings' }],
          managedOnly,
        },
      });
    const read = (managedOnly: boolean) => readFolderAccess({ ...at, granted: [], live: answer(managedOnly) });
    expect(read(false).rules.map((r) => r.from)).toEqual(['user', 'managed', 'seshboard', 'claude']);
    expect(read(false).folders).toEqual([{ path: home('a'), can: 'read', from: 'user' }, { path: home('org'), can: 'folder', from: 'managed' }]);
    // Only its own rules count: yours opens nothing, on a card neither, and blocks nothing.
    const card = (behavior: 'allow' | 'deny', toolName: string, name: string) => ({ type: 'addRules' as const, behavior, destination: 'session' as const, rules: [{ toolName, ruleContent: `~/${name}/**` }] });
    const granted = [card('allow', 'Read', 'card'), card('deny', 'Read', 'org')];
    expect(readFolderAccess({ ...at, granted, live: answer(true) }).folders).toEqual([{ path: home('org'), can: 'folder', from: 'managed' }]);
    expect(readFolderAccess({ ...at, granted, live: answer(false) }).folders.map((f) => f.path)).toEqual([home('a'), home('card')]);
    expect(read(true).folders).toEqual([{ path: home('org'), can: 'folder', from: 'managed' }]);
    expect(read(true).rules[0]).toMatchObject({ ignored: true });
    // Every source it names, and only the organisation's directories: the others come from their own place.
    const sources = ['projectSettings', 'localSettings', 'session', 'command', 'flagSettings', 'new-one'];
    const named = parseLiveAccess({ state: { rules: sources.map((source) => ({ rule: 'x', behavior: 'ask', source })), workspaceDirectories: [{ path: home('flag'), source: 'localSettings' }] } });
    expect([named?.rules.map((r) => r.from), named?.managedDirectories]).toEqual([['project', 'local', 'session', 'session', 'seshboard', 'claude'], []]);
    // A settings file it couldn't read counts for nothing.
    const skipped = parseLiveAccess({ state: { rules: [], errors: [{ file: join(at.configDir, 'settings.json'), path: 'x', message: 'no' }] } });
    expect(readFolderAccess({ ...at, granted: [], live: skipped }).folders).toEqual([]);
    for (const odd of [null, undefined, {}, { state: { rules: 'no' } }]) expect(parseLiveAccess(odd)).toBeNull();
  });

  it('says whether the sandbox is on, the later settings file first, and does without broken files', () => {
    const on = { sandbox: { enabled: true } };
    const read = (files: Parameters<typeof setup>[0], platform = 'darwin') => {
      const { configDir, cwd, home } = setup(files);
      return readFolderAccess({ configDir, cwd, home, granted: [], platform });
    };
    expect(read({ user: on }).sandbox).toBe(true);
    expect(read({ user: on }, 'win32').sandbox).toBe(false);
    expect(read({ user: on, local: { sandbox: { enabled: false } } }).sandbox).toBe(false);
    expect(read({ user: '{ broken', project: [], local: { permissions: { allow: 'Read', additionalDirectories: [1, ''] } } })).toEqual({ folders: [], rules: [], sandbox: false });
  });
});
