import { describe, expect, it } from 'vitest';
import type { CompanionCard, RemoteCompanionCard } from '@seshboard/protocol/client';
import type { RemoteItem } from './computerSessions.ts';
import { fromRemoteCard, proposalOf, tryResult, withCompanionCards } from './remoteCardRows.ts';

const remote = (over: Partial<RemoteCompanionCard> = {}): RemoteCompanionCard => ({
  id: 'k1',
  at: 150,
  kind: 'event',
  icon: 'ci',
  title: 'Check docs failed twice on dev',
  line: 'The link check failed on dev twice in a row.',
  items: [],
  footer: null,
  actions: [
    { kind: 'open-session', label: 'Open', arg: 's9' },
    { kind: 'later', label: 'Later' },
  ],
  state: 'open',
  tokens: null,
  ...over,
});

describe('fromRemoteCard', () => {
  it('keeps what says there is more to get', () => {
    expect(fromRemoteCard(remote({ answer: true, visual: { title: 'week' } }), 'c1')).toMatchObject({ answer: true, visual: { title: 'week' } });
    expect(fromRemoteCard(remote(), 'c1')).not.toHaveProperty('answer');
  });

  it('turns a card from another computer into one the chat here draws, with its buttons', () => {
    expect(fromRemoteCard(remote(), 'c1')).toEqual({
      id: 'k1',
      companionId: 'c1',
      at: 150,
      kind: 'event',
      icon: 'ci',
      title: 'Check docs failed twice on dev',
      line: 'The link check failed on dev twice in a row.',
      items: [],
      footer: null,
      actions: [
        { kind: 'open-session', label: 'Open', arg: 's9' },
        { kind: 'later', label: 'Later' },
      ],
      state: 'open',
      ref: null,
      tokens: null,
    });
  });

  it('keeps what was chosen there', () => {
    const card = fromRemoteCard(remote({ chosen: { kind: 'later', label: 'Later' }, items: [{ icon: 'info', title: 'a', line: '', actions: [], chosen: { kind: 'message', label: 'Back hurts' } }] }), 'c1')!;
    expect(card.chosen).toEqual({ kind: 'later', label: 'Later' });
    expect(card.items[0]!.chosen).toEqual({ kind: 'message', label: 'Back hurts' });
  });

  it('leaves out what a newer computer sends that this version does not know', () => {
    expect(fromRemoteCard(remote({ kind: 'hologram' }), 'c1')).toBeNull();
    const card = fromRemoteCard(remote({ icon: 'sparkle', state: 'snoozed', actions: [{ kind: 'teleport', label: 'Go' }, { kind: 'later', label: 'Later' }], items: [{ icon: 'new', title: 'PR #12', line: 'Ready', actions: [{ kind: 'warp', label: 'x' }] }] }), 'c1')!;
    expect(card.icon).toBe('info');
    expect(card.state).toBe('done');
    expect(card.actions.map((a) => a.kind)).toEqual(['later']);
    expect(card.items).toEqual([{ icon: 'info', title: 'PR #12', line: 'Ready', actions: [] }]);
  });
});

describe('withCompanionCards', () => {
  const items: RemoteItem[] = [
    { kind: 'user', key: 'u1', text: 'How did the worklog go?', device: null, at: 100 },
    { kind: 'text', key: 'a1:0', text: 'Logged 6 hours in Productive.' },
    { kind: 'user', key: 'u2', text: 'Thanks', device: null, at: 200 },
  ];
  const messages = [
    { uuid: 'u1', timestamp: 100 },
    { uuid: 'a1', timestamp: 110 },
    { uuid: 'u2', timestamp: 200 },
  ];
  const card = (id: string, at: number) => ({ ...fromRemoteCard(remote({ id, at }), 'c1')! }) as CompanionCard;

  it('puts each card between the messages by time, and the newest after the last', () => {
    const rows = withCompanionCards(items, messages, [card('late', 300), card('mid', 150)], true);
    expect(rows.map((r) => r.key)).toEqual(['u1', 'a1:0', 'companion-card:mid', 'u2', 'companion-card:late']);
  });

  it('holds back a card older than the first loaded message until the earlier ones are loaded', () => {
    expect(withCompanionCards(items, messages, [card('old', 50)], false).map((r) => r.key)).toEqual(['u1', 'a1:0', 'u2']);
    expect(withCompanionCards(items, messages, [card('old', 50)], true).map((r) => r.key)).toEqual(['companion-card:old', 'u1', 'a1:0', 'u2']);
  });

  it('shows the cards of a chat with no messages yet', () => {
    expect(withCompanionCards([], [], [card('only', 1)], false).map((r) => r.key)).toEqual(['companion-card:only']);
  });
});

describe('proposalOf and tryResult', () => {
  it('reads a proposed duty from Review, and from Update it', () => {
    const proposal = { name: 'Overdue tasks', sentence: 'Tell me about overdue tasks each morning', outcome: 'tell' };
    expect(proposalOf({ arg: JSON.stringify(proposal) })).toEqual({ ...proposal, raw: JSON.stringify(proposal) });
    expect(proposalOf({ arg: JSON.stringify({ dutyId: 'd1', proposal: { ...proposal, outcome: 'act' } }) })?.outcome).toBe('act');
    expect(proposalOf({ arg: 'not json' })).toBeNull();
    expect(proposalOf({})).toBeNull();
  });

  it('says what a try found', () => {
    expect(tryResult({ result: 'found', summary: '', card: { title: '2 overdue', line: 'Fix CI, Docs' } })).toEqual({ title: '2 overdue', line: 'Fix CI, Docs' });
    expect(tryResult({ result: 'nothing', summary: '' }).line).toBe('Nothing new. You would get no message.');
    expect(tryResult({ result: 'failed', summary: 'timeout' }).line).toBe('It failed: timeout');
  });
});
