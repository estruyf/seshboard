import { posix, win32 } from 'node:path';
import { isSameOrInside } from '@seshboard/protocol';

/** What the companion's scope hook says about one tool call: refuse it, show its card whatever the settings say, or go on. */
export type ScopeCheck = { decision: 'deny'; reason: string } | { decision: 'ask'; reason: string } | null;

/** The tools that take a file or folder, and the fields they take it in. */
const PATH_FIELDS: Record<string, readonly string[]> = {
  Read: ['file_path'],
  Write: ['file_path'],
  Edit: ['file_path'],
  MultiEdit: ['file_path'],
  NotebookRead: ['notebook_path'],
  NotebookEdit: ['notebook_path'],
  Grep: ['path'],
  Glob: ['path', 'pattern'],
  LS: ['path'],
};

/** Said when a companion reaches for a folder outside its projects. */
export const OUT_OF_SCOPE_REASON = 'That folder is outside your projects. Work only in the projects you reach (list_projects names them) and your own folder. If the user needs another project, say so: they add it in Settings › Companions.';
/** Said on the card of each of its shell commands. */
export const SHELL_REASON = 'A companion asks before every command it runs, also read-only ones.';

/** The folder a glob pattern starts in: its part before the first wildcard. */
function globBase(pattern: string): string {
  const wild = pattern.search(/[*?[{]/);
  if (wild === -1) return pattern;
  const head = pattern.slice(0, wild);
  return head.slice(0, Math.max(head.lastIndexOf('/'), head.lastIndexOf('\\')) + 1) || head;
}

/**
 * A companion's own session reaches only its projects (as they are now) and its own folder: a tool that takes a path
 * outside them is refused, whether it reads or writes, and every shell command asks on its card, also one your settings
 * or Claude Code would let through (a read-only `gh` or `git` can still read any repository). `roots` are the folders it
 * may use, `cwd` its own folder (relative paths start there). Pure: the platform and home folder are parameters.
 */
export function companionScopeCheck(name: string, input: Record<string, unknown>, cwd: string, roots: readonly string[], platform: string = process.platform, home = ''): ScopeCheck {
  if (name === 'Bash' || name === 'PowerShell') return { decision: 'ask', reason: SHELL_REASON };
  const fields = PATH_FIELDS[name];
  if (!fields) return null;
  const path = platform === 'win32' ? win32 : posix;
  for (const field of fields) {
    const raw = input[field];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let value = raw.trim();
    // A Glob pattern without a folder of its own searches under `path`, or the session's folder: that is checked as `path`.
    if (field === 'pattern') {
      value = globBase(value);
      if (!path.isAbsolute(value) && !value.startsWith('~')) continue;
    }
    if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) {
      if (!home) return { decision: 'deny', reason: OUT_OF_SCOPE_REASON };
      value = path.join(home, value.slice(1));
    }
    // Resolved, so `..` can't climb out of a project that the folder seems to start in.
    const full = path.resolve(cwd, value);
    if (!roots.some((root) => isSameOrInside(full, root))) return { decision: 'deny', reason: OUT_OF_SCOPE_REASON };
  }
  return null;
}
