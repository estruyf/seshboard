import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { markHidden, type ClaudeProfile, type ModelOption, type OptionalProvider, type ProviderDetection, type ProviderInfo, type ProviderQuota, type ProvidersSnapshot, type ProviderStatus, type SessionProvider, type SlashCommand } from '@seshboard/protocol/client';
import type { EngineClient } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { providerCanStart, startableProfiles } from '../components/providers/startable.ts';
import { useProfiles } from './profilesStore.ts';
import { useBlocked } from './blockedStore.ts';

interface ProvidersState {
  /** The providers besides Claude Code that a profile can use: what each is (its modes, its resume command, its folder). */
  providers: ProviderInfo[];
  set(snapshot: ProvidersSnapshot): void;
  /** Their CLIs found on this computer (`providers.detect`), once asked; null until then. */
  detected: ProviderDetection[] | null;
  /** Counts the times the engine said the CLIs can answer differently now (`providers.changed`). */
  changes: number;
  /** Asking now (Check again). */
  detecting: boolean;
  /** Asks the engine what is installed; `refresh` asks the CLIs again instead of the engine's answer from before. */
  detect(client: EngineClient, refresh?: boolean): Promise<void>;
}

export const useProviders = create<ProvidersState>()((set, get) => ({
  providers: [],
  set: ({ providers }) => set({ providers }),
  detected: null,
  changes: 0,
  detecting: false,
  detect: async (client, refresh = false) => {
    if (get().detecting) return;
    set({ detecting: true });
    try {
      const { providers } = await client.call('providers.detect', { refresh });
      set({ detected: providers });
    } catch {
      // Nothing found is what an error means here: the offer stays away.
      if (!get().detected) set({ detected: [] });
    } finally {
      set({ detecting: false });
    }
  },
}));

/** What `providers.detect` found for every provider, asked the first time something wants it; null until then. */
export function useProviderDetections(): ProviderDetection[] | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const detected = useProviders((s) => s.detected);
  useEffect(() => {
    if (client && detected === null) void useProviders.getState().detect(client);
  }, [client, detected]);
  return detected;
}

/** Whether Seshboard can start sessions with a provider (`canStart`); a read-only one's are only shown. */
export function useProviderCanStart(provider: SessionProvider | null | undefined): boolean {
  return useProviders((s) => providerCanStart(provider ?? 'claude', s.providers));
}

/**
 * The profiles that can start a session (`startableProfiles`): what New session, a project's profile, the default and
 * triggers offer. `keep` stays listed anyway (the one picked now).
 */
export function useStartableProfiles(keep?: string | null): ClaudeProfile[] {
  const profiles = useProfiles((s) => s.profiles);
  const catalog = useProviders((s) => s.providers);
  return useMemo(() => startableProfiles(profiles, catalog, keep), [profiles, catalog, keep]);
}

/**
 * A provider profile's premium requests this period (Copilot's), asked when shown and again every few minutes while
 * it is. Null profile, or a provider that doesn't say: null.
 */
export function useProviderQuota(profileId: string | null): ProviderQuota | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [state, setState] = useState<{ profileId: string; quota: ProviderQuota | null } | null>(null);
  const changes = useProviders((s) => s.changes);
  useEffect(() => {
    if (!client || !profileId) return;
    let current = true;
    const ask = () => void client.call('providers.quota', { profileId }).then((r) => current && setState({ profileId, quota: r.quota }), () => {});
    ask();
    const timer = setInterval(ask, 5 * 60_000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [client, profileId, changes]);
  return profileId && state?.profileId === profileId ? state.quota : null;
}

/** `useProviderQuota` for several provider profiles at once (Home's usage column), by profile id. */
export function useProviderQuotas(profileIds: readonly string[]): ReadonlyMap<string, ProviderQuota | null> {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [quotas, setQuotas] = useState<ReadonlyMap<string, ProviderQuota | null>>(new Map());
  const key = profileIds.join('\0');
  const changes = useProviders((s) => s.changes);
  useEffect(() => {
    if (!client || profileIds.length === 0) return;
    let current = true;
    const ask = () => {
      for (const profileId of profileIds) {
        void client.call('providers.quota', { profileId }).then((r) => current && setQuotas((m) => new Map(m).set(profileId, r.quota)), () => {});
      }
    };
    ask();
    const timer = setInterval(ask, 5 * 60_000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [client, key, changes]);
  return quotas;
}

export const useProvider = (id: OptionalProvider | null) => useProviders((s) => (id ? s.providers.find((p) => p.id === id) : undefined));

/** The command that continues a session in its provider's CLI, from the provider's template. */
export const resumeCommandFor = (provider: Pick<ProviderInfo, 'resumeCommand'>, sessionId: string) => provider.resumeCommand.replaceAll('{sessionId}', sessionId);

/** Asks a profile's status as Settings shows it (`open`), and again while its account is still being read. Returns the function that stops it. */
export function askOpenStatus(client: EngineClient, profileId: string, show: (status: ProviderStatus) => void, failed: (error: Error) => void): () => void {
  let current = true;
  const ask = () =>
    void client.call('providers.status', { profileId, open: true }).then(
      (status) => {
        if (!current) return;
        show(status);
        if (status.accountPending) ask();
      },
      (error: Error) => current && failed(error),
    );
  ask();
  return () => void (current = false);
}

/** Counts each time the CLIs can answer differently (what shows a profile asks again), and asks again which are on this computer, in a window that asked before. */
export const followDetections = (client: EngineClient) =>
  client.on('providers.changed', () => {
    useProviders.setState((s) => ({ changes: s.changes + 1 }));
    if (useProviders.getState().detected) void useProviders.getState().detect(client);
  });

/** Loads the providers once per connection: what they are doesn't change while the app runs. */
export function useProvidersSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    void client.call('providers.list', {}).then((snapshot) => useProviders.getState().set(snapshot), () => {});
    return followDetections(client);
  }, [client]);
}

