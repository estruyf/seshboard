import type { ProviderDetection } from '@seshboard/protocol/client';
import { expect, it, vi } from 'vitest';
import type { EngineClient } from '../engine/connection.ts';

vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));
const { askOpenStatus, followDetections, useProviders } = await import('./providersStore.ts');

it('asks again which agents are here when that changed, only once a window asked', async () => {
  let changed!: () => void;
  const found = [{ id: 'codex', installed: true }] as ProviderDetection[];
  const client = { on: (_event: string, listener: () => void) => ((changed = listener), () => {}), call: vi.fn(async () => ({ providers: found })) };
  followDetections(client as unknown as EngineClient);
  changed();
  expect(client.call).not.toHaveBeenCalled();
  useProviders.setState({ detected: [] });
  changed();
  await vi.waitFor(() => expect(useProviders.getState().detected).toBe(found));
  expect(client.call).toHaveBeenCalledExactlyOnceWith('providers.detect', { refresh: false });
  // What shows a profile's status and models asks again on each.
  expect(useProviders.getState().changes).toBe(2);
});

it("asks a profile's status again while its account is still being read, until it is stopped", async () => {
  const answers = [{ account: 'os_keyring', accountPending: true }, { account: 'Ada (Free)' }, { account: 'late', accountPending: true }];
  const client = { call: vi.fn(async () => answers.shift() ?? { account: 'late' }) };
  const show = vi.fn();
  const ask = () => askOpenStatus(client as unknown as EngineClient, 'p', show, () => {});
  ask();
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
  expect(show).toHaveBeenLastCalledWith({ account: 'Ada (Free)' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(client.call).toHaveBeenCalledTimes(2);
  // Gone from the screen before the answer: not shown, and not asked again.
  ask()();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(client.call).toHaveBeenCalledTimes(3);
  expect(show).toHaveBeenCalledTimes(2);
});
