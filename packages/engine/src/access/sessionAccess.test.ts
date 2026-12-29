import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ANY_FOLDER } from '@seshboard/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { readFolderAccess, rulePath } from './sessionAccess.ts';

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
    for (const any of [undefined, ' ', '//', '//**', '//*', '//**/*', '//tmp/../**']) expect([any, rulePath(any, base)]).toEqual([any, ANY_FOLDER]);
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
      expect(read(folder, 'win32')).toEqual({ folders: [], sandbox: false });
    }
  });

  it('says whether the sandbox is on, the later settings file first, and does without broken files', () => {
    const on = { sandbox: { enabled: true } };
    const read = (files: Parameters<typeof setup>[0]) => {
      const { configDir, cwd, home } = setup(files);
      return readFolderAccess({ configDir, cwd, home, granted: [] });
    };
    expect(read({ user: on }).sandbox).toBe(true);
    expect(read({ user: on, local: { sandbox: { enabled: false } } }).sandbox).toBe(false);
    expect(read({ user: '{ broken', project: [], local: { permissions: { allow: 'Read', additionalDirectories: [1, ''] } } })).toEqual({ folders: [], sandbox: false });
  });
});
