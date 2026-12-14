import { describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_PROVIDER_EFFORT, type RemoteModel, type RemoteOptions, type RemoteSession } from '@seshboard/protocol/remote-client';
import { providerEffortLevels, providerModelKnown, providerProfileOf } from './providerChips.ts';

const colors = { model: null, effort: null, permissionMode: null, worktree: null };
const provider = (id: 'copilot' | 'codex', supports: string[]) => ({ id, name: id, modes: [{ value: 'default' as const, label: 'Ask', description: '' }], supports }) as never;
const options = {
  models: [],
  efforts: ['low', 'medium', 'high'],
  modes: ['default'],
  defaultProfileId: 'default',
  projects: [],
  profiles: [
    { id: 'default', name: 'Claude', color: 'yellow', defaults: colors },
    { id: 'cop-1', name: 'Copilot 1', color: 'blue', defaults: colors, provider: provider('copilot', ['effort']) },
    { id: 'cop-2', name: 'Copilot 2', color: 'green', defaults: colors, provider: provider('copilot', ['effort']) },
    { id: 'codex', name: 'Codex', color: 'gray', defaults: colors, provider: provider('codex', []) },
  ],
} as unknown as RemoteOptions;
const session = (provider: RemoteSession['provider'], profile: string | null) => ({ provider, profile: profile ? { id: profile, name: '', color: 'blue' } : null }) as Pick<RemoteSession, 'provider' | 'profile'>;

describe('providerProfileOf', () => {
  it('takes the session’s own profile, else the only one of its provider', () => {
    expect(providerProfileOf(options, session('copilot', 'cop-2'))?.id).toBe('cop-2');
  });
  it('does not guess between several profiles of its provider when its own is not known', () => {
    expect(providerProfileOf(options, session('copilot', 'gone'))).toBeNull();
    expect(providerProfileOf(options, session('copilot', null))).toBeNull();
    expect(providerProfileOf(options, session('codex', 'missing'))?.id).toBe('codex');
  });
  it('is null for Claude Code, and before the lists are in', () => {
    expect(providerProfileOf(options, session(null, 'default'))).toBeNull();
    expect(providerProfileOf(null, session('copilot', null))).toBeNull();
  });
});

describe('providerEffortLevels', () => {
  const models: RemoteModel[] = [
    { value: 'gpt', displayName: 'GPT', description: '', supportsEffort: true, efforts: ['low', 'high'] },
    { value: 'any', displayName: 'Any', description: '', supportsEffort: true },
    { value: 'plain', displayName: 'Plain', description: '', supportsEffort: false },
  ];
  const copilot = provider('copilot', ['effort']);
  const all = ['low', 'medium', 'high'] as const;

  it('offers the model’s own levels, else every level', () => {
    expect(providerEffortLevels(copilot, models, 'gpt', all)).toEqual(['low', 'high']);
    expect(providerEffortLevels(copilot, models, 'any', all)).toEqual(all);
  });
  it('leaves the chip out for a model without effort, the default model, or a provider without the setting', () => {
    expect(providerEffortLevels(copilot, models, 'plain', all)).toBeNull();
    expect(providerEffortLevels(copilot, models, null, all)).toBeNull();
    expect(providerEffortLevels(provider('codex', []), models, 'gpt', all)).toBeNull();
  });
  it('keeps the chip for a session on a model the menu hides, when the caller passes the hidden ones too', () => {
    const hidden: RemoteModel[] = [{ value: 'old', displayName: 'Old', description: '', supportsEffort: true, efforts: ['low'] }];
    expect(providerEffortLevels(copilot, models, 'old', all)).toBeNull();
    expect(providerEffortLevels(copilot, [...models, ...hidden], 'old', all)).toEqual(['low']);
  });
  it('leaves the chip out when an older computer does not say efforts', () => {
    expect(providerEffortLevels(copilot, models, 'gpt', all, false)).toBeNull();
  });
  it('gates a running session on the computer’s features, not on its `effort`, which older computers send too', () => {
    // Before `providers.effort` a running session already carries `effort: null`, but its models list no efforts.
    const old = { session: { effort: null }, features: [] as string[], models: [{ value: 'gpt', displayName: 'GPT', description: '', supportsEffort: true }] as RemoteModel[] };
    const levels = (features: readonly string[]) => providerEffortLevels(copilot, old.models, 'gpt', all, features.includes(REMOTE_FEATURE_PROVIDER_EFFORT));
    expect(old.session.effort).not.toBeUndefined();
    expect(levels(old.features)).toBeNull();
    expect(levels([REMOTE_FEATURE_PROVIDER_EFFORT])).toEqual(all);
  });
});

describe('providerModelKnown', () => {
  const models: RemoteModel[] = [{ value: 'a', displayName: 'A', description: '', supportsEffort: false }];
  const hidden: RemoteModel[] = [{ value: 'b', displayName: 'B', description: '', supportsEffort: false }];
  it('knows the default model, listed ones and hidden ones; not another, which asks for a fresh list', () => {
    expect(providerModelKnown(models, hidden, null)).toBe(true);
    expect(providerModelKnown(models, hidden, 'a')).toBe(true);
    expect(providerModelKnown(models, hidden, 'b')).toBe(true);
    expect(providerModelKnown(models, undefined, 'b')).toBe(false);
    expect(providerModelKnown(models, hidden, 'c')).toBe(false);
  });
});
