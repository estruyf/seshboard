import { canvasChangeCall, sameCanvasName, type CanvasChangeCall } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';

/*
 * A canvas's changes in a conversation (docs/canvases.md, Saying what changed): which calls show as a card, and the
 * last one an agent made to a canvas. Pure, so tests import it.
 */

/** A companion's change to its canvas counts as recent this long: the panel's header says it. */
export const RECENT_CHANGE_MS = 60 * 60_000;

/** The change a call in the conversation made to a canvas, for its card; null for any other item. */
export function canvasChangeOfItem(item: DisplayItem): CanvasChangeCall | null {
  if (item.kind !== 'tool' || item.subagent || !item.name.endsWith('canvas_action')) return null;
  return canvasChangeCall({ id: item.id, name: item.name, input: item.input, result: item.result && { text: item.result.text, isError: item.result.isError } });
}

/** The canvas an agent named: by its id, by the id of one of yours without its `~`, or by its name, as its title or its folder writes it. */
export function canvasNamed<T extends { id: string; name: string }>(canvases: readonly T[], named: string): T | null {
  return canvases.find((c) => c.id === named) ?? canvases.find((c) => c.id === `~${named}`) ?? canvases.find((c) => sameCanvasName(c.name, named)) ?? null;
}

/** What the agent changed on `canvas` in this conversation (the calls that said so), the newest first. */
export function canvasChangesOf(items: readonly DisplayItem[], canvas: { id: string; name: string }): Array<{ call: CanvasChangeCall; at: number | null }> {
  const out: Array<{ call: CanvasChangeCall; at: number | null }> = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    const call = canvasChangeOfItem(item);
    if (call && item.kind === 'tool' && canvasNamed([canvas], call.canvas)) out.push({ call, at: item.result?.at ?? item.at });
  }
  return out;
}

/** "now", or how long ago in the fewest letters ("5m"); null once it is no longer recent. */
export function changedAgo(at: number | null, now: number): string | null {
  if (at === null || now - at > RECENT_CHANGE_MS) return null;
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  return minutes < 1 ? 'now' : `${minutes}m`;
}
