import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { type CanvasChangeCall, agentName, isQueuedJob, readThreads, simplePrompt, simpleQuestions, VISUAL_TOOL, type CompanionCard, type Computer, type Contract, type PlainPlaces, type RemoteCompanion, type ReplyTarget, type RemoteMessage, type RemoteSession, type RpcClient } from '@seshboard/protocol/client';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { toast } from '../../state/toastStore.ts';
import { chatItems } from '../companions/chatItems.ts';
import { CompanionCardView } from '../companions/CompanionCardView.tsx';
import type { SimpleChatValue, SimpleJob } from '../simple/SimpleChatContext.ts';
import { DutyResultBubble } from '../simple/DutyResultBubble.tsx';
import { SimpleBubble, SimpleRowView } from '../simple/SimpleRows.tsx';
import { simpleGap, simpleItems } from '../simple/simpleItems.ts';
import { SimpleJobAsk, useOpenTurns, useSuggestion } from '../simple/useLocalSimpleChat.tsx';
import { BlockedCard } from '../transcript/BlockedCard.tsx';
import { blockedNotices } from '@seshboard/protocol/bridge';
import { withBlockedCards, withTimed, type DisplayItem, type RenderItem } from '../transcript/displayItems.ts';
import { TurnMetaLine } from '../transcript/TurnMeta.tsx';
import { callComputer } from './callComputer.ts';
import { cardCompanionOf, RemoteCardHandlers } from './RemoteCompanionCards.tsx';
import { remoteToolOf } from './remoteJobs.ts';
import type { RemoteSimpleJobs } from './useRemoteDetailed.tsx';
import { DecisionScope } from '../highlights/DecisionScope.tsx';
import { RemoteText } from './RemoteText.tsx';
import { RemoteToolList } from './RemoteToolList.tsx';
import { RemoteVisual } from '../transcript/RemoteVisual.tsx';

/**
 * Simple chat for a session on another computer: the same rows as a chat here (`simpleItems`), drawn as remote text and
 * answered there. Null in Detailed. A quote goes to its message, reading older ones first when it isn't here yet.
 */
