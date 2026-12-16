import { Check } from 'lucide-react';
import { Children, useState, type ReactNode } from 'react';
import { OPTIONAL_PROVIDERS, PROVIDER_NAMES, PROVIDER_SHORT_NAMES, providerOf, type ClaudeProfile, type OptionalProvider, type ProviderDetection } from '@seshboard/protocol/client';
import type { EngineClient } from '../../engine/connection.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { thisComputerName } from '../../lib/platform.ts';
import { useClaudeUpdate } from '../../state/claudeUpdateStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProviderDetections, useProviders } from '../../state/providersStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { useSetup } from '../../state/setupStore.ts';
import { CopyCommand, signInHere } from '../profiles/ProfilesSettings.tsx';
import { signInProvider } from '../profiles/signInProvider.ts';
import { suggestedName } from '../profiles/providerOffer.ts';
import { Button } from '../ui/Button.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { agentRow, agentsBlocked, type AgentRow, type ClaudeState } from './agentRows.ts';
import { StepHeader } from './SetupWizard.tsx';

const computer = () => thisComputerName().replace(/^This/, 'this');

/** What the setup knows about Claude Code: its install from the update check, the sign in from the built-in profile. */
export function useClaudeState(): ClaudeState {
  const update = useClaudeUpdate((s) => s.state);
  const builtin = useProfiles((s) => s.profiles.find((p) => p.builtin));
  const sessions = useRows((s) => s.rows.filter((row) => !row.remote && providerOf(row.summary ?? {}) === 'claude').length);
  return { installed: update ? update.status !== 'missing' : null, version: update?.installedVersion ?? null, signedIn: !!builtin?.account, sessions };
}

/** A provider's profile, the one Seshboard reads its sessions with. */
const profileOf = (profiles: readonly ClaudeProfile[], provider: OptionalProvider) => profiles.find((p) => p.provider === provider);

/**
 * Adds a provider's profile the way Settings › Profiles does from what was found: its short name, purple, and the
 * provider's own folder. The setup remembers it, so turning the provider off again removes only this one.
 */
async function addProviderProfile(client: EngineClient, detection: ProviderDetection): Promise<string> {
  const profiles = useProfiles.getState().profiles;
  const { id } = await client.call('profiles.add', { name: suggestedName(detection.id, PROVIDER_SHORT_NAMES[detection.id], profiles), color: 'purple', configDir: detection.folder, provider: detection.id });
  useSetup.getState().addProfile(id);
  return id;
}

/** Step 1's part in the footer: why Continue waits, and what Continue and Skip turn on (the agents found, signed in). */
export function useAgentsStep(): { blocked: string | null; applyDefaults(): void } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const claude = useClaudeState();
  return {
    blocked: agentsBlocked(claude),
    applyDefaults: () => {
      const { fresh, declined } = useSetup.getState();
      const detected = useProviders.getState().detected ?? [];
      const profiles = useProfiles.getState().profiles;
      if (!client || !fresh) return;
      for (const detection of detected) {
        if (detection.installed && detection.signedIn && !declined.includes(detection.id) && !profileOf(profiles, detection.id)) void addProviderProfile(client, detection).catch(() => {});
      }
    },
  };
}

/** Step 1: the agents on this computer, Claude Code first and always on, the others turned on here. */
export function AgentsStep() {
  const claude = useClaudeState();
  const detected = useProviderDetections();
  const twoProfiles = useSetup((s) => s.twoProfiles);
  return (
    <div className="grid max-w-[680px] gap-7" data-setup-agents>
      <StepHeader step={1} title="Which coding agents do you use?">
        Seshboard runs your sessions with the agents already on {computer()}. We looked for them. Turn on the ones you want in one list.
      </StepHeader>
      <div className="grid gap-3">
        <section aria-label="Agents" className="overflow-hidden rounded-xl border border-border" data-setup-agent-list>
          <ClaudeRow claude={claude} />
          {OPTIONAL_PROVIDERS.map((provider) => (
            <ProviderRow key={provider} provider={provider} detection={detected === null ? null : (detected.find((d) => d.id === provider) ?? null)} loaded={detected !== null} />
          ))}
        </section>
        <p className="text-[13px] text-muted">Which one starts a new session is picked per project, or per session. Claude Code is the default because it's the only one with Seshboard's full feature set.</p>
      </div>
      <section className="grid gap-3" aria-labelledby="setup-accounts">
        <h2 id="setup-accounts" className="text-[16px] font-semibold">
          Separate accounts for work and for yourself?
        </h2>
        <RadioGroup label="Separate accounts for work and for yourself?" className="grid grid-cols-2 gap-3">
          <Radio checked={!twoProfiles} onSelect={() => useSetup.getState().setTwoProfiles(false)} dataAttrs={{ 'data-setup-accounts': 'one' }}>
            <span className="block text-[14px] font-semibold text-text">One account</span>
            <span className="block text-[13px] text-muted">Every session uses it.</span>
          </Radio>
          <Radio checked={twoProfiles} onSelect={() => useSetup.getState().setTwoProfiles(true)} dataAttrs={{ 'data-setup-accounts': 'two' }}>
            <span className="block text-[14px] font-semibold text-text">Work and personal</span>
            <span className="block text-[13px] text-muted">Two profiles, picked per project.</span>
          </Radio>
        </RadioGroup>
      </section>
    </div>
  );
}

