import { describe, expect, it } from 'vitest';
import { holdsEverything, normaliseFolder, offerFolder, tooBroadFolder, type FolderDisk } from './reachFolders.ts';

const HOME = '/Users/me';
/** A made-up disk: these folders and files exist, and these folders hold `.git`. */
function disk(folders: string[], files: string[] = [], repos: string[] = []): FolderDisk {
  return { kind: (p) => (folders.includes(p) ? 'folder' : files.includes(p) ? 'file' : null), isRepoRoot: (f) => repos.includes(f) };
}
const ALL = ['/', '/Users', HOME, `${HOME}/Developer`, `${HOME}/Developer/site`, `${HOME}/Developer/site/src`, `${HOME}/notes`, `${HOME}/.ssh`, `${HOME}/.config`, `${HOME}/.config/gh`, '/srv', '/srv/tools', '/srv/tools/bin', '/etc', '/tmp'];
const FILES = [`${HOME}/Developer/site/src/a.ts`, `${HOME}/notes/todo.md`, `${HOME}/.ssh/id_ed25519`, `${HOME}/.zshrc`, '/srv/tools/bin/run.sh', '/etc/hosts', `${HOME}/Developer/readme.md`];

describe('normaliseFolder', () => {
  it('resolves . and .. and drops a trailing separator', () => {
    expect(normaliseFolder('/srv/tools/', 'darwin')).toBe('/srv/tools');
    expect(normaliseFolder(' /srv/tools/bin/../ ', 'darwin')).toBe('/srv/tools');
    expect(normaliseFolder('C:\\work\\tools\\', 'win32')).toBe('C:\\work\\tools');
    expect(normaliseFolder('/', 'darwin')).toBe('/');
  });
});

describe('tooBroadFolder', () => {
  it('takes the root, the home folder and above, and folders right under the root as too broad', () => {
    for (const folder of ['/', '/Users', HOME, '/etc', '/tmp', '/srv']) expect(tooBroadFolder(folder, HOME, 'darwin'), folder).toBe(true);
    expect(holdsEverything('/Users', HOME, 'darwin')).toBe(true);
    expect(holdsEverything('/srv', HOME, 'darwin')).toBe(false);
  });

  it('takes the home folder’s containers and anything in a hidden folder at its top as too broad', () => {
    for (const folder of [`${HOME}/Developer`, `${HOME}/Documents`, `${HOME}/library/caches`, `${HOME}/.ssh`, `${HOME}/.config/gh`, '/usr/local', '/private/tmp']) expect(tooBroadFolder(folder, HOME, 'darwin'), folder).toBe(true);
  });

  it('allows a folder in those, or one deeper than the root', () => {
    for (const folder of [`${HOME}/Developer/site`, `${HOME}/notes`, `${HOME}/Documents/taxes`, '/srv/tools', '/usr/local/share/app']) expect(tooBroadFolder(folder, HOME, 'darwin'), folder).toBe(false);
  });

  it('reads Windows folders on Windows', () => {
    expect(tooBroadFolder('C:\\', 'C:\\Users\\me', 'win32')).toBe(true);
    expect(tooBroadFolder('C:\\Users', 'C:\\Users\\me', 'win32')).toBe(true);
    expect(tooBroadFolder('C:\\Users\\me\\AppData\\Roaming', 'C:\\Users\\me', 'win32')).toBe(true);
    expect(tooBroadFolder('C:\\work\\tools', 'C:\\Users\\me', 'win32')).toBe(false);
  });
});

describe('offerFolder', () => {
  it('offers the git repository’s root for a path in one', () => {
    const d = disk(ALL, FILES, [`${HOME}/Developer/site`]);
    expect(offerFolder(`${HOME}/Developer/site/src/a.ts`, HOME, 'darwin', d)).toBe(`${HOME}/Developer/site`);
    expect(offerFolder(`${HOME}/Developer/site/src`, HOME, 'darwin', d)).toBe(`${HOME}/Developer/site`);
  });

  it('offers the folder itself, or the file’s folder, outside a repository', () => {
    const d = disk(ALL, FILES);
    expect(offerFolder(`${HOME}/notes/todo.md`, HOME, 'darwin', d)).toBe(`${HOME}/notes`);
    expect(offerFolder('/srv/tools/bin', HOME, 'darwin', d)).toBe('/srv/tools/bin');
    expect(offerFolder('/srv/tools/bin/run.sh', HOME, 'darwin', d)).toBe('/srv/tools/bin');
  });

  it('takes the nearest folder that exists for a path that doesn’t yet', () => {
    expect(offerFolder('/srv/tools/new/deeper/file.txt', HOME, 'darwin', disk(ALL, FILES))).toBe('/srv/tools');
  });

  it('keeps the folder when the repository’s root is too broad (a home folder kept in git)', () => {
    expect(offerFolder(`${HOME}/notes/todo.md`, HOME, 'darwin', disk(ALL, FILES, [HOME]))).toBe(`${HOME}/notes`);
  });

  it('offers nothing that is too broad: the home folder, a container in it, a hidden folder, a system folder', () => {
    const d = disk(ALL, FILES);
    for (const path of [`${HOME}/.zshrc`, `${HOME}/.ssh/id_ed25519`, `${HOME}/.config/gh/hosts.yml`, `${HOME}/Developer/readme.md`, '/etc/hosts', '/tmp/x', HOME, '/']) expect(offerFolder(path, HOME, 'darwin', d), path).toBeNull();
  });
});
