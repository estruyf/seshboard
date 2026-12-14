import { useState } from 'react';
import { ClaudeIcon } from './ClaudeIcon.tsx';
import { CodexIcon } from './CodexIcon.tsx';
import { AntigravityIcon } from './AntigravityIcon.tsx';
import { CopilotIcon } from './CopilotIcon.tsx';
import { MistralIcon } from './MistralIcon.tsx';
import { createPortal } from 'react-dom';
import { FolderGit2, Folder, Gauge, GitBranch, WandSparkles } from 'lucide-react';
import { AUTO_MODEL, remoteBaseChoices, remoteBaseName, type Effort, type PermissionMode, type RemoteBranches, type RemoteModel, type RemoteOptions, type RemotePermissionMode, type RemoteSession, type RemoteProfile, type WorktreeBase } from '@seshboard/protocol/remote-client';
import { branchChoices } from '../lib/branches.ts';
import { autoDescription, autoFace, EFFORT_LABEL, MODE_DESCRIPTION, MODE_DOT, MODE_LABEL, MODE_SHORT, modelLabel, PROFILE_DOT, PROFILE_TEXT, profilesOf, projectProfile, takesEffort } from '../lib/options.ts';
import { ChoiceChip } from './ChoiceChip.tsx';
import { Sheet } from './Sheet.tsx';

/**
 * The chips for a session's choices (AGENTS.md, Message box chips): the value only, the full meaning in the label.
 * `look="row"` makes each a row of a phone's list (New session's Options, a session's Model and mode).
 */

type Look = 'chip' | 'row';

const DEFAULT = '__default__';

/** Each other provider's mark, by its id. */
const PROVIDER_ICONS: Record<NonNullable<RemoteProfile['provider']>['id'], typeof CopilotIcon> = { copilot: CopilotIcon, codex: CodexIcon, antigravity: AntigravityIcon, vibe: MistralIcon };

/** Another provider's mark (GitHub Copilot's, OpenAI Codex's). */
function ProviderIcon({ id, ...rest }: { id: keyof typeof PROVIDER_ICONS } & Parameters<typeof CopilotIcon>[0]) {
  const Icon = PROVIDER_ICONS[id];
  return <Icon {...rest} />;
}

/**
 * The Claude profile (login) a new session runs with, as on the computer: only with more than one profile. The
 * project's own (or the default) says so in the list.
 */
export function ProfileChip({ options, projectId, value, onPick, look }: { options: RemoteOptions; projectId: string; value: string; onPick: (profileId: string) => void; look?: Look }) {
  const profiles = profilesOf(options);
  if (profiles.length < 2) return null;
  const current = profiles.find((p) => p.id === value);
  const base = projectProfile(options, projectId);
  const own = Boolean(options.projects.find((p) => p.id === projectId)?.profileId);
  return (
    <ChoiceChip
      label="Claude profile"
      face={current?.name ?? 'Profile'}
      icon={
        // Whose profile it is (Claude Code's, or another provider's), in the profile's colour, so it needs no dot.
        current?.provider ? (
          <ProviderIcon id={current.provider.id} size={14} aria-label={current.provider.name} role="img" className={`shrink-0 ${PROFILE_TEXT[current.color]}`} data-remote-profile-provider={current.provider.id} />
        ) : current ? (
          <ClaudeIcon size={14} aria-label="Claude Code" role="img" className={`shrink-0 ${PROFILE_TEXT[current.color]}`} data-remote-profile-provider="claude" />
        ) : (
          <span aria-hidden className="size-2 rounded-full bg-faint" />
        )
      }
      selected={value}
      look={look}
      rowLabel="Profile"
      hook="profile"
      // A profile of another provider (GitHub Copilot) says who runs it.
      options={profiles.map((p) => ({ value: p.id, label: p.id === base ? `${p.name} (${own ? 'project' : 'default'})` : p.name, dot: PROFILE_DOT[p.color], ...(p.provider ? { description: `Runs with ${p.provider.name}` } : {}) }))}
      onPick={onPick}
    />
  );
}

/** Auto's wand, on the chip and in the list. */
const Wand = ({ className = 'size-3.5' }: { className?: string }) => <WandSparkles className={`${className} shrink-0 text-accent-ink`} aria-hidden />;

