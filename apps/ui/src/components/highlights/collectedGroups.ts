import type { CollectedHighlight } from '@seshboard/protocol/client';

export interface CollectedGroup {
  token: string;
  items: CollectedHighlight[];
}

/** Collected blocks by token, the block seen most recently first, newest first inside each (the engine sends them newest first). */
export function collectedGroups(items: readonly CollectedHighlight[]): CollectedGroup[] {
  const groups = new Map<string, CollectedHighlight[]>();
  for (const item of items) {
    const list = groups.get(item.token);
    if (list) list.push(item);
    else groups.set(item.token, [item]);
  }
  return [...groups].map(([token, list]) => ({ token, items: list.sort((a, b) => b.at - a.at) })).sort((a, b) => b.items[0]!.at - a.items[0]!.at);
}
