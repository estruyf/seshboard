import { describe, expect, it } from 'vitest';
import type { PermissionDecision } from '@seshboard/protocol';
import { vibeAnswer, vibePermissionRequest } from './vibePermissions.ts';
import type { VibeServerRequest } from './vibeAppServer.ts';

/** One of Vibe's approval callbacks, as `callback/call`'s `params.callback` holds it. */
const approval = (toolName: string, input: Record<string, unknown>, choices?: string[]) => ({
  callbackId: 'cb-1',
  sessionId: 's1',
  detail: {
    kind: 'approval',
    reason: 'It changes a file',
    ...(choices ? { choices } : {}),
    effect: { toolName, input },
  },
});

/** One of Vibe's question callbacks. */
const question = (questions: unknown[]) => ({
  callbackId: 'cb-2',
  sessionId: 's1',
  detail: { kind: 'user_input', request: { questions } },
});

const requestOf = (callback: unknown): VibeServerRequest => ({ id: 7, method: 'callback/call', params: { callback } });

describe('vibePermissionRequest', () => {
  it('shows a shell callback as a Bash card with its command', () => {
    const card = vibePermissionRequest('r1', requestOf(approval('bash', { command: 'rm -rf build' })), 1234);
    expect(card).toMatchObject({ requestId: 'r1', toolName: 'Bash', input: { command: 'rm -rf build' }, title: 'Vibe wants to run a command', createdAt: 1234 });
  });

  it('shows an edit callback as an Edit card, and "Allow this in this session" when Vibe offers it', () => {
    const card = vibePermissionRequest('r2', requestOf(approval('edit', { file_path: '/work/app.ts', old_string: 'a', new_string: 'b' }, ['approve', 'approve_for_session', 'deny'])));
    expect(card).toMatchObject({ toolName: 'Edit', title: 'Vibe wants to edit app.ts', alwaysLabel: 'Allow this in this session' });
  });

  it('offers no "always" when Vibe does not list approve_for_session', () => {
    const card = vibePermissionRequest('r3', requestOf(approval('bash', { command: 'ls' }, ['approve', 'deny'])));
    expect(card?.alwaysLabel).toBeNull();
  });

  it('shows a question callback as an AskUserQuestion card with its options', () => {
    const card = vibePermissionRequest('r4', requestOf(question([{ question: 'Which framework?', hideOther: true, options: [{ label: 'React' }, { label: 'Vue', description: 'The other one' }] }])));
    expect(card).toMatchObject({
      toolName: 'AskUserQuestion',
      input: { questions: [{ question: 'Which framework?', options: [{ label: 'React' }, { label: 'Vue', description: 'The other one' }], hideOther: true }] },
    });
  });

  it('is null for a callback Seshboard has no card for', () => {
    expect(vibePermissionRequest('r5', requestOf({ callbackId: 'cb-3', detail: { kind: 'connector_auth' } }))).toBeNull();
    expect(vibePermissionRequest('r6', { id: 9, method: 'other/request', params: {} })).toBeNull();
  });
});

describe('vibeAnswer', () => {
  const callback = approval('bash', { command: 'ls' }) as never;
  const allowed: PermissionDecision = { behavior: 'allow', always: false };

  it('answers an approval', () => {
    expect(vibeAnswer(callback, allowed)).toEqual({ type: 'approval', decision: { type: 'approve' } });
    expect(vibeAnswer(callback, { ...allowed, always: true })).toEqual({ type: 'approval', decision: { type: 'approve_for_session' } });
    expect(vibeAnswer(callback, { behavior: 'deny', interrupt: false })).toEqual({ type: 'approval', decision: { type: 'deny' } });
    expect(vibeAnswer(callback, { behavior: 'deny', interrupt: true })).toEqual({ type: 'approval', decision: { type: 'cancel_turn' } });
  });

  it('keeps "for this session" only when Vibe offers it', () => {
    const limited = approval('bash', { command: 'ls' }, ['approve', 'deny']) as never;
    expect(vibeAnswer(limited, { ...allowed, always: true })).toEqual({ type: 'approval', decision: { type: 'approve' } });
  });

  it('answers a question with its answers, marked isOther when typed', () => {
    const ask = question([{ question: 'Which framework?', options: [{ label: 'React' }] }]) as never;
    expect(vibeAnswer(ask, { behavior: 'allow', updatedInput: { answers: { 'Which framework?': 'React' } } })).toEqual({
      type: 'user_input',
      result: { answers: [{ question: 'Which framework?', answer: 'React' }] },
    });
    expect(vibeAnswer(ask, { behavior: 'allow', updatedInput: { answers: { 'Which framework?': 'Svelte' } } })).toEqual({
      type: 'user_input',
      result: { answers: [{ question: 'Which framework?', answer: 'Svelte', isOther: true }] },
    });
  });

  it('cancels a question that is denied', () => {
    const ask = question([{ question: 'Which framework?', options: [{ label: 'React' }] }]) as never;
    expect(vibeAnswer(ask, { behavior: 'deny', interrupt: false })).toEqual({ type: 'user_input', result: { answers: [], cancelled: true } });
    expect(vibeAnswer(ask, { behavior: 'deny', message: 'Stopped.', interrupt: true })).toEqual({ type: 'user_input', result: { answers: [], cancelled: true } });
  });

  it("answers a question declined with words (a pipeline's decide yourself) with those words", () => {
    const ask = question([{ question: 'Which framework?', options: [{ label: 'React' }] }]) as never;
    expect(vibeAnswer(ask, { behavior: 'deny', message: 'Decide yourself.', interrupt: false })).toEqual({ type: 'user_input', result: { answers: [{ question: 'Which framework?', answer: 'Decide yourself.', isOther: true }] } });
  });

  it('is null for a callback it does not show', () => {
    expect(vibeAnswer({ detail: { kind: 'connector_auth' } } as never, allowed)).toBeNull();
  });
});
