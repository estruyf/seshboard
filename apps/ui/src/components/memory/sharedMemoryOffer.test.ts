import { describe, expect, it } from 'vitest';
import type { SharedMemoryStatus } from '@seshboard/protocol/client';
import { sharedMemoryOffers } from './sharedMemoryOffer.ts';

const tool = (name: 'claude' | 'codex' | 'copilot', over: Partial<SharedMemoryStatus['tools'][number]> = {}): SharedMemoryStatus['tools'][number] => ({ tool: name, enabled: false, available: true, offerDismissed: false, files: [], ...over });

describe('sharedMemoryOffers', () => {
  it('offers Codex and Copilot once each, while they have a profile, are off and Not now was never chosen', () => {
    expect(sharedMemoryOffers(null)).toEqual([]);
    expect(sharedMemoryOffers({ tools: [tool('claude', { enabled: false, offerDismissed: true }), tool('codex'), tool('copilot')], limit: null })).toEqual(['codex', 'copilot']);
    // Not on this device, already on, or Not now: no card.
    expect(sharedMemoryOffers({ tools: [tool('codex', { available: false }), tool('copilot', { enabled: true })], limit: null })).toEqual([]);
    expect(sharedMemoryOffers({ tools: [tool('codex', { offerDismissed: true }), tool('copilot')], limit: null })).toEqual(['copilot']);
  });

  it('never offers Claude Code, which has its own switch', () => {
    expect(sharedMemoryOffers({ tools: [tool('claude', { offerDismissed: false })], limit: null })).toEqual([]);
  });
});
