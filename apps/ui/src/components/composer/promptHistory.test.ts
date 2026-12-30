import { describe, expect, it } from 'vitest';
import type { DisplayItem } from '../transcript/displayItems.ts';
import type { SessionSummary } from '@seshboard/protocol/client';
import { newSessionHistory, PromptHistory, recallAnnouncement, routeArrow, sessionHistory, type ArrowKey } from './promptHistory.ts';

const up: ArrowKey = { key: 'ArrowUp', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false };
const down: ArrowKey = { ...up, key: 'ArrowDown' };

describe('PromptHistory', () => {
  // Newest first.
  const entries = ['third', 'second', 'first'];

  it('goes back one message per ↑, with the caret at the end', () => {
    const history = new PromptHistory(entries);
    expect(history.recall('older', '', 0, [])).toEqual({ text: 'third', caret: 5, index: 0, total: 3 });
    expect(history.recall('older', 'third', 5, [])).toMatchObject({ text: 'second', index: 1 });
    expect(history.recall('older', 'second', 6, [])).toMatchObject({ text: 'first', index: 2 });
    expect(history.browsing).toBe(true);
  });

  it('stops at the oldest message', () => {
    const history = new PromptHistory(['only']);
    history.recall('older', '', 0, []);
    expect(history.recall('older', 'only', 4, [])).toBeNull();
    expect(history.browsing).toBe(true);
  });

  it('goes forward with ↓ and brings the draft back past the newest, as you left it', () => {
    const history = new PromptHistory(entries);
    history.recall('older', 'half a tho', 4, []);
    history.recall('older', 'third', 5, []);
    expect(history.recall('newer', 'second', 6, [])).toMatchObject({ text: 'third', index: 0 });
    expect(history.recall('newer', 'third', 5, [])).toEqual({ text: 'half a tho', caret: 4, index: -1, total: 3, chips: [] });
    expect(history.browsing).toBe(false);
    // Not browsing, ↓ has nowhere to go.
    expect(history.recall('newer', 'half a tho', 4, [])).toBeNull();
  });

  it('does nothing with no history', () => {
    const history = new PromptHistory([]);
    expect(history.recall('older', 'draft', 5, [])).toBeNull();
    expect(history.browsing).toBe(false);
  });

  it('brings the draft back with the chips its text holds, past the newest and on Esc', () => {
    const paste = { kind: 'text' as const, source: 'paste' as const, label: 'Pasted text', text: 'a log' };
    const history = new PromptHistory(entries);
    expect(history.recall('older', 'fix @Pasted text', 0, [paste])?.chips).toBeUndefined();
    history.recall('older', 'third', 5, []);
    history.recall('newer', 'second', 6, []);
    expect(history.recall('newer', 'third', 5, [])).toMatchObject({ text: 'fix @Pasted text', chips: [paste] });
    history.recall('older', 'fix @Pasted text', 0, [paste]);
    expect(history.escape('third')).toMatchObject({ text: 'fix @Pasted text', chips: [paste] });
    // An edited message is the draft from then on, with its own chips.
    history.recall('older', 'fix @Pasted text', 0, [paste]);
    history.recall('older', 'third, edited', 0, []);
    history.recall('newer', 'second', 6, []);
    expect(history.recall('newer', 'third', 5, [])).toMatchObject({ text: 'third, edited', chips: [] });
  });

  it('says what is behind an earlier message, until you edit that or come back', () => {
    const history = new PromptHistory(entries);
    expect(history.behind('my draft')).toBeNull();
    history.recall('older', 'my draft', 8, []);
    expect(history.behind('third')).toEqual({ text: 'my draft', context: [] });
    expect(history.behind('third, edited')).toBeNull();
    history.recall('newer', 'third', 5, []);
    expect(history.behind('my draft')).toBeNull();
  });

  it('puts the draft back on Esc', () => {
    const history = new PromptHistory(entries);
    history.recall('older', 'my draft', 8, []);
    history.recall('older', 'third', 5, []);
    expect(history.escape('second')).toEqual({ text: 'my draft', caret: 8, index: -1, total: 3, chips: [] });
    expect(history.browsing).toBe(false);
    // Not browsing: Esc is left to stop Claude.
    expect(history.escape('my draft')).toBeNull();
  });

  it('keeps an edited message as the new draft', () => {
    const history = new PromptHistory(entries);
    history.recall('older', 'draft', 5, []);
    // You edit "third" and keep browsing: the edit is what comes back past the newest.
    expect(history.recall('older', 'third, edited', 13, [])).toMatchObject({ text: 'second' });
    expect(history.recall('newer', 'second', 6, [])).toMatchObject({ text: 'third' });
    expect(history.recall('newer', 'third', 5, [])).toMatchObject({ text: 'third, edited', caret: 13, index: -1 });
  });

  it('leaves Esc alone once a recalled message is edited', () => {
    const history = new PromptHistory(entries);
    history.recall('older', 'draft', 5, []);
    expect(history.escape('third, edited')).toBeNull();
    expect(history.browsing).toBe(false);
  });

  it('starts over after a reset', () => {
    const history = new PromptHistory(entries);
    history.recall('older', 'draft', 5, []);
    history.reset();
    expect(history.browsing).toBe(false);
    expect(history.recall('older', '', 0, [])).toMatchObject({ text: 'third', index: 0 });
  });

  it('stays on the message it shows when a new one arrives', () => {
    const history = new PromptHistory(entries);
    history.recall('older', '', 0, []);
    history.recall('older', 'third', 5, []);
    history.setEntries(['fourth', ...entries]);
    expect(history.recall('older', 'second', 6, [])).toMatchObject({ text: 'first', index: 3, total: 4 });
  });

  it('takes the caret to the edge of your own text before a step', () => {
    const history = new PromptHistory(entries);
    // ↑ at the end of one line: to the start first, then the step.
    expect(history.caretFirst('older', 'fix the tests', 13)).toBe(0);
    expect(history.caretFirst('older', 'fix the tests', 0)).toBeNull();
    expect(history.caretFirst('older', '', 0)).toBeNull();
    // ↓ goes to the end first.
    expect(history.caretFirst('newer', 'fix the tests', 4)).toBe(13);
    expect(history.caretFirst('newer', 'fix the tests', 13)).toBeNull();
  });

  it('steps at once through recalled messages, until you edit one', () => {
    const history = new PromptHistory(entries);
    history.recall('older', '', 0, []);
    expect(history.caretFirst('older', 'third', 5)).toBeNull();
    expect(history.caretFirst('newer', 'third', 2)).toBeNull();
    expect(history.caretFirst('older', 'third, edited', 13)).toBe(0);
  });
});

