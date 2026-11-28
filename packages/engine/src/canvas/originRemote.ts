import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A repository's `origin` as `host/owner/name` (`github.com/estruyf/seshboard`), read from its git config without
 * running git, or null without one. One of your canvases knows its projects by it, so it finds them on another computer.
 */
export function originRemote(gitDir: string | null): string | null {
  if (!gitDir) return null;
  let config: string;
  try {
    config = readFileSync(join(gitDir, 'config'), 'utf8');
  } catch {
    // A worktree's git folder points at the main one's config.
    try {
      const common = readFileSync(join(gitDir, 'commondir'), 'utf8').trim();
      config = readFileSync(join(gitDir, common, 'config'), 'utf8');
    } catch {
      return null;
    }
  }
  const section = /\[remote "origin"\]([^[]*)/.exec(config)?.[1];
  const url = section ? /^\s*url\s*=\s*(.+)$/m.exec(section)?.[1]?.trim() : undefined;
  return url ? normalizeRemote(url) : null;
}

/** `git@github.com:o/n.git` and `https://github.com/o/n` as `github.com/o/n`; null for what is not a remote. */
export function normalizeRemote(url: string): string | null {
  const match = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i.exec(url.trim()) ?? /^(?:[^@/]+@)?([^/:]+):(?!\/)(.+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!match) return null;
  const parts = match[2]!.split('/').filter(Boolean);
  return parts.length < 2 ? null : `${match[1]!.toLowerCase()}/${parts.slice(-2).join('/')}`;
}