export function useRemoteSimpleChat({ on, changeCard, client, computer, session, rowId, companion, messages, items, cards, jobs, working, send, reply, scroller, atBottom, loadEarlier }: {
  on: boolean;
  /** What a canvas's action changed, as in Detailed. */
  changeCard(call: CanvasChangeCall): ReactNode;
  client: RpcClient<Contract>;
  computer: Computer;
  session: RemoteSession;
  rowId: string;
  companion: RemoteCompanion | null;
  messages: readonly RemoteMessage[];
  items: readonly DisplayItem[];
  cards: readonly CompanionCard[];
  jobs: RemoteSimpleJobs | null;
  working: boolean;
  send(text: string): Promise<boolean>;
  /** Puts a message over the box; null where there is none. */
  reply: ((to: ReplyTarget) => void) | null;
  scroller: RefObject<HTMLElement | null>;
  /** Whether the view follows the newest message: a jump lets go of it. */
  atBottom: RefObject<boolean>;
  /** Reads the messages before these; null when there are none. */
  loadEarlier: (() => Promise<void>) | null;
}): { value: SimpleChatValue; rows: ReactNode } | null {
  const turns = useOpenTurns(rowId);
  const toggleTurn = useStableCallback(turns.toggle);
  const model = jobs?.model ?? null;
  const projectNames = companion?.projectNames;
  const places = useMemo<PlainPlaces>(() => ({ projects: projectNames ?? (companion ? [] : [{ root: session.projectId, name: session.projectName }]) }), [projectNames, companion, session.projectId, session.projectName]);
  const view = useMemo(() => {
    if (!on) return null;
    const from = items.find((item) => item.at !== null)?.at ?? Infinity;
    const timed = cards.filter((card) => card.at >= from).map((card) => ({ kind: 'companion-card' as const, key: `companion-card:${card.id}`, at: card.at, card }));
    const flow = withTimed(withBlockedCards([...items], blockedNotices(messages)), timed);
    return simpleItems(flow, {
      places,
      opened: turns.opened,
      ...(model ? { asks: readThreads(chatItems(flow), model.threadJobs) } : {}),
      questions: simpleQuestions(model?.questions ?? []),
    });
  }, [on, items, cards, messages, places, turns.opened, model]);
  const suggestion = useSuggestion(view, session.suggestion);
  // A quote you clicked: its message, looked for until it is on screen, and the one that flashes.
  const [wanted, setWanted] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  /** The oldest message when older ones were last asked for: they are asked for once per page. */
  const asked = useRef<string | null>(null);
  const seek = useEffectEvent(() => {
    if (!wanted || !view) return;
    if (view.bubbles.has(wanted)) {
      setWanted(null);
      atBottom.current = false;
      // The same message again flashes again: the class goes, then comes back.
      setFlash(null);
      requestAnimationFrame(() => {
        scroller.current?.querySelector(`[data-chat-row="${CSS.escape(wanted)}"]`)?.scrollIntoView({ block: 'center' });
        setFlash(wanted);
      });
      return;
    }
    const first = messages[0]?.uuid;
    if (!first || !loadEarlier || items.some((item) => item.key === wanted)) {
      setWanted(null);
      toast('That message is no longer in this chat');
    } else if (asked.current !== first) {
      asked.current = first;
      loadEarlier().catch((e: Error) => {
        setWanted(null);
        toast(e.message);
      });
    }
  });
  useEffect(() => seek(), [wanted, view]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1_200);
    return () => clearTimeout(timer);
  }, [flash]);
  if (!view) return null;

  const now = Date.now();
  const jobOf = (id: string): SimpleJob | null => {
    if (isQueuedJob(id)) {
      const title = jobs?.queued.get(id)?.title;
      return title === undefined ? null : { id, title, state: 'running', failed: false, at: now };
    }
    const job = model?.jobs.get(id);
    const summary = model?.started.find((s) => s.sessionId === id)?.summary ?? null;
    return job ? { id, title: job.title, state: job.state, failed: job.status === 'error', summary, at: summary?.at ?? job.at } : null;
  };
  const value: SimpleChatValue = {
    companion: companion && cardCompanionOf(companion),
    agent: agentName(session.provider),
    places,
    working,
    send,
    reply,
    // One that is loaded but isn't a bubble (a step of its work) has nothing to go to.
    jumpTo: (key) =>
      view.bubbles.has(key) || (loadEarlier && !items.some((item) => item.key === key))
        ? () => {
            asked.current = null;
            setWanted(key);
          }
        : null,
    opened: turns.opened,
    toggleTurn,
    suggestion,
    jobOf,
    openJob: (id) => jobs?.openSession(id),
    jobAsk: (id) => jobs && <SimpleJobAsk chatSessionId={rowId} job={id} onOpenSession={jobs.openSession} />,
    answer: async (asked, choice) => {
      if (!companion) return;
      await callComputer(client, computer.id, 'companion.question', { id: companion.id, questionId: asked.id, ...(choice === null ? { action: 'not-now' as const } : { action: 'answer' as const, choice }) });
    },
    changeCard: (call) => changeCard(call),
    now,
  };
  const renderTurn = (turn: string, steps: readonly unknown[]) => {
    const tools = (steps as readonly RenderItem[]).flatMap((item) => (item.kind === 'tool' ? [remoteToolOf(item)] : []));
    const said = view.rows.findLast((row) => row.kind === 'bubble' && row.side === 'companion' && row.turn === turn);
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {tools.length ? <RemoteToolList tools={tools} /> : <p className="text-ui text-muted">It only wrote this answer.</p>}
        {said && <TurnMetaLine itemKey={said.key} />}
      </div>
    );
  };
  const render = (item: RenderItem): ReactNode => {
    if (item.kind === 'simple') return <SimpleRowView row={item.row} renderTurn={renderTurn} />;
    const bubble = view.bubbles.get(item.key);
    if (bubble && item.kind === 'text') return <SimpleBubble row={bubble} text={item.text}><DecisionScope itemKey={item.key} text={item.text}><RemoteText text={item.text} /></DecisionScope></SimpleBubble>;
    if (bubble && (item.kind === 'user' || item.kind === 'command')) {
      const text = item.kind === 'command' ? `${item.name} ${item.args}`.trim() : (simplePrompt(item.text) ?? item.text);
      const pictures = item.kind === 'user' ? item.images.length : 0;
      return (
        <SimpleBubble row={bubble} text={text} {...(item.kind === 'user' ? { sent: item.text, pictures } : {})}>
          {/* Its pictures stay on that computer. */}
          {pictures > 0 && <p className="text-ui italic">{pictures === 1 ? 'A picture' : `${pictures} pictures`}</p>}
          {text && <RemoteText text={text} />}
        </SimpleBubble>
      );
    }
    switch (item.kind) {
      case 'companion-card':
        return companion && (
          <RemoteCardHandlers client={client} computerId={computer.id} companionId={companion.id}>
            {bubble ? <DutyResultBubble row={bubble} card={item.card} /> : <CompanionCardView companion={cardCompanionOf(companion)} card={item.card} />}
          </RemoteCardHandlers>
        );
      case 'blocked':
        return <BlockedCard notice={item.notice} sessionId={rowId} />;
      case 'tool':
        return item.name === VISUAL_TOOL ? <RemoteVisual id={item.id} input={item.input} truncated={item.inputTruncated} failed={item.result?.isError === true} sessionId={rowId} /> : <RemoteToolList tools={[remoteToolOf(item)]} />;
      default:
        return null;
    }
  };
  return {
    value,
    rows: view.items.map((item, i) => (
      <div key={item.key} className={`min-w-0 ${simpleGap(item, view, view.items[i - 1])} ${flash === item.key ? 'reply-flash' : ''}`} data-item-kind={item.kind} data-chat-row={item.key}>
        {render(item)}
      </div>
    )),
  };
}
