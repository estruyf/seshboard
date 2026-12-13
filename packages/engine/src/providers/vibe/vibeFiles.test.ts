import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { rmSync, realpathSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { vibeSessionsDir, vibeSubagentCheck, vibeTrashPaths } from './vibeFiles.ts';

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

describe('vibeSubagentCheck', () => {
  // `listing-summary.json` as Vibe 3.2.3 writes it (checked live), trimmed to what tells the sessions apart. A subagent
  // has no `meta.json` at all.
  const summary = (id: string, parent: string | null, spawnKey: string | null) =>
    JSON.stringify({
      summary_version: 1,
      entry: {
        session_id: id,
        session: { id, rootSessionId: parent ?? id, parentSessionId: parent, title: null, preview: 'List the files' },
        metadata: { cwd: '/work/app', root_session_id: parent ?? id, parent_session_id: parent, subagent_spawn_key: spawnKey, subagent_template_digest: null, hook_bindings: [] },
      },
    });

  it('is true only for a session whose listing summary has a subagent_spawn_key, not for a fork with a parent', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-files-')));
    try {
      const dir = vibeSessionsDir(home);
      const put = (name: string, text: string) => {
        mkdirSync(join(dir, name), { recursive: true });
        writeFileSync(join(dir, name, 'listing-summary.json'), text);
      };
      put('main-1', summary('main-1', null, null));
      put('fork-1', summary('fork-1', 'main-1', null));
      put('child-1', summary('child-1', 'main-1', '1e0c1307-6b18-5c97-a719-756be272e383'));
      put('broken', '{not json');
      put('odd', '{"entry":{}}');
      mkdirSync(join(dir, 'nosummary'), { recursive: true });
      const check = vibeSubagentCheck(dir);
      expect(check('child-1')).toBe(true);
      for (const name of ['main-1', 'fork-1', 'broken', 'odd', 'nosummary', 'absent', '../x']) expect(check(name)).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('remembers a subagent, but reads a session that is not one again', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-files-')));
    try {
      const dir = vibeSessionsDir(home);
      mkdirSync(join(dir, 'late-1'), { recursive: true });
      const file = join(dir, 'late-1', 'listing-summary.json');
      const check = vibeSubagentCheck(dir);
      writeFileSync(file, summary('late-1', 'main-1', null));
      expect(check('late-1')).toBe(false);
      // Vibe wrote the key after the first read.
      writeFileSync(file, summary('late-1', 'main-1', 'key'));
      expect(check('late-1')).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('remembers what it read, but not a file that was missing', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibe-files-')));
    try {
      const dir = vibeSessionsDir(home);
      mkdirSync(join(dir, 'child-1'), { recursive: true });
      const check = vibeSubagentCheck(dir);
      // Not written yet: unknown, so listed, and asked again.
      expect(check('child-1')).toBe(false);
      writeFileSync(join(dir, 'child-1', 'listing-summary.json'), summary('child-1', 'main-1', 'key'));
      expect(check('child-1')).toBe(true);
      // Read once: the file going away doesn't change the answer.
      rmSync(join(dir, 'child-1', 'listing-summary.json'));
      expect(check('child-1')).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
