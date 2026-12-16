import { readFileSync } from 'node:fs';

const MARK = '"type":"custom-title"';

/**
 * The last title a transcript was given (`custom-title`: Seshboard's titles and renames, Claude Code's /rename), or null.
 * The SDK only reads a transcript's head and tail for it, so once Claude Code's own `ai-title` lines push it out of the
 * tail, the SDK reports the AI title instead (#419). Seshboard then writes it again (`retitle` in `engine.ts`).
 */
export function lastCustomTitle(path: string): string | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  let at = text.lastIndexOf(MARK);
  while (at >= 0) {
    const start = text.lastIndexOf('\n', at) + 1;
    const end = text.indexOf('\n', at);
    try {
      const entry = JSON.parse(text.slice(start, end < 0 ? undefined : end)) as { customTitle?: unknown };
      if (typeof entry.customTitle === 'string' && entry.customTitle.trim()) return entry.customTitle;
    } catch {
      // A broken line: look further back.
    }
    at = start > 0 ? text.lastIndexOf(MARK, start - 1) : -1;
  }
  return null;
}
