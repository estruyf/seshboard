import { describe, expect, it } from 'vitest';
import type { RemoteModel, RemoteOptions, RemoteSession } from '@seshboard/protocol/remote-client';
import { providerEffortLevels, providerProfileOf } from './providerChips.ts';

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
  it('takes the session’s own profile, else the first of its provider', () => {
    expect(providerProfileOf(options, session('copilot', 'cop-2'))?.id).toBe('cop-2');
    expect(providerProfileOf(options, session('copilot', null))?.id).toBe('cop-1');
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
});
