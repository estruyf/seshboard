import type { ReactNode } from 'react';
import { AUTO_MODEL, remoteOnlyBranches, tierLabel, type AutoTier, type Effort, type PermissionMode, type RemoteBranches, type RemoteOptions, type RemotePermissionMode, type RemoteProfile, type RemoteProject, type RemoteSession, type RemoteSessionOptions, type RemoteSessions, type WorktreeBase, providerEffortLevels } from '@seshboard/protocol/client';
import { autoDescription } from '../../lib/autoModel.ts';
import type { Choice } from '../newSession/ChoiceMenu.tsx';
import { filterBranches } from '../worktree/branchMenu.ts';
import { ELSEWHERE_NOTE } from '../newSession/startSession.ts';

/** A project tile in New session on another computer: the project, and how its sessions there are. */
export interface RemoteTile {
  id: string;
  project: RemoteProject;
  tone: 'needs-you' | 'working' | 'idle';
  /** "needs you", "1 working", "idle". */
  label: string;
}

/**
 * Another computer's projects as New session's tiles (pure, so it can be tested): the ones with something going on
 * first (needs you, then working), then the most recently active, then by name. The state comes from that computer's
 * session list, with the same rules as its sidebar: an open prompt is needs you.
 */
export function remoteProjectTiles(projects: readonly RemoteProject[], list: RemoteSessions | null): RemoteTile[] {
  const asking = new Set(list?.prompts.map((p) => p.sessionId));
  const stats = new Map<string, { needs: number; working: number; last: number }>();
  for (const session of list?.sessions ?? []) {
    const entry = stats.get(session.projectId) ?? { needs: 0, working: 0, last: 0 };
    if (asking.has(session.id) || session.status === 'needs-you') entry.needs++;
    else if (session.status === 'working' || session.status === 'background') entry.working++;
    entry.last = Math.max(entry.last, session.updatedAt);
    stats.set(session.projectId, entry);
  }
  const rank = (id: string) => {
    const s = stats.get(id);
    return s?.needs ? 0 : s?.working ? 1 : 2;
  };
  return [...projects]
    .sort((a, b) => rank(a.id) - rank(b.id) || (stats.get(b.id)?.last ?? 0) - (stats.get(a.id)?.last ?? 0) || a.name.localeCompare(b.name))
    .map((project) => {
      const s = stats.get(project.id);
      if (s?.needs) return { id: project.id, project, tone: 'needs-you' as const, label: 'needs you' };
      if (s?.working) return { id: project.id, project, tone: 'working' as const, label: `${s.working} working` };
      return { id: project.id, project, tone: 'idle' as const, label: 'idle' };
    });
}

/**
 * What New session on another computer starts with: the project's defaults, then those of its profile, until you
 * change one, for this session only. Worded and resolved as in the remote app (`apps/remote/src/lib/options.ts`).
 */
export interface RemoteChoice {
  profileId: string;
  model: string | null;
  effort: Effort | null;
  permissionMode: PermissionMode;
  worktree: boolean;
  /** Where a new worktree starts there (`REMOTE_FEATURE_WORKTREE_BASE`); `fresh` from a computer that doesn't say. */
  baseRef: WorktreeBase;
}

/** That computer's profiles, also from a Seshboard that doesn't send them yet. */
export const remoteProfiles = (options: RemoteOptions | null): RemoteProfile[] => options?.profiles ?? [];

/** The profile a new session in the project runs with unless you pick another: the project's, else the default. */
export function remoteProjectProfile(options: RemoteOptions | null, projectId: string | null): string {
  return options?.projects.find((p) => p.id === projectId)?.profileId ?? options?.defaultProfileId ?? 'default';
}

/** The project's defaults, then those of the profile (the project's own unless you picked another). */
export function remoteDefaultChoice(options: RemoteOptions | null, projectId: string | null, profileId: string = remoteProjectProfile(options, projectId)): RemoteChoice {
  const project = options?.projects.find((p) => p.id === projectId)?.defaults;
  const profile = remoteProfiles(options).find((p) => p.id === profileId)?.defaults;
  const model = project?.model ?? profile?.model ?? null;
  return {
    profileId,
    // A default of Auto while Auto is off there starts on the default model, as on that computer.
    model: model === AUTO_MODEL && !options?.auto?.enabled ? null : model,
    effort: project?.effort ?? profile?.effort ?? null,
    permissionMode: project?.permissionMode ?? profile?.permissionMode ?? 'default',
    worktree: project?.worktree ?? profile?.worktree ?? false,
    baseRef: project?.baseRef ?? profile?.baseRef ?? 'fresh',
  };
}