/** The mark at the start of a row: a tick when ready, a spinner while looking, an empty circle otherwise. */
function RowMark({ state }: { state: AgentRow['state'] }) {
  if (state === 'ready')
    return (
      <span aria-hidden className="mt-px flex size-6 shrink-0 items-center justify-center rounded-full bg-ok text-bg">
        <Check size={14} strokeWidth={3} />
      </span>
    );
  if (state === 'checking') return <span aria-hidden className="mt-px size-6 shrink-0 animate-spin rounded-full border-2 border-faint border-t-text" />;
  return <span aria-hidden className="mt-px size-6 shrink-0 rounded-full ring-[1.5px] ring-faint ring-inset" />;
}

function Row({ name, row, provider, switchNode, children }: { name: string; row: AgentRow; provider: string; switchNode: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3.5 border-t border-border px-[18px] py-4 first:border-t-0" data-setup-agent={provider} data-setup-agent-state={row.state}>
      <RowMark state={row.state} />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold">{name}</div>
        <div className="mt-0.5 text-[13px] text-muted" data-setup-agent-line>
          {row.line}
        </div>
        {Children.toArray(children).length > 0 && <div className="mt-2.5 flex flex-wrap items-center gap-2">{children}</div>}
      </div>
      {switchNode}
    </div>
  );
}

/** Claude Code: required, always on. Missing or signed out, the row says what to do. */
function ClaudeRow({ claude }: { claude: ClaudeState }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const builtinId = useProfiles((s) => s.profiles.find((p) => p.builtin)?.id ?? s.defaultId);
  const [checking, setChecking] = useState(false);
  const row = agentRow({ claude }, computer());
  const checkAgain = async () => {
    if (!client || checking) return;
    setChecking(true);
    useClaudeUpdate.getState().check();
    await client
      .call('profiles.list', {})
      .then((snapshot) => useProfiles.getState().set(snapshot))
      .catch(() => {});
    setChecking(false);
  };
  return (
    <Row
      name="Claude Code"
      row={row}
      provider="claude"
      switchNode={
        <span data-tooltip="Always on">
          <Switch checked disabled label="Use Claude Code" onChange={() => {}} dataAttrs={{ 'data-setup-agent-switch': 'claude' }} />
        </span>
      }
    >
      {row.state === 'missing' && (
        <Button onClick={() => useClaudeUpdate.getState().showInstall(true)} data-setup-claude-install>
          Install Claude Code
        </Button>
      )}
      {row.state === 'signin' && client && (
        <Button onClick={() => void signInHere(client, builtinId)} data-setup-claude-sign-in>
          Sign in
        </Button>
      )}
      {(row.state === 'missing' || row.state === 'signin') && (
        <Button variant="quiet" aria-busy={checking} disabled={!client || checking} onClick={() => void checkAgain()} data-setup-check-again="claude">
          {checking ? 'Checking…' : 'Check again'}
        </Button>
      )}
    </Row>
  );
}

/** Another agent: on adds its profile (and signs it in when it isn't), off removes the profile this setup added. */
function ProviderRow({ provider, detection, loaded }: { provider: OptionalProvider; detection: ProviderDetection | null; loaded: boolean }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const profiles = useProfiles((s) => s.profiles);
  const installCommand = useProviders((s) => s.providers.find((p) => p.id === provider)?.installCommand ?? null);
  const detecting = useProviders((s) => s.detecting);
  const { fresh, declined, addedProfiles } = useSetup();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Not found at all: the detection says so, once it is in.
  const row = agentRow({ detection: loaded ? (detection ?? { id: provider, installed: false, version: null, folder: '', folderExists: false, sessions: 0, signedIn: false, login: null }) : null }, computer());
  const profile = profileOf(profiles, provider);
  // A profile from before the setup stays: Settings › Profiles removes it.
  const kept = !!profile && !addedProfiles.includes(profile.id);
  const on = !!profile || (fresh && row.state === 'ready' && !declined.includes(provider));

  const run = async (what: () => Promise<void>) => {
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    try {
      await what();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const turnOn = (signIn: boolean) =>
    run(async () => {
      if (!detection) return;
      useSetup.getState().decline(provider, false);
      const id = profile?.id ?? (await addProviderProfile(client!, detection));
      if (signIn) await signInProvider(client!, id);
    });
  const turnOff = () =>
    run(async () => {
      useSetup.getState().decline(provider, true);
      if (!profile || kept) return;
      await client!.call('profiles.remove', { id: profile.id });
      useSetup.getState().forgetProfile(profile.id);
    });

  const name = PROVIDER_NAMES[provider];
  return (
    <Row
      name={name}
      row={row}
      provider={provider}
      switchNode={
        <span data-tooltip={kept ? 'Remove it in Settings › Profiles' : row.switchable ? undefined : `Install ${name} first`}>
          <Switch
            checked={on}
            disabled={!row.switchable || kept || busy || !client}
            label={`Use ${name}`}
            onChange={(next) => void (next ? turnOn(row.state === 'signin') : turnOff())}
            dataAttrs={{ 'data-setup-agent-switch': provider }}
          />
        </span>
      }
    >
      {row.state === 'signin' && (
        <Button aria-busy={busy} disabled={!client || busy} onClick={() => void turnOn(true)} data-setup-sign-in={provider}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      )}
      {row.state === 'missing' && installCommand && <CopyCommand command={installCommand} />}
      {row.state === 'missing' && (
        <Button variant="quiet" aria-busy={detecting} disabled={!client || detecting} onClick={() => client && void useProviders.getState().detect(client, true)} data-setup-check-again={provider}>
          {detecting ? 'Checking…' : 'Check again'}
        </Button>
      )}
      {error && (
        <p role="alert" className="w-full text-ui text-error">
          {error}
        </p>
      )}
    </Row>
  );
}