describe('recallAnnouncement', () => {
  it('says where you are', () => {
    expect(recallAnnouncement({ text: 'b', caret: 1, index: 1, total: 14 })).toBe('Earlier message 2 of 14');
    expect(recallAnnouncement({ text: '', caret: 0, index: -1, total: 14 })).toBe('Back to your draft');
  });
});

describe('routeArrow', () => {
  const always = () => true;

  it('moves through the palette while it is open, before the history', () => {
    expect(routeArrow(up, { active: 0, count: 3 }, always)).toEqual({ kind: 'palette', active: 2 });
    expect(routeArrow(down, { active: 2, count: 3 }, always)).toEqual({ kind: 'palette', active: 0 });
  });

  it('browses the history at the edge of the text', () => {
    expect(routeArrow(up, null, (d) => d === 'older')).toEqual({ kind: 'history', direction: 'older' });
    expect(routeArrow(down, null, (d) => d === 'newer')).toEqual({ kind: 'history', direction: 'newer' });
  });

  it('leaves the caret to move elsewhere', () => {
    expect(routeArrow(up, null, () => false)).toBeNull();
  });

  it('leaves the key alone with a modifier, during composition, and for other keys', () => {
    expect(routeArrow({ ...up, shiftKey: true }, null, always)).toBeNull();
    expect(routeArrow({ ...up, metaKey: true }, null, always)).toBeNull();
    expect(routeArrow({ ...up, altKey: true }, null, always)).toBeNull();
    expect(routeArrow({ ...up, ctrlKey: true }, null, always)).toBeNull();
    expect(routeArrow({ ...up, isComposing: true }, null, always)).toBeNull();
    expect(routeArrow({ ...up, key: 'ArrowLeft' }, null, always)).toBeNull();
  });
});

