import type { ProviderDetection } from '@seshboard/protocol/client';
import { expect, it, vi } from 'vitest';
import type { EngineClient } from '../engine/connection.ts';

vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));
const { followDetections, useProviders } = await import('./providersStore.ts');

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
