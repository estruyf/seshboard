import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemotePrompt } from '@seshboard/protocol/remote-client';
import type { Client } from './Connected.tsx';

vi.mock('./Toasts.tsx', () => ({ toast: vi.fn() }));
const { answer } = await import('./answer.ts');
const { setAskDraft, takeAskWords } = await import('./askDrafts.ts');

let clock = 0;
let prompt: RemotePrompt;
beforeEach(() => void (prompt = { requestId: `r${++clock}`, sessionId: 's' } as RemotePrompt));
const clientOf = (call: () => Promise<unknown>) => ({ call: vi.fn(call) }) as unknown as NonNullable<Client>;
const allow = { behavior: 'allow' } as const;
const deny = { behavior: 'deny', message: 'Use the other branch' } as const;

describe('answering a prompt that shows in a thread and in the chat', () => {
  it('sends two quick answers once', async () => {
    const client = clientOf(async () => null);
    expect(await Promise.all([answer(client, prompt, allow, 'Chat'), answer(client, prompt, deny, 'Chat')])).toEqual(['done', 'failed']);
    expect(client.call).toHaveBeenCalledTimes(1);
  });

  it('can send again after one that failed', async () => {
    expect(await answer(clientOf(async () => Promise.reject(new Error('away'))), prompt, allow, 'Chat')).toBe('failed');
    expect(await answer(clientOf(async () => null), prompt, allow, 'Chat')).toBe('done');
  });

  it('gives back the words an answer did not carry', async () => {
    setAskDraft(prompt.requestId, 'feedback', 'Use the other branch');
    await answer(clientOf(async () => null), prompt, allow, 'Chat');
    expect(takeAskWords(prompt.requestId)).toBe('Use the other branch');
    setAskDraft(prompt.requestId, 'feedback', 'Use the other branch');
    await answer(clientOf(async () => null), prompt, deny, 'Chat');
    expect(takeAskWords(prompt.requestId)).toBe('');
  });

  it('gives them back when another device was first', async () => {
    setAskDraft(prompt.requestId, 'feedback', 'Use the other branch');
    expect(await answer(clientOf(async () => Promise.reject(Object.assign(new Error('gone'), { code: 'NOT_FOUND' }))), prompt, deny, 'Chat')).toBe('gone');
    expect(takeAskWords(prompt.requestId)).toBe('Use the other branch');
  });
});
