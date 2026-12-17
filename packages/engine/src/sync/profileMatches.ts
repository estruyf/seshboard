import { isProfileRef, parseProfileRef, sharedProfileRef, type SessionProvider, type SyncIssue, type SyncProfilesInfo } from '@seshboard/protocol';
import type { ProfileStore } from '../profiles/profileStore.ts';
import type { SettingsStores } from '../settings/settingsTransfer.ts';
import type { SyncItem } from './itemFormat.ts';
import type { ItemProfiles } from './itemSources.ts';
import { accountTag, profileIn, profileOfEntry, profileOut, profileWriter, settleMatches, sharedId, shownFolder, withProfile, type DeviceProfile, type LocalProfile, type MapView } from './profileMap.ts';
import type { SyncStateStore } from './syncState.ts';
import { HISTORY_KEPT, type DeviceRecord, type SyncStore } from './syncStore.ts';

const enc = encodeURIComponent;

/** Something here that names a profile: a schedule, a trigger, a queued prompt, a canvas, the helper model. */
interface ProfileEntry {
  itemId: string;
  label: string;
  profileId: string;
  set(next: string): void;
}

export interface ProfileMatchesOptions {
  state: SyncStateStore;
  profiles: Pick<ProfileStore, 'exportEntries' | 'runtime' | 'accountIds' | 'accounts'>;
  stores: Pick<SettingsStores, 'schedules' | 'triggers' | 'later'>;
  home: string;
  /** Hands preferences with another profile in them to the renderer, as synced ones are. */
  applyPreferences(preferences: unknown, at: number): void;
  /** Your canvases whose settings name a profile. */
  canvases?(): ProfileEntry[];
  /** Entries changed: views read them again. */
  changed(): void;
}

/** The sync as it was last read: whose maps and items the answers come from. */
interface Seen {
  store: SyncStore | null;
  items: ReadonlyMap<string, SyncItem>;
  devices: readonly DeviceRecord[];
}

/** The kind of a synced entry (`profileOfEntry`) and the file it is in. */
const kindOf = (itemId: string): { kind: string; file: string } | null => {
  const [top = '', kind = ''] = itemId.split('/');
  if (top === 'canvas') return { kind: 'canvas', file: 'settings.json' };
  return top === 'seshboard' && ['schedule', 'trigger', 'later', 'preferences'].includes(kind) ? { kind, file: `${kind}.json` } : null;
};

const profileInItem = (item: Pick<SyncItem, 'id' | 'files'>): string | null => {
  const where = kindOf(item.id);
  const text = where && item.files?.[where.file];
  if (!where || !text) return null;
  try {
    return profileOfEntry(where.kind, JSON.parse(text));
  } catch {
    return null;
  }
};

/**
 * Which profile here stands for which shared profile, for everything in sync that goes by it: the tools' files
 * (`nameOf`), the items that name a profile (`out`, `in`), this device's record, and Settings' table. A match is only
 * ever changed by you; a warning or a suggestion says what looks wrong.
 */
export class ProfileMatches implements ItemProfiles {
  private seen: Seen = { store: null, items: new Map(), devices: [] };

  constructor(private readonly o: ProfileMatchesOptions) {}

  /** The sync as it is now, before anything goes by it. */
  look(store: SyncStore, items: ReadonlyMap<string, SyncItem>): void {
    this.seen = { store, items, devices: store.readDevices() };
  }

  private get others(): DeviceRecord[] {
    const id = this.o.state.deviceId();
    return this.seen.devices.filter((d) => d.id !== id);
  }

  /** The shared profiles in the sync: what another device says it has, and what has items. */
  private known(): Map<string, { tool: SessionProvider; id: string; name: string; items: number }> {
    const out = new Map<string, { tool: SessionProvider; id: string; name: string; items: number }>();
    const add = (tool: SessionProvider, name: string, items: number) => {
      const key = `${tool}\0${sharedId(name)}`;
      const entry = out.get(key);
      if (!entry) out.set(key, { tool, id: sharedId(name), name, items });
      else entry.items += items;
    };
    for (const d of [...this.others].sort((a, b) => (a.id < b.id ? -1 : 1))) for (const p of d.profileMap ?? []) if (p.shared) add(p.tool, p.shared, 0);
    // An item's id only has the name in lower case: one written here goes first, as a person wrote it.
    const written = new Map<string, string>();
    for (const e of this.o.profiles.exportEntries()) for (const name of [e.name, this.o.state.what().profiles[e.id]]) if (name) written.set(`${e.provider}\0${sharedId(name)}`, name);
    for (const item of this.seen.items.values()) {
      const [tool = '', name = ''] = item.id.split('/');
      if (item.deleted || (tool !== 'claude' && tool !== 'codex' && tool !== 'copilot')) continue;
      try {
        const id = decodeURIComponent(name);
        add(tool, written.get(`${tool}\0${sharedId(id)}`) ?? id, 1);
      } catch {
        // Not a name.
      }
    }
    return out;
  }