describe('sessionHistory', () => {
  const user = (key: string, text: string, extra: Partial<Extract<DisplayItem, { kind: 'user' }>> = {}): DisplayItem => ({ kind: 'user', key, at: null, text, images: [], subagent: false, ...extra });

  it('lists your prompts and commands newest first, as you sent them', () => {
    const items: DisplayItem[] = [
      user('1', 'fix the tests'),
      { kind: 'text', key: '2', at: null, text: 'Done.', subagent: false },
      { kind: 'command', key: '3', at: null, name: '/compact', args: 'keep the plan' },
      { kind: 'command', key: '4', at: null, name: '/clear', args: '' },
      user('5', 'and the docs'),
    ];
    expect(sessionHistory(items)).toEqual(['and the docs', '/clear', '/compact keep the plan', 'fix the tests']);
  });

  it('skips what you did not type: subagent prompts, agent reports, notices, tool runs and image-only messages', () => {
    const items: DisplayItem[] = [
      user('1', 'mine'),
      user('2', 'Explore the repo', { subagent: true }),
      { kind: 'agent-report', key: '3', at: null, agentId: 'a', toolUseId: null, status: 'completed', title: 'Report', text: 'Report' },
      { kind: 'notice', key: '4', at: null, text: 'Interrupted by you' },
      { kind: 'tool', key: '5', at: null, id: 't', name: 'AskUserQuestion', input: {}, inputTruncated: false, result: null, subagent: false },
      user('6', '', { images: [{ imageId: 'i', mediaType: 'image/png', bytes: 1 }] }),
    ];
    expect(sessionHistory(items)).toEqual(['mine']);
  });

  it('drops a message that repeats the one just before it', () => {
    const items = [user('1', 'again'), user('2', 'retry'), user('3', 'retry'), user('4', 'again')];
    expect(sessionHistory(items)).toEqual(['again', 'retry', 'again']);
  });
});

describe('newSessionHistory', () => {
  const summary = (id: string, createdAt: number, firstPrompt: string | null, extra: Partial<SessionSummary> = {}) => ({ id, createdAt, updatedAt: createdAt, firstPrompt, ...extra }) as SessionSummary;

  it('lists the first prompts of your own sessions, newest first, once each', () => {
    const sessions = [
      summary('a', 1, 'fix the build'),
      summary('b', 3, 'add a test'),
      summary('c', 2, 'fix the build'),
      summary('d', 4, null),
      summary('e', 5, 'step two', { parentId: 'b' }),
      summary('f', 6, 'brief', { startedByAgent: 'b' }),
      summary('g', 7, 'from the phone', { startedBy: 'iPhone' }),
      summary('h', 8, 'from a companion', { startedByCompanion: 'c1' }),
      summary('i', 9, '   '),
      summary('j', 10, 'You were just set up in Seshboard.', { projectRoot: '/home/me/.seshboard/companions/smokey' }),
      { ...summary('k', 0, 'no start time'), createdAt: null, updatedAt: 11 },
    ];
    expect(newSessionHistory(sessions, [{ folder: '/home/me/.seshboard/companions/smokey' }])).toEqual(['no start time', 'add a test', 'fix the build']);
  });

  it('keeps the newest 100', () => {
    const many = Array.from({ length: 120 }, (_, i) => summary(`s${i}`, i, `prompt ${i}`));
    const list = newSessionHistory(many);
    expect(list).toHaveLength(100);
    expect(list[0]).toBe('prompt 119');
  });
});
