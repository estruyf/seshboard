import type { RawSessionMessage } from '../claude/transcript.ts';

const MAX_TEXT = 4000;

/**
 * The line a live `informational` or `local_command_output` message adds to the conversation, or null when it shows
 * nothing: no text, or the `info` level, which Claude Code itself shows only in its transcript mode. One with a
 * `tool_use_id` is a progress line of that call: it always has the same uuid, so the next one replaces it.
 */
export function systemNoticeOf(
  message: { subtype?: unknown; content?: unknown; level?: unknown; uuid?: unknown; tool_use_id?: unknown },
  at: number,
): RawSessionMessage | null {
  if (message.subtype !== 'informational' && message.subtype !== 'local_command_output') return null;
  if (message.subtype === 'informational' && message.level === 'info') return null;
  const text = typeof message.content === 'string' ? message.content.trim() : '';
  if (!text) return null;
  const toolId = message.subtype === 'informational' && typeof message.tool_use_id === 'string' && message.tool_use_id ? message.tool_use_id : null;
  const uuid = toolId ? `informational:${toolId}` : typeof message.uuid === 'string' && message.uuid ? message.uuid : `${message.subtype}:${at}`;
  return { type: 'system', uuid, message: { content: text.slice(0, MAX_TEXT) }, parent_tool_use_id: null, timestamp: new Date(at).toISOString() };
}
