import { describe, expect, it } from 'vitest';
import type { RawSessionMessage } from '../claude/transcript.ts';
import { forkProviderStep, type ProviderForkDeps } from './providerFork.ts';

const message = (type: string, uuid: string) => ({ type, uuid }) as unknown as RawSessionMessage;

function deps(options: { working?: boolean; messages?: RawSessionMessage[] } = {}) {
  const calls: string[] = [];
  const d: ProviderForkDeps = {
    source: {
      messages: async (id) => (calls.push(`messages ${id}`), options.messages ?? [message('user', 'u1'), message('assistant', 'a1'), message('user', 'tool-result')]),
      fork: async (id, upTo) => (calls.push(`fork ${id} at ${upTo}`), 'forked'),
    },
    hosts: {
      working: (id) => (calls.push(`working ${id}`), options.working ?? false),
      close: async (id) => void calls.push(`close ${id}`),
      markStep: (id, readOnly) => void calls.push(`markStep ${id} ${readOnly}`),
      send: async ({ sessionId, text }) => (calls.push(`send ${sessionId} ${text}`), { sessionId, messageUuid: 'm', queued: false }),
    },
    made: (id, settings) => void calls.push(`made ${id} ${settings.permissionMode}`),
  };
  return { d, calls };
}

const params = { from: 'step1', prompt: 'Go on', model: null, effort: null, permissionMode: 'default' as const, readOnly: true };

describe('forkProviderStep', () => {
  it('lets go of the earlier step, forks at its last reply, and marks the fork before the first send', async () => {
    const { d, calls } = deps();
    expect(await forkProviderStep(d, params)).toBe('forked');
    expect(calls).toEqual(['working step1', 'close step1', 'messages step1', 'fork step1 at a1', 'made forked default', 'markStep forked true', 'send forked Go on']);
  });

  it('refuses while the earlier step still works, before closing or reading it', async () => {
    const { d, calls } = deps({ working: true });
    await expect(forkProviderStep(d, params)).rejects.toThrow('The earlier step is still working.');
    expect(calls).toEqual(['working step1']);
  });

  it('refuses a step with no conversation', async () => {
    const { d } = deps({ messages: [] });
    await expect(forkProviderStep(d, params)).rejects.toThrow('That step has no conversation to fork yet.');
  });
});
