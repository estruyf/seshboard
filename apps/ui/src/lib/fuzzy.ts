const isWordStart = (t: string, at: number) => at === 0 || /[\s\-_/.:·]/.test(t[at - 1]!);

/**
 * Matches `query` against `text` as a subsequence (case-insensitive): null when it doesn't, otherwise
 * a score (higher when letters land at word starts or run together) and the positions of the matched
 * letters, so a list can highlight them. The query found whole, as one run of letters, scores more than
 * the same letters spread out: "int" ranks "intranet" above "moth-in-the-machine". A query of several words found
 * whole with its spaces counts as one run too: "new session" ranks "New session…" above "Go to the next waiting session".
 */
export function fuzzyMatch(query: string, text: string): { score: number; indices: number[] } | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return { score: 0, indices: [] };
  const t = text.toLowerCase();
  let score = 0;
  let from = 0;
  let previous = -2;
  let indices: number[] = [];
  for (const ch of q) {
    const at = t.indexOf(ch, from);
    if (at === -1) return null;
    score += 1 + (isWordStart(t, at) ? 3 : 0) + (at === previous + 1 ? 2 : 0);
    indices.push(at);
    previous = at;
    from = at + 1;
  }
  // Words typed with spaces are looked for as that phrase too: "new session" finds "New session…" whole.
  const spaced = query.toLowerCase().trim().replace(/\s+/g, ' ');
  const run = [substringMatch(q, t), spaced === q ? null : substringMatch(spaced, t)].reduce((best, next) => (next && (!best || next.score > best.score) ? next : best), null);
  if (run && run.score > score) {
    score = run.score;
    indices = run.indices;
  }
  // Prefer shorter texts and matches that start early.
  return { score: score - t.length * 0.01 - indices[0]! * 0.05, indices };
}

/**
 * The query as one run of letters in the text, at a word start when it occurs at one: the letters' points
 * as `fuzzyMatch` gives them, plus 3 for being whole and 2 more at the start of the text. Null when it isn't there.
 * Spaces in `q` must be in the text too, and earn nothing themselves.
 */
function substringMatch(q: string, t: string): { score: number; indices: number[] } | null {
  let at = t.indexOf(q);
  if (at === -1) return null;
  for (let i = at; i !== -1; i = t.indexOf(q, i + 1)) {
    if (isWordStart(t, i)) {
      at = i;
      break;
    }
  }
  const letters = q.replace(/ /g, '').length;
  const score = letters * 3 - 2 + (isWordStart(t, at) ? 3 : 0) + 3 + (at === 0 ? 2 : 0);
  return { score, indices: Array.from(q, (ch, i) => (ch === ' ' ? -1 : at + i)).filter((i) => i !== -1) };
}

/**
 * Scores how well `query` matches `text` as a subsequence (case-insensitive):
 * null when it doesn't, higher when letters land at word starts or run together.
 * "tt" finds "Toggle terminal"; "nses" finds "New session".
 */
export function fuzzyScore(query: string, text: string): number | null {
  return fuzzyMatch(query, text)?.score ?? null;
}
