import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { OUTCOME_WORD, REMOTE_FEATURE_COMPANION_CARD_PARTS, REMOTE_FEATURE_COMPANION_CARDS, type CardAction, type CompanionCard, type Computer, type Contract, type RemoteCompanion, type RemoteCompanionCard, type RemoteDutyRun, type RpcClient } from '@seshboard/protocol/client';
import { useComputers } from '../../state/computersStore.ts';
import { toast } from '../../state/toastStore.ts';
import { CardHandlersProvider, type CardCompanion, type CardHandlers } from '../companions/CompanionCardView.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { callComputer, onComputerEvent } from './callComputer.ts';
import { fromRemoteCard, proposalOf, tryResult, type RemoteProposal } from './remoteCardRows.ts';

/*
 * A companion's cards in its chat on another computer (#424, board 23), as in its chat there: the brief, a proposed duty
 * with Review, what it did on its own with Undo, drafts. Its buttons go to that computer (`companion.cardAction`);
 * Review tries and saves the duty there.
 */

/** The companion whose own chat this session on that computer is, from that computer's list; null for any other session. */
export function useRemoteCompanionOf(computerId: string, sessionId: string): RemoteCompanion | null {
  return useComputers((s) => s.lists.get(computerId)?.companions?.find((c) => c.sessionId === sessionId) ?? null);
}

/**
 * Its cards, loaded from that computer and followed while the chat is open (`companion.cards`). None from a computer
 * without them (`REMOTE_FEATURE_COMPANION_CARDS`) or while it is away.
 */
export function useRemoteCompanionCards(client: RpcClient<Contract>, computer: Pick<Computer, 'id' | 'state' | 'features'>, companionId: string | null): CompanionCard[] {
  const [cards, setCards] = useState<readonly RemoteCompanionCard[]>([]);
  const on = companionId !== null && computer.state === 'connected' && computer.features.includes(REMOTE_FEATURE_COMPANION_CARDS);
  useEffect(() => {
    if (!on || !companionId) return;
    let live = true;
    void callComputer(client, computer.id, 'companion.cards', { id: companionId }).then((r) => live && setCards(r.cards), () => {});
    const off = onComputerEvent(client, computer.id, 'companion.cards', (event) => event.id === companionId && setCards(event.cards));
    return () => {
      live = false;
      off();
    };
  }, [client, computer.id, companionId, on]);
  return useMemo(() => (companionId ? cards.flatMap((card) => fromRemoteCard(card, companionId) ?? []) : []), [cards, companionId]);
}

/** A remote companion as its cards draw it: its id, name and face. */
export const cardCompanionOf = (companion: RemoteCompanion): CardCompanion => ({ id: companion.id, name: companion.name, appearance: companion.appearance ?? 'initial', body: (companion.body ?? 'blob') as CardCompanion['body'], color: (companion.color ?? 'violet') as CardCompanion['color'] });

/** Gives the cards under it their buttons on that computer, with the Review dialog. */
export function RemoteCardHandlers({ client, computerId, companionId, children }: { client: RpcClient<Contract>; computerId: string; companionId: string; children: ReactNode }) {
  const [review, setReview] = useState<{ proposal: RemoteProposal; card: CompanionCard; action: CardAction } | null>(null);
  const parts = useComputers((s) => s.status?.computers.some((c) => c.id === computerId && c.state === 'connected' && c.features.includes(REMOTE_FEATURE_COMPANION_CARD_PARTS)) === true);
  const handlers = useMemo<CardHandlers>(
    () => ({
      press: async (cardId: string, action: CardAction, item?: number) => {
        await callComputer(client, computerId, 'companion.cardAction', { id: companionId, cardId, action: action.kind, label: action.label, ...(item !== undefined ? { item } : {}) });
      },
      openSession: (sessionId: string) => {
        // A session it started on yet another computer is that computer's key there, not a session of this one.
        if (sessionId.startsWith('remote:')) return toast('That session is on another computer.');
        useComputers.getState().openSession({ computerId, sessionId });
      },
      review: (card: CompanionCard, action: CardAction) => {
        const proposal = proposalOf(action);
        if (proposal) setReview({ proposal, card, action });
        else toast('That proposal can’t be read.');
      },
      parts: parts ? (cardId, index) => callComputer(client, computerId, 'companion.cardParts', { id: companionId, cardId, ...(index === undefined ? {} : { index }) }).then((r) => r.parts) : null,
    }),
    [client, computerId, companionId, parts],
  );
  return (
    <CardHandlersProvider value={handlers}>
      {children}
      {review && (
        <RemoteDutyDialog
          client={client}
          computerId={computerId}
          companionId={companionId}
          proposal={review.proposal}
          onClose={() => setReview(null)}
          // Saved: the card is answered there, as Review and save does there.
          onSaved={() => void callComputer(client, computerId, 'companion.cardAction', { id: companionId, cardId: review.card.id, action: review.action.kind === 'both' ? 'both' : 'review' }).catch(() => {})}
        />
      )}
    </CardHandlersProvider>
  );
}

/** A proposed duty on that computer: what it does, Try it now with what you would get, and Save. The rest is changed there. */
function RemoteDutyDialog({ client, computerId, companionId, proposal, onClose, onSaved }: { client: RpcClient<Contract>; computerId: string; companionId: string; proposal: RemoteProposal; onClose(): void; onSaved(): void }) {
  const [run, setRun] = useState<RemoteDutyRun | null>(null);
  const [busy, setBusy] = useState<'try' | 'save' | null>(null);
  const tryIt = async () => {
    if (busy) return;
    setBusy('try');
    try {
      setRun((await callComputer(client, computerId, 'companion.tryDuty', { id: companionId, proposal: proposal.raw })).run);
    } catch (e) {
      toast(`Could not try it: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    if (busy) return;
    setBusy('save');
    try {
      await callComputer(client, computerId, 'companion.saveDuty', { id: companionId, proposal: proposal.raw });
      toast(`Saved ${proposal.name}`);
      onSaved();
      onClose();
    } catch (e) {
      toast(`Could not save it: ${(e as Error).message}`);
      setBusy(null);
    }
  };
  const result = run ? tryResult(run) : null;
  return (
    <Dialog
      title="New duty"
      subtitle={proposal.name}
      width="md"
      onClose={onClose}
      data-remote-duty-dialog
      footer={
        <>
          <Button variant={run ? 'secondary' : 'primary'} disabled={busy !== null} aria-busy={busy === 'try' || undefined} onClick={() => void tryIt()} data-remote-duty-try>
            {busy === 'try' ? 'Trying…' : run ? 'Try again' : 'Try it now'}
          </Button>
          <Button variant={run ? 'primary' : 'secondary'} disabled={busy !== null} aria-busy={busy === 'save' || undefined} onClick={() => void save()} data-remote-duty-save>
            {busy === 'save' ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-body [overflow-wrap:anywhere]">“{proposal.sentence}”</p>
        <p className="text-meta text-muted">Outcome: {OUTCOME_WORD[proposal.outcome]}. Change the rest on that computer.</p>
        {run && result && (
          <div className="flex flex-col gap-1 rounded-xl bg-text/5 px-3 py-2" data-remote-duty-result={run.result}>
            {result.title && <p className="text-ui font-semibold [overflow-wrap:anywhere]">{result.title}</p>}
            <p className="text-ui text-muted [overflow-wrap:anywhere]">{result.line}</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}
