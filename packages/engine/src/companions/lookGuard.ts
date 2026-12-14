import { LOOK_TOOLS, SESSIONS_SERVER } from '@seshboard/protocol';
import { isReadOnlyTool } from '../host/sideQuestions.ts';
import { isGh, isGhRead } from './sources.ts';

/** What the background look's hook says when it refuses a tool. */
export const LOOK_REASON = 'A background look can only read (files, searches, read-only git), suggest work with suggest, read, search and write your notes, and notify the user. Suggest what you would do instead.';

/** The look's own server's tools, as Claude Code names them (`mcp__seshboard__suggest`). */
export const LOOK_TOOL_NAMES: readonly string[] = LOOK_TOOLS.map((tool) => `mcp__${SESSIONS_SERVER}__${tool}`);

/**
 * The background look's PreToolUse rule (#424, section 5): reading (what Ask about this session may) and the look's own
 * tools (`LOOK_TOOLS`: its read tools, suggest, read_notes, write_notes, find_notes and notify_me). Everything else is refused: edits, other commands, other servers' tools, and the companion's tools that start,
 * message or save.
 */
export function lookAllows(name: string, input: Record<string, unknown>, cwd: string | null): boolean {
  return isReadOnlyTool(name, input, cwd) || name === TOOL_SEARCH || LOOK_TOOL_NAMES.includes(name);
}

/**
 * Claude Code's tool that loads a deferred tool's definition. With many MCP tools, Claude Code defers them, the
 * `seshboard` server's among them: a run that may not use ToolSearch can't call duty_result or brief_card at all. It
 * only loads definitions, so every run may use it.
 */
const TOOL_SEARCH = 'ToolSearch';

/**
 * The built-in tools a run of its own is given (the `tools` option): reading, the shell (read-only git, gh, a skill's
 * commands, each behind the hook), ToolSearch, and the agent tools its sources name (`Skill`, `WebSearch`, `WebFetch`).
 * The rest (Edit, Write, Task, …) would only add their definitions to every step, and the hook refuses them anyway.
 */
export function workBuiltins(allowed: readonly string[] | undefined): string[] {
  const out = new Set(['Read', 'Grep', 'Glob', 'Bash', TOOL_SEARCH]);
  for (const tool of allowed ?? []) if (/^[A-Z]\w*$/.test(tool)) out.add(tool);
  return [...out];
}

/** What a run of its own's hook says when it refuses a tool (the brief, an event, a duty). */
export const WORK_REASON = 'This run can only read and use the tools it was given (its sources, and what its event or duty needs). Say what you would do instead, or report that you could not.';

/**
 * A run of its own's PreToolUse rule: reading, and the tools `allowed` names: Seshboard's by their plain name
 * (`report_action`), another server's as the agent names it (`mcp__gmail__search_threads`), and agent tools as they are
 * (`Skill`). Everything else is refused.
 */
export function workAllows(allowed: readonly string[]): (name: string, input: Record<string, unknown>, cwd: string | null) => boolean {
  const names = new Set(allowed.map((tool) => (tool.includes('__') || /^[A-Z]/.test(tool) ? tool : `mcp__${SESSIONS_SERVER}__${tool}`)));
  // GitHub's built-in source: gh only, to read at Read (`Bash(gh:read)`), any gh command at Act (`Bash(gh)`).
  const command = (input: Record<string, unknown>) => (typeof input.command === 'string' ? input.command : '');
  return (name, input, cwd) => isReadOnlyTool(name, input, cwd) || name === TOOL_SEARCH || names.has(name) || (name === 'Bash' && ((names.has('Bash(gh)') && isGh(command(input))) || (names.has('Bash(gh:read)') && isGhRead(command(input)))));
}
