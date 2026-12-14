import type { HelperModel, TriggerFitProfile } from '@seshboard/protocol/client';

/** The option for Claude Haiku, the default: the helpers run as they always did. */
export const HAIKU_OPTION = '';

export interface HelperModelOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/** A choice as the Select's value; Haiku is the empty string. */
export const helperModelValue = (choice: HelperModel | null): string => (choice ? JSON.stringify([choice.profileId, choice.model]) : HAIKU_OPTION);

/** The choice a Select value stands for. */
export function helperModelOf(value: string): HelperModel | null {
  if (value === HAIKU_OPTION) return null;
  try {
    const [profileId, model] = JSON.parse(value) as [string, string];
    return { profileId, model };
  } catch {
    return null;
  }
}

/**
 * The helper model picker's options: Claude Haiku, then each model of every provider profile that can answer one
 * question with no tools (the same profiles Fit with AI lists; a Claude Code profile is not one, since Haiku is
 * Claude's own). The profile's name leads each label when more than one provider profile is listed. A saved choice
 * whose profile or model is gone stays in the list, marked, so the setting shows what is saved.
 */
export function helperModelOptions(profiles: readonly TriggerFitProfile[], saved: HelperModel | null): HelperModelOption[] {
  const providers = profiles.filter((p) => p.provider !== 'claude' && !p.unavailable);
  const options: HelperModelOption[] = [{ value: HAIKU_OPTION, label: 'Claude Haiku (default)' }];
  for (const profile of providers) {
    for (const model of new Set(profile.models)) {
      if (!model) continue;
      options.push({ value: helperModelValue({ profileId: profile.profileId, model }), label: providers.length > 1 ? `${profile.name}: ${model}` : model });
    }
  }
  if (saved && !options.some((o) => o.value === helperModelValue(saved))) {
    const name = profiles.find((p) => p.profileId === saved.profileId)?.name;
    options.push({ value: helperModelValue(saved), label: `${name ? `${name}: ` : ''}${saved.model} (not available, Haiku is used)`, disabled: true });
  }
  return options;
}
