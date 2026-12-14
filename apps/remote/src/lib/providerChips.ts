import type { Effort, RemoteModel, RemoteOptions, RemoteProfile, RemoteSession } from '@seshboard/protocol/remote-client';

/**
 * The chips of a running session of another provider (GitHub Copilot, Codex, ...): its model, effort and mode, with the
 * provider's own lists, as on the computer (`ProviderSessionControls`). Pure, with tests.
 */

type Provider = NonNullable<RemoteProfile['provider']>;

/** The provider profile a session runs with: its own profile, else the first profile of its provider. Null for Claude Code's. */
export function providerProfileOf(options: RemoteOptions | null, session: Pick<RemoteSession, 'provider' | 'profile'> | null): (RemoteProfile & { provider: Provider }) | null {
  if (!options || !session?.provider) return null;
  const mine = options.profiles.filter((p): p is RemoteProfile & { provider: Provider } => p.provider?.id === session.provider);
  return mine.find((p) => p.id === session.profile?.id) ?? mine[0] ?? null;
}

/**
 * The levels of the effort chip, or null when the chip is left out: the provider has no effort setting, or the model
 * takes none (the default model neither, as on the computer, since only its list says which model it is).
 */
export function providerEffortLevels(provider: Provider, models: readonly RemoteModel[], model: string | null, all: readonly Effort[]): readonly Effort[] | null {
  const current = model ? models.find((m) => m.value === model) : undefined;
  if (!current?.supportsEffort || !(provider.supports as readonly string[]).includes('effort')) return null;
  return current.efforts ?? all;
}