  /**
   * The profiles here with their match: what you chose, and before the first sync with the map the names they go by.
   * `picked`: choices of a dialog, not saved yet.
   */
  local(picked: Readonly<Record<string, string | null>> = {}): LocalProfile[] {
    const chosen = { ...this.o.state.what().profiles, ...picked };
    const list = this.o.profiles.exportEntries().map((e): LocalProfile => ({ profileId: e.id, tool: e.provider, name: e.name, shared: e.id in chosen ? (chosen[e.id] ?? null) : undefined }));
    if (this.o.state.profilesSettled()) return list;
    const settled = settleMatches(list, [...this.known().values()], true);
    return list.map((p) => (p.shared === undefined && p.profileId in settled ? { ...p, shared: settled[p.profileId]! } : p));
  }

  private view(): MapView {
    return { deviceId: this.o.state.deviceId(), local: this.local(), others: this.others.map((d) => ({ id: d.id, profiles: d.profileMap })), past: this.o.state.profileRefs() };
  }

  out(profileId: string): string {
    return profileOut(profileId, this.view());
  }

  in(profileId: string, item: Pick<SyncItem, 'id'>): string {
    return profileIn(profileId, this.view(), isProfileRef(profileId) ? null : this.writerOf(item.id, profileId));
  }

  came(item: SyncItem, before: string | null, after: string | null): void {
    if (before === after) return;
    const picked = { ...this.o.state.profilePickedElsewhere() };
    // Who gave it this profile, which isn't always who changed the item last.
    const profile = profileInItem(item);
    if (after === null || ((profile && this.writerOf(item.id, profile)) ?? item.deviceId) === this.o.state.deviceId()) delete picked[item.id];
    else picked[item.id] = after;
    this.o.state.setProfilePickedElsewhere(picked);
  }

  /** The device that gave an item this profile, from its history; null when that doesn't go back far enough. */
  private writerOf(itemId: string, profile: string): string | null {
    const { store, items } = this.seen;
    const current = items.get(itemId);
    if (!store || !current) return null;
    const history = store.history(itemId);
    const versions = [current, ...history.filter((v) => v.version !== current.version)].filter((v) => !v.deleted);
    return profileWriter(profile, versions.map((v) => ({ version: v.version, deviceId: v.deviceId, parent: v.parent, profile: profileInItem(v) })), history.length >= HISTORY_KEPT);
  }

  /** Everything here that names a profile. */
  private entries(): ProfileEntry[] {
    const { schedules, triggers, later } = this.o.stores;
    const out: ProfileEntry[] = [];
    const add = (itemId: string, label: string, profileId: string | null, set: (next: string) => void) => {
      if (profileId) out.push({ itemId, label, profileId, set });
    };
    for (const s of schedules?.list() ?? []) add(`seshboard/schedule/${enc(s.id)}`, s.name, s.draft.profileId, (next) => schedules!.setProfile(s.id, next));
    for (const t of triggers?.list() ?? []) add(`seshboard/trigger/${enc(t.id)}`, t.name, t.draft.profileId, (next) => triggers!.setProfile(t.id, next));
    for (const i of later?.list() ?? []) add(`seshboard/later/${enc(i.id)}`, i.prompt.split('\n', 1)[0]!.slice(0, 60) || 'A queued prompt', i.profileId, (next) => later!.setProfile(i.id, next));
    out.push(...(this.o.canvases?.() ?? []));
    const app = this.o.state.appSettings();
    if (app) add('seshboard/preferences', 'Helper model', profileOfEntry('preferences', app.preferences), (next) => this.o.applyPreferences(withProfile('preferences', this.o.state.appSettings()!.preferences, () => next), app.preferencesAt));
    return out;
  }

