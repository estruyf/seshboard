import { describe, expect, it } from 'vitest';
import { allTextHere, waitingThere, waitingThereLine, withLoadedText } from './computerApprovals.ts';
import type { RemoteItem } from './computerSessions.ts';

describe('the texts of a card on another computer', () => {
  const blocks = [
    { label: 'Prompt', length: 5, text: 'short' },
    { label: 'Filter', length: 4, text: null },
  ];

  it('is ready only once every text is here, whole', () => {
    expect(allTextHere(withLoadedText(blocks, new Map()))).toBe(false);
    // Shorter than the card says: not all there.
    expect(allTextHere(withLoadedText(blocks, new Map([[1, 'abc']])))).toBe(false);
    expect(withLoadedText(blocks, new Map([[1, 'abcd']]))).toEqual([{ label: 'Prompt', text: 'short' }, { label: 'Filter', text: 'abcd' }]);
    expect(allTextHere([])).toBe(true);
  });
});

describe('what waits on another computer without a card here', () => {
  const call = (name: string, result: unknown = null): RemoteItem[] => [{ kind: 'tools', key: 'k', tools: [{ name, result }] } as unknown as RemoteItem];
  const waits = { requestId: 'w', sessionId: 's', what: 'open a page for an MCP server', createdAt: 1 };

  it('says what that computer says waits', () => {
    expect(waitingThere('s', true, 1, [waits, { ...waits, sessionId: 'other' }])).toEqual([{ key: 'w', what: 'open a page for an MCP server' }]);
  });

  it('reads it from the last open call of an older Seshboard, and only when no card came', () => {
    expect(waitingThere('s', true, 0, undefined, call('mcp__seshboard__save_schedule'))).toEqual([{ key: 'open', what: 'save a schedule' }]);
    expect(waitingThere('s', true, 0, undefined, call('mcp__seshboard__save_schedule', { text: 'ok' }))).toEqual([{ key: 'open', what: null }]);
    expect(waitingThere('s', true, 0, undefined, call('mcp__other__save_schedule'))).toEqual([{ key: 'open', what: null }]);
    expect(waitingThere('s', true, 1, undefined)).toEqual([]);
    expect(waitingThere('s', false, 0, undefined)).toEqual([]);
  });

  it('says where the card is and what to do', () => {
    expect(waitingThereLine({ what: 'save a schedule' }, 'mystic', [])).toBe('Waiting for you on mystic: save a schedule. Answer it there, or update Seshboard on mystic to answer it from here.');
    expect(waitingThereLine({ what: null }, 'mystic', ['approval.cards'])).toBe('Waiting for you on mystic. Answer it there.');
  });
});
