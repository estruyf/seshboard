import { describe, expect, it } from 'vitest';
import { answerCard, type RemoteCompanionCard } from '@seshboard/protocol/remote-client';
import { phoneButtons, phoneCards, phoneWaitingLine, proposalOf, STRIP_CARDS, tryHeader, tryLine } from './companionCards.ts';

const H = 3_600_000;
const NOW = 100 * H;
const card = (patch: Partial<RemoteCompanionCard>): RemoteCompanionCard => ({ id: Math.random().toString(36).slice(2), at: NOW - H, kind: 'event', icon: 'info', title: 't', line: 'l', items: [], footer: null, actions: [], state: 'open', tokens: null, ...patch });

describe('phoneCards', () => {
  it('shows the latest brief from the last day and the open cards, newest first', () => {
    const old = card({ kind: 'brief', at: NOW - 30 * H, title: 'old brief' });
    const brief = card({ kind: 'brief', at: NOW - 2 * H, title: 'brief', items: [{ icon: 'info', title: 'i', line: '', actions: [{ kind: 'message', label: 'Go' }] }] });
    const did = card({ kind: 'did', at: NOW - H, title: 'did' });
    const done = card({ kind: 'proposal', at: NOW - H / 2, state: 'done', title: 'answered' });
    const draft = card({ kind: 'draft', at: NOW - H / 4, title: 'draft' });
    expect(phoneCards([old, brief, did, done, draft], NOW).map((c) => c.title)).toEqual(['draft', 'did', 'brief']);
  });
  it('shows a skipped brief’s line only when it is newer than the last brief', () => {
    const brief = card({ kind: 'brief', at: NOW - 30 * H });
    const skipped = card({ kind: 'skipped', at: NOW - H, title: 'Brief skipped today: Do not disturb was on.' });
    expect(phoneCards([brief, skipped], NOW).map((c) => c.kind)).toEqual(['skipped']);
  });
  it('lets go of a brief once each of its cards is answered, and never holds one without choices', () => {
    const item = (title: string) => ({ icon: 'info', title, line: '', actions: [{ kind: 'message', label: `Yes to ${title}` }, { kind: 'later', label: 'Later' }] });
    const brief = card({ kind: 'brief', items: [item('one'), item('two')] });
    const half = answerCard(brief, { kind: 'message', label: 'Yes to one' }, 0);
    expect(phoneCards([half], NOW).map((c) => c.items[0]!.chosen?.label)).toEqual(['Yes to one']);
    expect(phoneCards([answerCard(half, { kind: 'later', label: 'Later' }, 1)], NOW)).toEqual([]);
    expect(phoneCards([{ ...brief, state: 'done' }], NOW)).toEqual([]);
    expect(phoneCards([card({ kind: 'brief', items: [{ icon: 'info', title: 'read this', line: '', actions: [{ kind: 'open-url', label: 'Open', arg: 'https://x.test' }] }] })], NOW)).toEqual([]);
  });
  it('leaves a duty’s result to the chat, and a card with nothing to press but Later', () => {
    const later = { kind: 'later', label: 'Later' };
    const open = { kind: 'open-session', label: 'Open thread', arg: 's' };
    const event = card({ icon: 'ci', title: 'ci', actions: [open, later] });
    const cards = [card({ icon: 'duty', title: 'found', actions: [open, later] }), card({ icon: 'duty', title: 'stopped', actions: [{ kind: 'retry', label: 'Send' }, later] }), event, card({ kind: 'notice', title: 'limit', actions: [later] })];
    expect(phoneCards(cards, NOW).map((c) => c.title).sort()).toEqual(['ci', 'stopped']);
    // In a companion's own app no session opens.
    expect(phoneCards(cards, NOW, false).map((c) => c.title)).toEqual(['stopped']);
  });
  it('shows at most a handful', () => {
    expect(phoneCards(Array.from({ length: 10 }, (_, i) => card({ kind: 'did', at: NOW - i })), NOW)).toHaveLength(STRIP_CARDS);
  });
});

describe('proposals and buttons', () => {
  it('reads the proposal a card carries, and one inside Update it', () => {
    const p = { name: 'Overdue tasks', sentence: 'check my tasks every morning', when: { kind: 'brief' }, sources: ['s1'], outcome: 'tell' };
    expect(proposalOf({ kind: 'review', label: 'Review and save', arg: JSON.stringify(p) })).toMatchObject({ name: 'Overdue tasks', outcome: 'tell' });
    expect(proposalOf({ kind: 'update', label: 'Update it', arg: JSON.stringify({ dutyId: 'd', proposal: p }) })?.sentence).toBe('check my tasks every morning');
    expect(proposalOf({ kind: 'review', label: 'x', arg: 'nope' })).toBeNull();
  });
  it('names Review and Just once, and shows no buttons on an answered card', () => {
    expect(phoneButtons({ kind: 'proposal', state: 'open', actions: [{ kind: 'review', label: 'Review and save' }, { kind: 'once', label: 'Just this once' }] }).map((a) => a.label)).toEqual(['Review', 'Just once']);
    expect(phoneButtons({ kind: 'did', state: 'undone', actions: [{ kind: 'undo', label: 'Undo' }] })).toEqual([]);
  });
  it('says what a try found', () => {
    expect(tryHeader({ tokens: 9_000, ms: 14_200 })).toBe('Try run · just now · 9k tokens · 14s');
    expect(tryLine({ result: 'found', card: { title: 'Two invoices', line: 'Acme replied.' }, summary: '' })).toEqual({ title: 'Two invoices', line: 'Acme replied.' });
    expect(tryLine({ result: 'nothing', summary: '' }).line).toBe('Nothing new. You would get no message.');
  });
});

describe('phoneWaitingLine', () => {
  it('says what the only one says, on one line', () => {
    expect(phoneWaitingLine([{ text: 'Update the packages?\nThree are behind.' }], [])).toBe('Update the packages?');
    expect(phoneWaitingLine([], [{ title: 'Your brief' }])).toBe('Your brief');
  });
  it('counts several, and is null with none', () => {
    expect(phoneWaitingLine([{ text: 'a' }, { text: 'b' }], [{ title: 'c' }])).toBe('2 suggestions · 1 card');
    expect(phoneWaitingLine([], [{ title: 'c' }, { title: 'd' }])).toBe('2 cards');
    expect(phoneWaitingLine([], [])).toBeNull();
  });
});
