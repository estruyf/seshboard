import { useEffect } from 'react';
import { create } from 'zustand';
import type { MidTurnReply } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import { NO_REPLIES, withReplies, type MidTurnReplyMap } from './midTurnReplyMap.ts';

/**
 * Answer while working: Claude's short answers to messages you sent while its turn ran, as the engine keeps them. Not
 * part of the conversation. A paired computer's session is in here too, under its row's id.
 */
interface MidTurnRepliesState extends MidTurnReplyMap {
  set(sessionKey: string, replies: readonly MidTurnReply[]): void;
}

export const useMidTurnReplies = create<MidTurnRepliesState>()((set) => ({
  ...NO_REPLIES,
  set: (sessionKey, replies) => set((s) => withReplies(s, sessionKey, replies)),
}));

/** The answer to one message (its uuid, which is its id in Up next too), or nothing. */
export const useMidTurnReply = (messageUuid: string): MidTurnReply | undefined => useMidTurnReplies((s) => s.byMessage.get(messageUuid));

/** Loads the answers of a session on this computer while it is shown, and follows their changes. */
export function useMidTurnRepliesSync(sessionId: string): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    // A change that comes before the list does is newer than it.
    let changed = false;
    const off = client.on('midTurnReplies.changed', (event) => {
      if (event.sessionId !== sessionId) return;
      changed = true;
      useMidTurnReplies.getState().set(sessionId, event.replies);
    });
    void client.call('session.midTurnReplies', { sessionId }).then(
      ({ replies }) => !changed && useMidTurnReplies.getState().set(sessionId, replies),
      () => {},
    );
    return () => {
      changed = true;
      off();
    };
  }, [client, sessionId]);
}
