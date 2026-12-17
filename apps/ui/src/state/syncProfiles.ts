import type { SyncMatchPreview, SyncMatchTarget, SyncProfilesInfo } from '@seshboard/protocol/client';

/**
 * What Settings › Sync and backup › Profiles shows (docs/device-sync.md, Profiles): which profile of each device stands
 * for which shared one, and what this device's profiles can be matched to. Pure, so each rule is a unit test.
 */

export type ProfilesDevice = SyncProfilesInfo['devices'][number];
export type DeviceProfileInfo = ProfilesDevice['profiles'][number];
export type SharedProfileInfo = SyncProfilesInfo['shared'][number];

export const TOOL_NAME: Record<SharedProfileInfo['tool'], string> = { claude: 'Claude Code', codex: 'Codex', copilot: 'GitHub Copilot', antigravity: 'Antigravity', vibe: 'Vibe' };

export interface ProfileRow {
  key: string;
  shared: SharedProfileInfo;
  /** Per device, in the order of `info.devices`: its profiles that stand for this shared one. */
  cells: DeviceProfileInfo[][];
}

/** The table: a row per shared profile, a cell per device; and this device's profiles that stand for none. */
export function profileTable(info: SyncProfilesInfo): { rows: ProfileRow[]; loose: DeviceProfileInfo[] } {
  const rows = info.shared.map((shared) => ({
    key: `${shared.tool}/${shared.id}`,
    shared,
    cells: info.devices.map((d) => d.profiles.filter((p) => p.tool === shared.tool && p.sharedId === shared.id)),
  }));
  const here = info.devices.find((d) => d.thisDevice);
  return { rows, loose: (here?.profiles ?? []).filter((p) => p.sharedId === null) };
}

/** What a profile is matched to in a picker: `shared:<id>`, `new`, `none`, or '' while nothing is picked. */
export type MatchPick = `shared:${string}` | 'new' | 'none' | '';

export const pickOf = (p: DeviceProfileInfo): MatchPick => (p.sharedId !== null ? `shared:${p.sharedId}` : p.open ? '' : 'none');

/** A picker's choices for a profile: the shared profiles of its tool (one that another profile here has is off), a new one, none. */
export function matchOptions(info: SyncProfilesInfo, profile: DeviceProfileInfo, taken: ReadonlyMap<string, string> = takenHere(info, profile.profileId)): Array<{ value: MatchPick; label: string; hint?: string; disabled?: boolean }> {
  const shared = info.shared.filter((s) => s.tool === profile.tool);
  return [
    ...shared.map((s) => {
      const by = taken.get(`${s.tool}/${s.id}`);
      return { value: `shared:${s.id}` as const, label: s.name, ...(by ? { disabled: true, hint: `${by} here` } : {}) };
    }),
    { value: 'new', label: 'New shared profile…' },
    { value: 'none', label: 'Don’t sync' },
  ];
}

/** Shared profiles another profile of this device stands for, with that profile's name. */
export function takenHere(info: SyncProfilesInfo, except: string): Map<string, string> {
  const here = info.devices.find((d) => d.thisDevice);
  return new Map((here?.profiles ?? []).flatMap((p) => (p.sharedId !== null && p.profileId !== except ? [[`${p.tool}/${p.sharedId}`, p.name] as const] : [])));
}

/** "Signed in to another account than Personal on Office", when a profile and the shared one's on another device differ. */
export function otherAccount(info: SyncProfilesInfo, profile: DeviceProfileInfo, sharedId: string): string | null {
  if (!profile.account) return null;
  for (const device of info.devices) {
    if (device.thisDevice) continue;
    const other = device.profiles.find((p) => p.tool === profile.tool && p.sharedId === sharedId && p.account && p.account !== profile.account);
    if (other) return `Signed in to another account than ${other.name} on ${device.name}`;
  }
  return null;
}

/** What joining picks first for each profile: what was picked before, the suggestion, its own name, or nothing where that name is another account's. */
export interface JoinPick {
  pick: MatchPick;
  /** The name of a new shared profile. */
  name: string;
}

