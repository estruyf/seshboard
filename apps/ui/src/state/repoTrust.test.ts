import { afterEach, expect, it, vi } from 'vitest';
import type { EngineClient } from '../engine/connection.ts';
import { askingTrust, useRepoTrust } from './repoTrust.ts';

const needed = { root: '/work/app', brings: { hooks: [{ event: 'SessionStart', command: './setup.sh' }], mcpServers: [], allow: [], plugins: [], settings: [] } };
const refusal = Object.assign(new Error('Answer whether to trust it first.'), { code: 'TRUST_NEEDED', details: needed });
const call = vi.fn(async () => ({}));
const client = { call } as unknown as EngineClient;
/** Sends to a session whose folder waits for the question, and answers it. */
const send = async (answer: boolean) => {
  const start = vi.fn<() => Promise<string>>().mockRejectedValueOnce(refusal).mockResolvedValue('sent');
  const sent = askingTrust(client, start);
  await vi.waitFor(() => expect(useRepoTrust.getState().request?.brings).toBe(needed.brings));
  useRepoTrust.getState().request!.resolve(answer);
  return { sent: await sent, times: start.mock.calls.length };
};
afterEach(() => call.mockClear());

it('asks the trust question for an existing session and sends again once it is trusted', async () => {
  expect(await send(true)).toEqual({ sent: 'sent', times: 2 });
  expect(call).toHaveBeenCalledWith('projects.trustClone', { root: '/work/app' });
});

it('sends nothing when the question is cancelled, and passes any other error on', async () => {
  expect(await send(false)).toEqual({ sent: null, times: 1 });
  expect(call).not.toHaveBeenCalled();
  await expect(askingTrust(client, () => Promise.reject(new Error('busy')))).rejects.toThrow('busy');
});
