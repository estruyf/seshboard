import { describe, expect, it } from 'vitest';
import type { SimpleRow } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { simpleGap, simpleItems } from './simpleItems.ts';

const places = { projects: [{ root: '/work/diary', name: 'diary' }], ownFolder: '/companions/nova' };
const user = (key: string, text: string): DisplayItem => ({ kind: 'user', key, at: 1, text, images: [], subagent: false });
const text = (key: string, body: string, extra: object = {}): DisplayItem => ({ kind: 'text', key, at: 1, text: body, subagent: false, ...extra });
const tool = (key: string, name: string, input: unknown = {}, subagent = false): DisplayItem => ({ kind: 'tool', key, at: 1, id: key, name, input, inputTruncated: false, result: { text: 'ok', isError: false, truncated: false, images: [], at: 1 }, subagent });
const shape = (items: readonly RenderItem[]) => items.map((item) => (item.kind === 'simple' ? (item.row as SimpleRow<RenderItem>).kind : `${item.kind}:${item.key}`));

describe('simpleItems', () => {
  it('keeps the messages as they are, and folds the rest', () => {
    const view = simpleItems([user('a', 'Hi'), { kind: 'thinking', key: 't', at: 1, text: 'Hm', subagent: false }, tool('r', 'Read', { file_path: '/work/diary/a.md' }), tool('s', 'Bash', { command: 'x' }, true), text('b', 'Hello')], { places });
    expect(shape(view.items)).toEqual(['user:a', 'plain', 'text:b']);
    expect(view.bubbles.get('b')).toMatchObject({ side: 'companion', details: true, face: true });
    expect(view.items[1]).toMatchObject({ kind: 'simple', row: { line: { text: 'Looked at your diary' } } });
  });

  it('says a compaction in its own words, and hides Claude Code’s other lines', () => {
    const notice = (key: string, said: string): DisplayItem => ({ kind: 'notice', key, at: 1, text: said });
    const view = simpleItems([user('a', 'Hi'), text('b', 'Hello'), { kind: 'command', key: 'c', at: 1, name: '/compact', args: '' }, notice('n', 'Conversation compacted'), notice('o', 'Compacted 400k tokens')], { places });
    expect(shape(view.items)).toEqual(['user:a', 'text:b', 'note']);
    expect(view.items[2]).toMatchObject({ row: { text: 'Tidied up our conversation' } });
  });

  it('turns a failed reply into one line with Retry, and keeps what it said in Details', () => {
    const view = simpleItems([user('a', 'Hi'), text('b', 'API Error: 500 {"type":"error"}', { failed: true })], { places });
    expect(view.items[1]).toMatchObject({ kind: 'simple', row: { kind: 'plain', line: { retry: true } } });
    const opened = simpleItems([user('a', 'Hi'), text('b', 'API Error: 500', { failed: true })], { places, opened: new Set(['a']) });
    expect(opened.items[2]).toMatchObject({ row: { kind: 'details', items: [{ key: 'b' }] } });
  });

  it('sits a run of bubbles close together', () => {
    const view = simpleItems([user('a', 'Hi'), text('b', 'One'), text('c', 'Two')], { places });
    expect(view.items.map((item) => simpleGap(item, view))).toEqual(['pt-3', 'pt-3', 'pt-1']);
  });

  it('has a duty’s result as a bubble of the companion, and keeps any other card a card', () => {
    const card = (key: string, icon: string): RenderItem => ({ kind: 'companion-card', key, at: 2, card: { id: key, icon, kind: 'event', actions: [] } }) as never;
    const view = simpleItems([user('a', 'Hi'), card('found', 'duty'), card('ci', 'ci')], { places });
    expect(shape(view.items)).toEqual(['user:a', 'companion-card:found', 'companion-card:ci']);
    expect(view.bubbles.get('found')).toMatchObject({ side: 'companion' });
    expect(view.bubbles.has('ci')).toBe(false);
  });
});
