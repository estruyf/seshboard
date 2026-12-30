/**
 * What stays in the message box once a message has gone out. The box stays editable while it sends,
 * so anything typed in the meantime is kept: the sent text goes, text added after it stays, and a
 * prompt that was edited (not just added to) is left alone. People type straight on without a space, so a new text that
 * only begins with the same letters (`go`, then `good`) loses those: the sent text staying in the box is worse.
 */
export function textAfterSend(current: string, sent: string): string {
  if (current.trim() === sent.trim()) return '';
  // Not the narrow spaces (U+2004, U+2005) a tag in the box starts with: without them it is no tag, and its pasted text goes.
  return sent && current.startsWith(sent) ? current.slice(sent.length).replace(/^[^\S\u2004\u2005]+/, '') : current;
}

/** The attachments still waiting after a send: only the ones that went out are removed. */
export function attachmentsAfterSend<T>(current: T[], sent: readonly T[]): T[] {
  return current.filter((item) => !sent.includes(item));
}