  /**
   * Before a sync reads anything: profiles that have no match yet get one where that is sure, the plain ids older
   * Seshboards synced are gone through once, and an item that waited for a match gets its profile.
   */
  prepare(): void {
    const { state } = this.o;
    const first = !state.profilesSettled();
    const list = first ? this.o.profiles.exportEntries().map((e): LocalProfile => ({ profileId: e.id, tool: e.provider, name: e.name, shared: e.id in state.what().profiles ? state.what().profiles[e.id]! : undefined })) : this.local();
    const settled = settleMatches(list, [...this.known().values()], first);
    if (Object.keys(settled).length) state.setWhat({ ...state.what(), profiles: { ...state.what().profiles, ...settled } });
    if (first) state.setProfilesSettled(true);
    const changed = [!state.profilesAdopted() && this.adopt(), this.localize()].some(Boolean);
    const view = this.view();
    // What each profile stands for now, for an item that still names it once it is removed here.
    const refs = { ...state.profileRefs(), ...Object.fromEntries(view.local.map((p) => [p.profileId, profileOut(p.profileId, view)])) };
    if (JSON.stringify(refs) !== JSON.stringify(state.profileRefs())) state.setProfileRefs(refs);
    if (changed) this.o.changed();
  }

  /**
   * Items that came from other devices before the map kept their profile's plain id, which means nothing here, or
   * something else (`default`). Once: each goes by the device that chose it.
   */
  private adopt(): boolean {
    const view = this.view();
    const picked = { ...this.o.state.profilePickedElsewhere() };
    let changed = false;
    for (const entry of this.entries()) {
      const item = this.seen.items.get(entry.itemId);
      // Not in the sync, or changed here since: this device's own.
      if (isProfileRef(entry.profileId) || !item || item.deleted || profileInItem(item) !== entry.profileId) continue;
      const writer = this.writerOf(entry.itemId, entry.profileId);
      if (writer === view.deviceId) continue;
      const next = profileIn(entry.profileId, view, writer);
      picked[entry.itemId] = next;
      if (next === entry.profileId) continue;
      entry.set(next);
      changed = true;
    }
    this.o.state.setProfilePickedElsewhere(picked);
    this.o.state.setProfilesAdopted(true);
    return changed;
  }

  /** Items that name a shared profile with a match here now, or a profile that was removed here. */
  private localize(): boolean {
    const view = this.view();
    const picked = { ...this.o.state.profilePickedElsewhere() };
    let changed = false;
    for (const entry of this.entries()) {
      if (view.local.some((p) => p.profileId === entry.profileId) || (!isProfileRef(entry.profileId) && !view.past[entry.profileId])) continue;
      const next = profileIn(isProfileRef(entry.profileId) ? entry.profileId : view.past[entry.profileId]!, view, null);
      if (next === entry.profileId) continue;
      entry.set(next);
      // It names the shared profile, not this device's: it stays with it.
      picked[entry.itemId] = next;
      changed = true;
    }
    if (changed) this.o.state.setProfilePickedElsewhere(picked);
    return changed;
  }

  /** The shared profile a tool's files sync under, or null: not synced, or not picked yet. */
  nameOf(profileId: string, picked?: Readonly<Record<string, string | null>>): string | null {
    return this.local(picked).find((p) => p.profileId === profileId)?.shared ?? null;
  }

  /** What a new match does to the items with this profile: those that keep it, stay with the shared one, or get it. */
  uses(profileId: string, to: string | null): { follow: ProfileEntry[]; stay: ProfileEntry[]; arrive: ProfileEntry[] } {
    const mine = this.local().find((p) => p.profileId === profileId);
    const picked = this.o.state.profilePickedElsewhere();
    const out = { follow: [] as ProfileEntry[], stay: [] as ProfileEntry[], arrive: [] as ProfileEntry[] };
    const ref = mine && to ? sharedProfileRef(mine.tool, sharedId(to)) : null;
    for (const entry of this.entries()) {
      if (entry.profileId === profileId) (mine?.shared && picked[entry.itemId] === profileId ? out.stay : out.follow).push(entry);
      else if (entry.profileId === ref) out.arrive.push(entry);
    }
    return out;
  }

