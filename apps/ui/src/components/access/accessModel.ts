import { ANY_FOLDER, ANY_SITE, browserToolOf, ELICITATION_TOOL, mcpLabel, siteLabel, type AccessFolder, type AccessSite, type PermissionMode, type PermissionRequest } from '@seshboard/protocol/client';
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

export const folderText = (folder: AccessFolder): string => (folder.path === ANY_FOLDER ? 'Any folder' : folder.path);

const FROM: Record<AccessFolder['from'], string> = { session: 'This session only', user: 'Your settings', project: "The project's settings", local: 'Your settings for this project' };
const CAN: Record<AccessFolder['can'], string> = { folder: 'Like its own folder', read: 'Reads without asking', edit: 'Edits without asking' };
export const folderDetail = (folder: AccessFolder): string => `${CAN[folder.can]} · ${FROM[folder.from]}`;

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

/** What the agent may reach that the panel doesn't list, or null. `folders`: it lists the agent's folder rules. */
export function notListed({ runsHere, folders }: { runsHere: boolean; folders: boolean }): string | null {
  const left = [...(folders ? ["rules from your organisation's managed settings"] : []), ...(runsHere ? ["this project's other sessions, which the Seshboard tools can read and sometimes message", 'other computers where you always allow it to start sessions'] : [])];
  return left.length ? `Not listed here: ${left.join(', ')}.` : null;
}
