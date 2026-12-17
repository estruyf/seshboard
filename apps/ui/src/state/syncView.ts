import { isSameOrInside, SYNC_PASSPHRASE_MIN, type SessionHostInfo, type SyncApplied, type SyncComingBack, type SyncDevice, type SyncGroup, type SyncIssue, type SyncProject, type SyncStatus } from '@seshboard/protocol/client';

/**
 * What Settings › Sync and backup, the sidebar footer, Home and a session's banner say about device sync (docs/device-sync.md).
 * Pure, so each wording and rule is a unit test.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "4 min ago", "2 hours ago", "yesterday", "on Nov 3": when a device last synced. */
export function syncedAgo(at: number, now = Date.now()): string {
  const diff = Math.max(0, now - at);
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
  if (diff < DAY) {
    const hours = Math.floor(diff / HOUR);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  if (diff < 2 * DAY) return 'yesterday';
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} days ago`;
  return `on ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

/** "MacBook Air", "MacBook Air and Desk PC", "MacBook Air, Desk PC and 2 more". */
export function namesText(names: readonly string[]): string {
  const unique = [...new Set(names)];
  if (unique.length <= 1) return unique[0] ?? 'another device';
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  if (unique.length === 3) return `${unique[0]}, ${unique[1]} and ${unique[2]}`;
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} more`;
}

/**
 * The issues as people see them: synced projects that aren't on this device are one issue ("4 projects are not on this
 * device") rather than one each, so they notify once; the list in Settings › Sync and backup shows each one.
 */
export function displayIssues(issues: readonly SyncIssue[]): SyncIssue[] {
  const missing = issues.filter((i) => i.kind === 'projectNotHere');
  const rest = issues.filter((i) => i.kind !== 'projectNotHere');
  if (missing.length <= 1) return [...rest, ...missing];
  return [
    ...rest,
    { key: 'projects-not-here', kind: 'projectNotHere', label: `${missing.length} projects are not on this device`, detail: 'Clone them, link their folders, or leave them off this device.', itemId: null, projectId: null },
  ];
}

export type FooterKind = 'synced' | 'syncing' | 'offline' | 'fix' | 'paused' | 'locked' | 'update';

export interface FooterView {
  kind: FooterKind;
  label: string;
  /** `caution` for things to fix, `error` only when sync itself fails. */
  tone: 'muted' | 'caution' | 'error';
  tooltip: string;
}

/**
 * The sidebar footer's sync state: Sync paused (only when sync itself fails), N to fix, Locked, Update, Offline (N
 * waiting), Syncing, Synced. Null while sync is off.
 */
export function footerView(status: SyncStatus | null, now = Date.now()): FooterView | null {
  if (!status || status.state === 'off') return null;
  if (status.state === 'paused') return { kind: 'paused', label: 'Sync paused', tone: 'error', tooltip: status.lastError ? `Sync paused: ${status.lastError}` : 'Sync paused' };
  const issues = displayIssues(status.issues);
  if (issues.length) return { kind: 'fix', label: `${issues.length} to fix`, tone: 'caution', tooltip: `Sync needs you: ${issues.map((i) => i.label).join('; ')}` };
  if (status.state === 'locked') return { kind: 'locked', label: 'Sync locked', tone: 'caution', tooltip: 'Enter the passphrase to sync on this device.' };
  if (status.state === 'needsUpdate') return { kind: 'update', label: 'Update to sync', tone: 'caution', tooltip: 'The sync was written by a newer Seshboard. Update Seshboard to keep syncing.' };
  if (status.state === 'offline') return { kind: 'offline', label: `Offline (${status.waiting} waiting)`, tone: 'muted', tooltip: 'Couldn’t reach the sync repository. Changes wait here and go when it is back.' };
  if (status.state === 'syncing') return { kind: 'syncing', label: 'Syncing…', tone: 'muted', tooltip: 'Syncing with your other devices' };
  return { kind: 'synced', label: 'Synced', tone: 'muted', tooltip: status.lastSyncAt ? `Synced ${syncedAgo(status.lastSyncAt, now)}` : 'Synced' };
}

/** The status line at the top of Settings › Sync and backup: "Up to date · synced 2 min ago · github.com/me/sync". */
export function statusLine(status: SyncStatus, now = Date.now()): string {
  const where = status.backend?.location.replace(/^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?/, '').replace(/\.git$/, '').replace(':', '/') ?? '';
  const when = status.lastSyncAt ? `synced ${syncedAgo(status.lastSyncAt, now)}` : 'not synced yet';
  const state =
    status.state === 'paused'
      ? 'Paused'
      : status.state === 'offline'
        ? `Offline, ${status.waiting} ${status.waiting === 1 ? 'change' : 'changes'} waiting`
        : status.state === 'syncing'
          ? 'Syncing'
          : status.state === 'locked'
            ? 'Locked on this device'
            : status.state === 'needsUpdate'
              ? 'Needs a Seshboard update'
              : 'Up to date';
  return [state, when, where].filter(Boolean).join(' · ');
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What came in, in a few words: "settings.json and 2 skills", "CLAUDE.md, 3 rules and an agent". Labels are the
 * items' own (`skills/review`, `rules/style.md`, `settings.json`).
 */
export function changesText(labels: readonly string[]): string {
  const counts = new Map<string, number>();
  const files: string[] = [];
  for (const label of new Set(labels)) {
    const top = label.includes('/') ? label.split('/')[0]! : null;
    if (top && ['skills', 'rules', 'agents', 'commands', 'instructions', 'hooks', 'memories'].includes(top)) counts.set(top, (counts.get(top) ?? 0) + 1);
    else if (!files.includes(label)) files.push(label);
  }
  const words: Record<string, [string, string]> = {
    skills: ['a skill', 'skills'],
    rules: ['a rule', 'rules'],
    agents: ['an agent', 'agents'],
    commands: ['a command', 'commands'],
    instructions: ['an instruction file', 'instruction files'],
    hooks: ['a hook', 'hooks'],
    memories: ['a memory', 'memories'],
  };
  const parts = [...files.slice(0, 3), ...[...counts].map(([kind, n]) => (n === 1 ? words[kind]![0] : `${n} ${words[kind]![1]}`))];
  if (files.length > 3) parts.push(plural(files.length - 3, 'other file'));
  if (parts.length === 0) return 'new settings';
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** A session's banner after a sync: "New settings from MacBook Air: settings.json and 2 skills. Restart to use them." */
export function restartText(notice: { devices: readonly string[]; labels: readonly string[] }): string {
  return `New settings from ${namesText(notice.devices)}: ${changesText(notice.labels)}. Restart to use them.`;
}

/** A host that runs now (a session with a process). */
const running = (host: SessionHostInfo) => host.state !== 'closed' && host.state !== 'error';
/** Its turn is going: it restarts after the turn ends. */
export const hostBusy = (host: SessionHostInfo | undefined) => !!host && (host.state === 'running' || host.state === 'needs-you' || host.state === 'starting');

/**
 * The running sessions a sync's changes reach, with what reached each: by provider, profile (null: every one) and
 * project (null: every one). Memory reaches none (the engine sends no restart for it); for Copilot only its settings.
 */
export function touchedSessions(applied: SyncApplied, hosts: Iterable<SessionHostInfo>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const host of hosts) {
    if (!running(host)) continue;
    const provider = host.provider ?? 'claude';
    for (const scope of applied.restart) {
      if (scope.provider !== provider) continue;
      if (scope.profileId !== null && scope.profileId !== host.profileId) continue;
      if (scope.projectRoot !== null && !isSameOrInside(host.cwd, scope.projectRoot)) continue;
      out.set(host.sessionId, [...new Set([...(out.get(host.sessionId) ?? []), ...scope.labels])]);
    }
  }
  return out;
}

const OS: Record<SyncDevice['os'], string> = { macos: 'macOS', windows: 'Windows', linux: 'Linux' };

/** "macOS · 4 profiles", and why it needs an update. */
export function deviceDetail(device: SyncDevice): string {
  return [OS[device.os], device.profiles !== null && plural(device.profiles, 'profile'), device.needsUpdate && 'needs a Seshboard update to get the newest settings'].filter(Boolean).join(' · ');
}

/** How strong a passphrase looks, for the hint under the field (a nudge, not a rule beyond the minimum length). */
export function passphraseStrength(passphrase: string): { label: string; ok: boolean } {
  if (passphrase.length < SYNC_PASSPHRASE_MIN) return { label: `At least ${SYNC_PASSPHRASE_MIN} characters`, ok: false };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/, / /].filter((re) => re.test(passphrase)).length;
  if (passphrase.length >= 16 || (passphrase.length >= 12 && kinds >= 2)) return { label: 'Strong', ok: true };
  return { label: kinds >= 3 ? 'Fair' : 'Weak: a few more words make it stronger', ok: true };
}

/** "12 KB", "3.6 MB": a size for What to sync. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Seshboard's preferences that mean the same on every device: not a pause of notifications, not internal counters, not
 * the other computers' companions pinned to this device's rail (a computer is paired with this device, not the others).
 */
const LOCAL_PREFERENCES = new Set(['notificationsPausedUntil', 'fileLinkClickRevision', 'updateChannel', 'navRailRemoteCompanions']);
/** A companion's place on the left rail (`@id`, `@computerId:companionId` for another computer's): companions live on one device, so their places don't sync. */
const isCompanionSlot = (slot: unknown) => typeof slot === 'string' && slot.startsWith('@');
export function syncedPreferences(prefs: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.keys(prefs)
      .filter((key) => !LOCAL_PREFERENCES.has(key))
      .sort()
      .map((key) => [key, key === 'navRailOrder' && Array.isArray(prefs[key]) ? (prefs[key] as unknown[]).filter((slot) => !isCompanionSlot(slot)) : prefs[key]]),
  );
}

/**
 * The left rail's order another device synced (`incoming`), with this device's companions (`@id`) kept where they are
 * in `local`: each after the item it follows here, at the top when nothing comes before it. Without this, a sync from
 * a device without them drops them back under Sessions.
 */
export function withLocalCompanionSlots(incoming: readonly string[], local: readonly string[]): string[] {
  const out = incoming.filter((slot) => !isCompanionSlot(slot));
  let at = 0;
  for (const slot of local) {
    if (isCompanionSlot(slot)) {
      if (!out.includes(slot)) out.splice(at++, 0, slot);
      continue;
    }
    const found = out.indexOf(slot);
    if (found !== -1) at = found + 1;
  }
  return out;
}

/** Preferences another device synced, as this device applies them (`syncedPreferences`, the rail's companions kept). */
export function preferencesFromSync(incoming: Record<string, unknown>, local: { navRailOrder: readonly string[] }): Record<string, unknown> {
  const synced = syncedPreferences(incoming);
  if (Array.isArray(synced.navRailOrder)) synced.navRailOrder = withLocalCompanionSlots(synced.navRailOrder as string[], local.navRailOrder);
  return synced;
}

/** The name of a theme file, as the theme list keys them. */
const themeName = (raw: unknown) => (raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string' ? (raw as { name: string }).name : null);

/** Imported themes in a fixed order (by name), so the same themes report the same on every device. */
export function sortedThemes(files: readonly unknown[]): unknown[] {
  return [...files].sort((a, b) => (themeName(a) ?? '').localeCompare(themeName(b) ?? ''));
}

/** Which synced themes to add here, or to replace the one with the same name; the same ones are left alone. */
export function themesToApply(incoming: readonly unknown[], current: readonly unknown[]): Array<{ raw: unknown; how: 'add' | 'replace' }> {
  const byName = new Map(current.map((raw) => [themeName(raw)?.toLowerCase() ?? '', JSON.stringify(raw)]));
  return incoming.flatMap((raw): Array<{ raw: unknown; how: 'add' | 'replace' }> => {
    const name = themeName(raw)?.toLowerCase();
    if (!name) return [];
    const have = byName.get(name);
    if (have === undefined) return [{ raw, how: 'add' as const }];
    return have === JSON.stringify(raw) ? [] : [{ raw, how: 'replace' as const }];
  });
}

/** The host of a repository URL (`github.com`), for Clone here (only GitHub clones from Seshboard). */
export function githubRepoOf(projectId: string): string | null {
  const match = /^github\.com\/([^/#]+)\/([^/#]+)$/.exec(projectId.replace(/#.*$/, ''));
  return match ? `${match[1]}/${match[2]}` : null;
}

/**
 * A synced project Ignore set aside on this device: not here, by choice. The engine keeps it as `notHere` with a link of
 * its own (`how`), so only `how` tells it from a project nobody has decided on yet.
 */
export function isProjectIgnored(project: Pick<SyncProject, 'state' | 'how'>): boolean {
  return project.state === 'notHere' && project.how !== null;
}

/** A project this device should link: not here and not ignored, moved, or with two clones to choose from. */
export function isProjectToFix(project: Pick<SyncProject, 'state' | 'how'>): boolean {
  return (project.state === 'notHere' && project.how === null) || project.state === 'moved' || project.state === 'choose';
}

/**
 * The projects in Settings › Sync and backup's Overview that a fix just went out for (Ignore, Locate…, Clone here), and why one
 * came back. They leave the list at once, before the engine's next status, so several Ignores in a row each take effect
 * without waiting for the sync each one starts.
 */
export interface IssueSettling {
  hidden: ReadonlySet<string>;
  /** What went wrong, by project: the fix failed and its row is back. */
  errors: ReadonlyMap<string, string>;
}

export const NO_SETTLING: IssueSettling = { hidden: new Set(), errors: new Map() };

/** A fix went out for a project: its issues leave the list, and an earlier error for it goes. */
export function settleHide(settling: IssueSettling, projectId: string): IssueSettling {
  const errors = new Map(settling.errors);
  errors.delete(projectId);
  return { hidden: new Set(settling.hidden).add(projectId), errors };
}

/** The fix failed: the project's issues come back, with why. */
export function settleRestore(settling: IssueSettling, projectId: string, error: string): IssueSettling {
  const hidden = new Set(settling.hidden);
  hidden.delete(projectId);
  return { hidden, errors: new Map(settling.errors).set(projectId, error) };
}

/**
 * Forgets the hidden projects the engine's status no longer lists (the fix is in), so a project that needs fixing again
 * later shows up again. The same object when nothing changed, so a React state setter skips the render.
 */
export function settlePrune(settling: IssueSettling, issues: readonly SyncIssue[]): IssueSettling {
  const listed = new Set(issues.flatMap((i) => (i.projectId ? [i.projectId] : [])));
  const hidden = [...settling.hidden].filter((id) => listed.has(id));
  return hidden.length === settling.hidden.size ? settling : { ...settling, hidden: new Set(hidden) };
}

/** The issues to show: the engine's, without the projects a fix just went out for. */
export function visibleIssues<T extends Pick<SyncIssue, 'projectId'>>(issues: readonly T[], settling: IssueSettling): T[] {
  return issues.filter((i) => !(i.projectId && settling.hidden.has(i.projectId)));
}

const PROJECT_STATE: Record<SyncProject['state'], string | null> = {
  linked: null,
  choose: 'two clones here: pick one',
  notHere: 'not on this device',
  moved: 'its folder moved',
  localOnly: 'kept on this device',
  noRemote: 'no remote, stays on this device',
};

/** How a synced project stands on this device, for its row in Settings › Sync and backup › Projects; null for a linked one. */
export function projectStateText(project: Pick<SyncProject, 'state' | 'how'>): string | null {
  return isProjectIgnored(project) ? 'ignored on this device' : PROJECT_STATE[project.state];
}

/** What to sync in three sections: Seshboard's own settings, then memory, then the AI tools. */
const WHAT_SECTIONS: ReadonlyArray<{ title: string; groups: readonly SyncGroup[] }> = [
  { title: 'Seshboard', groups: ['seshboard', 'canvases'] },
  { title: 'Memory', groups: ['memory', 'projectMemory'] },
  { title: 'AI tools', groups: ['claude', 'codex', 'copilot'] },
];

/** The groups sorted into their sections, in that order. A group no section names goes with the AI tools; empty sections are left out. */
export function whatSections<G extends { group: SyncGroup }>(groups: readonly G[]): Array<{ title: string; groups: G[] }> {
  const named = new Set<SyncGroup>(WHAT_SECTIONS.flatMap((s) => s.groups));
  return WHAT_SECTIONS.map((s) => ({
    title: s.title,
    groups: [...s.groups.flatMap((id) => groups.filter((g) => g.group === id)), ...(s.title === 'AI tools' ? groups.filter((g) => !named.has(g.group)) : [])],
  })).filter((s) => s.groups.length > 0);
}

/**
 * What ticking Schedules again does to the schedules here, for its question. Empty when nothing here is replaced or
 * removed: then there is nothing to ask.
 */
export function comingBackLines(change: SyncComingBack): Array<{ kind: 'replaced' | 'removed' | 'added' | 'sent' | 'offline'; title: string; names: string }> {
  const names = (list: ReadonlyArray<{ name: string }>) => list.map((s) => s.name).join(', ');
  const count = (n: number, one: string, more: string) => (n === 1 ? `1 schedule ${one}` : `${n} schedules ${more}`);
  const { replaced, removed, added, sent, reached } = change;
  if (!replaced.length && !removed.length && reached) return [];
  return [
    ...(reached ? [] : [{ kind: 'offline' as const, title: 'Seshboard can’t reach the sync now.', names: 'This list is from the last sync. The schedules change once it answers.' }]),
    ...(replaced.length ? [{ kind: 'replaced' as const, title: `${count(replaced.length, 'takes its', 'take their')} synced version`, names: replaced.map((s) => (s.pause ? `${s.name} (${s.pause === 'resumed' ? 'paused here, on in the sync' : 'on here, paused in the sync'})` : s.name)).join(', ') }] : []),
    ...(removed.length ? [{ kind: 'removed' as const, title: `${count(removed.length, 'leaves', 'leave')} this device: deleted on another one`, names: names(removed) }] : []),
    ...(added.length ? [{ kind: 'added' as const, title: `${count(added.length, 'comes', 'come')} here from the sync`, names: names(added) }] : []),
    ...(sent.length ? [{ kind: 'sent' as const, title: `${count(sent.length, 'goes', 'go')} to your other devices`, names: names(sent) }] : []),
  ];
}
