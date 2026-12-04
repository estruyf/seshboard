import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { rmSync, realpathSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { vibeSessionsDir, vibeTrashPaths } from './vibeFiles.ts';

const id = '9f1d5a4e-2b3c-4d5e-8f70-1a2b3c4d5e6f';

describe('vibeTrashPaths', () => {
  it("returns the session's folder under `logs/session/unified/`, and nothing else", () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-files-')));
    try {
      const folder = join(vibeSessionsDir(home), id, 'journal');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, '0001.jsonl'), '');
      expect(vibeTrashPaths(home, id)).toEqual([join(vibeSessionsDir(home), id)]);
      // Not Vibe's other files, another session's name, or the folders themselves.
      expect(vibeTrashPaths(home, 'logs')).toEqual([]);
      expect(vibeTrashPaths(home, 'other-session')).toEqual([]);
      expect(vibeTrashPaths(home, 'unified')).toEqual([]);
      expect(vibeTrashPaths(home, 'logs/session')).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('refuses an empty, relative or crossing id, and a session outside this home', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-files-')));
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-other-')));
    try {
      mkdirSync(join(vibeSessionsDir(other), id, 'journal'), { recursive: true });
      expect(vibeTrashPaths(home, '')).toEqual([]);
      expect(vibeTrashPaths(home, '../..')).toEqual([]);
      expect(vibeTrashPaths(home, `.${sep}${id}`)).toEqual([]);
      expect(vibeTrashPaths(home, `${id}/journal`)).toEqual([]);
      // Real, but in another home: the path under this one does not exist.
      expect(vibeTrashPaths(home, id)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('refuses a file in the session folder\'s place', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-files-')));
    try {
      mkdirSync(vibeSessionsDir(home), { recursive: true });
      writeFileSync(join(vibeSessionsDir(home), id), '');
      expect(vibeTrashPaths(home, id)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
