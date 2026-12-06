import { useMemo } from 'react';
import { PROVIDER_NAMES, type Effort, type ModelOption } from '@seshboard/protocol/client';
import { useHosts } from '../../state/hostsStore.ts';
import { useProviderReadiness, useStartableProfiles } from '../../state/providersStore.ts';
import { PROFILE_TEXT } from '../profiles/ProfileBadge.tsx';
import { PROVIDER_ICONS } from '../providers/ProviderMark.tsx';
import type { SelectOption } from '../ui/Select.tsx';

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export interface CompanionAgentChoices {
  /** Every profile that can start a session (Claude Code's and each provider's), with its agent's mark, as New session lists them. */
  profiles: SelectOption<string>[];
  /** The picked agent's models: Claude Code's, or the provider's once it answers. */
  models: ModelOption[];
  /** The effort levels the picked model takes. Empty when it has no effort setting. */
  efforts: readonly Effort[];
  /** The picked profile is another provider's (Mistral Vibe, Copilot, Codex). */
  provider: string | null;
}

/**
 * The agent a companion runs on (#424): the profiles it can pick, and the model and effort lists that follow the
 * picked one. `keep` stays listed even when it can't start sessions any more (the one saved now).
 */
export function useCompanionAgent(profileId: string, model: string, keep?: string | null): CompanionAgentChoices {
  const startable = useStartableProfiles(keep);
  const claudeModels = useHosts((s) => s.models);
  const picked = startable.find((p) => p.id === profileId);
  const provider = picked && picked.provider !== 'claude' ? picked.provider : null;
  const readiness = useProviderReadiness(provider ? profileId : null);
  const profiles = useMemo(
    () =>
      startable.map((p) => {
        const Icon = PROVIDER_ICONS[p.provider];
        return { value: p.id, label: p.name, icon: <Icon size={13} aria-hidden className={PROFILE_TEXT[p.color]} data-companion-profile-mark={p.provider} />, ...(p.provider !== 'claude' ? { hint: PROVIDER_NAMES[p.provider] } : {}) };
      }),
    [startable],
  );
  const models = provider ? (readiness?.models ?? []) : claudeModels;
  const current = models.find((m) => m.value === model);
  // A provider's model says whether it takes an effort; with the default model, offer every level as before.
  const efforts = provider ? (current ? (current.supportsEffort ? (current.efforts ?? EFFORTS) : []) : []) : current && !current.supportsEffort ? [] : EFFORTS;
  return { profiles, models, efforts, provider: provider ? PROVIDER_NAMES[provider] : null };
}
