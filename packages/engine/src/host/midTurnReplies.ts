import type { DatabaseSync } from 'node:sqlite';
import type { MidTurnReply } from '@seshboard/protocol';

/*
 * Answer while working: a short answer Claude Code gives to a message you send while a turn runs, shown under that
 * message while the turn goes on. Claude Code calls it a quick reply (`quick_reply`); here it is a mid-turn reply,
 * because `quickReply` is Suggested replies.
 *
 * All of it is `@internal` in Claude Code and missing from the SDK's types, so every name of it is in this file. Checked
 * live with Claude Code 2.1.352 and SDK 0.3.345: the answer comes in 1 to 7 seconds, once per message however often the
 * list of held messages is sent, and Claude Code itself tells the turn what it answered, also a turn or two later. With
 * any UserPromptSubmit hook (even a silent one) it gives none, and says nothing about that.
 */

/** A user message sent with `quick_reply: true` may get an answer while it waits behind the running turn. */
export const REPLIES_TO_SENT = 'quick_reply_v1';
/** So may one the host still holds (`set_message_waiting`): what is in Up next. */
export const REPLIES_TO_HELD = 'quick_reply_held_v1';

/** The longest answer kept: Claude Code asks for one to three sentences. */
const REPLY_MAX = 4_000;
/** The newest answers kept per session. */
export const REPLIES_KEPT = 200;
/** How long a message says Claude is answering it: an answer that never comes must not leave that there. One that comes later still shows. */
export const REPLY_TIMEOUT_MS = 12_000;

/** A slash command gets no answer (Claude Code's own rule). `/` starts one whatever follows, so a path counts too. */
export function canGetReply(text: string): boolean {
  const typed = text.trim();
  return typed !== '' && !typed.startsWith('/');
}

/** Claude Code's `quick_reply` message: which message it answers, and the answer. Null for anything else or malformed. */
export function midTurnReplyOf(message: { subtype?: unknown; message_uuid?: unknown; text?: unknown }): { messageUuid: string; text: string } | null {
  if (message.subtype !== 'quick_reply' || typeof message.message_uuid !== 'string' || !message.message_uuid || typeof message.text !== 'string') return null;
  const text = message.text.trim().slice(0, REPLY_MAX);
  return text ? { messageUuid: message.message_uuid, text } : null;
}

/** A message still held in Up next, as `set_message_waiting` lists it. */
export interface HeldMessage {
  uuid: string;
  text: string;
  image_count: number;
}

/** The request that tells Claude Code which held messages to answer: the whole list each time. */
export const heldRequest = (messages: readonly HeldMessage[]) => ({ subtype: 'set_message_waiting', waiting: messages.length > 0, messages: [...messages] });

/**
 * What a session's host reports about the answers: one was asked for, it came, the message was taken back (its answer
 * goes too), or none is coming any more (the turn or the process ended).
 */
export type MidTurnChange = { kind: 'asked'; messageUuid: string } | { kind: 'answered'; messageUuid: string; text: string } | { kind: 'dropped'; messageUuid: string } | { kind: 'settled' };

interface Row {
  message_uuid: string;
  text: string;
  at: number;
}

/**
 * The answers per session, kept in `mid_turn_replies`: the transcript has them only inside a note for the model, so a
 * cache rebuild must keep this table. The last answer to a message wins.
 */
export class MidTurnReplyStore {
  private readonly statements;

  constructor(db: DatabaseSync) {
    this.statements = {
      list: db.prepare('SELECT message_uuid, text, at FROM mid_turn_replies WHERE session_id = ? ORDER BY at, rowid'),
      save: db.prepare('INSERT OR REPLACE INTO mid_turn_replies (session_id, message_uuid, text, at) VALUES (?, ?, ?, ?)'),
      trim: db.prepare('DELETE FROM mid_turn_replies WHERE session_id = ?1 AND rowid NOT IN (SELECT rowid FROM mid_turn_replies WHERE session_id = ?1 ORDER BY at DESC, rowid DESC LIMIT ?2)'),
      remove: db.prepare('DELETE FROM mid_turn_replies WHERE session_id = ? AND message_uuid = ?'),
      move: db.prepare('UPDATE OR REPLACE mid_turn_replies SET session_id = ? WHERE session_id = ? AND message_uuid = ?'),
      forget: db.prepare('DELETE FROM mid_turn_replies WHERE session_id = ?'),
    };
  }