  /** Saves a match. The items another device chose the profile for stay with the shared profile it leaves. */
  rematch(profileId: string, to: string | null): void {
    const { state } = this.o;
    const mine = this.local().find((p) => p.profileId === profileId);
    if (!mine) return;
    const { stay, follow } = this.uses(profileId, to);
    const picked = { ...state.profilePickedElsewhere() };
    for (const entry of follow) delete picked[entry.itemId];
    if (mine.shared) {
      const ref = sharedProfileRef(mine.tool, sharedId(mine.shared));
      for (const entry of stay) {
        entry.set(ref);
        picked[entry.itemId] = ref;
      }
    }
    state.setProfilePickedElsewhere(picked);
    state.setWhat({ ...state.what(), profiles: { ...state.what().profiles, [profileId]: to } });
    this.localize();
    this.o.changed();
  }

  private folderOf(profileId: string): string {
    const entry = this.o.profiles.exportEntries().find((e) => e.id === profileId);
    return entry?.dir ?? (entry ? this.o.profiles.runtime(profileId).configDir : '');
  }

  private tagOf(p: Pick<LocalProfile, 'profileId' | 'tool'>, dataKey: Buffer | null): string | null {
    const ids = p.tool === 'claude' ? this.o.profiles.accountIds(p.profileId) : null;
    return ids ? accountTag(p.tool, { uuid: ids.uuid, organization: ids.organization, weak: ids.email }, dataKey) : null;
  }

  /** This device's part of the map, for its record. */
  record(dataKey: Buffer | null): DeviceProfile[] {
    return this.local().map((p) => ({ tool: p.tool, profileId: p.profileId, localName: p.name, folder: shownFolder(this.folderOf(p.profileId), this.o.home), shared: p.shared ?? null, account: this.tagOf(p, dataKey) }));
  }

  /** The table in Settings, with what looks wrong and what would fit. */
  info(deviceName: string, dataKey: Buffer | null): SyncProfilesInfo {
    const { state } = this.o;
    const deviceId = state.deviceId();
    const local = this.local();
    const tags = new Map(local.map((p) => [p.profileId, this.tagOf(p, dataKey)]));
    const emails = new Map(this.o.profiles.accounts().map((a) => [a.id, a.account?.email ?? a.account?.organization ?? null]));
    const known = this.known();
    for (const p of local) if (p.shared && !known.has(`${p.tool}\0${sharedId(p.shared)}`)) known.set(`${p.tool}\0${sharedId(p.shared)}`, { tool: p.tool, id: sharedId(p.shared), name: p.shared, items: 0 });
    const taken = new Set(local.flatMap((p) => (p.shared ? [`${p.tool}\0${sharedId(p.shared)}`] : [])));
    const accounts: SyncProfilesInfo['accounts'] = [];
    const suggestions: SyncProfilesInfo['suggestions'] = [];
    const kept = new Set(state.accountsKept());
    for (const p of local) {
      const tag = tags.get(p.profileId) ?? null;
      const elsewhere = this.others.flatMap((d) => (d.profileMap ?? []).flatMap((e) => (e.tool === p.tool && e.shared ? [{ device: d.name, entry: e, id: sharedId(e.shared) }] : [])));
      const id = p.shared ? sharedId(p.shared) : null;
      if (id && tag) {
        for (const other of elsewhere) {
          if (other.id !== id || !other.entry.account || other.entry.account === tag) continue;
          const key = `${p.tool}/${id}/${[tag, other.entry.account].sort().join('/')}`;
          if (!kept.has(key)) accounts.push({ key, profileId: p.profileId, sharedId: id, text: `${p.name} on this device and ${other.entry.localName} on ${other.device} are signed in to different accounts` });
        }
      }
      const free = (other: string) => other !== id && !taken.has(`${p.tool}\0${other}`);
      const suggest = (sharedIdOf: string, name: string, why: 'account' | 'name', device: string | null) => {
        if (!suggestions.some((s) => s.profileId === p.profileId && s.sharedId === sharedIdOf)) suggestions.push({ profileId: p.profileId, sharedId: sharedIdOf, name, why, device });
      };
      // The same account first: a match made by name alone may be the wrong one.
      for (const other of elsewhere) if (tag && other.entry.account === tag && free(other.id)) suggest(other.id, other.entry.shared!, 'account', other.device);
      const named = known.get(`${p.tool}\0${sharedId(p.name)}`);
      const clashes = elsewhere.some((o) => o.id === named?.id && tag && o.entry.account && o.entry.account !== tag);
      if (named && !id && free(named.id) && !clashes) suggest(named.id, named.name, 'name', null);
    }
    const mineByTag = new Map(local.flatMap((p) => (tags.get(p.profileId) ? [[tags.get(p.profileId)!, p] as const] : [])));
    const devices: SyncProfilesInfo['devices'] = [
      {
        id: deviceId,
        name: deviceName,
        thisDevice: true,
        lastSyncedAt: state.lastSync()?.at ?? 0,
        reports: true,
        profiles: local.map((p) => ({ profileId: p.profileId, tool: p.tool, name: p.name, folder: shownFolder(this.folderOf(p.profileId), this.o.home), sharedId: p.shared ? sharedId(p.shared) : null, open: p.shared === undefined, account: emails.get(p.profileId) ?? null })),
      },
      ...[...this.others]
        .sort((a, b) => b.lastSyncedAt - a.lastSyncedAt)
        .map((d) => ({
          id: d.id,
          name: d.name,
          thisDevice: false,
          lastSyncedAt: d.lastSyncedAt,
          reports: d.profileMap !== null,
          profiles: (d.profileMap ?? []).map((p) => {
            const same = p.account ? mineByTag.get(p.account) : undefined;
            const known = p.tool === 'claude' && mineByTag.size > 0;
            return { profileId: '', tool: p.tool, name: p.localName, folder: p.folder, sharedId: p.shared ? sharedId(p.shared) : null, open: false, account: !p.account || !known ? null : same ? (emails.get(same.profileId) ?? `Same as ${same.name} here`) : 'Another account' };
          }),
        })),
    ];
    const order = ['claude', 'codex', 'copilot', 'antigravity', 'vibe'];
    const shared = [...known.values()].sort((a, b) => order.indexOf(a.tool) - order.indexOf(b.tool) || (a.id < b.id ? -1 : 1));
    return { shared, devices, suggestions, accounts };
  }

