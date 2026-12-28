import { followsThread, readThreads, type ChatItem, type CompanionRelay, type CompanionStarted, type TranscriptMessage } from '@seshboard/protocol';

/*
 * Whether a companion's last turn is news for you: one that went to a thread you don't follow sends no notification
 * (Following in the thread). The windows draw the same threads from the same model (`readThreads`). Pure, so tests
 * import it.
 */

/** A conversation as `readThreads` takes it, with the keys the windows give its messages (`buildDisplayItems`). */
function chatItems(messages: readonly TranscriptMessage[], relays: readonly CompanionRelay[]): ChatItem[] {
  const results = new Map(messages.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'tool_result' ? [[b.toolUseId, { result: { text: b.text, isError: b.isError }, at: m.timestamp }] as const] : []))));
  const items = messages.flatMap((m): ChatItem[] => {
    if (m.parentToolUseId !== null || m.role === 'system') return [];
    if (m.role === 'user') {
      const text = m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
      return text ? [{ key: m.uuid, at: m.timestamp, as: 'message', text }] : [];
    }
    return m.blocks.flatMap((b, i): ChatItem[] => {
      const base = { key: `${m.uuid}:${i}`, at: m.timestamp };
      if (b.type === 'text') return b.text.trim() ? [{ ...base, as: 'companion', text: b.text }] : [];
      if (b.type !== 'tool_use') return [];
      return [{ ...base, as: 'work', tool: { id: b.id, name: b.name, input: b.input, result: results.get(b.id)?.result ?? null }, doneAt: results.get(b.id)?.at ?? null }];
    });
  });
  const told = relays.map((r): ChatItem => ({ key: `companion-relay:${r.id}`, at: r.at, as: 'relay', text: r.text, job: r.sessionId }));
  // Each relay after the messages that were there when it went; a message without a time stays where it is.
  for (const relay of told.sort((a, b) => a.at! - b.at!)) {
    const next = items.findIndex((item) => item.at !== null && item.at > relay.at!);
    items.splice(next === -1 ? items.length : next, 0, relay);
  }
  return items;
}

/** False when what the companion said last is in a thread you don't follow; true for anything in the chat itself. */
export function turnFollowed({ messages, started, relays, follows }: { messages: readonly TranscriptMessage[]; started: readonly CompanionStarted[]; relays: readonly CompanionRelay[]; follows: Readonly<Record<string, boolean>> }): boolean {
  const items = chatItems(messages, relays);
  const asks = readThreads(items, started.map((s) => ({ id: s.sessionId, title: s.title, startedAt: s.startedAt })));
  const last = items.findLast((item) => item.as === 'companion');
  const root = last && asks.threadOf.get(last.key);
  const thread = root === undefined ? undefined : asks.threads.get(root);
  return !thread || followsThread(thread, follows[root!]);
}
