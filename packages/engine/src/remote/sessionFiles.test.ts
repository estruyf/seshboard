import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TranscriptMessage } from '@seshboard/protocol';
import { canSymlink } from '../util/canSymlink.ts';
import { inScratchpad, opensThere, sessionFiles, sharesText, writtenPaths } from './sessionFiles.ts';

const SESSION = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-session-files-')));
  cleanups.push(dir);
  return dir;
}

/** A Write call and its result, as one assistant and one user message. `result: null` is a call still waiting. */
function write(id: string, path: string, result: 'ok' | 'error' | null = 'ok'): TranscriptMessage[] {
  const call: TranscriptMessage = { uuid: `${id}-call`, role: 'assistant', timestamp: 1, parentToolUseId: null, model: null, blocks: [{ type: 'tool_use', id, name: 'Write', input: { file_path: path, content: 'x' }, truncated: false }] };
  if (!result) return [call];
  return [call, { uuid: `${id}-result`, role: 'user', timestamp: 2, parentToolUseId: null, model: null, blocks: [{ type: 'tool_result', toolUseId: id, isError: result === 'error', text: '', truncated: false, images: [] }] }];
}

const says = (text: string): TranscriptMessage => ({ uuid: 'said', role: 'assistant', timestamp: 3, parentToolUseId: null, model: null, blocks: [{ type: 'text', text }] });

