import { describe, expect, it } from 'vitest';
import { RpcError, type Computer } from '@seshboard/protocol';
import { relayThere, type RelayComputers } from './relayThere.ts';

const KEY = 'remote:m1:job-1';
const image = { type: 'image' as const, mediaType: 'image/png' as const, data: 'aGk=', name: 'a.png' };

function computers(state: Computer['state'], answer: () => unknown = () => ({ queued: true })) {
  const calls: unknown[] = [];
  const hub: RelayComputers = {
    status: () => ({ computers: [{ id: 'm1', name: 'mystic', state }] }),
    call: async (id, method, params) => (calls.push({ id, method, params }), answer()),
  };
  return { hub, calls };
}
const send = (hub: RelayComputers, key = KEY) => relayThere(hub, key, { text: 'Go', mode: 'now', images: [image] });
const failing = (code: string, message = 'x') => computers('connected', () => { throw new RpcError(code, message); }).hub;

describe('Your message to a companion’s session on another computer', () => {
  it('goes through that computer’s own session.send, with its mode and pictures', async () => {
    const { hub, calls } = computers('connected');
    await send(hub);
    expect(calls).toEqual([{ id: 'm1', method: 'session.send', params: { sessionId: 'job-1', text: 'Go', mode: 'now', images: [image], files: [] } }]);
  });

  it('asks nothing of a computer that isn’t paired or connected, and says which', async () => {
    const away = computers('offline');
    await expect(send(away.hub)).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'mystic is offline. Nothing was sent.' });
    await expect(send(away.hub, 'remote:other:job-1')).rejects.toMatchObject({ code: 'NOT_PAIRED' });
    await expect(send(away.hub, 'job-1')).rejects.toMatchObject({ code: 'NOT_PAIRED' });
    await expect(send(computers('unpaired').hub)).rejects.toMatchObject({ code: 'NOT_PAIRED', message: expect.stringContaining('mystic no longer knows this computer') });
    expect(away.calls).toEqual([]);
  });

  it('passes on why that computer refused it, and says when it is too old', async () => {
    await expect(send(failing('FORBIDDEN', 'This device may only read.'))).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'mystic didn’t take it: This device may only read.' });
    await expect(send(failing('NOT_FOUND', 'No such session'))).rejects.toMatchObject({ message: expect.stringContaining('update Seshboard on mystic') });
    await expect(send(failing('METHOD_NOT_FOUND'))).rejects.toMatchObject({ message: 'Update Seshboard on mystic to send to its sessions.' });
  });

  it('doesn’t claim nothing was sent when the answer never came', async () => {
    for (const code of ['TIMEOUT', 'DISCONNECTED']) await expect(send(failing(code))).rejects.toMatchObject({ code, message: expect.stringContaining('may have arrived') });
  });
});
