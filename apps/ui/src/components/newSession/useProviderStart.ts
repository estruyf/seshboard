import { useMemo, useState } from 'react';
import { menuChoices, PROVIDER_NAMES, PROVIDER_SHORT_NAMES, type Effort, type OptionalProvider, type PermissionMode, type ProjectDefaults } from '@seshboard/protocol/client';
import type { BlockedReason } from '@seshboard/protocol/bridge';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProvider, useProviderReadiness } from '../../state/providersStore.ts';
import type { ComposerChipRowProps } from '../composer/ComposerChips.tsx';
import { nextProviderMode } from '../../lib/modes.ts';
import { providerStart } from './choices.ts';

/** What was picked in another provider's chips. Null until picked: the project's and profile's defaults then decide ('' is the provider's own default model, or the model's own effort). */
export interface ProviderPicks {
  model: string | null;
  effort: Effort | '' | null;
  permissionMode: PermissionMode | null;
}

export const NO_PICKS: ProviderPicks = { model: null, effort: null, permissionMode: null };

/**
 * Another provider's side of a new session (New session, and the palette's prompt step): who runs it follows from its
 * profile, and with it the models, efforts and modes to pick from. `defaults` are the project's and then the profile's
 * (`layeredDefaults`), `mode` the one New session starts in. With a Claude Code profile, `runWith` is null and none of
 * the rest applies.
 */
export function useProviderStart({ profileId, defaults, mode }: { profileId: string; defaults: Pick<ProjectDefaults, 'model' | 'effort'> | null; mode: PermissionMode }) {
  const chosenProvider = useProfiles((s) => s.profiles.find((p) => p.id === profileId)?.provider ?? 'claude');
  const runWith: OptionalProvider | null = chosenProvider === 'claude' ? null : chosenProvider;
  const info = useProvider(runWith);
  const readiness = useProviderReadiness(runWith ? profileId : null);
  const [picks, setPicks] = useState<ProviderPicks>(NO_PICKS);
  const modes = info?.modes ?? [];
  const takesEffort = info?.supports.includes('effort') ?? false;
  /** The ones picked, else the defaults. */
  const shown = providerStart(picks, defaults, mode, { models: readiness?.models ?? [], modes, effort: takesEffort });
  /** The model, when it takes an effort and its provider has the setting (its Auto never does). */
  const effortModel = shown.model && takesEffort ? readiness?.models.find((m) => m.value === shown.model && m.supportsEffort) : undefined;
  /** Why the provider can't start a session here: its own sign-in or install message, or that it is still being asked. */
  const blocked = runWith && readiness ? (readiness.error ?? readiness.status?.problem ?? (readiness.status ? null : `Checking ${PROVIDER_NAMES[runWith]}…`)) : null;
  /** It hasn't said yet whether it can start one here, and with which models. */
  const checking = runWith !== null && readiness !== null && !readiness.status && !readiness.error;
  /** Only its login is missing: Sign in shows under the box, which opens once it is done. */
  const signInTo = useMemo<BlockedReason | null>(
    () => (runWith && profileId && readiness?.status?.needsSignIn ? { code: 'sign-in', about: { profile: profileId, agent: PROVIDER_NAMES[runWith] } } : null),
    [runWith, profileId, readiness?.status?.needsSignIn],
  );
  /** ⇧Tab: the provider's next mode. */
  const cycleMode = (onPick?: () => void) => {
    const permissionMode = nextProviderMode(modes, shown.permissionMode);
    if (!permissionMode) return;
    onPick?.();
    setPicks((current) => ({ ...current, permissionMode }));
  };
  /** Its model, effort and mode for the chip row; null with Claude Code. `onPick`: something was picked by hand. */
  const chips = (onPick?: () => void): Pick<ComposerChipRowProps, 'model' | 'effort' | 'mode'> | null => {
    if (!runWith) return null;
    const pick = (patch: Partial<ProviderPicks>) => {
      onPick?.();
      setPicks((current) => ({ ...current, ...patch }));
    };
    return {
      model: {
        value: shown.model,
        label: shown.model ? (readiness?.models.find((m) => m.value === shown.model)?.displayName ?? shown.model) : 'Default model',
        // Another model starts on its own effort.
        onChange: (model) => pick({ model, effort: '' }),
        choices: [{ value: '', label: 'Default model', description: `What ${PROVIDER_NAMES[runWith]} picks` }, ...menuChoices(readiness?.models ?? [], shown.model).map((m) => ({ value: m.value, label: m.displayName }))],
      },
      effort: effortModel
        ? { value: shown.effort, onChange: (effort) => pick({ effort }), ...(effortModel.efforts ? { levels: effortModel.efforts } : {}), defaultDescription: 'The model’s own level' }
        : null,
      mode: modes.length ? { value: shown.permissionMode, onChange: (permissionMode) => pick({ permissionMode }), choices: modes } : null,
    };
  };
  return {
    chosenProvider,
    runWith,
    /** Who works in the folder, in the copy around the box. */
    agent: runWith ? PROVIDER_SHORT_NAMES[runWith] : 'Claude',
    info,
    readiness,
    picks,
    setPicks,
    ...shown,
    /** What `startNewSession` takes as `provider`: null with Claude Code. */
    start: runWith ? { model: shown.model || null, effort: shown.effort || null, permissionMode: shown.permissionMode } : null,
    blocked,
    checking,
    signInTo,
    cycleMode,
    chips,
  };
}