/**
 * The model. New session offers Auto first while it is on in Settings (`offerAuto`): Haiku picks the model from the
 * first prompt. A running session's chip says what Auto picked (`auto`) until you pick a model yourself; Auto isn't
 * in its list, as on the computer, because it only picks once, when a session starts.
 */
export function ModelChip({
  options,
  value,
  onPick,
  disabled,
  placement,
  offerAuto = false,
  auto,
  look,
}: {
  options: RemoteOptions;
  value: string | null;
  onPick: (model: string | null) => void;
  disabled?: boolean;
  placement?: 'above' | 'below';
  offerAuto?: boolean;
  auto?: RemoteSession['auto'];
  look?: Look;
}) {
  const known = options.models.some((m) => m.value === value) || (offerAuto && value === AUTO_MODEL);
  const picked = autoFace(auto);
  const isAuto = Boolean(picked) || value === AUTO_MODEL;
  // The list's own "default" stands for no model chosen.
  const listDefault = options.models.some((m) => m.value === 'default') ? 'default' : null;
  return (
    <ChoiceChip
      label="Model"
      face={picked ?? modelLabel(options.models, value)}
      icon={isAuto ? <Wand /> : undefined}
      spoken={picked ? `Model: ${picked.replace(' · ', ' picked ')}` : undefined}
      selected={value ?? listDefault ?? DEFAULT}
      disabled={disabled}
      placement={placement}
      look={look}
      hook="model"
      options={[
        ...(offerAuto ? [{ value: AUTO_MODEL, label: 'Auto', description: autoDescription(options.auto?.allowed ?? []), icon: <Wand className="mt-0.5 size-3.5" />, separatorAfter: true }] : []),
        // The default (null) only when the list has no "default" of its own.
        ...(listDefault ? [] : [{ value: DEFAULT, label: 'Default model', description: 'What Seshboard starts sessions with' }]),
        ...(value && !known ? [{ value, label: modelLabel(options.models, value) }] : []),
        ...options.models.map((m) => ({ value: m.value, label: m.displayName, description: m.description })),
      ]}
      onPick={(picked) => onPick(picked === DEFAULT || picked === listDefault ? null : picked)}
    />
  );
}

/** `levels`: a provider's model's own, instead of every effort `options` lists. */
export function EffortChip({ options, levels, value, onPick, disabled, placement, look }: { options: RemoteOptions; levels?: readonly Effort[]; value: Effort | null; onPick: (effort: Effort | null) => void; disabled?: boolean; placement?: 'above' | 'below'; look?: Look }) {
  return (
    <ChoiceChip<Effort | typeof DEFAULT>
      label="Effort"
      face={value ? EFFORT_LABEL[value] : 'Default'}
      icon={look === 'row' ? undefined : <Gauge className="size-3.5 text-muted" aria-hidden />}
      selected={value ?? DEFAULT}
      disabled={disabled}
      placement={placement}
      look={look}
      hook="effort"
      options={[{ value: DEFAULT, label: 'Default', description: "The model's own" }, ...(levels ?? options.efforts).map((e) => ({ value: e, label: EFFORT_LABEL[e] }))]}
      onPick={(picked) => onPick(picked === DEFAULT ? null : picked)}
    />
  );
}

export function ModeChip({ options, value, onPick, disabled, placement, look }: { options: RemoteOptions; value: PermissionMode; onPick: (mode: RemotePermissionMode) => void; disabled?: boolean; placement?: 'above' | 'below'; look?: Look }) {
  return (
    <ChoiceChip<PermissionMode>
      label="Permission mode"
      face={MODE_SHORT[value]}
      icon={<span aria-hidden className={`size-2 rounded-full ${MODE_DOT[value]}`} />}
      selected={value}
      disabled={disabled}
      placement={placement}
      look={look}
      rowLabel="Mode"
      hook="mode"
      options={options.modes.map((m) => ({ value: m, label: MODE_LABEL[m], description: MODE_DESCRIPTION[m], dot: MODE_DOT[m] }))}
      onPick={(picked) => onPick(picked as RemotePermissionMode)}
    />
  );
}

