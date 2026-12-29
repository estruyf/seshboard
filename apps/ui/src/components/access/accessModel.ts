import { ANY_SITE, browserToolOf, mcpLabel, siteLabel, type AccessFolder, type AccessSite, type PermissionMode } from '@seshboard/protocol/client';
import type { CommandRun } from '../transcript/commandRuns.ts';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { stepLabel, toolSummary } from '../transcript/toolSummary.ts';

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

/**
 * What the agent uses at this moment: its calls without a result yet (its subagents' too), then the commands it left
 * running in the background. A call without a result in a session that isn't working was cut short: it uses nothing.
 */
export function usingNow(items: readonly DisplayItem[], { working, waiting, commands, cwd }: { working: boolean; /** The calls that wait for your answer, by id. */ waiting: ReadonlySet<string>; commands: readonly CommandRun[]; cwd: string | null }): UsingRow[] {
  const calls = working
    ? items.flatMap((item): UsingRow[] => {
        if (item.kind !== 'tool' || item.result !== null) return [];
        const kind = kindOf(item.name);
        const { command } = (item.input ?? {}) as { command?: unknown };
        return [
          {
            key: item.key,
            kind,
            label: stepLabel(item, cwd).present,
            detail: kind === 'command' ? (typeof command === 'string' ? command : null) : (mcpLabel(item.name) ?? (kind === 'web' ? toolSummary(item.name, item.input, cwd).detail || null : null)),
            state: waiting.has(item.id) ? 'waiting' : 'running',
          },
        ];
      })
    : [];
  const background = commands.filter((run) => run.state === 'running').map((run): UsingRow => ({ key: `task:${run.taskId}`, kind: 'command', label: run.what, detail: run.command === run.what ? null : run.command, state: 'background' }));
  return [...calls, ...background];
}

export const siteText = (site: string): string => (site === ANY_SITE ? 'Any web site' : siteLabel(site));

/** One row per site: a site allowed for scripts too says so, and both go when you take it back. */
export interface SiteRow {
  site: string;
  from: AccessSite['from'];
  scripts: boolean;
  entries: AccessSite[];
}

export function siteRows(sites: readonly AccessSite[]): SiteRow[] {
  const rows = new Map<string, SiteRow>();
  for (const entry of sites) {
    const key = `${entry.from}\0${entry.site}`;
    const row = rows.get(key) ?? { site: entry.site, from: entry.from, scripts: false, entries: [] };
    row.scripts ||= entry.kind === 'scripts';
    row.entries.push(entry);
    rows.set(key, row);
  }
  return [...rows.values()];
}

export const siteDetail = (row: SiteRow): string => `${row.scripts ? 'Scripts too · ' : ''}${row.from === 'session' ? 'This session only' : 'Always in this project'}`;

const FROM: Record<AccessFolder['from'], string> = { session: 'This session only', user: 'Your settings', project: "The project's settings", local: 'Your settings for this project' };
const CAN: Record<AccessFolder['can'], string> = { folder: 'Like its own folder', read: 'Reads without asking', edit: 'Edits without asking' };
export const folderDetail = (folder: AccessFolder): string => `${CAN[folder.can]} · ${FROM[folder.from]}`;

/**
 * What this list can't promise. Commands go past it unless a sandbox holds them, and with Bypass permissions nothing
 * asks first. `level`: how much it matters.
 */
export function accessLimit({ agent, mode, sandbox }: { agent: string; mode: PermissionMode | null; sandbox: boolean | null }): { level: 'note' | 'caution'; text: string } {
  if (mode === 'bypassPermissions' && !sandbox) return { level: 'caution', text: `Bypass permissions is on, so nothing asks first. ${agent} can reach everything your account can.` };
  if (sandbox) return { level: 'note', text: `The sandbox is on in ${agent}'s settings, and limits what commands can reach.` };
  return { level: 'note', text: `This is what ${agent}'s own tools can use. A command it runs can reach everything your account can.` };
}
