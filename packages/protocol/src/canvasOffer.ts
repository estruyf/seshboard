import { sameCanvasName, splitTool } from './simpleChat.ts';

/*
 * Which canvases a conversation opened or named, so a device can offer them (docs/canvases.md, On another device). Read
 * from the conversation, so it is right for a phone that wasn't connected at that moment too. Offering is all it is for:
 * a canvas never opens by itself on another device.
 */

/** What these read of a message: both the engine's and a paired device's have it. */
export interface OfferMessage {
  role: string;
  /** Set inside a subagent. */
  parentToolUseId?: string | null;
  blocks: ReadonlyArray<{ type: string } & Record<string, unknown>>;
}

export interface OpenedCanvas {
  /** What the call named: the canvas's id or its name. */
  canvas: string;
  /** The project it named, for a companion. */
  project: string | null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The canvases the agent opened with `open_canvas`, oldest first. Only calls that worked: a refused one opened nothing. */
export function openedCanvases(messages: readonly OfferMessage[]): OpenedCanvas[] {
  const worked = new Set<unknown>();
  for (const message of messages) for (const block of message.blocks) if (block.type === 'tool_result' && block.isError !== true) worked.add(block.toolUseId);
  return messages.flatMap((message) =>
    message.blocks.flatMap((block) => {
      if (block.type !== 'tool_use' || typeof block.name !== 'string' || !worked.has(block.id)) return [];
      const { server, tool } = splitTool(block.name);
      const input = (block.input ?? {}) as Record<string, unknown>;
      const canvas = server === 'seshboard' && tool === 'open_canvas' ? text(input.canvas) : null;
      return canvas ? [{ canvas, project: text(input.project) }] : [];
    }),
  );
}

/** What it reads of a canvas. */
interface OfferedCanvas {
  key: string;
  id: string;
  name: string;
  project: string | null;
}

const isIt = (c: OfferedCanvas, opened: OpenedCanvas): boolean =>
  (sameCanvasName(opened.canvas, c.id) || sameCanvasName(opened.canvas, c.name)) && (opened.project === null || c.project === null || sameCanvasName(opened.project, c.project));

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whether a reply names it. A short name (Home, Plan) is an ordinary word too often. */
const names = (reply: string, name: string): boolean => name.length >= 6 && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, 'iu').test(reply);

/**
 * The canvas to offer beside a conversation: the one the agent opened last, or named last in a reply, since your last
 * message. Null when it did neither. `at` is that message's uuid, so an offer you closed stays closed.
 */
export function offeredCanvas<T extends OfferedCanvas>(messages: ReadonlyArray<OfferMessage & { uuid: string }>, canvases: readonly T[]): { canvas: T; at: string } | null {
  if (!canvases.length) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.parentToolUseId) continue;
    // A tool's result is a user message too.
    if (message.role === 'user') {
      if (message.blocks.some((b) => b.type === 'text')) return null;
      continue;
    }
    // The result is in a later message.
    const opened = openedCanvases([message, ...messages.slice(i + 1)]).filter((o) => message.blocks.some((b) => b.type === 'tool_use' && text((b.input as Record<string, unknown> | null)?.canvas) === o.canvas));
    for (const one of opened.reverse()) {
      const canvas = canvases.find((c) => isIt(c, one));
      if (canvas) return { canvas, at: message.uuid };
    }
    const reply = message.blocks.map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('\n');
    const named = reply.trim() ? canvases.find((c) => names(reply, c.name)) : undefined;
    if (named) return { canvas: named, at: message.uuid };
  }
  return null;
}