export function WorkspaceChip({ value, onPick, disabled, look }: { value: boolean; onPick: (worktree: boolean) => void; disabled?: boolean; look?: Look }) {
  const icon = value ? <FolderGit2 className="size-3.5 text-muted" aria-hidden /> : <Folder className="size-3.5 text-muted" aria-hidden />;
  return (
    <ChoiceChip
      label="Where it works"
      face={value ? 'New worktree' : 'This folder'}
      icon={look === 'row' ? undefined : icon}
      look={look}
      rowLabel="Where"
      rowIcon={<Folder aria-hidden />}
      selected={value}
      disabled={disabled}
      hook="worktree"
      options={[
        { value: false, label: 'This folder', description: 'Edits land in your working copy' },
        { value: true, label: 'New worktree', description: 'An isolated copy; your checkout stays untouched' },
      ]}
      onPick={onPick}
    />
  );
}

/** Where a new worktree starts: the remote's default branch, the local HEAD, or another branch the computer lists. */
export function BaseChip({ branches, value, onPick, look }: { branches: RemoteBranches; value: WorktreeBase; onPick: (base: WorktreeBase) => void; look?: Look }) {
  return (
    <ChoiceChip
      label="Branch from"
      face={remoteBaseName(value, branches)}
      icon={look === 'row' ? undefined : <GitBranch className="size-3.5 text-muted" aria-hidden />}
      look={look}
      rowIcon={<GitBranch aria-hidden />}
      selected={value}
      hook="base"
      options={remoteBaseChoices(branches, value).map((c) => ({ value: c.value, label: c.label, description: c.description ?? c.note, separatorAfter: c.separatorAfter }))}
      onPick={onPick}
    />
  );
}

/**
 * The branch a session in the project's folder starts on: the one checked out there, or another to check out first.
 * Detached, the first choice keeps it so.
 */
export function BranchChip({ branches, value, onPick, look }: { branches: RemoteBranches; value: string | null; onPick: (branch: string | null) => void; look?: Look }) {
  const STAY = '';
  const choices = branchChoices(branches);
  return (
    <ChoiceChip
      label="Branch"
      face={value ?? branches.current ?? 'detached'}
      icon={look === 'row' ? undefined : <GitBranch className="size-3.5 text-muted" aria-hidden />}
      look={look}
      rowIcon={<GitBranch aria-hidden />}
      selected={value ?? branches.current ?? STAY}
      hook="branch"
      options={[
        ...(branches.current ? [] : [{ value: STAY, label: 'Stay on the current checkout' }]),
        ...choices.map((b) => ({ value: b, label: b, description: b === branches.current ? 'Checked out now' : undefined })),
      ]}
      onPick={(b) => onPick(b === STAY || b === branches.current ? null : b)}
    />
  );
}

/**
 * A running session's model and mode in one chip, in a phone's message box ("Opus 5.5 · Auto"): it opens a sheet with
 * Model, Effort (for a model that takes one, from a Seshboard that sends it) and Mode as rows, each with its list.
 */
export function ModelModeChip({ options, session, provider, disabled, onModel, onEffort, onMode }: { options: RemoteOptions; session: Pick<RemoteSession, 'model' | 'auto' | 'effort' | 'permissionMode'>; provider?: ProviderChoices; disabled: boolean; onModel: (model: string | null) => void; onEffort: (effort: Effort | null) => void; onMode: (mode: RemotePermissionMode) => void }) {
  const [open, setOpen] = useState(false);
  const model = provider ? ([...provider.models, ...provider.hidden].find((m) => m.value === session.model)?.displayName ?? session.model ?? 'Default model') : (autoFace(session.auto) ?? modelLabel(options.models, session.model));
  const mode = session.permissionMode ? (provider?.modes.find((m) => m.value === session.permissionMode)?.label ?? MODE_SHORT[session.permissionMode]) : null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={`Model and mode: ${model}${mode ? `, ${mode}` : ''}`}
        className="flex min-h-9 min-w-0 items-center gap-1 rounded-full border border-edge px-3 text-ui text-text enabled:active:bg-selected disabled:opacity-50"
        data-remote-model-mode-chip
      >
        <span className="truncate font-medium">{model}</span>
        {mode && <span className="shrink-0 text-faint">· {mode}</span>}
      </button>
      {open &&
        createPortal(
          <Sheet title="Model and mode" onClose={() => setOpen(false)} done hook="model-mode">
            <div className="-mx-4 flex flex-col divide-y divide-border border-y border-border">
              {provider ? (
                <ProviderSessionChips options={options} provider={provider} session={session} disabled={disabled} onModel={onModel} onEffort={onEffort} onMode={onMode} look="row" />
              ) : (
                <>
                  <ModelChip options={options} value={session.model} auto={session.auto} disabled={disabled} onPick={onModel} look="row" />
                  {session.effort !== undefined && takesEffort(options.models, session.model) && <EffortChip options={options} value={session.effort} disabled={disabled} onPick={onEffort} look="row" />}
                  {session.permissionMode && <ModeChip options={options} value={session.permissionMode} disabled={disabled} onPick={onMode} look="row" />}
                </>
              )}
            </div>
          </Sheet>,
          document.body,
        )}
    </>
  );
}

