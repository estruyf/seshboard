import { plainFileName, type SyncItem } from './itemFormat.ts';
import { sharedId, type DeviceProfile } from './profileMap.ts';
import { SYNC_LINES } from './syncLines.ts';

/*
 * The README.md at the top of a Git sync repository (docs/device-sync.md, The README): what the repository is, what is
 * in it and how to stop or undo. Seshboard writes it; it is never an item (the store reads only `items/`, `devices/`
 * and `history/`), so it is never applied anywhere and never shows as new settings.
 *
 * Every computer writes it from the same state (the sync's items and device names), so it must come out byte for byte
 * the same everywhere: no times, no "this computer", nothing from the local files, everything sorted by code units
 * (never `localeCompare`, which depends on the computer's language). Otherwise two computers would rewrite it in turn.
 */

/** The marker on the first line of a README Seshboard wrote. A README without it is the person's own and stays. */
export const README_MARKER = 'seshboard:sync-readme';
/**
 * The version of the text below. Raise it whenever the text changes: a computer never rewrites a README of a newer
 * version, so an older Seshboard and a newer one don't take turns rewriting it.
 */
export const README_VERSION = 2;
export const README_FILE = 'README.md';

const SITE = 'https://seshboard.app/';

/** The marker line's version, or null for a README Seshboard didn't write (the person's own). */
export function readmeVersion(text: string): number | null {
  const first = text.split('\n', 1)[0]?.trim() ?? '';
  const match = new RegExp(`^<!--\\s*${README_MARKER}(?:\\s+v(\\d+))?\\s*-->$`).exec(first);
  if (!match) return null;
  return match[1] ? Number(match[1]) : 0;
}