export function firstPicks(info: SyncProfilesInfo): Record<string, JoinPick> {
  const here = info.devices.find((d) => d.thisDevice);
  const out: Record<string, JoinPick> = {};
  const used = new Set<string>();
  const known = new Set(info.shared.map((s) => `${s.tool}/${s.id}`));
  const take = (p: DeviceProfileInfo, pick: MatchPick) => {
    if (pick.startsWith('shared:')) used.add(`${p.tool}/${pick.slice(7)}`);
    out[p.profileId] = { pick, name: p.name };
  };
  const profiles = here?.profiles ?? [];
  for (const p of profiles) if (p.sharedId !== null && known.has(`${p.tool}/${p.sharedId}`)) take(p, pickOf(p));
  // The same account goes before a name, also another profile's: `~/.claude` can be Personal here and Work there.
  for (const why of ['account', 'name'] as const) {
    for (const s of info.suggestions) {
      const p = profiles.find((x) => x.profileId === s.profileId);
      if (p && s.why === why && !out[p.profileId] && !used.has(`${p.tool}/${s.sharedId}`)) take(p, `shared:${s.sharedId}`);
    }
  }
  for (const p of profiles) {
    if (out[p.profileId]) continue;
    if (p.sharedId === null && !p.open) take(p, 'none');
    else take(p, known.has(`${p.tool}/${p.name.trim().toLowerCase()}`) ? '' : 'new');
  }
  return out;
}

/** The picks as the sync takes them (profile id → shared name, null: Don't sync), or what still has to be picked. */
export function picksToNames(info: SyncProfilesInfo, picks: Record<string, JoinPick>): { names: Record<string, string | null>; problem: string | null } {
  const here = info.devices.find((d) => d.thisDevice);
  const names: Record<string, string | null> = {};
  const used = new Map<string, string>();
  let problem: string | null = null;
  for (const p of here?.profiles ?? []) {
    const choice = picks[p.profileId];
    if (!choice || choice.pick === '') {
      problem ??= `Pick what ${p.name} is.`;
      continue;
    }
    if (choice.pick === 'none') {
      names[p.profileId] = null;
      continue;
    }
    const id = choice.pick === 'new' ? choice.name.trim().toLowerCase() : choice.pick.slice(7);
    const shared = info.shared.find((s) => s.tool === p.tool && s.id === id);
    const name = choice.pick === 'new' ? choice.name.trim() : (shared?.name ?? id);
    if (!name) problem ??= `Name the new shared profile for ${p.name}.`;
    else if (choice.pick === 'new' && shared) problem ??= `${shared.name} is a shared profile already. Pick it from the list.`;
    const before = used.get(`${p.tool}/${id}`);
    if (before) problem ??= `${before} and ${p.name} can’t both be ${name}.`;
    used.set(`${p.tool}/${id}`, p.name);
    names[p.profileId] = name;
  }
  return { names, problem };
}

const listed = (names: readonly string[]) => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`);

/** What a new match does to the schedules, triggers and queued prompts with this profile, a line for each group. */
export function usesLines(uses: SyncMatchPreview['uses'], profile: string, from: string | null, to: string | null): string[] {
  const lines: string[] = [];
  if (uses.follow.length) lines.push(`Keep running with ${profile}: ${listed(uses.follow)}.`);
  if (uses.stay.length) lines.push(`Set up on another device with ${from ?? 'the old one'}, so they wait here until it is matched: ${listed(uses.stay)}.`);
  if (uses.arrive.length) lines.push(`Waited for ${to ?? profile}, and run with ${profile} from now on: ${listed(uses.arrive)}.`);
  return lines;
}

export const targetOf = (info: SyncProfilesInfo, tool: SharedProfileInfo['tool'], pick: MatchPick, newName: string): SyncMatchTarget | null => {
  if (pick === 'none') return { kind: 'none' };
  if (pick === 'new') return newName.trim() ? { kind: 'new', name: newName.trim() } : null;
  const shared = info.shared.find((s) => s.tool === tool && `shared:${s.id}` === pick);
  return shared ? { kind: 'shared', name: shared.name } : null;
};