  /** The shared profiles' names by reference, for an item that waits for one. */
  names(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const s of this.known().values()) out[sharedProfileRef(s.tool, s.id)] = s.name;
    for (const p of this.local()) if (p.shared) out[sharedProfileRef(p.tool, sharedId(p.shared))] = p.shared;
    return out;
  }

  /** What needs you about profiles: one without a match, two accounts on one, and what waits for a match. */
  issues(dataKey: Buffer | null): SyncIssue[] {
    const base = { itemId: null, projectId: null };
    const info = this.info('', dataKey);
    const out: SyncIssue[] = [];
    for (const p of this.local()) if (p.shared === undefined) out.push({ ...base, key: `profile:${p.profileId}`, kind: 'profileMatch', label: `${p.name} isn’t matched to a shared profile yet`, detail: 'Another profile already syncs under its name. Pick which one it is, or don’t sync it.', profileId: p.profileId });
    for (const a of info.accounts) out.push({ ...base, key: `accounts:${a.key}`, kind: 'accountsDiffer', label: a.text, detail: 'Their settings, skills and instructions sync as one profile. Match one of them to another shared profile, or keep it.', profileId: a.profileId });
    const names = this.names();
    const waiting = new Map<string, number>();
    for (const entry of this.entries()) if (isProfileRef(entry.profileId) && !entry.itemId.startsWith('canvas/') && entry.itemId !== 'seshboard/preferences') waiting.set(entry.profileId, (waiting.get(entry.profileId) ?? 0) + 1);
    for (const [ref, count] of [...waiting].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const parsed = parseProfileRef(ref);
      const from = parsed && parsed.kind !== 'shared' ? (this.others.find((d) => d.id === parsed.deviceId)?.name ?? null) : null;
      const many = count === 1 ? '1 schedule, trigger or queued prompt waits' : `${count} schedules, triggers or queued prompts wait`;
      out.push(
        parsed?.kind === 'shared'
          ? { ...base, key: `waits:${ref}`, kind: 'profileNotHere', label: `${many} for the profile ${names[ref] ?? parsed.sharedId}`, detail: 'It isn’t matched on this device. Match it, or pick another profile for them.' }
          : { ...base, key: `waits:${ref}`, kind: 'profileNotHere', label: `${many} for a profile of ${from ?? 'another device'}`, detail: parsed?.kind === 'device' ? 'That profile doesn’t sync. Pick another profile for them.' : 'An older Seshboard chose it and didn’t say which one it is. Update Seshboard there, or pick a profile for them here.' },
      );
    }
    return out;
  }
}
