import type { SyncGroup, SyncLineMode } from '@seshboard/protocol';
import type { SyncWhat } from './syncState.ts';

/*
 * The lines of What to sync that are Seshboard's own (its settings, your canvases, memory), and how each syncs on this
 * device: Shared (the version every device on Shared has), Own (this device's version, kept in the sync under this
 * device, `ownVersions.ts`) or Off. The agents' own files have no such choice: they sync per profile.
 */

/** Seshboard's own settings, by item kind, in the order they show. Every one is listed, also with nothing in it yet. */
export const SESHBOARD_PARTS: Record<string, string> = {
  preferences: 'Preferences',
  themes: 'Themes',
  choices: 'App choices',
  project: 'Project defaults',
  action: 'Actions',
  schedule: 'Schedules',
  trigger: 'Triggers',
  pipeline: 'Pipelines',
  prompt: 'Saved prompts',
  persona: 'Personas',
  'action-order': 'Order of actions',
  later: 'Queue',
  'browser-profile': 'Browser profiles',
  bookmark: 'Bookmarks',
  favorite: 'Favourites',
};

export interface SyncLine {
  key: string;
  label: string;
  group: SyncGroup;
  /** Why Own fits this line better on most devices, when it holds things that belong to one computer. */
  suggest?: string;
}

/**
 * Lines that hold things tied to one computer. What only ever makes sense on one (a pause of notifications, the update
 * channel, companions on the rail, window sizes, the browser's logins) never syncs and needs no Own.
 */
const SUGGEST: Record<string, string> = {
  'seshboard:preferences': 'Holds notifications, sounds, the menu bar and what agents may do in the browser.',
  'seshboard:choices': 'Holds your code editor and the folder new clones go to.',
};

/** Every line with a choice of Shared, Own or Off, in the order What to sync shows them. */
export const SYNC_LINES: readonly SyncLine[] = [
  ...Object.entries(SESHBOARD_PARTS).map(([kind, label]): SyncLine => {
    const key = `seshboard:${kind}`;
    return { key, label, group: 'seshboard', ...(SUGGEST[key] ? { suggest: SUGGEST[key] } : {}) };
  }),
  { key: 'canvases', label: 'Your canvases', group: 'canvases' },
  { key: 'memory', label: 'Personal memory', group: 'memory' },
  { key: 'projectMemory', label: 'Project memory', group: 'projectMemory' },
];

const lineOf = (key: string) => SYNC_LINES.find((l) => l.key === key);

/** How a line syncs on this device. */
export function lineMode(what: SyncWhat, key: string): SyncLineMode {
  if (what.own[key]) return 'own';
  const line = lineOf(key);
  return line && what.groups[line.group] && what.parts[key] !== false ? 'shared' : 'off';
}

export const lineModes = (what: SyncWhat): Record<string, SyncLineMode> => Object.fromEntries(SYNC_LINES.map(({ key }) => [key, lineMode(what, key)]));

/**
 * What to sync with these lines changed. A line on Own also reads as off to everything that asks whether it is shared,
 * and to an older Seshboard that opens this device's settings after a downgrade: it never sends an own version as shared.
 */
export function withLineModes(what: SyncWhat, modes: Readonly<Record<string, SyncLineMode>>): SyncWhat {
  const next: SyncWhat = { groups: { ...what.groups }, profiles: { ...what.profiles }, parts: { ...what.parts }, own: { ...what.own } };
  for (const [key, mode] of Object.entries(modes)) {
    const line = lineOf(key);
    if (!line) continue;
    delete next.own[key];
    if (mode === 'shared' && !next.groups[line.group]) {
      // The whole group was off: only this line of it goes on.
      for (const other of SYNC_LINES) if (other.group === line.group) next.parts[other.key] = false;
      next.groups[line.group] = true;
    }
    next.parts[key] = mode === 'shared';
    if (mode === 'own') next.own[key] = true;
  }
  return next;
}