  list(sessionId: string): MidTurnReply[] {
    return (this.statements.list.all(sessionId) as unknown as Row[]).map((row) => ({ messageUuid: row.message_uuid, text: row.text, at: row.at }));
  }

  save(sessionId: string, messageUuid: string, text: string, at: number): void {
    this.statements.save.run(sessionId, messageUuid, text, at);
    this.statements.trim.run(sessionId, REPLIES_KEPT);
  }

  remove(sessionId: string, messageUuid: string): boolean {
    return this.statements.remove.run(sessionId, messageUuid).changes > 0;
  }

  move(from: string, to: string, messageUuid: string): void {
    this.statements.move.run(to, from, messageUuid);
  }

  forget(sessionId: string): void {
    this.statements.forget.run(sessionId);
  }
}

/**
 * Every session's answers for the windows and phones: the kept ones, and the messages Claude is answering now (`text`
 * null), which are only in memory. A session that let one time out and never gave an answer (a UserPromptSubmit hook, see
 * above) says no more that Claude is answering, until an answer comes after all.
 */
export class MidTurnReplies {
  private readonly asked = new Map<string, Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>>();
  private readonly silent = new Set<string>();
  private readonly answers = new Set<string>();

  constructor(
    private readonly store: MidTurnReplyStore,
    private readonly changed: (sessionId: string, replies: MidTurnReply[]) => void,
    private readonly timeoutMs = REPLY_TIMEOUT_MS,
  ) {}

  list(sessionId: string): MidTurnReply[] {
    const kept = this.store.list(sessionId);
    const answered = new Set(kept.map((r) => r.messageUuid));
    const coming = [...(this.asked.get(sessionId) ?? [])].filter(([uuid]) => !answered.has(uuid)).map(([messageUuid, { at }]) => ({ messageUuid, text: null, at }));
    return [...kept, ...coming];
  }

  apply(sessionId: string, change: MidTurnChange): void {
    if (change.kind === 'asked') {
      if (this.silent.has(sessionId)) return;
      this.stopWaiting(sessionId, change.messageUuid);
      const timer = setTimeout(() => {
        if (!this.stopWaiting(sessionId, change.messageUuid)) return;
        if (!this.answers.has(sessionId)) this.silent.add(sessionId);
        this.report(sessionId);
      }, this.timeoutMs);
      timer.unref?.();
      const asked = this.asked.get(sessionId) ?? new Map();
      asked.set(change.messageUuid, { at: Date.now(), timer });
      this.asked.set(sessionId, asked);
    } else if (change.kind === 'answered') {
      this.answers.add(sessionId);
      this.silent.delete(sessionId);
      this.stopWaiting(sessionId, change.messageUuid);
      this.store.save(sessionId, change.messageUuid, change.text, Date.now());
    } else if (change.kind === 'dropped') {
      const waited = this.stopWaiting(sessionId, change.messageUuid);
      if (!this.store.remove(sessionId, change.messageUuid) && !waited) return;
    } else if (!this.stopAll(sessionId)) return;
    this.report(sessionId);
  }

  /** Up next went on under another session id (/clear): the answers of the messages in it follow them. */
  move(from: string, to: string, messageUuids: readonly string[]): void {
    if (messageUuids.length === 0) return;
    this.stopAll(from);
    for (const uuid of messageUuids) this.store.move(from, to, uuid);
    this.report(from);
    this.report(to);
  }

  forget(sessionId: string): void {
    this.stopAll(sessionId);
    this.silent.delete(sessionId);
    this.answers.delete(sessionId);
    this.store.forget(sessionId);
  }

  private report(sessionId: string): void {
    this.changed(sessionId, this.list(sessionId));
  }

  private stopWaiting(sessionId: string, messageUuid: string): boolean {
    const asked = this.asked.get(sessionId);
    const entry = asked?.get(messageUuid);
    if (!asked || !entry) return false;
    clearTimeout(entry.timer);
    asked.delete(messageUuid);
    if (asked.size === 0) this.asked.delete(sessionId);
    return true;
  }

  private stopAll(sessionId: string): boolean {
    const asked = this.asked.get(sessionId);
    if (!asked) return false;
    for (const { timer } of asked.values()) clearTimeout(timer);
    return this.asked.delete(sessionId);
  }
}
