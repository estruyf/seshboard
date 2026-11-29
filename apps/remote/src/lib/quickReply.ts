/** What the message box holds when it decides whether to offer Claude Code's suggested reply. */
export interface ReplyBox {
  /** Claude Code's guess at your next message after its turn (`RemoteSession.suggestion`), or nothing. */
  reply: string | null | undefined;
  text: string;
  attachments: number;
  working: boolean;
  /** A permission prompt, question or plan waits for an answer. */
  answering: boolean;
  /** Not connected: nothing can be sent. */
  disabled: boolean;
}

/**
 * The reply to offer, as a chip that sends it and, with a keyboard, as grey text that Tab puts in the box: only in an
 * empty box after a turn, so it never covers or joins what you wrote. Null: none.
 */
export function offeredReply(box: ReplyBox): string | null {
  const reply = box.reply?.trim();
  if (!reply || box.working || box.answering || box.disabled) return null;
  if (box.text !== '' || box.attachments > 0) return null;
  return reply;
}

/** The chip shows a long reply cut to this many characters. */
export const REPLY_CHIP_MAX = 60;

/** A reply as its chip shows it, on one line. */
export function replyLabel(reply: string): string {
  const line = reply.replace(/\s+/g, ' ');
  return line.length > REPLY_CHIP_MAX ? `${line.slice(0, REPLY_CHIP_MAX - 1).trimEnd()}…` : line;
}

/** Tab with a keyboard takes the offered reply into the box (no Shift, no modifier, not while composing). */
export function takesReply(event: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; isComposing: boolean }): boolean {
  return event.key === 'Tab' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && !event.isComposing;
}
