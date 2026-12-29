import { LOOK_TOOLS, SESSIONS_SERVER, type CompanionReach } from '@seshboard/protocol';
import { isReadOnlyTool } from '../host/sideQuestions.ts';
import { encodeProjectPath } from '../memory/folders.ts';
import { ghRefusal, shellGhRefusal, type GithubScope } from './ghScope.ts';
import { companionScopeCheck, shellOutside } from './scopeGuard.ts';
import type { TempScope } from './tempFolders.ts';

/** What a run of its own reaches: the repositories gh may use, and the folders it may read. */
export interface RunScope {
  github: GithubScope;
  /** Its own folder, its projects, the folders you chose and what its skills read: full paths, a folder or a file. */
  roots: readonly string[];
  reach: CompanionReach;
  home: string;
  temp: TempScope;
}

/** Nothing but its own folder and no repository: what a run without a scope gets, never everything. */
export const NO_SCOPE: RunScope = { github: { repos: [], readAll: false }, roots: [], reach: 'projects', home: '', temp: { folders: [] } };

/** What the hook says about one tool call: why it refuses it, or null when it goes on. */
export type RunCheck = (name: string, input: Record<string, unknown>, cwd: string | null) => Promise<string | null>;

/** Said when a run reads outside its folders. */
export const RUN_FOLDER_REASON = 'That is outside what this run may read: your projects, your own folder and the folders the user chose. Go on without it, or say in your result what you could not read.';

/** Where Claude Code puts a tool's long output, for the agent to read: `<config>/projects/<its folder>/<session>/tool-results/`. */
const isOwnToolResult = (path: unknown, cwd: string): boolean => {
  if (typeof path !== 'string' || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path)) return false;
  const parts = path.split(/[\\/]/);
  const at = parts.lastIndexOf('tool-results');
  return at >= 3 && parts[at - 2] === encodeProjectPath(cwd) && parts[at - 3] === 'projects';
};

/** Whether a call only reads, in the run's folders. For a provider that checks its other tools itself. */
export const readsInScope = async (name: string, input: Record<string, unknown>, cwd: string | null, scope: RunScope, platform: string = process.platform): Promise<boolean> => (await isReadOnlyTool(name, input, cwd)) && readsInside(name, input, cwd, scope, platform);

/** Whether a call that only reads stays in the run's folders: the same check as its own chat's (`companionScopeCheck`). */
function readsInside(name: string, input: Record<string, unknown>, cwd: string | null, scope: RunScope, platform: string): boolean {
  if (scope.reach === 'anywhere') return true;
  const own = cwd ?? scope.home;
  const roots = cwd ? [cwd, ...scope.roots] : scope.roots;
  if (name === 'Bash') return shellOutside(String(input.command), own, roots, [], platform, scope.home, scope.temp) === null;
  if (name === 'Read' && cwd && isOwnToolResult(input.file_path, cwd)) return true;
  return companionScopeCheck(name, input, own, roots, platform, scope.home, undefined, scope.reach, scope.temp) === null;
}

/** What the background look's hook says when it refuses a tool. */
export const LOOK_REASON = 'A background look can only read (files, searches, read-only git), suggest work with suggest, read, search and write your notes, and notify the user. Suggest what you would do instead.';

/** The look's own server's tools, as Claude Code names them (`mcp__seshboard__suggest`). */
export const LOOK_TOOL_NAMES: readonly string[] = LOOK_TOOLS.map((tool) => `mcp__${SESSIONS_SERVER}__${tool}`);

/**
 * The background look's PreToolUse rule (#424, section 5): reading in its folders (what Ask about this session may) and
 * the look's own tools (`LOOK_TOOLS`: its read tools, suggest, read_notes, write_notes, find_notes and notify_me).
 * Everything else is refused: edits, other commands, other servers' tools, and the companion's tools that start, message
 * or save.
 */
export function lookCheck(scope: RunScope = NO_SCOPE, platform: string = process.platform): RunCheck {
  return async (name, input, cwd) => {
    if (await isReadOnlyTool(name, input, cwd)) return readsInside(name, input, cwd, scope, platform) ? null : RUN_FOLDER_REASON;
    return name === TOOL_SEARCH || LOOK_TOOL_NAMES.includes(name) ? null : LOOK_REASON;
  };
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
 * A run of its own's PreToolUse rule: reading in its folders, and the tools `allowed` names: Seshboard's by their plain
 * name (`report_action`), another server's as the agent names it (`mcp__gmail__search_threads`), and agent tools as they
 * are (`Skill`). Everything else is refused.
 *
 * GitHub's built-in source is gh only, on the repositories of `scope`: to read at Read and Draft (`Bash(gh:read)`), to
 * change them too at Act (`Bash(gh)`). A skill's shell (`Bash`) runs its commands, but its gh keeps to the same
 * repositories, and to GitHub's level when the run has that source.
 */
export function workCheck(allowed: readonly string[], scope: RunScope = NO_SCOPE, platform: string = process.platform): RunCheck {
  const names = new Set(allowed.map((tool) => (tool.includes('__') || /^[A-Z]/.test(tool) ? tool : `mcp__${SESSIONS_SERVER}__${tool}`)));
  const level = names.has('Bash(gh)') ? 'act' : names.has('Bash(gh:read)') ? 'read' : null;
  return async (name, input, cwd) => {
    if (name === 'Bash') {
      const command = typeof input.command === 'string' ? input.command : '';
      if (names.has('Bash')) return shellGhRefusal(command, level ?? 'act', scope.github);
      if (level && /^\s*gh\s/.test(command)) return ghRefusal(command, level, scope.github);
    }
    if (await isReadOnlyTool(name, input, cwd)) return readsInside(name, input, cwd, scope, platform) ? null : RUN_FOLDER_REASON;
    return name === TOOL_SEARCH || names.has(name) ? null : WORK_REASON;
  };
}