/** What to do with the README that is there (null: none): write this text, or leave it. */
export function readmeUpdate(current: string | null, wanted: string): { text: string; added: boolean } | null {
  if (current === null) return { text: wanted, added: true };
  const version = readmeVersion(current);
  // The person's own README, or one a newer Seshboard wrote.
  if (version === null || version > README_VERSION) return null;
  return current === wanted ? null : { text: wanted, added: false };
}

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** Text as inline code inside a table cell: no backticks (they'd end it), `|` escaped (it would end the cell), one line. */
const code = (text: string) => `\`${text.replace(/[`\r\n]/g, ' ').replace(/\|/g, '\\|')}\``;
/** Plain text in a list or table: one line, `|` escaped, no Markdown or HTML of its own. */
const plain = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/([\\`*_[\]<>|#])/g, '\\$1');

/** Where an item's file is in the repository: its own name for one item, a pattern for several. */
function repoPath(ids: string[], prefix: string): string {
  if (ids.length === 1) return code(`items/${plainFileName(ids[0]!)}.json`);
  const slug = plainFileName(prefix).replace(/-[0-9a-f]{10}$/, '');
  return code(`items/${slug}-*.json`);
}

/** One line of the overview: a kind of item, its names, and where it goes. */
interface Row {
  what: string;
  /** The ids, for the repository's file names. */
  ids: string[];
  /** The common start of the ids, for a file name pattern. */
  prefix: string;
  /** The names of the items, when they say something (skills, agents); empty for a single file. */
  names: string[];
  /** Where it is applied, inside the section's place. */
  where: string;
}

interface Section {
  title: string;
  /** Where the section's items go on each computer. */
  place: string;
  rows: Row[];
}

interface PartDef {
  key: string;
  what: string;
  where: string;
  /** The folder a part's items are in, inside the profile; none for a single file. */
  dir?: string;
  /** Matches the item's path inside the profile; answers the item's name, '' for a single file, null for no match. */
  match(path: string): string | null;
}

const file = (key: string, name: string, where = code(name)): PartDef => ({ key, what: name, where, match: (path) => (path === name ? '' : null) });
const tree = (key: string, what: string, dir: string, where = code(`${dir}/`)): PartDef => ({ key, what, where, dir, match: (path) => (path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : null) });

/** The parts of each tool's profile, in the order they show. */
const TOOL_PARTS: Record<'claude' | 'codex' | 'copilot', { name: string; folder: string; parts: PartDef[] }> = {
  claude: {
    name: 'Claude Code',
    folder: `the config folder of the Claude Code profile that syncs under this name (${code('~/.claude')} for the default profile)`,
    parts: [
      file('settings', 'settings.json'),
      file('claude-md', 'CLAUDE.md'),
      tree('rules', 'Rules', 'rules'),
      tree('skills', 'Skills', 'skills', code('skills/<name>/')),
      tree('agents', 'Agents', 'agents'),
      tree('commands', 'Commands', 'commands'),
      { key: 'marketplaces', what: 'Plugin marketplaces', where: `${code('extraKnownMarketplaces')} in ${code('settings.json')}, which Claude Code installs from`, match: (path) => (path === 'plugins/marketplaces' ? '' : null) },
    ],
  },
  codex: {
    name: 'Codex',
    folder: `the folder of the Codex profile that syncs under this name (${code('~/.codex')} for the default profile)`,
    parts: [file('config', 'config.toml'), file('agents-md', 'AGENTS.md'), tree('rules', 'Rules', 'rules'), file('hooks', 'hooks.json'), tree('agents', 'Agents', 'agents'), tree('skills', 'Skills', 'skills', code('skills/<name>/')), tree('memories', 'Memories', 'memories')],
  },
  copilot: {
    name: 'GitHub Copilot CLI',
    folder: `the folder of the Copilot profile that syncs under this name (${code('~/.copilot')} for the default profile)`,
    parts: [
      file('settings', 'settings.json'),
      file('mcp', 'mcp-config.json', `${code('mcp-config.json')}, without tokens`),
      file('instructions-md', 'copilot-instructions.md'),
      tree('instructions', 'Instructions', 'instructions'),
      tree('agents', 'Agents', 'agents'),
      tree('skills', 'Skills', 'skills', code('skills/<name>/')),
      tree('hooks', 'Hooks', 'hooks'),
    ],
  },
};

/** Seshboard's own settings, by the second part of the id, in the order they show. */
const SESHBOARD_PARTS: Array<[kind: string, what: string, where: string]> = [
  ['preferences', 'Preferences', 'Settings'],
  ['themes', 'Themes', 'Settings › Themes'],
  ['choices', 'App choices', 'Settings'],
  ['project', 'Project defaults', 'each project’s settings, on the computers that have the project'],
  ['action', 'Actions', 'the project actions, and the actions for every project'],
  ['action-order', 'Order of actions', 'the order of each project’s actions'],
  ['prompt', 'Saved prompts', 'the saved prompts'],
  ['schedule', 'Schedules', 'Automation › Schedules'],
  ['trigger', 'Triggers', 'Automation › Triggers'],
  ['pipeline', 'Pipelines', 'Automation › Pipelines'],
  ['later', 'Queue', 'the sessions waiting to start later'],
  ['browser-profile', 'Browser profiles', 'the browser’s profiles (never their logins or data)'],
  ['bookmark', 'Bookmarks', 'the browser’s bookmarks'],
  ['favorite', 'Favourites', 'the browser’s favourites'],
];

/** The overview's sections, from the items that are there (tombstones left out). Pure and sorted. */
function sections(ids: string[]): Section[] {
  const out: Section[] = [];
  const sorted = [...ids].sort(byCode);
  const group = (keyOf: (id: string) => string | null) => {
    const groups = new Map<string, string[]>();
    for (const id of sorted) {
      const key = keyOf(id);
      if (key === null) continue;
      groups.set(key, [...(groups.get(key) ?? []), id]);
    }
    return [...groups.entries()].sort(([a], [b]) => byCode(a, b));
  };

  // Each tool, one section per profile ("Sync as" name).
  for (const tool of ['claude', 'codex', 'copilot'] as const) {
    const def = TOOL_PARTS[tool];
    for (const [profile, profileIds] of group((id) => (id.startsWith(`${tool}/`) ? (id.split('/')[1] ?? '') : null))) {
      const rows: Row[] = [];
      const prefix = `${tool}/${profile}/`;
      const used = new Set<string>();
      for (const part of def.parts) {
        const matched = profileIds.flatMap((id) => {
          const name = part.match(id.slice(prefix.length));
          return name === null ? [] : [{ id, name }];
        });
        if (!matched.length) continue;
        matched.forEach((m) => used.add(m.id));
        const single = matched.length === 1 && matched[0]!.name === '';
        rows.push({ what: part.what, ids: matched.map((m) => m.id), prefix: part.dir ? `${prefix}${part.dir}/` : prefix, names: single ? [] : matched.map((m) => m.name), where: part.where });
      }
      const rest = profileIds.filter((id) => !used.has(id));
      if (rest.length) rows.push({ what: 'Other files', ids: rest, prefix, names: rest.map((id) => id.slice(prefix.length)), where: 'the same path in the folder' });
      out.push({ title: `${def.name}, profile ${code(decode(profile))}`, place: def.folder, rows });
    }
  }

  const personal = sorted.filter((id) => id.startsWith('memory/personal/'));
  if (personal.length) {
    out.push({
      title: 'Personal memory',
      place: 'your personal memory folder (Settings › Memory), which every profile and agent reads',
      rows: [{ what: 'Memories', ids: personal, prefix: 'memory/personal/', names: personal.map((id) => id.slice('memory/personal/'.length)), where: 'one file each, and each computer writes its own `MEMORY.md` index' }],
    });
  }

  const projects = group((id) => (id.startsWith('project-memory/') ? (id.split('/')[1] ?? '') : null));
  if (projects.length) {
    out.push({
      title: 'Project memory',
      place: 'the memory folder of each project, on the computers that have the project (found by its Git remote)',
      rows: projects.map(([project, projectIds]) => {
        const prefix = `project-memory/${project}/`;
        return { what: code(decode(project)), ids: projectIds, prefix, names: projectIds.map((id) => id.slice(prefix.length)), where: 'the project’s memory folder' };
      }),
    });
  }

  const seshboard = group((id) => (id.startsWith('seshboard/') ? (id.split('/')[1] ?? '') : null));
  if (seshboard.length) {
    const known = new Map(SESHBOARD_PARTS.map(([kind, what, where], index) => [kind, { what, where, index }]));
    const rows = seshboard
      .sort(([a], [b]) => (known.get(a)?.index ?? Infinity) - (known.get(b)?.index ?? Infinity) || byCode(a, b))
      .map(([kind, kindIds]): Row => {
        const def = known.get(kind);
        const single = kindIds.length === 1 && kindIds[0] === `seshboard/${kind}`;
        const what = def?.what ?? code(kind);
        return { what: single ? what : `${what} (${kindIds.length})`, ids: kindIds, prefix: `seshboard/${kind}/`, names: [], where: def?.where ?? 'Seshboard' };
      });
    out.push({ title: 'Seshboard', place: 'Seshboard’s own settings on each computer', rows });
  }

  const personas = sorted.filter((id) => id.startsWith('persona/'));
  if (personas.length) {
    out.push({ title: 'Personas', place: 'your personas (Settings › Companions › Personas). Which companion uses one stays on each computer', rows: [{ what: `Personas (${personas.length})`, ids: personas, prefix: 'persona/', names: [], where: 'Settings › Companions › Personas' }] });
  }

  const canvases = sorted.filter((id) => id.startsWith('canvas/'));
  if (canvases.length) {
    out.push({
      title: 'Your canvases',
      place: 'your canvases folder (Settings › Canvases). Trust, On and each canvas’s data stay on each computer',
      rows: [{ what: 'Canvases', ids: canvases, prefix: 'canvas/', names: canvases.map((id) => id.slice('canvas/'.length)), where: code('<name>/') }],
    });
  }
  return out;
}

const TOOL_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', copilot: 'GitHub Copilot CLI', antigravity: 'Antigravity', vibe: 'Mistral Vibe' };

/** One computer of the sync, as the README lists it: its name, and its profiles (null: an older Seshboard didn't say). */
export interface ReadmeComputer {
  name: string;
  profiles: readonly DeviceProfile[] | null;
  /** How Seshboard's lines sync there, by line key; null: an older Seshboard didn't say. */
  lines: Readonly<Record<string, string>> | null;
}

/** How each of Seshboard's lines syncs on each computer, as a table; none while every computer shares them all. */
function linesTable(computers: readonly ReadmeComputer[]): string[] {
  const known = computers.filter((c) => c.lines !== null).sort((a, b) => byCode(a.name, b.name) || byCode(JSON.stringify(a.lines), JSON.stringify(b.lines)));
  const word: Record<string, string> = { shared: 'Shared', own: 'Own', off: 'Off' };
  if (!known.some((c) => SYNC_LINES.some(({ key }) => (c.lines![key] ?? 'shared') !== 'shared'))) return [];
  const rows = SYNC_LINES.map(({ key, label }) => `| ${label} | ${known.map((c) => word[c.lines![key] ?? ''] ?? ' ').join(' | ')} |`);
  return ['### Shared or own', '', 'Seshboard’s own settings on each computer. Shared: the version in `items/`. Own: that computer’s version, kept under its folder in `scopes/`. Off: it stays on that computer.', '', `| Settings | ${known.map((c) => plain(c.name) || ' ').join(' | ')} |`, `| --- |${' --- |'.repeat(known.length)}`, ...rows, ''];
}

/** Which profile of each computer stands for which shared profile, as a table. Never the accounts. */
function profileTable(computers: readonly ReadmeComputer[]): string[] {
  const known = computers.filter((c) => c.profiles !== null).sort((a, b) => byCode(a.name, b.name) || byCode(JSON.stringify(a.profiles), JSON.stringify(b.profiles)));
  const shared = new Map<string, { tool: string; id: string; names: string[] }>();
  for (const { profiles } of known) {
    for (const p of profiles ?? []) {
      if (!p.shared) continue;
      const key = `${p.tool}/${sharedId(p.shared)}`;
      const entry = shared.get(key) ?? { tool: p.tool, id: sharedId(p.shared), names: [] };
      entry.names.push(p.shared);
      shared.set(key, entry);
    }
  }
  if (!shared.size) return [];
  const cell = (text: string) => plain(text) || ' ';
  const rows = [...shared.entries()].sort(([a], [b]) => byCode(a, b)).map(([, s]) => {
    const places = known.map((c) => (c.profiles ?? []).filter((p) => p.tool === s.tool && p.shared && sharedId(p.shared) === s.id).map((p) => `${cell(p.localName)} in ${code(p.folder)}`).join(', ') || 'Not synced');
    return `| ${cell([...s.names].sort(byCode)[0]!)} (${cell(TOOL_NAMES[s.tool] ?? s.tool)}) | ${places.join(' | ')} |`;
  });
  return ['### Profiles', '', 'Which profile of each computer stands for which shared profile. Each computer sets its own in Settings › Sync.', '', `| Shared profile | ${known.map((c) => cell(c.name)).join(' | ')} |`, `| --- |${' --- |'.repeat(known.length)}`, ...rows, ''];
}

/** A list of names for a table cell: all of them, sorted, in code. */
const nameList = (names: string[]) => [...names].sort(byCode).map(code).join(', ');

/**
 * The README for a sync, from its items and its computers (their names and which profile is which). The same input
 * gives the same text on every computer. An encrypted sync lists nothing by name: its item names and device names are sealed in the files.
 */
export function syncReadme(input: { items: Iterable<Pick<SyncItem, 'id' | 'deleted'>>; computers: readonly ReadmeComputer[]; encrypted: boolean }): string {
  const lines: string[] = [];
  const push = (...more: string[]) => lines.push(...more);
  push(
    `<!-- ${README_MARKER} v${README_VERSION} -->`,
    '',
    '# Seshboard sync',
    '',
    `This repository is managed by [Seshboard](${SITE})’s device sync. It keeps your AI tools’ settings, skills and memory, and Seshboard’s own settings, the same on every computer that syncs to it. Seshboard writes and commits every file here, this README too.`,
    '',
    '> [!WARNING]',
    '> Don’t edit, move or delete files here by hand unless you know what you’re doing. Every file in `items/` is applied on each computer on its next sync. Change your settings on a computer instead: the change reaches the others on their next sync.',
    '',
    '## How it works',
    '',
    '- Each computer keeps its own clone of this repository (in `~/.seshboard/sync`) and commits as `Seshboard (<computer>)`.',
    '- `items/` holds one file per item: a settings file, a skill, an agent, a memory. Different items never clash. When two computers change the same item, the newer change wins everywhere and the other version goes to `history/`. JSON settings files merge key by key.',
    '- `history/` keeps the 20 newest earlier versions of each item.',
    '- A deleted item stays in `items/` as a delete marker (`"deleted": true`), so the other computers take it off too. A file that is missing is never read as a delete.',
    '- `scopes/` holds what a computer keeps as its own (Own in What to sync), one folder per computer. No other computer applies it, unless you copy it there.',
    '- `devices/` has one file per computer, and `seshboard-sync.json` says how this repository is laid out.',
    '- Logins, transcripts and tokens never sync. A token in a settings file is replaced by a placeholder, and each computer keeps its own.',
    '',
    '## What’s synced',
    '',
  );

  if (input.encrypted) {
    push('This sync is encrypted with your passphrase: the names and contents of the items are sealed, so this overview doesn’t list them. Open Settings › Sync in Seshboard to see what syncs.', '');
  } else {
    const live = [...input.items].filter((item) => !item.deleted).map((item) => item.id);
    const list = sections(live);
    if (!list.length) push('Nothing yet.', '');
    for (const section of list) {
      push(`### ${section.title}`, '', `Applied to ${section.place}.`, '', '| What | In this repository | On each computer |', '| --- | --- | --- |');
      for (const row of section.rows) {
        const what = row.names.length ? `${row.what} (${row.names.length}): ${nameList(row.names)}` : row.what;
        push(`| ${what} | ${repoPath(row.ids, row.prefix)} | ${row.where} |`);
      }
      push('');
    }
  }

  push('## Computers', '');
  if (input.encrypted) push('The names of the computers are encrypted too. Settings › Sync in Seshboard lists them.', '');
  else {
    const names = [...new Set(input.computers.map((c) => c.name.trim()).filter(Boolean))].sort(byCode);
    if (!names.length) push('None yet.', '');
    else push(...names.map((name) => `- ${plain(name)}`), '', ...profileTable(input.computers), ...linesTable(input.computers));
  }

  push(
    '## Stop syncing',
    '',
    '- **One computer:** in Seshboard, open Settings › Sync and click **Turn off sync…**. Its files stay as they are, and this repository and the other computers keep everything.',
    '- **A computer you no longer have:** in Settings › Sync, open its menu in the list of devices and choose **Remove from the device list…**.',
    '- **Every computer:** turn off sync on each of them. Then you can archive or delete this repository.',
    '',
    '## Restore an item',
    '',
    '- When two computers changed the same item, Settings › Sync › Activity has **Restore mine** for the version this computer lost.',
    '- Every change is a commit here. To bring back an earlier version of an item, find the commit that changed its file (`git log -- items/<file>`), run `git revert <commit>` and push. Each computer applies the version it brings back on its next sync. A revert of a delete brings the item back.',
    '',
  );
  return lines.join('\n');
}
