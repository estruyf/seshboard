import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { canSymlink } from './canSymlink.ts';
import { removeTree } from './removeTree.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-remove-'));
  dirs.push(dir);
  return dir;
};
const writable = (path: string) => (statSync(path).mode & 0o200) !== 0;
const refused = () => Object.assign(new Error('EPERM, Permission denied'), { code: 'EPERM' });

describe('removeTree', () => {
  it('deletes a folder whose files are read-only, as Electron on Windows refuses to at first', () => {
    const dir = join(tempDir(), 'clone');
    const object = join(dir, '.git', 'objects', 'ab', 'cdef');
    mkdirSync(join(dir, '.git', 'objects', 'ab'), { recursive: true });
    writeFileSync(object, 'x');
    chmodSync(object, 0o444);
    let tries = 0;
    removeTree(dir, (path) => {
      tries++;
      if (!writable(object)) throw refused();
      rmSync(path, { recursive: true, force: true });
    });
    expect(tries).toBe(2);
    expect(existsSync(dir)).toBe(false);
  });

  it('is quiet about a folder that is not there, and passes on what it cannot solve', () => {
    expect(() => removeTree(join(tempDir(), 'nothing'))).not.toThrow();
    expect(() => removeTree(tempDir(), () => { throw refused(); })).toThrow('EPERM');
  });

  it.skipIf(!canSymlink())('leaves the files a link points to as they are', () => {
    const outside = join(tempDir(), 'mine.txt');
    writeFileSync(outside, 'mine');
    chmodSync(outside, 0o444);
    const dir = join(tempDir(), 'clone');
    mkdirSync(dir);
    symlinkSync(outside, join(dir, 'link'));
    let first = true;
    removeTree(dir, (path) => {
      if (first) {
        first = false;
        throw refused();
      }
      rmSync(path, { recursive: true, force: true });
    });
    expect(existsSync(dir)).toBe(false);
    expect(writable(outside)).toBe(false);
  });
});
