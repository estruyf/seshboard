import { describe, expect, it } from 'vitest';
import { answerCard, briefWaits, choicesOn, unanswerCard, type CompanionCard } from './companionCards.ts';

const card = (patch: Partial<CompanionCard>): CompanionCard => ({ id: 'k', companionId: 'c', at: 1, kind: 'event', icon: 'info', title: 't', line: '', items: [], footer: null, actions: [], state: 'open', ref: null, tokens: null, ...patch });
const item = (title: string, ...actions: CompanionCard['actions']) => ({ icon: 'info' as const, title, line: '', actions });
const say = (label: string) => ({ kind: 'message' as const, label, arg: label });
const open = { kind: 'open-session' as const, label: 'Open', arg: 's1' };

describe('answerCard', () => {
  it('keeps the choice, drops the buttons that answered it and leaves Open', () => {
    const brief = card({ kind: 'brief', items: [item('one', say('Yes'), say('No'), open), item('two', say('Go'))] });
    const next = answerCard(brief, say('No'), 0);
    expect(next.items[0]).toMatchObject({ actions: [open], chosen: { kind: 'message', label: 'No' } });
    expect(next.state).toBe('open');
    expect(answerCard(next, say('Go'), 1).state).toBe('done');
  });

  it('closes any other card, but Why? and Stop doing this only take themselves away', () => {
    const did = card({ kind: 'did', actions: [{ kind: 'undo', label: 'Undo' }, { kind: 'why', label: 'Why?' }, { kind: 'stop', label: 'Stop doing this' }] });
    expect(answerCard(did, { kind: 'why', label: 'Why?' })).toMatchObject({ state: 'open', actions: [{ kind: 'undo' }, { kind: 'stop' }], chosen: { label: 'Why?' } });
    expect(answerCard(did, { kind: 'undo', label: 'Undo' }).state).toBe('undone');
    expect(answerCard(card({}), { kind: 'discard', label: 'Discard' }).state).toBe('discarded');
    expect(answerCard(card({}), say('Yes')).state).toBe('done');
  });

  it('puts a failed press back, not what went meanwhile', () => {
    const did = card({ kind: 'did', actions: [{ kind: 'undo', label: 'Undo' }, { kind: 'why', label: 'Why?' }, { kind: 'stop', label: 'Stop doing this' }] });
    const both = answerCard(answerCard(did, { kind: 'why', label: 'Why?' }), { kind: 'stop', label: 'Stop doing this' });
    expect(unanswerCard(both, did, 'why').actions.map((a) => a.kind)).toEqual(['undo', 'why']);
  });
});

describe('briefWaits and choicesOn', () => {
  it('waits only for a choice you have not made', () => {
    expect(briefWaits(card({ kind: 'brief', items: [item('read')] }))).toBe(false);
    expect(briefWaits(card({ kind: 'brief', items: [item('read', open)] }))).toBe(false);
    expect(briefWaits(card({ kind: 'brief', items: [item('two', say('Go'))] }))).toBe(true);
    expect(briefWaits(card({ kind: 'brief', state: 'done', items: [item('two', say('Go'))] }))).toBe(false);
  });

  it('says your answers, and Later only when it is all you said', () => {
    const later = { ...item('b'), chosen: { kind: 'later' as const, label: 'Later' } };
    expect(choicesOn(card({ items: [{ ...item('a'), chosen: { kind: 'message', label: 'Yes' } }, later] }))).toBe('Yes');
    expect(choicesOn(card({ items: [later] }))).toBe('Later');
    expect(choicesOn(card({ chosen: { kind: 'undo', label: 'Undo' } }))).toBeNull();
    expect(choicesOn(card({}))).toBeNull();
  });
});
