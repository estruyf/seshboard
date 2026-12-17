import type { SyncLineBack, SyncLineDevice, SyncLineMode, SyncLinesInfo, SyncLinesShared, SyncWhatInfo } from '@seshboard/protocol/client';
import { namesText } from './syncView.ts';

/**
 * Shared, Own or Off for each of Seshboard's lines in What to sync (docs/device-sync.md, Shared, Own or Off): the words,
 * the table of every device, and what a change does before it is done. Pure, so each rule is a unit test.
 */

export const MODE_OPTIONS: Array<{ value: SyncLineMode; label: string; hint: string }> = [
  { value: 'shared', label: 'Shared', hint: 'Same on every device on Shared' },
  { value: 'own', label: 'Own', hint: 'This device’s version, backed up' },
  { value: 'off', label: 'Off', hint: 'Only here, not in the sync' },
];

/** How a line syncs on a device, as its cell says. Null: its Seshboard doesn't say (an older one, or a newer word). */
export function modeText(device: Pick<SyncLineDevice, 'modes'>, key: string): string | null {
  const mode = device.modes?.[key];
  return MODE_OPTIONS.find((o) => o.value === mode)?.label ?? null;
}

/** The own version of a line a device has in the sync now and uses; one kept from before doesn't count. */
export const usesOwn = (device: SyncLineDevice, key: string) => !!device.own[key] && (!device.listed || device.modes?.[key] === 'own');

/**
 * The lines that can be copied from a device: its own versions. From another device those it uses now (all of them when
 * it left the list), from this one those it kept from before.
 */
export function copyable(info: SyncLinesInfo, device: SyncLineDevice): Array<{ key: string; label: string; items: number; at: number }> {
  return info.lines.flatMap(({ key, label, mode }) => {
    const own = device.own[key];
    return own && (device.thisDevice ? mode !== 'own' : usesOwn(device, key)) ? [{ key, label, ...own }] : [];
  });
}

/** What to sync's choices with some not saved yet. */
export const editedMode = (part: SyncWhatInfo['groups'][number]['parts'][number], modes: Readonly<Record<string, SyncLineMode>>): SyncLineMode => modes[part.key] ?? part.mode ?? 'shared';

/** The lines that go Shared with these choices: which version wins is asked first. */
export function goingShared(current: ReadonlyArray<{ key: string; mode?: SyncLineMode }>, modes: Readonly<Record<string, SyncLineMode>>): string[] {
  return current.flatMap(({ key, mode }) => (mode && mode !== 'shared' && modes[key] === 'shared' ? [key] : []));
}

/** Whether lines that go Shared need a question: something here would be replaced, taken off or sent. */
export const asksBack = (change: SyncLinesShared) => !change.reached || change.lines.some((l) => l.replaced.length + l.removed.length + l.sent.length > 0);

/** The choice ticked first: the shared version, unless that takes something off this device. Then you pick. */
export const firstBack = (change: SyncLinesShared): SyncLineBack | null => (change.lines.some((l) => l.sent.length > 0) ? null : 'replace');

const count = (n: number) => (n === 1 ? '1 item' : `${n} items`);

/** What going Shared again does, a row each, for the choice picked (none yet: what differs). */
export function backRows(change: SyncLinesShared, back: SyncLineBack | null): Array<{ kind: 'replaced' | 'removed' | 'added' | 'sent'; title: string; names: string }> {
  const list = (entries: ReadonlyArray<{ name: string }>) => entries.map((e) => e.name).join(', ');
  const replaced = change.lines.flatMap((l) => l.replaced);
  const removed = change.lines.flatMap((l) => l.removed);
  const added = change.lines.flatMap((l) => l.added);
  const sent = change.lines.flatMap((l) => l.sent);
  // A schedule's pause is always the shared one's.
  const names = replaced.map((s) => (s.pause ? `${s.name} (${s.pause === 'resumed' ? 'paused here, on in the sync' : 'on here, paused in the sync'})` : s.name)).join(', ');
  const mine = back === 'mine';
  return [
    ...(replaced.length ? [{ kind: 'replaced' as const, title: back === null ? `${count(replaced.length)} differ${replaced.length === 1 ? 's' : ''} from the shared version` : mine ? `${count(replaced.length)} here replace${replaced.length === 1 ? 's' : ''} the shared version` : `${count(replaced.length)} here take${replaced.length === 1 ? 's' : ''} the shared version`, names }] : []),
    ...(removed.length ? [{ kind: 'removed' as const, title: mine ? `${count(removed.length)} deleted on another device come${removed.length === 1 ? 's' : ''} back there` : `${count(removed.length)} deleted on another device leave${removed.length === 1 ? 's' : ''} this one`, names: list(removed) }] : []),
    ...(added.length ? [{ kind: 'added' as const, title: `${count(added.length)} come${added.length === 1 ? 's' : ''} here from the sync`, names: list(added) }] : []),
    ...(sent.length ? [{ kind: 'sent' as const, title: back === null ? `${count(sent.length)} only here` : back === 'replace' ? `${count(sent.length)} only here leave${sent.length === 1 ? 's' : ''} this device` : `${count(sent.length)} only here go${sent.length === 1 ? 'es' : ''} to your other devices`, names: list(sent) }] : []),
  ];
}

/** The names of lines by key, as a sentence has them: "Preferences and Schedules". */
export const lineNames = (info: Pick<SyncLinesInfo, 'lines'>, keys: readonly string[]): string => namesText(info.lines.filter((l) => keys.includes(l.key)).map((l) => l.label));

/** Where a joining device gets Seshboard's settings from: as it was set before, the shared ones, its own, or another device's own version. */
export type JoinLines = 'before' | 'shared' | 'own' | `copy:${string}`;

/** The choice ticked first: a device with lines on Own or Off from an earlier sync keeps them. */
export const firstJoin = (info: SyncLinesInfo): JoinLines => (info.lines.some((l) => l.mode !== 'shared') ? 'before' : 'shared');

/** The choices when joining, with what each device kept as its own. */
export function joinOptions(info: SyncLinesInfo): Array<{ value: JoinLines; label: string; hint?: string }> {
  return [
    // A device that synced before keeps its choices, unless you pick another.
    ...(firstJoin(info) === 'before' ? [{ value: 'before' as const, label: 'As set on this device before' }] : []),
    { value: 'shared', label: 'Shared with your other devices' },
    { value: 'own', label: 'Keep this device’s own' },
    ...info.devices.flatMap((d) => {
      const lines = d.thisDevice ? [] : copyable(info, d);
      return lines.length ? [{ value: `copy:${d.id}` as const, label: `Copy ${d.name}’s own`, hint: lines.map((l) => l.label).join(', ') }] : [];
    }),
  ];
}

/** Each line's choice for a pick when joining, and what to copy once it joined. */
export function joinModes(info: SyncLinesInfo, pick: JoinLines): { modes: Record<string, SyncLineMode>; copy: { deviceId: string; lines: string[] } | null } {
  const device = pick.startsWith('copy:') ? info.devices.find((d) => d.id === pick.slice(5)) : undefined;
  const lines = device ? copyable(info, device).map((l) => l.key) : [];
  const modes = Object.fromEntries(info.lines.map(({ key, mode }) => [key, pick === 'before' ? mode : pick === 'own' || lines.includes(key) ? ('own' as const) : ('shared' as const)]));
  return { modes, copy: device && lines.length ? { deviceId: device.id, lines } : null };
}