export const isRemoteMode = (mode: PermissionMode): mode is RemotePermissionMode => mode === 'default' || mode === 'acceptEdits' || mode === 'plan' || mode === 'auto';

/**
 * What `session.create` gets: only what differs from the defaults, so a default changed there meanwhile still
 * applies; the profile only when it isn't the project's. A mode only a computer itself may pick (bypass) is never sent.
 */
export function remoteChanges(choice: RemoteChoice, defaults: RemoteChoice, projectProfileId: string): RemoteSessionOptions {
  return {
    ...(choice.profileId !== projectProfileId ? { profileId: choice.profileId } : {}),
    ...(choice.model !== defaults.model ? { model: choice.model } : {}),
    ...(choice.effort !== defaults.effort ? { effort: choice.effort } : {}),
    ...(choice.permissionMode !== defaults.permissionMode && isRemoteMode(choice.permissionMode) ? { permissionMode: choice.permissionMode } : {}),
    ...(choice.worktree !== defaults.worktree ? { worktree: choice.worktree } : {}),
    // Only for a worktree: in the current checkout there is nothing to start from.
    ...(choice.worktree && choice.baseRef !== defaults.baseRef ? { worktreeBase: choice.baseRef } : {}),
  };
}

/** A branch in the branch chip's menu (`ChoiceMenu`'s choice). */
export interface RemoteBranchChoice {
  value: string;
  label: string;
  note?: string;
  disabled?: boolean;
  description?: string;
}

/**
 * The branch chip's menu on another computer, as the local one: the branch checked out there first (`current`), then
 * the most recent, then those only a remote has (noted with it). One checked out in another worktree shows but can't be
 * picked. Detached, the first choice keeps it so.
 */
export function remoteBranchChoices({ current, branches, checkedOutElsewhere, remoteBranches }: RemoteBranches): RemoteBranchChoice[] {
  const onRemote = remoteOnlyBranches(branches, remoteBranches ?? []);
  const ordered = filterBranches(branches, current, '');
  return [
    ...(current ? [] : [{ value: '', label: 'Stay on the current checkout' }]),
    ...ordered.map((b) => ({ value: b, label: b, ...(b === current ? { note: 'current' } : {}), ...(checkedOutElsewhere.includes(b) ? { disabled: true, description: ELSEWHERE_NOTE } : {}) })),
    ...onRemote.map((b) => ({ value: b.name, label: b.name, note: b.remote })),
  ];
}

/**
 * The branch `session.create` checks out first: only another one than is checked out, only in the current checkout,
 * and only one that computer still lists, here or on a remote. Null starts on what is checked out.
 */
export function remoteCheckoutBranch(picked: string | null, branches: RemoteBranches | null, worktree: boolean): string | null {
  if (worktree || !picked || !branches || picked === branches.current) return null;
  return branches.branches.includes(picked) || remoteOnlyBranches(branches.branches, branches.remoteBranches ?? []).some((b) => b.name === picked) ? picked : null;
}

/** A model's name as that computer's list has it ("Opus"); a full id the list doesn't know, by its family; null is the default. */
export function remoteModelLabel(models: RemoteOptions['models'], value: string | null): string {
  if (value === AUTO_MODEL) return 'Auto';
  if (!value) return models.find((m) => m.value === 'default')?.displayName ?? 'Default model';
  const known = models.find((m) => m.value === value);
  if (known) return known.displayName;
  const family = /claude-(opus|sonnet|haiku)/i.exec(value)?.[1];
  return family ? family[0]!.toUpperCase() + family.slice(1).toLowerCase() : value;
}

/** Whether a model takes an effort (the default one does). */
export const remoteTakesEffort = (models: RemoteOptions['models'], value: string | null) => !value || (models.find((m) => m.value === value)?.supportsEffort ?? true);

/**
 * The model chip's list on that computer, as the local one: Auto first when offered (`auto`, New session with Auto on
 * there), the default as '' (the list's own "default", or one added for it, worded by `defaultDescription`), and a
 * model the list doesn't know kept first so it stays checked.
 */
