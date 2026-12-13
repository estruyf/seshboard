import { describe, expect, it } from 'vitest';
import { vibeFirstPrompt, vibeItemId, vibeMessages } from './vibeEvents.ts';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import type { HistoryItem } from './vibeProtocol.ts';

const message = (id: string, turnId: string, role: 'user' | 'assistant', text: string, at = 1_762_400_000_000): HistoryItem => ({ id, turnId, createdAt: at, type: 'message', role, content: [{ type: 'text', text }] });

const effect = (id: string, turnId: string, toolName: string, input: unknown, status: string, outputText = '', at = 1_762_400_000_000): HistoryItem => ({ id, turnId, createdAt: at, type: 'effect', detail: { toolName, input }, state: { status, outputText } });

const firstBlock = (m: RawSessionMessage) => (m.message as { content: Array<{ type: string }> }).content[0]!;

const messages = (...items: HistoryItem[]) => vibeMessages(items, null);

describe('vibeMessages', () => {
  it('turns prompts and replies into user and assistant messages, with the session model on the replies', () => {
    const out = vibeMessages([message('a1', 't1', 'user', 'Fix the parser'), message('a2', 't1', 'assistant', 'Done.')], 'mistral-large-latest');
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ type: 'user', uuid: 't1~a1', message: { role: 'user', content: [{ type: 'text', text: 'Fix the parser' }] }, timestamp: new Date(1_762_400_000_000).toISOString() });
    expect(out[1]).toMatchObject({ type: 'assistant', uuid: 't1~a2', message: { role: 'assistant', model: 'mistral-large-latest', content: [{ type: 'text', text: 'Done.' }] } });
  });

  it("joins a message's text blocks, and skips empty ones", () => {
    const out = messages({ id: 'a1', turnId: 't1', createdAt: 1, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'One' }, { type: 'text', text: '' }, { type: 'text', text: 'Two' }] } as HistoryItem);
    expect(out[0]!.message).toMatchObject({ content: [{ type: 'text', text: 'One' }, { type: 'text', text: 'Two' }] });
  });

  it('maps the shell tools to Bash, a file read to Read, an edit to Edit, a write to Write and grep to Grep, by exact name', () => {
    const out = messages(
      effect('c1', 't1', 'file_system.bash', { command: 'ls -la' }, 'completed', 'total 0'),
      effect('c2', 't2', 'read_file', { file_path: '/work/app/index.ts' }, 'completed', 'export {}'),
      effect('c3', 't3', 'edit', { file_path: '/work/app/index.ts', old_string: 'a', new_string: 'b' }, 'completed', 'Updated /work/app/index.ts'),
      effect('c4', 't4', 'git_bash', { command: 'git status' }, 'completed', 'clean'),
      effect('c5', 't5', 'powershell', { command: 'dir' }, 'completed', 'ok'),
      effect('c6', 't6', 'file_system.write_file', { file_path: '/work/app/new.ts', content: 'export {}' }, 'completed', 'Wrote /work/app/new.ts'),
      effect('c7', 't7', 'file_system.grep', { pattern: 'total', path: 'src' }, 'completed', 'src/total.ts:1'),
    );
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } });
    expect(firstBlock(out[2]!)).toMatchObject({ type: 'tool_use', name: 'Read', input: { file_path: '/work/app/index.ts' } });
    expect(firstBlock(out[4]!)).toMatchObject({ type: 'tool_use', name: 'Edit', input: { file_path: '/work/app/index.ts', old_string: 'a', new_string: 'b' } });
    expect(firstBlock(out[6]!)).toMatchObject({ type: 'tool_use', name: 'Bash', input: { command: 'git status' } });
    expect(firstBlock(out[8]!)).toMatchObject({ type: 'tool_use', name: 'Bash', input: { command: 'dir' } });
    expect(firstBlock(out[10]!)).toMatchObject({ type: 'tool_use', name: 'Write', input: { file_path: '/work/app/new.ts', content: 'export {}' } });
    expect(firstBlock(out[12]!)).toMatchObject({ type: 'tool_use', name: 'Grep', input: { pattern: 'total', path: 'src' } });
  });

  it('maps nothing by substring: a name that only contains a word keeps Vibe\'s generic card', () => {
    const out = messages(effect('c1', 't1', 'file_system.read_thread', { path: '/work/threads/1' }, 'completed', 'ok'), effect('c2', 't2', 'file_system.editor', { path: '/work/app' }, 'completed', 'ok'));
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'file_system.read_thread' });
    expect(firstBlock(out[2]!)).toMatchObject({ type: 'tool_use', name: 'file_system.editor' });
  });

  it('leaves an effect without a time without a timestamp, and never stamps it 0', () => {
    const out = messages(
      { id: 'c1', turnId: 't1', type: 'effect', detail: { toolName: 'file_system.bash', input: { command: 'ls' } }, state: { status: 'completed', outputText: 'ok' } } as HistoryItem,
      effect('c2', 't2', 'file_system.bash', { command: 'ls' }, 'completed', 'ok', 1_762_400_000_000),
    );
    expect(out[0]!.timestamp).toBeUndefined();
    expect(out[2]!.timestamp).toBe(new Date(1_762_400_000_000).toISOString());
    expect(out.filter((m) => m.timestamp === '1970-01-01T00:00:00.000Z')).toEqual([]);
  });

  it('leaves a running call without its result, and marks a failed one', () => {
    const out = messages(effect('c1', 't1', 'file_system.bash', { command: 'nope' }, 'running'), effect('c2', 't2', 'file_system.bash', { command: 'nope' }, 'failed', 'exit 1'));
    expect(out).toHaveLength(3);
    expect(firstBlock(out[1]!)).toMatchObject({ type: 'tool_use', name: 'Bash' });
    expect(firstBlock(out[2]!)).toMatchObject({ type: 'tool_result', is_error: true, content: 'exit 1' });
  });

  it('holds a call waiting on approval as running, with no result yet', () => {
    const out = messages(effect('c1', 't1', 'file_system.bash', { command: 'rm x' }, 'blocked'));
    expect(out).toHaveLength(1);
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'Bash' });
  });

  it("shows a failed call's error, and why a call was cancelled or skipped, as errors", () => {
    const failed = { ...effect('c1', 't1', 'file_system.bash', { command: 'nope' }, 'failed'), state: { status: 'failed', error: { message: 'Command not found' }, outputText: '' } } as HistoryItem;
    const partial = { ...effect('c2', 't2', 'file_system.bash', { command: 'nope' }, 'failed', 'half'), state: { status: 'failed', error: { message: 'Timed out' }, outputText: 'half' } } as HistoryItem;
    const cancelled = { ...effect('c3', 't3', 'file_system.bash', { command: 'x' }, 'cancelled'), state: { status: 'cancelled', reason: 'Turn interrupted' } } as HistoryItem;
    const skipped = { ...effect('c4', 't4', 'file_system.bash', { command: 'x' }, 'skipped'), state: { status: 'skipped', reason: 'Denied by the user' } } as HistoryItem;
    const out = messages(failed, partial, cancelled, skipped);
    expect(out.filter((m) => m.type === 'user').map((m) => firstBlock(m))).toMatchObject([
      { type: 'tool_result', is_error: true, content: 'Command not found' },
      { type: 'tool_result', is_error: true, content: 'half\nTimed out' },
      { type: 'tool_result', is_error: true, content: 'Turn interrupted' },
      { type: 'tool_result', is_error: true, content: 'Denied by the user' },
    ]);
  });

  it('leaves system entries out of the transcript, and out of the first prompt', () => {
    const system = { id: 's1', turnId: 't1', createdAt: 1, type: 'message', role: 'system', content: [{ type: 'text', text: 'You are Vibe.' }] } as HistoryItem;
    expect(messages(system, message('a1', 't1', 'user', 'Hi')).map((m) => m.uuid)).toEqual(['t1~a1']);
    expect(vibeFirstPrompt([system, message('a1', 't1', 'user', 'Hi')])).toBe('Hi');
  });

  it("keeps another tool as the generic card, named after Vibe's tool", () => {
    const out = messages(effect('c1', 't1', 'web.search', { query: 'mistral' }, 'completed', 'found'));
    expect(firstBlock(out[0]!)).toMatchObject({ type: 'tool_use', name: 'web.search', input: { query: 'mistral' } });
  });

  it("reads loosely: a shape it doesn't know is left out, and none of it throws", () => {
    const items = [null, {}, { type: 'someday' }, { id: 'x', type: 'message' }, { id: 'y', type: 'effect' }, { id: 'z', type: 'effect', detail: {} }, 'text'] as unknown as HistoryItem[];
    expect(vibeMessages(items, null)).toEqual([]);
  });

  it('gives an entry without a unique id a stable place of its own', () => {
    const out = messages(message('a1', 't1', 'user', 'One'), message('a1', 't1', 'assistant', 'Two'));
    expect(out[0]!.uuid).not.toBe(out[1]!.uuid);
    expect(out[0]!.uuid).toBe(vibeItemId('t1', 'a1'));
    expect(out[1]!.uuid).toBe(`${vibeItemId('t1', 'a1')}~1`);
  });
});

describe('vibeFirstPrompt', () => {
  it("is the first user message's text, and skips tools and replies", () => {
    const items = [effect('c0', 't0', 'file_system.bash', {}, 'completed'), message('a1', 't1', 'assistant', 'Hi'), message('a2', 't2', 'user', 'The real prompt')];
    expect(vibeFirstPrompt(items)).toBe('The real prompt');
  });
});
