import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CompanionAsk } from '@seshboard/protocol/client';

// The stores and the markdown renderer read the window when they load: stand-ins, so the views render in Node.
const companions = vi.hoisted(() => ({ list: [] as Array<Record<string, unknown>> }));
vi.mock('../../state/companionsStore.ts', () => ({ useCompanions: (pick: (s: unknown) => unknown) => pick({ companions: companions.list }), openCompanion: () => {} }));
vi.mock('../../state/preferencesStore.ts', () => ({ usePreferences: (pick: (s: unknown) => unknown) => pick({ prefs: { companionAnimations: 'off' } }) }));
vi.mock('../transcript/Markdown.tsx', async () => {
  const react = await import('react');
  return { Markdown: ({ text }: { text: string }) => react.createElement('div', { 'data-markdown': true }, text) };
});

const { CompanionAskView, CompanionReplyBox } = await import('./CompanionReplies.tsx');
const { AgentMessageNote } = await import('../transcript/AgentMessageNote.tsx');
const { ASK_FACE, askLine, companionColorVars } = await import('./companionAsk.ts');

const nova = { id: 'c1', name: 'Nova', sessionId: 'own-1', appearance: 'face', body: 'screen', color: 'teal' };
const ask = (patch: Partial<CompanionAsk> = {}): CompanionAsk => ({ id: 'a1', companionId: 'c1', companionName: 'Nova', fromSessionId: 's1', text: 'Is the build green?', attachments: 0, at: 1, state: 'working', answer: null, error: null, doneAt: null, ...patch });
const html = (a: CompanionAsk) => renderToStaticMarkup(createElement(CompanionAskView, { ask: a }));

describe('your @Nova question', () => {
  it('is a row of its own, with no prompt actions', () => {
    companions.list = [nova];
    const out = html(ask());
    expect(out).toContain('data-companion-ask="a1"');
    expect(out).toContain('To Nova');
    expect(out).not.toMatch(/data-message-toolbar|data-prompt-bubble|data-remember-from/);
  });
});

describe('the companion’s message box', () => {
  it('shows its 24px face in the answer’s state, or the initial tile with its dot for Plain initial', () => {
    companions.list = [nova];
    const face = html(ask({ state: 'answered', answer: 'Yes.' }));
    expect(face).toContain('data-companion-avatar="face" data-avatar-state="done" data-avatar-size="24"');
    expect(face).toContain('article aria-label="Nova&#x27;s answer"');
    companions.list = [{ ...nova, appearance: 'initial' }];
    const initial = html(ask({ state: 'failed', error: 'no login' }));
    expect(initial).toContain('data-companion-avatar="initial"');
    expect(initial).toContain('data-avatar-dot="error"');
    expect(initial).toContain('Nova couldn&#x27;t answer: no login');
  });

  it('carries its colour’s light and dark values for --companion', () => {
    expect(companionColorVars('teal')).toEqual({ '--companion-light': '#13897a', '--companion-dark': '#3cc5b0' });
    companions.list = [nova];
    expect(html(ask())).toMatch(/--companion-light:#13897a;--companion-dark:#3cc5b0/);
  });

  it('turns from the placeholder into the answer when the event says so', () => {
    companions.list = [nova];
    const working = html(ask());
    expect(working).toContain('Nova is on it…');
    expect(working).toContain('data-avatar-state="working"');
    expect(html(ask({ state: 'waiting' }))).toContain('Nova will get to it after its current turn');
    const answered = html(ask({ state: 'answered', answer: 'All green.', doneAt: 2 }));
    expect(answered).toContain('All green.');
    expect(answered).not.toContain('is on it');
    expect(answered).toContain('Nova answered');
    expect(html(ask({ state: 'answered', answer: '' }))).toContain('Nova finished without an answer.');
    expect(html(ask({ state: 'stopped' }))).toContain('Nova stopped before answering.');
  });

  it('maps each state to its face and line', () => {
    expect(ASK_FACE).toEqual({ waiting: 'working', working: 'working', answered: 'done', failed: 'error', stopped: 'idle' });
    expect(askLine({ state: 'answered', answer: 'x', error: null }, 'Nova')).toBeNull();
  });

  it('offers Open Nova’s chat only while the companion exists', () => {
    companions.list = [nova];
    expect(renderToStaticMarkup(createElement(CompanionReplyBox, { companionId: 'c1', name: 'Nova', face: 'done', at: null, text: 'Hi', line: null }))).toContain('data-companion-box-open');
    companions.list = [];
    expect(renderToStaticMarkup(createElement(CompanionReplyBox, { companionId: 'c1', name: 'Nova', face: 'done', at: null, text: 'Hi', line: null }))).not.toContain('data-companion-box-open');
  });
});

describe('a message a companion sends itself', () => {
  it('uses the companion’s box; other agents keep the dashed note', () => {
    companions.list = [nova];
    const own = renderToStaticMarkup(createElement(AgentMessageNote, { message: { sessionId: 'own-1', title: 'Nova', computer: null, text: 'Done with the docs.' } }));
    expect(own).toContain('data-companion-box');
    expect(own).toContain('data-companion-message="Nova"');
    const other = renderToStaticMarkup(createElement(AgentMessageNote, { message: { sessionId: 'other', title: 'Fix login', computer: null, text: 'Hello' } }));
    expect(other).not.toContain('data-companion-box');
    expect(other).toContain('border-dashed');
  });
});
