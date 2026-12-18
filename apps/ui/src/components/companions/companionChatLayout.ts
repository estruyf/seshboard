import { parseAgentMessage, parseSessionUpdate } from '@seshboard/protocol/client';
import type { RenderItem } from '../transcript/displayItems.ts';


/** Where an item sits: yours on the right, the companion's on the left, a job's report as a compact card, a note centred. */
export type ChatSide = 'you' | 'companion' | 'update' | 'center';

/** Where an item sits in a thread. */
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

/** When an item happened (a run of tool calls: its first step's). */
export function itemAt(item: RenderItem): number | null {
  if (item.kind === 'activity') return item.items.find((i) => i.at !== null)?.at ?? null;
  return 'at' in item && typeof item.at === 'number' ? item.at : null;
}

/** The main area is too narrow for the overview and a job's thread side by side under this width (together). */
export const THREAD_SIDE_BY_SIDE = 1000;

/**
 * The room under the chat's message box and under a thread's, whatever the width of their columns: side by side, the
 * two boxes (each on its tray) then end on one line. The session view's box keeps its own, tighter in a narrow pane.
 */
export const COMPANION_COMPOSER_FOOT = 'pb-3';

/**
 * The room around a message box at the foot of a session view or a companion's list, the same for a chat here and one
 * on another computer: narrower in a narrow pane (the nearest `@container`). Add the room under it.
 */
export const COMPOSER_AREA = 'mx-auto flex min-h-0 w-full max-w-4xl flex-col gap-2 px-6 pt-3 @max-[860px]:px-4 @max-[560px]:px-3 @max-[560px]:pt-2';

/** Whether a job's thread opens beside the overview (else it takes its place, with a back arrow). */
export const threadBeside = (areaWidth: number | null): boolean => areaWidth === null || areaWidth >= THREAD_SIDE_BY_SIDE;

/** How much of the session's body what sits beside the chat and the thread takes (the panels the rail opens). */
export const threadBesideWidth = (widths: readonly number[]): number => Math.round(widths.reduce((sum, w) => sum + Math.max(0, w), 0));

/**
 * The room for the chat and a job's thread together: the session's body less what sits beside them. The rail of tools
 * is outside the body, so its own width never counts twice. Null while the body isn't measured yet.
 */
export const threadRoomOf = (bodyWidth: number | null, beside: number): number | null => (bodyWidth === null ? null : Math.max(0, bodyWidth - beside));

/** An item that is a message (a report, a reply, an answer, a relay), not a tool run or the companion's thinking. */
export function isMessage(item: RenderItem): boolean {
  if (item.kind === 'user') return !item.subagent;
  if (item.kind === 'text') return !item.subagent;
  return item.kind === 'companion-relay' || item.kind === 'command' || item.kind === 'companion-card';
}

const firstLine = (text: string): string | null => text.split('\n').map((l) => l.trim()).find(Boolean) ?? null;

/** A report's first line: a session update's or a started session's message; null for anything else. */
export function reportLine(item: RenderItem): string | null {
  if (item.kind !== 'user' || item.subagent) return null;
  const update = parseSessionUpdate(item.text);
  if (update) return firstLine(update.lines.join('\n')) ?? `${update.title} ${update.end === 'finished' ? 'finished its turn' : update.end === 'failed' ? 'failed' : 'waits for you'}`;
  const message = parseAgentMessage(item.text);
  return message ? firstLine(message.text) : null;
}

/** A prompt that launched a job stays where you wrote it, even if it was itself a reply. */
export function staysInOverview(item: RenderItem, tagged: boolean, start: boolean): boolean {
  if (item.kind === 'companion-card' && item.card.state === 'open' && (item.card.kind === 'proposal' || item.card.kind === 'change')) return false;
  return !tagged || (start && chatSide(item) === 'you');
}

/** The general conversation, without job messages or placeholder cards. */
export function overviewRows(items: readonly RenderItem[], tags: readonly (string | readonly string[] | null)[], starts: ReadonlyMap<string, string>, about: ReadonlyMap<string, readonly string[]> = new Map()): RenderItem[] {
  const prompts = new Set(starts.values());
  return items.filter((item, i) => staysInOverview(item, !!tags[i] || !!about.get(item.key)?.length, prompts.has(item.key)));
}
