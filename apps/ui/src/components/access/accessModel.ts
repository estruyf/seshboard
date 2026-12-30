import { ANY_FOLDER, ANY_SITE, browserToolOf, ELICITATION_TOOL, mcpLabel, siteLabel, type AccessFolder, type AccessRule, type AccessSite, type PermissionMode, type PermissionRequest } from '@seshboard/protocol/client';
import type { AgentRun } from '../transcript/agentRuns.ts';
import type { CommandRun } from '../transcript/commandRuns.ts';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { stepLabel, toolSummary } from '../transcript/toolSummary.ts';
import { isInterrupt } from '../transcript/turns.ts';

/** What kind of thing the agent uses, for the row's icon. */
export type UsingKind = 'command' | 'file' | 'web' | 'tool' | 'agent';

export interface UsingRow {
  key: string;
  kind: UsingKind;
  /** What it does, as the conversation words it ("Reading src/a.ts"). */
  label: string;
  /** What it touches in full, when the label leaves it out: the command line, or the MCP server and its tool. */
  detail: string | null;
  /** `waiting`: it asked you first and hasn't run. `background`: it goes on while the agent does something else. */
  state: 'running' | 'waiting' | 'background';
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Grep', 'Glob', 'LS']);

function kindOf(name: string): UsingKind {
  if (name === 'Bash' || name === 'PowerShell' || name === 'Monitor') return 'command';
  if (FILE_TOOLS.has(name)) return 'file';
  if (name === 'WebFetch' || name === 'WebSearch' || browserToolOf(name)) return 'web';
  if (name === 'Task' || name === 'Agent') return 'agent';
  return 'tool';
}

type Call = Extract<DisplayItem, { kind: 'tool' }>;

/**
 * The calls that still run. One without a result that was cut short never gets one, so a call counts only while
 * nothing says it is over: Claude (or the same subagent) went on with another response, its subagent ended, or you
 * stopped the turn. A plan only waits for you (Codex's never gets a result), so its card is its row.
 */
function openCalls(items: readonly DisplayItem[], agents: readonly AgentRun[]): Call[] {
  const latest = new Map<string | null, string>();
  for (const item of items) if ('usage' in item && item.usage) latest.set(item.usage.agent, item.usage.id);
  const ended = new Set(agents.filter((run) => !run.running).map((run) => run.item.id));
  return items
    .slice(items.findLastIndex(isInterrupt) + 1)
    .filter((item): item is Call => item.kind === 'tool' && item.result === null && item.name !== 'ExitPlanMode' && (!item.usage || (latest.get(item.usage.agent) === item.usage.id && !ended.has(item.usage.agent ?? ''))));
}

function callRow({ key, name, input }: { key: string; name: string; input: unknown }, state: UsingRow['state'], cwd: string | null): UsingRow {
  const kind = kindOf(name);
  const { command } = (input ?? {}) as { command?: unknown };
  return {
    key,
    kind,
    label: stepLabel({ kind: 'tool', name, input }, cwd).present,
    detail: kind === 'command' ? (typeof command === 'string' ? command : null) : (mcpLabel(name) ?? (kind === 'web' ? toolSummary(name, input, cwd).detail || null : null)),
    state,
  };
}

/**
 * What the agent uses at this moment: its calls without a result yet (its subagents' too), what waits for your answer,
 * then the agents and commands it left running in the background. In a session that isn't working no call runs.
 */
export function usingNow(
  items: readonly DisplayItem[],
  { working, permissions, agents, commands, cwd }: { working: boolean; /** The cards that wait for your answer. */ permissions: readonly PermissionRequest[]; agents: readonly AgentRun[]; commands: readonly CommandRun[]; cwd: string | null },
): UsingRow[] {
  const calls = working ? openCalls(items, agents) : [];
  // A card names its call, except those of Seshboard's own tools: those are the newest open call of the same tool.
  const waiting = new Set(calls.filter((call) => permissions.some((card) => card.toolUseId === call.id)).map((call) => call.key));
  const unmatched: UsingRow[] = [];
  for (const card of permissions) {
    if (calls.some((c) => c.id === card.toolUseId)) continue;
    const call = calls.findLast((c) => c.name === card.toolName && !waiting.has(c.key));
    if (call) waiting.add(call.key);
    else if (card.toolName === ELICITATION_TOOL) unmatched.push({ key: `card:${card.requestId}`, kind: 'tool', label: card.title ?? 'An MCP server asks you something', detail: null, state: 'waiting' });
    else unmatched.push(callRow({ key: `card:${card.requestId}`, name: card.toolName, input: card.input }, 'waiting', cwd));
  }
  return [
    ...calls.map((call) => callRow(call, waiting.has(call.key) ? 'waiting' : 'running', cwd)),
    ...unmatched,
    ...agents.filter((run) => run.background && run.running).map((run): UsingRow => ({ key: `agent:${run.item.id}`, kind: 'agent', label: run.what, detail: null, state: 'background' })),
    ...commands.filter((run) => run.state === 'running').map((run): UsingRow => ({ key: `task:${run.taskId}`, kind: 'command', label: run.what, detail: run.command === run.what ? null : run.command, state: 'background' })),
  ];
}

export const siteText = (site: string): string => (site === ANY_SITE ? 'Any web site' : siteLabel(site));

/** One row per site: a site allowed for scripts says so, and both go when you take it back. */
export interface SiteRow {
  site: string;
  from: AccessSite['from'];
  entries: AccessSite[];
}

export function siteRows(sites: readonly AccessSite[]): SiteRow[] {
  const rows = new Map<string, SiteRow>();
  for (const entry of sites) {
    const key = `${entry.from}\0${entry.site}`;
    const row = rows.get(key) ?? { site: entry.site, from: entry.from, entries: [] };
    row.entries.push(entry);
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function siteDetail({ from, entries }: SiteRow): string {
  const has = (kind: AccessSite['kind']) => entries.some((entry) => entry.kind === kind);
  return `${has('scripts') ? (has('site') ? 'Scripts too · ' : 'Scripts only · ') : ''}${from === 'session' ? 'This session only' : 'Always in this project'}`;
}

export const folderText = (folder: AccessFolder): string => (folder.path === ANY_FOLDER ? 'Any folder' : visible(folder.path));

const FROM: Record<Exclude<AccessFolder['from'] | AccessRule['from'], 'added'>, string> = {
  session: 'This session only',
  user: 'Your settings',
  project: "The project's settings",
  local: 'Your settings for this project',
  managed: 'Your organisation',
  seshboard: 'Seshboard, for its own tools',
  claude: 'Claude Code',
};
const CAN: Record<AccessFolder['can'], string> = { folder: 'Like its own folder', read: 'Reads without asking', edit: 'Edits without asking', asks: 'A rule makes it ask first', blocked: 'A rule blocks it' };
export const folderDetail = (folder: AccessFolder): string => `${CAN[folder.can]} · ${folder.from === 'added' ? (folder.added === 'project' ? 'Added here for this project' : 'Added here for this session') : FROM[folder.from]}`;

/** Characters that don't show, that turn the text around, or that look like a space, as their code: a rule or a folder can't look like another one. */
export const visible = (text: string): string => text.replace(/(?! )[\p{Cc}\p{Cf}\p{Z}\u034f\u115f\u1160\u2800\u3164\uffa0]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

/** The folder or file of a rule: `//` is the disk's root, and `/**` at the end is everything in it. */
const rulePath = (content: string): string => (/^\*{1,2}$/.test(content) ? 'any file in its folder' : content.replace(/^\/\//, '/').replace(/(?!^)(?:\/\*{1,2})+\/?$/, ''));

const FILE_TOOL_ALONE = new Map([['Write', 'Writing whole files'], ['NotebookEdit', 'Changing notebooks'], ['Grep', 'Searching in files'], ['Glob', 'Finding files by name'], ['LS', 'Listing folders']]);

/** Whose rules on a path with a single slash start at the session's folder. The others start where their settings file is. */
const FROM_ITS_FOLDER: ReadonlySet<AccessRule['from']> = new Set(['project', 'local', 'session']);

/** A rule in words, and what kind of thing it is about. One Seshboard doesn't know shows as it is written. */
export function ruleText(rule: string, from: AccessRule['from']): { kind: UsingKind; text: string } {
  const match = /^([^()]+)\(([\s\S]*)\)$/.exec(rule.trim());
  const tool = match ? match[1]! : rule.trim();
  const content = visible(match?.[2]?.trim() ?? '');
  const kind = kindOf(tool);
  const said = (text: string) => ({ kind, text });
  if (tool === 'Bash' || tool === 'PowerShell') {
    if (!content || content === '*') return said('Any command');
    const start = /^([^*]+?)(?::\*|\s\*)$/.exec(content)?.[1];
    return said(start ? `Commands that start with ${start}` : `${content.includes('*') ? 'Commands like' : 'The command'} ${content}`);
  }
  // Claude Code never matches a file against another file tool's rule, such as Write(path): that one shows as written.
  const single = /^\/(?!\/)/.test(content);
  if ((tool === 'Read' || tool === 'Edit') && (!single || FROM_ITS_FOLDER.has(from))) {
    return said(`${tool === 'Read' ? 'Reading' : 'Changing'} ${content && content !== '//**' ? rulePath(single ? content.slice(1) : content) : 'any file'}`);
  }
  // Alone, one of the other file tools is only that tool: with Write blocked, Edit still changes files.
  const alone = content ? undefined : FILE_TOOL_ALONE.get(tool);
  if (alone) return said(alone);
  if (tool === 'WebFetch' && content === 'domain:*') return said('Fetching any site');
  if (tool === 'WebFetch' && (!content || content.startsWith('domain:'))) return said(content ? `Fetching from ${content.slice('domain:'.length)}` : 'Fetching any site');
  if (tool === 'WebSearch' && !content) return said('Searching the web');
  const server = content ? undefined : /^mcp__(.+?)(?:__\*)?$/.exec(tool)?.[1];
  if (server && !server.includes('__')) return said(`${visible(server).replace(/^claude_ai_/, '').replace(/_/g, ' ')} · every tool`);
  return said(content ? visible(rule.trim()) : visible(mcpLabel(tool) ?? tool));
}

export interface RuleRow {
  key: string;
  kind: UsingKind;
  text: string;
  detail: string;
  /** The rules as they are written, for the tooltip. */
  rules: string;
}
export interface RuleGroup {
  behavior: AccessRule['behavior'];
  title: string;
  rows: RuleRow[];
}

const GROUPS: ReadonlyArray<readonly [AccessRule['behavior'], string]> = [['deny', 'Blocked'], ['ask', 'Asks first'], ['allow', 'Goes without asking']];

/**
 * The rules by what they do, in the order Claude Code goes by them: a block wins over a question, and that over an
 * allow. Seshboard's rules for its own tools are one row per server, as you never wrote them.
 */
export function ruleGroups(rules: readonly AccessRule[]): RuleGroup[] {
  return GROUPS.flatMap(([behavior, title]) => {
    const rows = new Map<string, RuleRow>();
    const servers = new Map<string, number>();
    for (const { rule, from, ignored } of rules.filter((r) => r.behavior === behavior)) {
      const { kind, text } = ruleText(rule, from);
      const server = from === 'seshboard' ? /^mcp__(.+?)__/.exec(rule)?.[1] : undefined;
      const key = server ? `server:${server}` : `${from}:${rule}`;
      const count = (servers.get(key) ?? 0) + 1;
      servers.set(key, count);
      const seen = rows.get(key);
      if (seen && !server) continue;
      const detail = `${ignored ? "Not used, only your organisation's rules count · " : ''}${FROM[from]}`;
      rows.set(key, { key, kind, text: server ? `${server} · ${count} ${count === 1 ? 'tool' : 'tools'}` : text, detail, rules: seen ? `${seen.rules}\n${visible(rule)}` : visible(rule) });
    }
    return rows.size > 0 ? [{ behavior, title, rows: [...rows.values()] }] : [];
  });
}

/**
 * What this list can't promise. Commands go past it, and with Bypass permissions nothing asks first. A sandbox holds
 * only commands, and mostly what they write: the agent's own file tools never run in it. `level`: how much it matters.
 */
export function accessLimit({ agent, mode, sandbox, elsewhere }: { agent: string; mode: PermissionMode | null; sandbox: boolean | null; /** It runs outside Seshboard, which can't see its mode. */ elsewhere: boolean }): { level: 'note' | 'caution'; text: string } {
  if (mode === 'bypassPermissions') {
    const bypass = 'Bypass permissions is on, so nothing asks first.';
    return { level: 'caution', text: sandbox ? `${bypass} The sandbox limits only commands. ${agent}'s own tools can change every file your account can.` : `${bypass} ${agent} can reach everything your account can.` };
  }
  const outside = elsewhere ? ` It runs outside Seshboard, so its permission mode doesn't show here.` : '';
  if (sandbox) return { level: 'note', text: `The sandbox is on in ${agent}'s settings. It limits where commands write and which sites they reach. They can still read most files, and ${agent} can usually run one outside the sandbox. Auto mode or an allow rule lets it do that without asking.${outside}` };
  return { level: 'note', text: `This is what ${agent}'s own tools can use. A command it runs can reach everything your account can.${outside}` };
}

/** What the agent may reach that the panel doesn't list, or null. `files`: its rules come from the settings files, not from the running Claude Code. */
export function notListed({ runsHere, files }: { runsHere: boolean; files: boolean }): string | null {
  const left = [...(files ? ["rules from your organisation's managed settings"] : []), ...(runsHere ? ["this project's other sessions, which the Seshboard tools can read and sometimes message", 'other computers where you always allow it to start sessions'] : [])];
  return left.length ? `Not listed here: ${left.join(', ')}.` : null;
}
