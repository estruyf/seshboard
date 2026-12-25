/**
 * What stays in the message box once a message has gone out. The box stays editable while it sends,
 * so anything typed in the meantime is kept: the sent text goes, text added after it stays, and a
 * prompt that was edited (not just added to) is left alone. So is one that only begins with the same letters.
 */
export function textAfterSend(current: string, sent: string): string {
  if (current.trim() === sent.trim()) return '';
  const added = sent && current.startsWith(sent) ? current.slice(sent.length) : '';
  return /\s$/.test(sent) || /^\s/.test(added) ? added.replace(/^\s+/, '') || current : current;
}

/** The attachments still waiting after a send: only the ones that went out are removed. */
export function attachmentsAfterSend<T>(current: T[], sent: readonly T[]): T[] {
  return current.filter((item) => !sent.includes(item));
}