/** Another provider's models (from `providers.ready`), with its own default first. A model the list lacks (hidden) stays, selected. */
export function ProviderModelChip({ provider, models, hidden = [], value, onPick, disabled, placement, look }: { provider: string; models: readonly RemoteModel[]; /** The models the menu hides: only the current one shows, selected. */ hidden?: readonly RemoteModel[]; value: string | null; onPick: (model: string | null) => void; disabled?: boolean; placement?: 'above' | 'below'; look?: Look }) {
  const known = !value || models.some((m) => m.value === value);
  const current = value ? [...models, ...hidden].find((m) => m.value === value) : undefined;
  return (
    <ChoiceChip
      label="Model"
      face={value ? (current?.displayName ?? value) : 'Default model'}
      selected={value ?? DEFAULT}
      disabled={disabled}
      placement={placement}
      look={look}
      hook="model"
      options={[{ value: DEFAULT, label: 'Default model', description: `What ${provider} picks` }, ...(known ? [] : [{ value: value!, label: current?.displayName ?? value!, description: current?.description }]), ...models.map((m) => ({ value: m.value, label: m.displayName, description: m.description }))]}
      onPick={(picked) => onPick(picked === DEFAULT ? null : picked)}
    />
  );
}

/** Another provider's modes, in its words (Copilot's). */
export function ProviderModeChip({ modes, value, onPick, disabled, placement, look }: { modes: NonNullable<RemoteProfile['provider']>['modes']; value: PermissionMode; onPick: (mode: RemotePermissionMode) => void; disabled?: boolean; placement?: 'above' | 'below'; look?: Look }) {
  return (
    <ChoiceChip<PermissionMode>
      label="Permission mode"
      face={modes.find((m) => m.value === value)?.label ?? MODE_SHORT[value]}
      icon={<span aria-hidden className={`size-2 rounded-full ${MODE_DOT[value]}`} />}
      selected={value}
      disabled={disabled}
      placement={placement}
      look={look}
      rowLabel="Mode"
      hook="mode"
      options={modes.map((m) => ({ value: m.value, label: m.label, description: m.description, dot: MODE_DOT[m.value] }))}
      onPick={(picked) => onPick(picked as RemotePermissionMode)}
    />
  );
}

/** What a running provider session's chips list: the provider, its models (in your order) and modes, and the effort levels, null when the chip is left out. */
export interface ProviderChoices {
  name: string;
  models: readonly RemoteModel[];
  /** What the profile's menu hides: a session running on one still shows it. */
  hidden: readonly RemoteModel[];
  modes: NonNullable<RemoteProfile['provider']>['modes'];
  levels: readonly Effort[] | null;
}

/**
 * A running session of another provider: its model, its effort (only for a model that takes one) and its mode (only
 * when the provider has modes the phone offers). A change the provider can't make while it runs is left out, not shown off.
 */
export function ProviderSessionChips({ options, provider, session, disabled, placement, look, onModel, onEffort, onMode }: { options: RemoteOptions; provider: ProviderChoices; session: Pick<RemoteSession, 'model' | 'effort' | 'permissionMode'>; disabled?: boolean; placement?: 'above' | 'below'; look?: Look; onModel: (model: string | null) => void; onEffort: (effort: Effort | null) => void; onMode: (mode: RemotePermissionMode) => void }) {
  return (
    <>
      <ProviderModelChip provider={provider.name} models={provider.models} hidden={provider.hidden} value={session.model} disabled={disabled} placement={placement} look={look} onPick={onModel} />
      {provider.levels && <EffortChip options={options} levels={provider.levels} value={session.effort ?? null} disabled={disabled} placement={placement} look={look} onPick={onEffort} />}
      {provider.modes.length > 0 && session.permissionMode && <ProviderModeChip modes={provider.modes} value={session.permissionMode} disabled={disabled} placement={placement} look={look} onPick={onMode} />}
    </>
  );
}
