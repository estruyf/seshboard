import type { RemoteMessage, RemoteTranscriptUpdate } from './remote.ts';

/**
 * A conversation of another computer as a phone or a window here has it: the pages of `transcript.get` and the live
 * `transcript.updated`, merged by uuid. Pure, shared by the remote app and this app's windows.
 */
export interface RemoteConversation {
  messages: RemoteMessage[];
  /** Older messages wait on that computer (`transcript.get` with `before`). */
  hasMore: boolean;
}

export const NO_CONVERSATION: RemoteConversation = { messages: [], hasMore: false };

/** Adds `incoming` after `current`, keeping each message once (the newer copy wins). */
export function appendMessages(current: readonly RemoteMessage[], incoming: readonly RemoteMessage[]): RemoteMessage[] {
  if (!incoming.length) return current as RemoteMessage[];
  const fresh = new Set(incoming.map((m) => m.uuid));
  return [...current.filter((m) => !fresh.has(m.uuid)), ...incoming];
}

/**
 * The conversation's newest messages came: what is here before the first of them stays, when it is here. A change
 * further back than they go shows once that part is read again.
 */
export function withNewest(current: RemoteConversation, newest: RemoteConversation): RemoteConversation {
  const at = newest.hasMore ? current.messages.findIndex((m) => m.uuid === newest.messages[0]?.uuid) : -1;
  return at > 0 ? { messages: appendMessages(current.messages.slice(0, at), newest.messages), hasMore: current.hasMore } : { messages: newest.messages, hasMore: newest.hasMore };
}

/** The page before the message `before` goes in front, unless the conversation starts elsewhere by now: that would leave a gap. */
export function withEarlier(current: RemoteConversation, before: string, page: RemoteConversation): RemoteConversation {
  if (current.messages[0]?.uuid !== before) return current;
  const known = new Set(current.messages.map((m) => m.uuid));
  return { messages: [...page.messages.filter((m) => !known.has(m.uuid)), ...current.messages], hasMore: page.hasMore };
}

/** Reads on after the message `last`, page by page up to the newest: one page holds the oldest of what came since. `land` says whether to go on. */
export async function readOn(read: (after: string) => Promise<RemoteConversation & { reset: boolean }>, last: string, land: (page: RemoteConversation & { reset: boolean }) => boolean): Promise<void> {
  for (let after: string | undefined = last; after !== undefined; ) {
    const page = await read(after);
    after = land(page) && page.hasMore && !page.reset ? page.messages.at(-1)?.uuid : undefined;
  }
}

export function applyUpdate(current: RemoteConversation, update: RemoteTranscriptUpdate): RemoteConversation {
  return update.mode === 'replace' ? withNewest(current, { messages: update.messages, hasMore: update.hasMore ?? false }) : { ...current, messages: appendMessages(current.messages, update.messages) };
}
