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

  it('maps the shell tool to Bash, a file read to Read and an edit to Edit', () => {
    const out = messages(
      effect('c1', 't1', 'file_system.bash', { command: 'ls -la' }, 'completed', 'total 0'),
      effect('c2', 't2', 'file_system.read', { path: '/work/app/index.ts' }, 'completed', 'export {}'),
      effect('c3', 't3', 'file_system.edit', { path: '/work/app/index.ts', old_string: 'a', new_string: 'b' }, 'completed', 'Updated /work/app/index.ts'),
    );
    expect(out).toHaveLength(6);
    expect(out[0]!.message).toMatchObject({ content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } }] });
    expect(out[1]!.message).toMatchObject({ content: [{ type: 'tool_result', is_error: false, content: 'total 0' }] });
    expect(out[2]!.message).toMatchObject({ content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/work/app/index.ts' } }] });
    expect(out[4]!.message).toMatchObject({ content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/work/app/index.ts', old_string: 'a', new_string: 'b' } }] });
  });

  it('leaves a running call without its result, and marks a failed one', () => {
    const out = messages(effect('c1', 't1', 'file_system.bash', { command: 'nope' }, 'running'), effect('c2', 't2', 'file_system.bash', { command: 'nope' }, 'failed', 'exit 1'));
    expect(out).toHaveLength(3);
    expect(firstBlock(out[1]!)).toMatchObject({ type: 'tool_use', name: 'Bash' });
    expect(firstBlock(out[2]!)).toMatchObject({ type: 'tool_result', is_error: true, content: 'exit 1' });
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