export function remoteModelChoices(
  models: RemoteOptions['models'],
  value: string,
  { auto = null, defaultDescription = 'What Seshboard starts sessions with' }: { auto?: { allowed: readonly AutoTier[]; icon?: ReactNode } | null; defaultDescription?: string } = {},
): Array<Choice<string>> {
  const listed = (m: string) => models.some((model) => model.value === m);
  return [
    ...(auto ? [{ value: AUTO_MODEL, label: 'Auto', description: autoDescription(auto.allowed), icon: auto.icon, separatorAfter: true }] : []),
    ...(value && value !== AUTO_MODEL && !listed(value) ? [{ value, label: remoteModelLabel(models, value) }] : []),
    ...(listed('default') ? [] : [{ value: '', label: 'Default model', description: defaultDescription }]),
    ...models.map((m) => ({ value: m.value === 'default' ? '' : m.value, label: m.displayName, ...(m.description ? { description: m.description } : {}) })),
  ];
}

/** The model chip of a session there, in the shape of the message box's (`ComposerChipRow`). */
export interface RemoteModelChoice {
  /** The model; '' is that computer's default, `AUTO_MODEL` while Auto picks. */
  value: string;
  label: string;
  choices: Array<Choice<string>>;
  /** What Auto picked ("Sonnet", or "Default model" when picking failed); null without Auto or while it picks. */
  auto: string | null;
}

/**
 * A running session's model on that computer, as the local chip shows one (`remoteModelChoices`). Auto isn't in the
 * list: it only picks when a session starts.
 */
export function remoteModelChoice(models: RemoteOptions['models'], session: Pick<RemoteSession, 'model' | 'auto'>): RemoteModelChoice {
  const value = session.auto?.choosing ? AUTO_MODEL : (session.model ?? '');
  return {
    value,
    label: remoteModelLabel(models, value || null),
    choices: remoteModelChoices(models, value),
    auto: session.auto && !session.auto.choosing ? (session.auto.picked ? tierLabel(session.auto.picked) : 'Default model') : null,
  };
}

/** A provider of a profile on that computer (GitHub Copilot), as `options.get` lists it. */
export type RemoteProvider = NonNullable<RemoteProfile['provider']>;

/**
 * What `session.create` gets for a profile of another provider there: its own model and mode, and a worktree or a
 * branch to check out only when that computer's provider has them (an older one refuses them).
 */
export function remoteProviderCreate(
  provider: RemoteProvider,
  picked: { profileId: string; model: string | null; mode: RemotePermissionMode; worktree: boolean; checkoutBranch: string | null },
): RemoteSessionOptions {
  const worktree = picked.worktree && provider.supports.includes('worktree');
  const branch = !worktree && picked.checkoutBranch && provider.supports.includes('branch') ? picked.checkoutBranch : null;
  return { profileId: picked.profileId, model: picked.model, permissionMode: picked.mode, worktree, ...(branch ? { checkoutBranch: branch } : {}) };
}

/**
 * The chips of another provider's session running on that computer: its profile's own models, efforts and modes, as
 * the phone shows them. `models` and `hidden` are that computer's `providers.ready`; `effortSent`: it declares
 * `REMOTE_FEATURE_PROVIDER_EFFORT`.
 */
export function remoteProviderChips(
  provider: RemoteProvider,
  { models, hidden }: { models: RemoteOptions['models']; hidden: RemoteOptions['models'] },
  session: Pick<RemoteSession, 'model' | 'effort' | 'permissionMode'>,
  efforts: readonly Effort[],
  effortSent: boolean,
) {
  const value = session.model ?? '';
  const all = [...models, ...hidden];
  const levels = providerEffortLevels(provider, all, session.model, efforts, effortSent);
  return {
    model: { value, label: value ? remoteModelLabel(all, value) : 'Default model', choices: remoteModelChoices(models, value, { defaultDescription: `What ${provider.name} picks` }) },
    effort: levels ? { value: session.effort ?? ('' as const), levels, defaultDescription: 'The model’s own level' } : null,
    mode: session.permissionMode && provider.modes.length ? { value: session.permissionMode, choices: provider.modes } : null,
  };
}
