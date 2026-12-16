import { fuzzyMatch } from '../../lib/fuzzy.ts';

/** An option in a Select's open list: where it sits in `options`, and the letters of its label the search matched. */
export interface ShownOption<O> {
  option: O;
  index: number;
  indices: number[];
}

/**
 * The options a Select with a search field shows for `query`: all of them in their order while it is empty, otherwise
 * the ones whose label (or hint) matches as a subsequence, best first. Ties keep the list's order.
 */
export function filterOptions<O extends { label: string; hint?: string }>(options: readonly O[], query: string): Array<ShownOption<O>> {
  if (!query.trim()) return options.map((option, index) => ({ option, index, indices: [] }));
  const found: Array<ShownOption<O> & { score: number }> = [];
  options.forEach((option, index) => {
    const label = fuzzyMatch(query, option.label);
    const hint = option.hint ? fuzzyMatch(query, option.hint) : null;
    // A match in the hint counts for less than one in the label, and marks nothing in the label.
    if (label) found.push({ option, index, indices: label.indices, score: label.score });
    else if (hint) found.push({ option, index, indices: [], score: hint.score - 5 });
  });
  return found.sort((a, b) => b.score - a.score || a.index - b.index).map(({ option, index, indices }) => ({ option, index, indices }));
}