describe('writtenPaths', () => {
  it('keeps the Write calls that finished without an error', () => {
    const messages = [...write('t1', '/a/done.md'), ...write('t2', '/a/failed.md', 'error'), ...write('t3', '/a/waiting.md', null), ...write('t4', 'relative.md')];
    expect([...writtenPaths(messages)]).toEqual([resolve('/a/done.md')]);
  });

  it('ignores other tools that name a path', () => {
    const read: TranscriptMessage = { uuid: 'r', role: 'assistant', timestamp: 1, parentToolUseId: null, model: null, blocks: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/etc/hosts.txt' }, truncated: false }] };
    const done: TranscriptMessage = { uuid: 'd', role: 'user', timestamp: 2, parentToolUseId: null, model: null, blocks: [{ type: 'tool_result', toolUseId: 'r1', isError: false, text: '', truncated: false, images: [] }] };
    expect(writtenPaths([read, done]).size).toBe(0);
  });
});

describe('inScratchpad', () => {
  const root = join(tmpdir(), 'root');
  const pad = (session: string, ...rest: string[]) => join(root, 'claude-501', '-Users-me-web', session, 'scratchpad', ...rest);

  it('takes a file in the session own scratchpad, at any depth', () => {
    expect(inScratchpad(pad(SESSION, 'review.md'), SESSION, [root])).toBe(true);
    expect(inScratchpad(pad(SESSION, 'shots', 'home.png'), SESSION, [root])).toBe(true);
  });

  it('refuses another session, the scratchpad folder itself, other folders and other roots', () => {
    expect(inScratchpad(pad(OTHER, 'review.md'), SESSION, [root])).toBe(false);
    expect(inScratchpad(pad(SESSION), SESSION, [root])).toBe(false);
    expect(inScratchpad(join(root, 'claude-501', '-Users-me-web', SESSION, 'notes', 'a.md'), SESSION, [root])).toBe(false);
    expect(inScratchpad(join(root, 'other', '-Users-me-web', SESSION, 'scratchpad', 'a.md'), SESSION, [root])).toBe(false);
    expect(inScratchpad(pad(SESSION, 'review.md'), SESSION, [join(tmpdir(), 'elsewhere')])).toBe(false);
    expect(inScratchpad(join(root, '..', 'x', 'claude-501', 'p', SESSION, 'scratchpad', 'a.md'), SESSION, [root])).toBe(false);
  });
});

/** What a device gets for `path`: the file and whose it is, or null. */
async function ask(path: string, messages: TranscriptMessage[], options: { id?: string; folder?: string | null; roots?: string[]; home?: string } = {}) {
  const [found] = await sessionFiles([path], { id: options.id ?? SESSION, folder: options.folder ?? null, transcript: async () => messages, scratchpadRoots: async () => options.roots ?? [], ...(options.home ? { home: options.home } : {}) });
  return found;
}

describe('sessionFiles', () => {
  it('gives a file Claude wrote, and nothing for every other path', async () => {
    const dir = tempDir();
    const written = join(dir, 'report.md');
    const named = join(dir, 'named.md');
    writeFileSync(written, '# Report');
    writeFileSync(named, 'secret');
    const messages = [...write('t1', written), ...write('t2', join(dir, 'gone.md')), says(`See ${named}`)];
    expect(await ask(written, messages)).toEqual({ file: written, from: 'session' });
    // Named in a reply only, written but gone, a folder, a relative path without a session folder.
    expect(await ask(named, messages)).toBeNull();
    expect(await ask(join(dir, 'gone.md'), messages)).toBeNull();
    expect(await ask(dir, write('t3', dir))).toBeNull();
    expect(await ask('report.md', messages)).toBeNull();
  });

  it('gives the project’s files, and a file git ignores only when the session wrote it', async () => {
    const home = tempDir();
    const folder = join(home, 'web');
    mkdirSync(join(folder, 'dist'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: folder });
    writeFileSync(join(folder, '.gitignore'), 'dist/\n');
    for (const name of ['ride.zwo', 'dist/mine.html', 'dist/other.html']) writeFileSync(join(folder, name), 'x');
    const messages = write('t1', join(folder, 'dist', 'mine.html'));
    expect(await ask('ride.zwo', messages, { folder, home })).toEqual({ file: join(folder, 'ride.zwo'), from: 'project' });
    expect(await ask('dist/mine.html', messages, { folder, home })).toEqual({ file: join(folder, 'dist', 'mine.html'), from: 'session' });
    expect(await ask('~/web/dist/mine.html', messages, { folder, home })).toEqual({ file: join(folder, 'dist', 'mine.html'), from: 'session' });
    expect(await ask('dist/other.html', messages, { folder, home })).toBeNull();
  });

  it('refuses a written path that became a link', async () => {
    if (!canSymlink()) return;
    const dir = tempDir();
    const secret = join(dir, 'secret.md');
    const written = join(dir, 'report.md');
    writeFileSync(secret, 'secret');
    symlinkSync(secret, written);
    expect(await ask(written, write('t1', written))).toBeNull();
  });

  it('gives a file in the session scratchpad without a Write, and not through a link out of it', async () => {
    const root = tempDir();
    const pad = join(root, 'claude-501', '-Users-me-web', SESSION, 'scratchpad');
    mkdirSync(pad, { recursive: true });
    writeFileSync(join(pad, 'review.md'), '# Review');
    expect(await ask(join(pad, 'review.md'), [], { roots: [root] })).toEqual({ file: join(pad, 'review.md'), from: 'session' });
    expect(await ask(join(pad, 'review.md'), [], { id: OTHER, roots: [root] })).toBeNull();
    // A folder in the scratchpad that links elsewhere: the real path is outside it.
    if (!canSymlink()) return;
    const outside = tempDir();
    writeFileSync(join(outside, 'secret.md'), 'secret');
    symlinkSync(outside, join(pad, 'out'));
    expect(await ask(join(pad, 'out', 'secret.md'), [], { roots: [root] })).toBeNull();
  });
});

describe('opensThere', () => {
  it('says yes to what files.read or files.image opens', async () => {
    const dir = tempDir();
    const file = (name: string, content: string | Buffer) => (writeFileSync(join(dir, name), content), join(dir, name));
    expect(await opensThere({ file: file('a.md', ''), from: 'project' })).toBe(true);
    expect(await opensThere({ file: file('a.png', ''), from: 'project' })).toBe(true);
    expect(await opensThere({ file: file('a.zwo', '<workout_file/>'), from: 'project' })).toBe(true);
    expect(await opensThere({ file: file('a.pdf', Buffer.from([0x25, 0, 0x31])), from: 'project' })).toBe(false);
    expect(await opensThere({ file: join(dir, 'gone.zwo'), from: 'project' })).toBe(false);
    // An .env the session wrote stays as it was: its text never went to another device.
    const env = { file: file('.env', 'KEY=1'), from: 'session' as const };
    expect(sharesText(env)).toBe(false);
    expect(await opensThere(env)).toBe(false);
  });
});
