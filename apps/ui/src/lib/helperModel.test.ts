import { describe, expect, it } from 'vitest';
import type { TriggerFitProfile } from '@seshboard/protocol/client';
import { HAIKU_OPTION, helperModelOf, helperModelOptions, helperModelValue } from './helperModel.ts';

const profile = (over: Partial<TriggerFitProfile>): TriggerFitProfile => ({ profileId: 'copilot', name: 'Copilot', provider: 'copilot', defaultModel: null, models: ['gpt-5-mini', 'claude-haiku-5.5'], ...over });
const claude = profile({ profileId: 'builtin', name: 'Claude Code', provider: 'claude', models: ['haiku', 'sonnet'] });

describe('helperModelOptions', () => {
  it('lists Claude Haiku first and the models of a provider profile, with no profile name when there is one', () => {
    const options = helperModelOptions([claude, profile({})], null);
    expect(options.map((o) => o.label)).toEqual(['Claude Haiku (default)', 'gpt-5-mini', 'claude-haiku-5.5']);
    expect(options[0]!.value).toBe(HAIKU_OPTION);
  });

  it('puts the profile name in front when several provider profiles are listed', () => {
    const options = helperModelOptions([profile({}), profile({ profileId: 'work', name: 'Copilot work', models: ['gpt-5'] })], null);
    expect(options.map((o) => o.label)).toEqual(['Claude Haiku (default)', 'Copilot: gpt-5-mini', 'Copilot: claude-haiku-5.5', 'Copilot work: gpt-5']);
  });

  it('skips a profile that cannot answer one question, and a Claude Code profile', () => {
    expect(helperModelOptions([claude, profile({ provider: 'codex', unavailable: 'No way to turn its tools off' })], null)).toHaveLength(1);
  });

  it('keeps a saved choice that is gone, marked and not pickable', () => {
    const options = helperModelOptions([profile({})], { profileId: 'copilot', model: 'old-model' });
    expect(options.at(-1)).toMatchObject({ label: 'Copilot: old-model (not available, Haiku is used)', disabled: true });
  });

  it('round-trips a choice through the Select value', () => {
    const choice = { profileId: 'copilot:2', model: 'gpt-5' };
    expect(helperModelOf(helperModelValue(choice))).toEqual(choice);
    expect(helperModelOf(HAIKU_OPTION)).toBeNull();
  });
});
