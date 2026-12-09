import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionRequest } from '@seshboard/protocol/client';
import { answeredLine, inlineQuestions, outcomeOf, showsInline, type AnsweredQuestion } from '../../state/companionQuestions.ts';
import { cardKeyAction, type KeyLike } from '../session/permissionKeys.ts';

// The stores and the markdown renderer read the window when they load: stand-ins, so the card renders in Node.
vi.mock('../../state/companionsStore.ts', () => ({ useCompanions: (pick: (s: unknown) => unknown) => pick({ companions: [{ id: 'c1', name: 'Nova', sessionId: 'chat', appearance: 'face', body: 'screen', color: 'teal' }] }) }));
vi.mock('../../state/preferencesStore.ts', () => ({ usePreferences: (pick: (s: unknown) => unknown) => pick({ prefs: { companionAnimations: 'off' } }) }));
vi.mock('../../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'disconnected' }) }));
vi.mock('../transcript/Markdown.tsx', async () => {
  const react = await import('react');
  return { Markdown: ({ text }: { text: string }) => react.createElement('div', null, text) };
});

const { CompanionQuestionView } = await import('./CompanionQuestionCard.tsx');

const request = (patch: Partial<PermissionRequest> = {}): PermissionRequest => ({
  requestId: 'r1',
  sessionId: 'chat',
  toolName: 'Bash',
  toolUseId: null,
  input: { command: 'pnpm db:migrate' },
  title: 'Can I run the database migration on intranet?',
  description: 'The date upgrade changes two columns. It runs against your local database only.',
  decisionReason: null,
  blockedPath: null,
  alwaysLabel: null,
  agentId: null,
  createdAt: 1_000,
  ...patch,
});
const answer = (patch: Partial<AnsweredQuestion> = {}): AnsweredQuestion => ({ requestId: 'r1', sessionId: 'chat', askedAt: 1_000, at: new Date(2026, 11, 7, 12, 4).getTime(), outcome: 'allowed', title: 'Can I run the database migration on intranet?', context: 'It changes two columns.', ...patch });
const html = (item: Parameters<typeof CompanionQuestionView>[0]['item']) => renderToStaticMarkup(createElement(CompanionQuestionView, { item, cwd: '/p/intranet' }));

describe('the inline card', () => {
  it("is a group labelled as the companion's question, with the question, its context, Allow and Not now", () => {
    const out = html({ kind: 'companion-question', key: 'k', at: 1_000, pending: request(), answered: null });
    expect(out).toContain('role="group"');
    expect(out).toContain('aria-label="Nova&#x27;s question"');
    expect(out).toContain('Can I run the database migration on intranet?');
    expect(out).toContain('The date upgrade changes two columns.');
    expect(out).toMatch(/data-permission-allow[^>]*>Allow</);
    expect(out).toMatch(/data-permission-deny[^>]*>Not now</);
    // Its context shows once, as the card's line, not again in the body.
    expect(out.split('The date upgrade changes two columns.').length).toBe(2);
    // The feedback field for Not now with a reason.
    expect(out).toContain('what to do instead');
  });

  it("offers the request's own choices", () => {
    const out = html({ kind: 'companion-question', key: 'k', at: 1_000, pending: request({ alwaysLabel: 'Allow Bash(pnpm db:migrate) in this project' }), answered: null });
    expect(out).toContain('Always allow Bash(pnpm db:migrate) in this project');
    const question = html({ kind: 'companion-question', key: 'k', at: 1_000, pending: request({ toolName: 'AskUserQuestion', title: null, description: null, input: { questions: [{ question: 'Which pages first?', options: [{ label: 'Getting started' }, { label: 'Filters' }] }] } }), answered: null });
    expect(question).toContain('data-question-option="Getting started"');
    expect(question).toMatch(/data-permission-deny[^>]*>Not now</);
  });

  it('folds to one muted line once answered', () => {
    const out = html({ kind: 'companion-question', key: 'k', at: 1_000, pending: null, answered: answer() });
    expect(out).toContain('data-companion-question-answered="allowed"');
    expect(out).toContain('Allowed · 12:04');
    expect(out).not.toContain('data-permission-allow');
    expect(out).toContain('aria-expanded="false"');
  });
});

describe('answers', () => {
  it('says Allowed, Answered or Not now with the time', () => {
    expect(outcomeOf({ behavior: 'allow' }, 'Bash')).toBe('allowed');
    expect(outcomeOf({ behavior: 'allow', updatedInput: { answers: {} } }, 'AskUserQuestion')).toBe('answered');
    // Not now with a reason is still Not now.
    expect(outcomeOf({ behavior: 'deny', message: 'Wait for the backup first.' }, 'Bash')).toBe('not-now');
    expect(answeredLine('not-now', new Date(2026, 11, 7, 12, 4).getTime())).toBe('Not now · 12:04');
  });

  it('allows with ⌘↵ and says Not now with Esc on the focused card (the permission card keys)', () => {
    const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
    expect(cardKeyAction(key('Enter', { metaKey: true }), 'card', 'tool')).toEqual({ type: 'allow' });
    expect(cardKeyAction(key('Escape'), 'card', 'tool')).toEqual({ type: 'deny' });
  });
});

describe('one card per request', () => {
  it("shows a companion chat's requests inline, never above the message box too", () => {
    expect(showsInline(true, { sessionId: 'chat' }, 'chat')).toBe(true);
    expect(showsInline(false, { sessionId: 'docs' }, 'docs')).toBe(false);
  });

  it('keeps one item per request: the card while it waits, the line after', () => {
    const pending = [{ requestId: 'r1', createdAt: 1_000 }];
    expect(inlineQuestions(pending, [answer()]).map((q) => [q.key, !!q.pending, !!q.answered])).toEqual([['companion-question:r1', true, false]]);
    expect(inlineQuestions([], [answer(), answer({ requestId: 'r0', askedAt: 500 })]).map((q) => q.key)).toEqual(['companion-question:r0', 'companion-question:r1']);
  });
});
