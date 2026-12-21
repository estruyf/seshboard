import { useMemo } from 'react';
import type { NamedCompanion, QuestionAction, QuestionReply, WaitingItem } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { markChatSeen } from '../../state/companionSeenStore.ts';
import { toast } from '../../state/toastStore.ts';
import type { DetailedChatInput } from './useDetailedChat.ts';

const NONE: Readonly<Record<string, boolean>> = Object.freeze({});

/** What Detailed does with a companion on this computer: its answers, Later, Following and what you have seen. */
export function useLocalCompanion(companion: NamedCompanion | null): Pick<DetailedChatInput, 'question' | 'putOff' | 'setFollow' | 'dismissOwn' | 'markSeen' | 'follows'> {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const id = companion?.id ?? '';
  const engine = () => {
    if (!client) throw new Error('Not connected to the engine');
    return client;
  };
  const question = useStableCallback(async (questionId: string, action: QuestionAction, reply: QuestionReply = {}) => void (await engine().call('companions.question', { id, questionId, action, ...reply })));
  const putOff = useStableCallback(async (item: Pick<WaitingItem, 'key' | 'kind' | 'id'>, until: number | null | undefined) => {
    // A question keeps its own time; everything else goes by what the list calls it.
    if (item.kind === 'question') return until === undefined ? question(item.id, 'open') : question(item.id, 'later', { until });
    await engine().call('companions.later', { id, item: item.key, ...(until === undefined ? {} : { until }) });
  });
  const setFollow = useStableCallback((root: string, follow: boolean) => void client?.call('companions.follow', { id, root, follow }).catch((e: Error) => toast(e.message, { tone: 'error' })));
  const dismissOwn = useStableCallback(async (item: WaitingItem) => {
    if (item.kind === 'suggestion') return void (await engine().call('companions.suggestion', { id, suggestionId: item.id, action: 'not-now' }));
    if (item.kind === 'own') return void (await engine().call('session.respond', { requestId: item.id, decision: { behavior: 'deny', message: 'The user dismissed this.' } }));
    await engine().call('companions.cardAction', { id, cardId: item.id, action: 'later' });
  });
  const markSeen = useStableCallback((upTo: Readonly<Record<string, number>>) => id && markChatSeen(id, upTo));
  const follows = useMemo(() => ('follows' in (companion ?? {}) ? (companion!.follows ?? NONE) : NONE), [companion]);
  return { question, putOff, setFollow, dismissOwn, markSeen, follows };
}
