import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ClaudeAppLinks, changedParents, claudeAppDirs, linkOf, parentsByTranscript } from './claudeAppLinks.ts';

// Shaped like the Claude app's own files: a parent another session spawned but you detached, its spawned tasks, one of
// them with a task of its own, and a fork.
const file = (local: string, cli: string, extra: Record<string, unknown> = {}) => ({ sessionId: `local_${local}`, cliSessionId: cli, title: local, cwd: '/repo', ...extra });
const spawned = (parent: string) => ({ spawnedFrom: { sessionId: `local_${parent}`, taskId: 'task_1', title: 'A task', sideSession: true, name: 'a-task' } });

describe('linkOf', () => {
  it('takes the parent from spawnedFrom, else forkedFromSessionId', () => {
    expect(linkOf(file('b', 'cli-b', spawned('a')))).toEqual({ localId: 'local_b', transcriptId: 'cli-b', parentLocalId: 'local_a' });
    expect(linkOf(file('c', 'cli-c', { forkedFromSessionId: 'local_a' }))?.parentLocalId).toBe('local_a');
    expect(linkOf(file('d', 'cli-d'))?.parentLocalId).toBeNull();
  });

  it('leaves out a parent you detached in the Claude app', () => {
    expect(linkOf(file('b', 'cli-b', { ...spawned('a'), lineageDetached: true }))?.parentLocalId).toBeNull();
  });

  it('skips files without a transcript and what is not a session', () => {
    expect(linkOf({ sessionId: 'local_x' })).toBeNull();
    expect(linkOf(null)).toBeNull();
    expect(linkOf([1, 2])).toBeNull();
    expect(linkOf(file('b', 'cli-b', { spawnedFrom: 'local_a' }))?.parentLocalId).toBeNull();
  });
});

describe('parentsByTranscript', () => {
  it('maps transcripts to their parent transcript, levels deep, and leaves out a deleted parent', () => {
    const links = [
      linkOf(file('root', 'cli-root', { ...spawned('gone'), lineageDetached: true })),
      linkOf(file('t1', 'cli-t1', spawned('root'))),
      linkOf(file('t2', 'cli-t2', spawned('root'))),
      linkOf(file('t3', 'cli-t3', spawned('t2'))),
      linkOf(file('orphan', 'cli-orphan', spawned('deleted'))),
    ].filter((l) => l !== null);
    expect(Object.fromEntries(parentsByTranscript(links))).toEqual({ 'cli-t1': 'cli-root', 'cli-t2': 'cli-root', 'cli-t3': 'cli-t2' });
  });

  it('says which transcripts changed parent', () => {
    expect(changedParents(new Map([['a', 'p'], ['b', 'p']]), new Map([['a', 'p'], ['b', 'q'], ['c', 'p']])).sort()).toEqual(['b', 'c']);
  });
});

describe('claudeAppDirs', () => {
  it('uses each platform\'s data folder, or the override', () => {
    expect(claudeAppDirs('darwin', {}, '/Users/me')).toEqual([join('/Users/me', 'Library', 'Application Support', 'Claude')]);
    expect(claudeAppDirs('win32', { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'C:\\Users\\me')).toEqual([join('C:\\Users\\me\\AppData\\Roaming', 'Claude')]);
    expect(claudeAppDirs('linux', {}, '/home/me')).toEqual([join('/home/me', '.config', 'Claude')]);
    expect(claudeAppDirs('linux', { SESHBOARD_CLAUDE_APP_DIR: '/tmp/app' }, '/home/me')).toEqual(['/tmp/app']);
  });
});

describe('ClaudeAppLinks', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('reads the files, tells which sessions changed, and drops a link when its file goes', async () => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'seshboard-claude-app-')));
    const folder = join(dir, 'claude-code-sessions', 'account', 'org');
    mkdirSync(folder, { recursive: true });
    const write = (local: string, body: unknown) => writeFileSync(join(folder, `local_${local}.json`), JSON.stringify(body));
    write('root', file('root', 'cli-root'));
    write('t1', file('t1', 'cli-t1', spawned('root')));
    writeFileSync(join(folder, 'scheduled-tasks.json'), '{}');
    writeFileSync(join(folder, 'local_broken.json'), '{ not json');

    const changes: string[][] = [];
    const links = new ClaudeAppLinks({ dirs: [dir], log: () => {}, onChange: (ids) => changes.push(ids) });
    await links.scan();
    expect(links.parentOf('cli-t1')).toBe('cli-root');
    expect(links.parentOf('cli-root')).toBeNull();
    expect(changes).toEqual([['cli-t1']]);

    // Nothing changed: nothing to tell.
    await links.scan();
    expect(changes).toHaveLength(1);

    write('t2', file('t2', 'cli-t2', spawned('root')));
    rmSync(join(folder, 'local_t1.json'));
    await links.scan();
    expect(links.parentOf('cli-t2')).toBe('cli-root');
    expect(links.parentOf('cli-t1')).toBeNull();
    expect(changes[1]?.sort()).toEqual(['cli-t1', 'cli-t2']);
  });

  it('finds nothing, and says nothing, without the Claude app', async () => {
    const changes: string[][] = [];
    const links = new ClaudeAppLinks({ dirs: [join(tmpdir(), 'seshboard-no-claude-app')], log: () => {}, onChange: (ids) => changes.push(ids) });
    await links.scan();
    expect(changes).toEqual([]);
  });
});
