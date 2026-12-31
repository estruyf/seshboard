/*
 * A companion's sources (#424, boards 11, 19, 20, 21): what it may read or use in its brief, events and duties. A
 * skill, an MCP server or claude.ai connector, or a built-in, each with a level (Read, Draft, Act), a switch and notes.
 * Seshboard never stores a source's credentials: it keeps a reference and your settings. `sourceTools` turns the sources
 * a run may use into the tools its hook lets through. Pure, shared by the engine and the windows.
 */

export const SOURCE_KINDS = ['skill', 'mcp', 'builtin'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SOURCE_LEVELS = ['read', 'draft', 'act'] as const;
export type SourceLevel = (typeof SOURCE_LEVELS)[number];
export const isSourceLevel = (value: unknown): value is SourceLevel => (SOURCE_LEVELS as readonly unknown[]).includes(value);

/** A source as stored: what it is (`ref`: the skill's or server's name, or a built-in's id) and your settings. */
export interface CompanionSource {
  id: string;
  kind: SourceKind;
  ref: string;
  on: boolean;
  level: SourceLevel;
  notes: string;
  /** MCP only: overrides on the grouped tools (false keeps one off). */
  tools?: Record<string, boolean>;
  /** GitHub only: the repositories its duties, events and brief may use. Left out: its projects'. */
  repos?: SourceRepos;
}

/** Whether a source is GitHub's built-in one, the only one with a Repositories setting. */
export const isGithub = (source: { kind: string; ref: string }): boolean => source.kind === 'builtin' && source.ref === 'github';

/** Where GitHub's source reaches: its projects' repositories, those and the ones you name, or reading all you can access. */
export const REPO_REACHES = ['projects', 'named', 'all'] as const;
export type RepoReach = (typeof REPO_REACHES)[number];

/**
 * GitHub's Repositories setting. `names` (`owner/name`, lowercased) count under `named` and `all`, and are kept under
 * `projects` for when you switch back. `all` only widens reading: changing something stays with its projects and `names`.
 */
export interface SourceRepos {
  reach: RepoReach;
  names: string[];
}

export const DEFAULT_REPOS: SourceRepos = { reach: 'projects', names: [] };
/** The most repositories you can name. */
export const MAX_SOURCE_REPOS = 50;

/** `owner/name` (lowercased) from what you type or paste: `o/n`, `github.com/o/n` or a link to anything in it. Null for anything else. */
export function repoName(text: string): string | null {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([a-z\d](?:[a-z\d-]*[a-z\d])?)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/i.exec(text.trim());
  if (!m || /^\.+$/.test(m[2]!)) return null;
  // `o/n/more` is a path, unless it is a link.
  if (/^[^/]+\/[^/]+\/./.test(text.trim()) && !/github\.com[/:]/i.test(text)) return null;
  return `${m[1]}/${m[2]}`.toLowerCase();
}

/** A stored or sent Repositories setting, read leniently: anything it doesn't know is Its projects, never more. */
export function readRepos(value: unknown): SourceRepos {
  const v = value as Partial<Record<keyof SourceRepos, unknown>> | null;
  if (!v || typeof v !== 'object') return { ...DEFAULT_REPOS, names: [] };
  const names = (Array.isArray(v.names) ? v.names : []).flatMap((n) => (typeof n === 'string' ? (repoName(n) ?? []) : []));
  return { reach: (REPO_REACHES as readonly unknown[]).includes(v.reach) ? (v.reach as RepoReach) : 'projects', names: [...new Set(names)].slice(0, MAX_SOURCE_REPOS) };
}

/** Each choice's label and what it means, in Settings. */
export const REPO_REACH_TEXT: Record<RepoReach, { label: string; line: string }> = {
  projects: { label: 'Its projects', line: 'Only the GitHub repositories of its projects.' },
  named: { label: 'Its projects and these', line: 'The repositories you add here too.' },
  all: { label: 'All I can access', line: 'It may read any repository you can. Changes stay in its projects and the repositories you add here.' },
};

/** The setting in short, on the source's row and a duty's chip: "Its projects", "Its projects + octo/app, octo/api", "Reads all". */
export function reposLine(repos: SourceRepos | undefined): string {
  if (repos?.reach === 'all') return 'Reads all';
  return repos?.reach === 'named' && repos.names.length ? `Its projects + ${repos.names.join(', ')}` : 'Its projects';
}

/** The setting with these repositories added: Its projects becomes Its projects and these, with only the new ones. */
export function withRepos(repos: SourceRepos | undefined, names: readonly string[]): SourceRepos {
  const reach = repos?.reach ?? 'projects';
  return readRepos({ reach: reach === 'projects' ? 'named' : reach, names: [...(reach === 'projects' ? [] : repos!.names), ...names] });
}

/** Words around a slash that are no repository: "and/or", "PRs/issues". */
const NOT_REPOS = /^(?:and\/or|either\/or|read\/write|yes\/no|on\/off|he\/she|his\/her|s\/he|n\/a|w\/o|am\/pm|ci\/cd|input\/output|prs?\/issues?|issues?\/prs?|pull\/issues?|bugs?\/features?|questions?\/issues?|issues?\/questions?|\d+\/\d+)$/i;

/** The GitHub repositories a duty's sentence names: links, and `owner/name` as a word of its own. */
export function sentenceRepos(sentence: string): string[] {
  const words = sentence.split(/[\s,;()“”"'`]+/).map((w) => w.replace(/[.:!?]+$/, ''));
  return [...new Set(words.flatMap((w) => (NOT_REPOS.test(w) ? [] : (repoName(w) ?? []))))];
}

export const BUILTIN_SOURCES = ['projects', 'github', 'worklog', 'sessions', 'web'] as const;
export type BuiltinSource = (typeof BUILTIN_SOURCES)[number];
export const isBuiltinSource = (value: unknown): value is BuiltinSource => (BUILTIN_SOURCES as readonly unknown[]).includes(value);

/** Each built-in's name and line. */
export const BUILTIN_TEXT: Record<BuiltinSource, { name: string; line: string }> = {
  projects: { name: 'Its projects', line: 'Files, git and sessions in the projects it reaches.' },
  github: { name: 'GitHub', line: 'Pull requests, issues and CI runs of its projects, through gh.' },
  worklog: { name: 'Worklog', line: 'What you did each day, from Seshboard’s Activity.' },
  sessions: { name: 'Seshboard sessions', line: 'Find and read sessions; start and message them at Act.' },
  web: { name: 'Web search', line: 'Search the web and read pages.' },
};

/** The most sources a companion has, and the longest notes. */
export const MAX_SOURCES = 40;
export const MAX_SOURCE_NOTES = 2_000;

/** A source's state, as its test found it. */
export type SourceState = 'ok' | 'key-missing' | 'signed-out' | 'failed' | 'off' | 'unknown';

export interface SourceStatus {
  state: SourceState;
  /** In a word or two: "Works", "Key missing", "Signed out". */
  word: string;
  /** More: "connected as Elio Struyf", "key found", or why it failed. */
  detail: string | null;
  checkedAt: number | null;
}

/** Whether a source needs you: a key to set up, a connector to sign in to, or a test that failed. */
export const needsAttention = (status: Pick<SourceStatus, 'state'>): boolean => status.state === 'key-missing' || status.state === 'signed-out' || status.state === 'failed';

/** A tool of an MCP server, with its group from its annotations. */
export interface SourceTool {
  name: string;
  description: string | null;
  group: SourceLevel;
}

/**
 * The group an MCP tool falls in, from its MCP annotations: read-only is Read; one that says it isn't destructive (or
 * whose name says it drafts) is Draft; everything else, a tool without hints too, is Act.
 */
export function toolGroup(tool: { name: string; readOnly?: boolean; destructive?: boolean }): SourceLevel {
  if (tool.readOnly === true) return 'read';
  if (tool.destructive === false) return 'draft';
  if (/draft/i.test(tool.name) && tool.destructive !== true) return 'draft';
  return 'act';
}

/** The groups a level turns on: Read only Read, Draft Read and Draft, Act all three. */
export function levelGroups(level: SourceLevel): SourceLevel[] {
  return level === 'read' ? ['read'] : level === 'draft' ? ['read', 'draft'] : ['read', 'draft', 'act'];
}

/** The lower of two levels: what a run gets of a source when its outcome asks for less. */
export const minLevel = (a: SourceLevel, b: SourceLevel): SourceLevel => SOURCE_LEVELS[Math.min(SOURCE_LEVELS.indexOf(a), SOURCE_LEVELS.indexOf(b))]!;

/** An MCP server's tools that are on at `level`: in its groups, and not kept off. */
export function toolsOn(tools: readonly SourceTool[], level: SourceLevel, overrides: Readonly<Record<string, boolean>> = {}): SourceTool[] {
  const groups = levelGroups(level);
  return tools.filter((t) => groups.includes(t.group) && overrides[t.name] !== false);
}

/** How Claude Code names a server's tool: `mcp__<server>__<tool>`, the server's name with anything else as `_`. */
export const mcpToolName = (server: string, tool: string): string => `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__${tool}`;

/** The companion's own tools every run has: its notes, notifying you, asking you, and reporting what it did. */
export const BASE_TOOLS = ['list_projects', 'read_notes', 'write_notes', 'find_notes', 'notify_me', 'ask_user', 'set_thread_summary', 'close_question', 'report_action', 'brief_card', 'draft_card', 'duty_result'] as const;

/** Each built-in's tools by level: Seshboard's by their plain names, and agent tools (`WebSearch`, `Bash(gh:read)`). */
const BUILTIN_TOOLS: Record<BuiltinSource, Record<SourceLevel, readonly string[]>> = {
  projects: { read: ['project_state', 'list_sessions'], draft: ['project_state', 'list_sessions'], act: ['project_state', 'list_sessions', 'start_session', 'message_session', 'wait_for_session'] },
  github: { read: ['Bash(gh:read)', 'project_state'], draft: ['Bash(gh:read)', 'project_state'], act: ['Bash(gh)', 'project_state'] },
  worklog: { read: ['read_worklog'], draft: ['read_worklog'], act: ['read_worklog'] },
  sessions: { read: ['find_sessions', 'read_session', 'list_sessions'], draft: ['find_sessions', 'read_session', 'list_sessions'], act: ['find_sessions', 'read_session', 'list_sessions', 'start_session', 'message_session', 'wait_for_session'] },
  web: { read: ['WebSearch', 'WebFetch'], draft: ['WebSearch', 'WebFetch'], act: ['WebSearch', 'WebFetch'] },
};

/**
 * The tools a run may use (#424, Enforcement): the companion's base tools, then for each source that is on, its tools at
 * the lower of its own level and the run's `level` (a duty's outcome: Tell me reads, Draft for me drafts, Do it acts),
 * without the ones you kept off. An MCP server gives its grouped tools (`mcp__<server>__<tool>`); a skill the Skill tool
 * and the shell it runs its commands in (a skill's level is told to the run, as a command can't be read for its level);
 * a built-in its own. `serverTools` is what each MCP source's test listed; a server not tested yet gives nothing.
 */
export function sourceTools(sources: readonly CompanionSource[], level: SourceLevel, serverTools: (source: CompanionSource) => readonly SourceTool[] = () => []): string[] {
  const out = new Set<string>(BASE_TOOLS);
  for (const source of sources) {
    if (!source.on) continue;
    const at = minLevel(source.level, level);
    if (source.kind === 'mcp') for (const tool of toolsOn(serverTools(source), at, source.tools)) out.add(mcpToolName(source.ref, tool.name));
    else if (source.kind === 'skill') ['Skill', 'Bash'].forEach((t) => out.add(t));
    else if (isBuiltinSource(source.ref)) BUILTIN_TOOLS[source.ref][at].forEach((t) => out.add(t));
  }
  return [...out];
}

/** The run level an outcome asks for: Tell me reads, Draft for me drafts, Do it acts. */
export const outcomeLevel = (outcome: 'tell' | 'draft' | 'act'): SourceLevel => (outcome === 'tell' ? 'read' : outcome);

/** A source's name as Settings writes it, in mono: `/productive-api`, `@gmail`, `GitHub`. */
export function sourceName(source: Pick<CompanionSource, 'kind' | 'ref'>): string {
  if (source.kind === 'skill') return `/${source.ref}`;
  if (source.kind === 'mcp') return `@${source.ref.replace(/^claude\.ai\s+/i, '').trim().toLowerCase().replace(/\s+/g, '-')}`;
  return isBuiltinSource(source.ref) ? BUILTIN_TEXT[source.ref].name : source.ref;
}

/** The kind in words: "Skill", "MCP server", "Connector", "Built in". */
export function sourceKindWord(source: Pick<CompanionSource, 'kind' | 'ref'>): string {
  if (source.kind === 'skill') return 'Skill';
  if (source.kind === 'mcp') return /^claude\.ai\s/i.test(source.ref) ? 'Connector' : 'MCP server';
  return 'Built in';
}

/** Whether a source sends to other people (mail, chat): anything it sends is always a draft. */
export const isSender = (source: Pick<CompanionSource, 'kind' | 'ref'>): boolean => source.kind === 'mcp' && /gmail|outlook|mail|slack|teams|discord|whatsapp|telegram/i.test(source.ref);

/** "7 sources · 2 need attention". */
export function sourcesLine(count: number, attention: number): string {
  const sources = count === 1 ? '1 source' : `${count} sources`;
  return attention ? `${sources} · ${attention} ${attention === 1 ? 'needs' : 'need'} attention` : sources;
}

/** The suggestions as you type: `/` lists skills, `@` MCP servers and connectors, matched on the rest of the word. */
export function matchSources<O extends { kind: SourceKind; ref: string; name: string }>(options: readonly O[], typed: string): O[] {
  const prefix = typed.trimStart()[0];
  const kind: SourceKind | null = prefix === '/' ? 'skill' : prefix === '@' ? 'mcp' : null;
  if (!kind) return [];
  const query = typed.trim().slice(1).toLowerCase();
  return options.filter((o) => o.kind === kind && (o.name.slice(1).toLowerCase().includes(query) || o.ref.toLowerCase().includes(query)));
}

/** A name it can't find: the closest one of that kind ("Did you mean /productive-api?"), or null. */
export function closestSource<O extends { kind: SourceKind; name: string }>(options: readonly O[], typed: string): O | null {
  const kind: SourceKind = typed.startsWith('/') ? 'skill' : 'mcp';
  const word = typed.slice(1).toLowerCase();
  let best: O | null = null;
  let score = Infinity;
  for (const o of options.filter((x) => x.kind === kind)) {
    const name = o.name.slice(1).toLowerCase();
    const d = name.startsWith(word) ? name.length - word.length - 100 : editDistance(word, name);
    if (d < score) [best, score] = [o, d];
  }
  return best && (score < 0 || score <= Math.max(2, Math.floor(word.length / 3))) ? best : null;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = temp;
    }
  }
  return row[b.length]!;
}

/** What Settings and the dialog show of a source: the stored one, and what its test and its files say. */
export interface SourceView extends CompanionSource {
  name: string;
  kindWord: string;
  description: string | null;
  status: SourceStatus;
  /** An MCP server's tools with their groups, as its test listed them. */
  serverTools: SourceTool[];
  /** A skill's skills it depends on, by name. */
  comesWith: string[];
  /** A skill's key: where it expects it, whether it can go to the Keychain, and its README. Null without one. */
  key: { path: string | null; keychain: string | null; readme: string | null } | null;
  sender: boolean;
  /** The duties that use it, by id and name. */
  usedBy: Array<{ id: string; name: string }>;
}

/** Something that can become a source, as the dialog lists it. */
export interface SourceOption {
  kind: SourceKind;
  ref: string;
  name: string;
  description: string | null;
  status: SourceStatus;
  serverTools: SourceTool[];
  comesWith: string[];
  key: { path: string | null; keychain: string | null; readme: string | null } | null;
  sender: boolean;
}