/**
 * The models of several provider profiles at once (a pipeline step's other tools), by profile id: asked once each is
 * ready to run (`providers.status` without a problem). Empty until then. In each profile's menu order, which follows a
 * change in Settings without asking again. Hidden models stay in the list, flagged (`hidden`), so a saved one still has
 * its name and effort: a picker lists them with `menuChoices`.
 */
export function useProviderModels(profileIds: readonly string[]): ReadonlyMap<string, Array<ModelOption & { hidden?: true }>> {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [models, setModels] = useState<ReadonlyMap<string, ModelOption[]>>(new Map());
  const key = profileIds.join('\0');
  const changes = useProviders((s) => s.changes);
  useEffect(() => {
    if (!client || profileIds.length === 0) return;
    let current = true;
    for (const profileId of profileIds) {
      void client
        .call('providers.status', { profileId })
        .then((status) => (status.problem ? [] : client.call('providers.models', { profileId }).then((r) => r.models)))
        .then((list) => current && setModels((m) => new Map(m).set(profileId, list)), () => {});
    }
    return () => {
      current = false;
    };
  }, [client, key, changes]);
  const profiles = useProfiles((s) => s.profiles);
  return useMemo(() => new Map([...models].map(([id, list]) => [id, markHidden(list, profiles.find((p) => p.id === id)?.defaults.modelMenu)])), [models, profiles]);
}

export interface ProviderReadiness {
  /** Null while it is being asked (it starts the profile's runtime the first time). */
  status: ProviderStatus | null;
  /** In the profile's menu order; the ones it hides are flagged `hidden`. */
  models: Array<ModelOption & { hidden?: true }>;
  /** Its slash commands, for the message box's `/` list. */
  commands: SlashCommand[];
  /** Asking failed (not the provider saying it can't run: that is `status.problem`). */
  error: string | null;
}

/**
 * Whether a provider profile can run a session here (installed, signed in with its own CLI) and its models and
 * commands, asked when it is picked. Null profile: Claude Code's, nothing to ask. The models are in the profile's menu
 * order, which follows a change in Settings without asking again. Hidden models stay in it, flagged (`hidden`), so a saved
 * one still has its name and effort: a picker lists them with `menuChoices`.
 */
export function useProviderReadiness(profileId: string | null): ProviderReadiness | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [state, setState] = useState<{ profileId: string; readiness: ProviderReadiness } | null>(null);
  // Signed in from where it was refused (`blockedStore.ts`): asked again, so it can start at once.
  const signedIn = useBlocked((s) => (profileId ? s.signedIn[profileId] === true : false));
  const changes = useProviders((s) => s.changes);
  useEffect(() => {
    if (!client || !profileId) return;
    let current = true;
    // One that can run stays so while it is asked again: its models don't go from the menu for a moment.
    setState((s) => (s?.profileId === profileId && s.readiness.status && !s.readiness.status.problem ? s : { profileId, readiness: { status: null, models: [], commands: [], error: null } }));
    void client.call('providers.status', { profileId }).then(
      async (status) => {
        const [models, commands] = status.problem
          ? [[], []]
          : await Promise.all([client.call('providers.models', { profileId }).then((r) => r.models, () => []), client.call('providers.commands', { profileId }).then((r) => r.commands, () => [])]);
        if (current) setState({ profileId, readiness: { status, models, commands, error: null } });
      },
      (error: Error) => current && setState({ profileId, readiness: { status: null, models: [], commands: [], error: error.message } }),
    );
    return () => {
      current = false;
    };
  }, [client, profileId, signedIn, changes]);
  const menu = useProfiles((s) => (profileId ? s.profiles.find((p) => p.id === profileId)?.defaults.modelMenu : null));
  const readiness = profileId && state?.profileId === profileId ? state.readiness : null;
  const ordered = useMemo(() => readiness && { ...readiness, models: markHidden(readiness.models, menu) }, [readiness, menu]);
  return ordered ?? (profileId ? { status: null, models: [], commands: [], error: null } : null);
}
