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
export function lookAllows(name: string, input: Record<string, unknown>): boolean {
  return isReadOnlyTool(name, input) || LOOK_TOOL_NAMES.includes(name);
}

/** What a run of its own's hook says when it refuses a tool (the brief, an event, a duty). */
export const WORK_REASON = 'This run can only read and use the tools it was given (its sources, and what its event or duty needs). Say what you would do instead, or report that you could not.';

/**
 * A run of its own's PreToolUse rule: reading, and the tools `allowed` names: Seshboard's by their plain name
 * (`report_action`), another server's as the agent names it (`mcp__gmail__search_threads`), and agent tools as they are
 * (`Skill`). Everything else is refused.
 */
export function workAllows(allowed: readonly string[]): (name: string, input: Record<string, unknown>) => boolean {
  const names = new Set(allowed.map((tool) => (tool.includes('__') || /^[A-Z]/.test(tool) ? tool : `mcp__${SESSIONS_SERVER}__${tool}`)));
  // GitHub's built-in source: gh only, to read at Read (`Bash(gh:read)`), any gh command at Act (`Bash(gh)`).
  const command = (input: Record<string, unknown>) => (typeof input.command === 'string' ? input.command : '');
  return (name, input) => isReadOnlyTool(name, input) || names.has(name) || (name === 'Bash' && ((names.has('Bash(gh)') && isGh(command(input))) || (names.has('Bash(gh:read)') && isGhRead(command(input)))));
}
