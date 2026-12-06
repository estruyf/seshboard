import { LOOK_TOOLS, SESSIONS_SERVER } from '@seshboard/protocol';
import { isReadOnlyTool } from '../host/sideQuestions.ts';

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
