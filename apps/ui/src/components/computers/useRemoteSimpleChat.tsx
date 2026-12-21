import { useMemo, type ReactNode } from 'react';
import { readThreads, simplePrompt, simpleQuestions, VISUAL_TOOL, type CompanionCard, type Computer, type Contract, type PlainPlaces, type RemoteCompanion, type RemoteMessage, type RemoteSession, type RpcClient } from '@seshboard/protocol/client';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { CanvasChangeCard } from '../canvas/CanvasChangeCard.tsx';
import { chatItems, threadJobs } from '../companions/chatItems.ts';
import { isQueuedJob, QUEUED_JOB } from '../companions/companionJobs.ts';
import { CompanionCardView } from '../companions/CompanionCardView.tsx';
import type { SimpleChatValue, SimpleJob } from '../simple/SimpleChatContext.ts';
import { SimpleBubble, SimpleRowView } from '../simple/SimpleRows.tsx';
import { simpleGap, simpleItems } from '../simple/simpleItems.ts';
import { SimpleJobAsk, useOpenTurns, useSuggestion } from '../simple/useLocalSimpleChat.tsx';
import { BlockedCard } from '../transcript/BlockedCard.tsx';
import { blockedNotices } from '@seshboard/protocol/bridge';
import { withBlockedCards, withTimed, type DisplayItem, type RenderItem } from '../transcript/displayItems.ts';
import { TurnMetaLine } from '../transcript/TurnMeta.tsx';
import { callComputer } from './callComputer.ts';
import type { RemoteTool } from './computerSessions.ts';
import { cardCompanionOf, RemoteCardHandlers } from './RemoteCompanionCards.tsx';
import type { remoteInbox } from './remoteInbox.ts';
import { RemoteText } from './RemoteText.tsx';
import { RemoteToolList } from './RemoteToolList.tsx';
import { RemoteVisual } from '../transcript/RemoteVisual.tsx';

/** What the companion's chat on that computer says about its jobs and questions (`useRemoteInbox` in Simple chat). */
export interface RemoteSimpleJobs {
  model: ReturnType<typeof remoteInbox>;
  open(key: string): void;
  openSession(key: string): void;
}

const remoteTool = (item: Extract<DisplayItem, { kind: 'tool' }>): RemoteTool => ({
  id: item.id,
  name: item.name,
  input: item.input,
  truncated: item.inputTruncated,
  failed: item.result?.isError === true,
  result: item.result && { text: item.result.text, isError: item.result.isError, truncated: item.result.truncated },
});

/**
 * Simple chat for a session on another computer: the same rows as a chat here (`simpleItems`), drawn as remote text and
 * answered there. Null in Detailed.
 */
export function useRemoteSimpleChat({ on, client, computer, session, rowId, companion, messages, items, cards, jobs, working, send }: {
  on: boolean;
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
  send(text: string): void;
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
    // The conversation names each session by the id it has on that computer.
    const known = model && threadJobs(model.started).map((job) => ({ ...job, sessionId: model.raw.get(job.id)! }));
    return simpleItems(flow, {
      places,
      opened: turns.opened,
      ...(known ? { asks: readThreads(chatItems(flow), known) } : {}),
      questions: simpleQuestions(model?.questions ?? []),
    });
  }, [on, items, cards, messages, places, turns.opened, model]);
  const suggestion = useSuggestion(view, session.suggestion);
  if (!view) return null;

  const now = Date.now();
  const jobOf = (id: string): SimpleJob | null => {
    if (isQueuedJob(id)) {
      const title = model?.queued.get(id.slice(QUEUED_JOB.length))?.title;
      return title === undefined ? null : { id, title, state: 'running', failed: false, at: now };
    }
    const job = model?.jobs.get(id);
    const summary = model?.started.find((s) => s.sessionId === id)?.summary ?? null;
    return job ? { id, title: job.title, state: job.state, failed: job.status === 'error', summary, at: summary?.at ?? job.at } : null;
  };
  const value: SimpleChatValue = {
    companion: companion && cardCompanionOf(companion),
    places,
    working,
    send,
    opened: turns.opened,
    toggleTurn,
    suggestion,
    jobOf,
    openJob: (id) => jobs?.open(id),
    jobAsk: (id) => jobs && <SimpleJobAsk chatSessionId={rowId} job={id} onOpenSession={jobs.openSession} />,
    answer: async (asked, choice) => {
      if (!companion) return;
      await callComputer(client, computer.id, 'companion.question', { id: companion.id, questionId: asked.id, ...(choice === null ? { action: 'not-now' as const } : { action: 'answer' as const, choice }) });
    },
    // The canvas runs on that computer: the card only says what changed, without Show and Undo.
    changeCard: (call) => <CanvasChangeCard call={call} color={companion?.color ?? null} canvasName={companion?.canvasName ?? call.canvas} />,
    now,
  };
  const renderTurn = (turn: string, steps: readonly unknown[]) => {
    const tools = (steps as readonly RenderItem[]).flatMap((item) => (item.kind === 'tool' ? [remoteTool(item)] : []));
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
    if (bubble && item.kind === 'text') return <SimpleBubble row={bubble} text={item.text}><RemoteText text={item.text} /></SimpleBubble>;
    if (bubble && (item.kind === 'user' || item.kind === 'command')) {
      const text = item.kind === 'command' ? `${item.name} ${item.args}`.trim() : (simplePrompt(item.text) ?? item.text);
      const pictures = item.kind === 'user' ? item.images.length : 0;
      return (
        <SimpleBubble row={bubble} text={text}>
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
            <CompanionCardView companion={cardCompanionOf(companion)} card={item.card} />
          </RemoteCardHandlers>
        );
      case 'blocked':
        return <BlockedCard notice={item.notice} sessionId={rowId} />;
      case 'tool':
        return item.name === VISUAL_TOOL ? <RemoteVisual id={item.id} input={item.input} truncated={item.inputTruncated} failed={item.result?.isError === true} sessionId={rowId} /> : <RemoteToolList tools={[remoteTool(item)]} />;
      default:
        return null;
    }
  };
  return {
    value,
    rows: view.items.map((item, i) => (
      <div key={item.key} className={`min-w-0 ${simpleGap(item, view, view.items[i - 1])}`} data-item-kind={item.kind}>
        {render(item)}
      </div>
    )),
  };
}
