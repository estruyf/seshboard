import { chatPlaces, parseAgentMessage, parseSessionUpdate, type ChatSide } from '@seshboard/protocol/client';
import type { RenderItem } from '../transcript/displayItems.ts';

/*
 * A companion's chat read like a messaging app (#424, board 11), with the app's items: where each sits, its head and
 * its day (the rules are the protocol's `companionChat.ts`, shared with the phone). Pure, so tests import it.
 */

export { chatDayLabel as dayLabel, toolSummary, type ChatSide } from '@seshboard/protocol/client';

export interface ChatRow {
  side: ChatSide;
  /** The first item of a run of the companion's: it carries its head, its name, the job tag and the time. */
  head: boolean;
  /** A day separator above it ("Today", "Yesterday", a date), on the first item of each day. */
  day: string | null;
  /** On a head: the job the run is about (one job only, never inside a thread). */
  job: string | null;
  /** On a head: when the run started. */
  at: number | null;
}

/** Where an item sits in the chat. */
export function chatSide(item: RenderItem): ChatSide {
  switch (item.kind) {
    case 'user':
      if (item.peer) return 'update';
      if (!item.subagent && (parseSessionUpdate(item.text) || parseAgentMessage(item.text))) return 'update';
      return item.subagent ? 'companion' : 'you';
    case 'command':
    case 'companion-relay':
    case 'companion-ask':
      return 'you';
    case 'notice':
      return 'center';
    default:
      return 'companion';
  }
}

/** When an item happened (a run of tool calls: its first). */
export function itemAt(item: RenderItem): number | null {
  if (item.kind === 'activity') return item.items.find((i) => i.at !== null)?.at ?? null;
  return 'at' in item && typeof item.at === 'number' ? item.at : null;
}

/**
 * Every item's place in the chat, by index (`chatPlaces`), with the job its run is about on each head. `jobOf` gives an
 * item's job; `thread`: the chat shows one job's thread, so no tags.
 */
export function chatLayout(items: readonly RenderItem[], jobOf: (item: RenderItem) => string | null, now: number, thread: boolean): ChatRow[] {
  return chatPlaces(
    items.map((item) => ({ side: chatSide(item), at: itemAt(item) })),
    now,
  ).map((place) => {
    let job: string | null = null;
    if (place.run && !thread) {
      const jobs = new Set(place.run.flatMap((i) => jobOf(items[i]!) ?? []));
      job = jobs.size === 1 ? [...jobs][0]! : null;
    }
    return { side: place.side, head: place.head, day: place.day, job, at: place.at };
  });
}

/** The tool names in a run of tool calls (or one call), for `toolSummary`. */
export function toolNamesOf(item: RenderItem): string[] {
  if (item.kind === 'tool') return [item.name];
  if (item.kind !== 'activity') return [];
  return item.items.flatMap((i) => (i.kind === 'tool' ? [i.name] : []));
}
