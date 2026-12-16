import { SESSION_NOTE_MAX } from '@seshboard/protocol/remote-client';

/** A session's note for its row: one line of plain text, at most the computer's own limit. Null when there is none (or an older computer sent none). */
export function noteLine(note: unknown): string | null {
  if (typeof note !== 'string') return null;
  const line = note.replace(/\s+/g, ' ').trim().slice(0, SESSION_NOTE_MAX).trim();
  return line || null;
}

/** What the loose-ends marker says, for its label ("3 files not committed, 2 commits not pushed"). Null when nothing is left. */
export function looseEndsLabel(ends: unknown): string | null {
  if (!Array.isArray(ends)) return null;
  const lines = ends.filter((line): line is string => typeof line === 'string' && line.trim() !== '');
  return lines.length ? lines.join(', ') : null;
}
