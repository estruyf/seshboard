import type { Effort } from './host.ts';
import type { RemoteModel, RemoteOptions, RemoteProfile, RemoteSession } from './remote.ts';

/**
 * The chips of a running session of another provider (GitHub Copilot, Codex, ...): its model, effort and mode, with the
 * provider's own lists, as on the computer (`ProviderSessionControls`): for the phone, and the app's session on a
 * paired computer and command palette. Pure, with tests.
 */

type Provider = NonNullable<RemoteProfile['provider']>;

/**
 * The provider profile a session runs with: its own profile, else the profile of its provider when there is only one
 * (a session whose profile isn't known can't tell several apart, and another profile's models would be wrong). Null
 * for Claude Code's.
 */
export function providerProfileOf(options: RemoteOptions | null, session: Pick<RemoteSession, 'provider' | 'profile'> | null): (RemoteProfile & { provider: Provider }) | null {
  if (!options || !session?.provider) return null;
  const mine = options.profiles.filter((p): p is RemoteProfile & { provider: Provider } => p.provider?.id === session.provider);
  return mine.find((p) => p.id === session.profile?.id) ?? (mine.length === 1 ? mine[0]! : null);
}

/**
 * The levels of the effort chip, or null when the chip is left out: the provider has no effort setting, or the model
 * takes none (the default model neither, as on the computer, since only its list says which model it is). `models`
 * holds the hidden ones too, so a session on a model the menu hides keeps its chip. `sent`: the computer declares
 * `REMOTE_FEATURE_PROVIDER_EFFORT` in its `hello` features (a running session's `effort` is no sign: older computers
 * send it too); an older one doesn't send each model's levels, and then there is no chip rather than every level.
 */
export function providerEffortLevels(provider: { supports: readonly string[] }, models: readonly Pick<RemoteModel, 'value' | 'supportsEffort' | 'efforts'>[], model: string | null, all: readonly Effort[], sent = true): readonly Effort[] | null {
  if (!sent) return null;
  const current = model ? models.find((m) => m.value === model) : undefined;
  if (!current?.supportsEffort || !provider.supports.includes('effort')) return null;
  return current.efforts ?? all;
}

/** Whether the session's model is one of the provider's lists (a model not in either: the list is old, ask again). */
export const providerModelKnown = (models: readonly RemoteModel[], hidden: readonly RemoteModel[] | undefined, model: string | null): boolean => !model || [...models, ...(hidden ?? [])].some((m) => m.value === model);
