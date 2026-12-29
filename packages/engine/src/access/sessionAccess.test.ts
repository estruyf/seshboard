import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readFolderAccess, rulePath } from './sessionAccess.ts';

const temp: string[] = [];
afterEach(() => temp.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A profile's config folder, a project and a home folder, with the settings given. */
function setup(files: { user?: unknown; project?: unknown; local?: unknown } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'seshboard-access-'));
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

  it('keeps another pattern as it is written, and has nothing for a rule without a path', () => {
    expect(rulePath('//Users/me/docs/*.md', base)).toBe('/Users/me/docs/*.md');
    expect(rulePath(undefined, base)).toBeNull();
    expect(rulePath(' ', base)).toBeNull();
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
      local: { permissions: { allow: ['Bash(npm test:*)', 'Read', `Read(/${fromRoot}/**)`] } },
    });
    const { folders } = readFolderAccess({ ...at, home, granted: [] });
    expect(folders).toContainEqual({ path: join(home, 'shared'), can: 'folder', from: 'user' });
    expect(folders).toContainEqual({ path: join(root, 'docs'), can: 'folder', from: 'project' });
    expect(folders).toContainEqual({ path: other, can: 'read', from: 'local' });
    // A command rule and a Read without a path name no folder.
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
