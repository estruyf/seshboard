import { describe, expect, it } from 'vitest';
import type { ProviderInfo } from '@seshboard/protocol/client';
import { providerPicks, providerSessionEfforts } from './providerPicks.ts';

const vibe = { id: 'vibe', supports: ['effort'], modes: [{ value: 'default', label: 'Ask', description: '' }, { value: 'bypassPermissions', label: 'Bypass', description: '' }] } as unknown as ProviderInfo;
const models = [
  { value: 'large', displayName: 'Large', description: '', supportsEffort: true, efforts: ['low' as const, 'high' as const] },
  { value: 'small', displayName: 'Small', description: '' },
];
const host = { model: 'large', effort: 'high' as const, permissionMode: 'default' as const };
const values = (list: 'model' | 'effort' | 'mode', on: Parameters<typeof providerPicks>[3] = host) => providerPicks(list, vibe, models, on).map((o) => o.value);

describe('providerPicks', () => {
  it('lists the provider’s models, efforts and modes, not Claude Code’s', () => {
    expect(values('model')).toEqual(['', 'large', 'small']);
    expect(values('effort')).toEqual(['', 'low', 'high']);
    expect(values('mode')).toEqual(['default', 'bypassPermissions']);
    expect(providerPicks('model', vibe, models, host).find((o) => o.current)?.value).toBe('large');
  });

  it('offers no effort for a model that takes none, or while the list is asked', () => {
    expect(values('effort', { ...host, model: 'small' })).toEqual([]);
    expect(providerSessionEfforts(vibe, [], 'large')).toBeNull();
    expect(providerSessionEfforts(undefined, models, 'large')).toBeNull();
  });
});
