import { describe, expect, it } from 'vitest';
import { blockedNotices, blockedResult, markedText, type BrowserBlockedCode } from '@seshboard/protocol/bridge';
import type { TranscriptMessage } from '@seshboard/protocol/client';
import { buildDisplayItems, groupActivity, withBlockedCards, type RenderItem } from './displayItems.ts';

let n = 0;
const message = (role: 'user' | 'assistant', blocks: unknown[]): TranscriptMessage => ({ uuid: `m${++n}`, role, timestamp: n, parentToolUseId: null, model: null, blocks }) as TranscriptMessage;
const says = (role: 'user' | 'assistant', text: string) => message(role, [{ type: 'text', text }]);
const call = (id: string, name: string, stopped: BrowserBlockedCode | null = null) => [
  message('assistant', [{ type: 'tool_use', id, name, input: {}, truncated: false }]),
  message('user', [{ type: 'tool_result', toolUseId: id, isError: stopped !== null, text: stopped ? markedText(blockedResult(stopped)) : 'ok', truncated: false }]),
];

const messages = [
  says('user', 'Check the page'),
  ...call('a', 'mcp__browser__evaluate', 'scripts-off'),
  ...call('b', 'Read'),
  says('assistant', 'Let me try once more.'),
  ...call('c', 'mcp__browser__evaluate', 'scripts-off'),
  ...call('d', 'mcp__browser__screenshot', 'browser-hidden'),
  says('assistant', 'I need your help.'),
];
const kinds = (items: readonly RenderItem[]) => items.map((item) => (item.kind === 'blocked' ? item.notice.code : item.kind));

describe('withBlockedCards', () => {
  const items = buildDisplayItems(messages);
  const notices = blockedNotices(messages);

  it('puts one card per reason under the run of steps with its last call', () => {
    expect(kinds(withBlockedCards(groupActivity(items), notices))).toEqual(['user', 'activity', 'text', 'activity', 'scripts-off', 'browser-hidden', 'text']);
  });

  it('puts them under the calls themselves when every step shows', () => {
    expect(kinds(withBlockedCards(items, notices))).toEqual(['user', 'tool', 'tool', 'text', 'tool', 'scripts-off', 'tool', 'browser-hidden', 'text']);
  });

  it('keeps a card’s key when its reason comes back, so it moves rather than starts again', () => {
    const before = withBlockedCards(items, notices).find((item) => item.kind === 'blocked');
    const more = [...messages, ...call('e', 'mcp__browser__network', 'scripts-off')];
    const after = withBlockedCards(buildDisplayItems(more), blockedNotices(more)).filter((item) => item.kind === 'blocked');
    expect(after.map((item) => item.notice.callId)).toEqual(['d', 'e']);
    expect(after[1]!.key).toBe(before!.key);
  });
});
