import { useCallback, useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { blockedNotices } from '@seshboard/protocol/bridge';
import { doneKey, REMOTE_FEATURE_CANVASES, REMOTE_FEATURE_COMPANION_OWN_ANSWER, REMOTE_FEATURE_COMPANION_RELAY, REMOTE_FEATURE_COMPANION_RELAY_MODE, REMOTE_FEATURE_COMPANION_SEEN, REMOTE_FEATURE_COMPANION_THREADS, REMOTE_FEATURE_THREAD_RELAY, type CompanionCard, type CompanionQuestion, type Computer, type Contract, type DecisionCard, type HandledQuestion, type QuestionAction, type QuestionReply, type QueuedMessage, type RemoteCompanion, type RemoteCompanionRelay, type RemoteMessage, type RemotePrompt, type RemoteSession, type RpcClient, type ThreadJob, type WaitingItem, type WaitingLater } from '@seshboard/protocol/client';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { useMidTurnReplies } from '../../state/midTurnReplies.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import { toast } from '../../state/toastStore.ts';
import { markJobReviewed, reviewJobLater } from '../../state/useJobReview.ts';
import { CanvasIcon } from '../canvas/CanvasIcon.tsx';
import { canvasChangesOf } from '../canvas/canvasChanges.ts';
import type { ChatJob } from '../companions/companionReplyState.ts';
import { JobQuestionCard, useJobAsks } from '../companions/JobQuestionCard.tsx';
import { JobSessionThread } from '../companions/JobSessionThread.tsx';
import { sessionReply } from '../companions/jobThread.ts';
import { callOf, jobKeyThere, waitingAsk } from '../companions/waiting.ts';
import { chatRoom } from '../detailed/chatRoom.ts';
import { CompanionTabs } from '../detailed/CompanionTabs.tsx';
import { detailedModel, saidOf } from '../detailed/detailedModel.ts';
import { OverviewTab, type CanvasOverview } from '../detailed/OverviewTab.tsx';
import { AlsoToChat, ThreadPane, ThreadTo, TO_COMPANION, useThreadEscape } from '../detailed/ThreadPane.tsx';
import type { LinkHandlers } from '../detailed/DetailedChatContext.ts';
import { threadDraftKey, useDetailedChat, useReadAtEnd } from '../detailed/useDetailedChat.ts';
import { WaitingView } from '../detailed/WaitingView.tsx';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { callComputer, onComputerEvent } from './callComputer.ts';
import { cardCompanionOf } from './RemoteCompanionCards.tsx';
import { remoteFlow, remoteJobs, remoteRelays, type RemoteJobs } from './remoteJobs.ts';
import { respondRemote } from './remoteActions.ts';
import type { RemoteCanvasesHere } from './useRemoteCanvases.ts';
import { RemoteUpNext } from './RemoteUpNext.tsx';

/** The box of a thread: its own draft, and who it writes to. */
export interface RemoteThreadDraft {
  key: string;
  /** Sends to a session of the thread, through the companion; null: to the companion itself. */
  relay: { companionId: string; sessionId: string } | null;
  /** What the companion gets for your words: a reply in the thread. */
  prompt(text: string): string;
}

/** What Simple chat reads of the same companion. */
export interface RemoteSimpleJobs {
  model: RemoteJobs;
  queued: ReadonlyMap<string, { title: string }>;
  openSession(key: string): void;
}

const NO_ROWS: readonly RenderItem[] = [];
const NO_JOBS: ReadonlyMap<string, ChatJob> = new Map();
const NO_THREAD_JOBS: readonly ThreadJob[] = [];
const NO_QUESTIONS: readonly CompanionQuestion[] = [];
const NO_CARDS: readonly DecisionCard[] = [];
const NO_LATER: readonly WaitingLater[] = [];
const NO_FOLLOWS: Readonly<Record<string, boolean>> = {};
const noCard = () => null;
const fail = (e: Error) => toast(e.message, { tone: 'error' });
const NO_PROMPTS: readonly RemotePrompt[] = [];

/**
 * A companion's chat on another computer in Detailed (boards 22 to 24): the same tabs, threads, Waiting on you and
 * Overview as here, on the same model. Its answers go to that computer. One from before `companion.later` keeps no
 * times and no Following. Null for a session that isn't a companion's chat.
 */
export function useRemoteDetailed({ canvases, client, computer, companion, chat, session, messages, items, loaded, complete, cards, prompts, working, active, room, scroller, links, simple, streaming, composer, message, prompt, loadEarlier }: {
  /** The canvases of its chat, and how to show one here. */
  canvases: RemoteCanvasesHere;
  client: RpcClient<Contract>;
  computer: Computer;
  companion: RemoteCompanion | null;
  /** The chat's row id. */
  chat: string;
  session: RemoteSession;
  messages: readonly RemoteMessage[];
  items: readonly DisplayItem[];
  loaded: boolean;
  /** The whole conversation is here, not only its last part. */
  complete: boolean;
  cards: readonly CompanionCard[];
  /** What its own session asks you. */
  prompts: readonly RemotePrompt[];
  /** It works on a turn now. */
  working: boolean;
  active: boolean;
  /** The room for the chat and its thread; null while it isn't known. */
  room: number | null;
  scroller: RefObject<HTMLDivElement | null>;
  /** What a click and a right-click on a link do in Messages. */
  links: LinkHandlers;
  simple: boolean;
  /** What it writes now, for the thread it goes to. */
  streaming: ReactNode;
  composer(sent: () => void, draft: RemoteThreadDraft, destination: RemoteSession, hint: string): ReactNode;
  message(row: RenderItem): ReactNode;
  prompt(prompt: RemotePrompt): ReactNode;
  /** Loads the part of the conversation before this one. */
  loadEarlier(): Promise<void>;
}) {
  const id = computer.id;
  const owner = companion?.id ?? null;
  const list = useComputers((s) => (owner ? s.lists.get(id) : undefined));
  const connected = computer.state === 'connected';
  const has = (feature: string) => computer.features.includes(feature);
  const shared = has(REMOTE_FEATURE_COMPANION_SEEN);
  const relay = has(REMOTE_FEATURE_COMPANION_RELAY);
  const threads = has(REMOTE_FEATURE_COMPANION_THREADS);
  const [seen, setSeen] = useState<Record<string, number> | null>(null);
  const [replies, setReplies] = useState<RemoteCompanionRelay[]>([]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!owner) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [owner]);
  useEffect(() => {
    if (!owner || !connected) return;
    let live = true;
    const sessionId = session.id;
    const offSeen = onComputerEvent(client, id, 'companion.seen', (e) => { if (e.id === owner) setSeen(e.seen); });
    const offReplies = onComputerEvent(client, id, 'companion.relays', (e) => { if (e.sessionId === sessionId) setReplies(e.relays); });
    if (shared) void callComputer(client, id, 'companion.seen', { id: owner }).then((r) => { if (live) setSeen(r.seen); }, fail);
    else setSeen((old) => old ?? {});
    if (relay) void callComputer(client, id, 'companion.relays', { sessionId }).then((r) => { if (live) setReplies(r.relays); }, fail);
    return () => { live = false; offSeen(); offReplies(); };
  }, [client, id, owner, session.id, connected, shared, relay]);

  const known = useMemo(() => (companion && list ? remoteJobs(id, companion, list) : null), [id, companion, list]);
  const relays = useMemo(() => (companion ? remoteRelays(id, companion, replies) : []), [id, companion, replies]);
  const flow = useMemo(() => (known ? remoteFlow(items, blockedNotices([...messages]), cards, relays, complete) : null), [known, items, messages, cards, relays, complete]);
  const handled = useMemo(() => (companion?.handled ?? []).map((one): HandledQuestion => ({ ...one, companionId: owner!, state: 'answered', job: one.job === null ? null : remoteRowId({ computerId: id, sessionId: one.job }) })), [companion?.handled, id, owner]);
  const model = useMemo(() => (known && flow ? detailedModel({ ...flow, jobs: known.threadJobs, questions: known.questions, handled, now }) : null), [known, flow, handled, now]);

  const markSeen = useStableCallback((upTo: Readonly<Record<string, number>>) => {
    if (!owner) return;
    if (shared) void callComputer(client, id, 'companion.markSeen', { id: owner, seen: { ...upTo } }).catch(fail);
    else setSeen((old) => ({ ...old, ...upTo }));
  });
  const openSession = useStableCallback((key: string) => {
    const sessionId = known?.raw.get(key);
    if (!sessionId || sessionId.startsWith('remote:')) return void toast('That session is on another computer.');
    useComputers.getState().openSession({ computerId: id, sessionId });
  });
  const question = useStableCallback(async (questionId: string, action: QuestionAction, reply: QuestionReply = {}) => {
    if (reply.text !== undefined && !has(REMOTE_FEATURE_COMPANION_OWN_ANSWER)) throw new Error(`Update Seshboard on ${computer.name} to answer in your own words.`);
    // Before Later had times, a question could only be answered or put off.
    const known = threads || action === 'answer' ? action : 'not-now';
    await callComputer(client, id, 'companion.question', { id: owner!, questionId, action: known, ...(known === action ? reply : {}) });
  });
  const putOff = useStableCallback(async (item: Pick<WaitingItem, 'key' | 'kind' | 'id'>, until: number | null | undefined) => {
    if (item.kind === 'question') return until === undefined ? question(item.id, 'open') : question(item.id, 'later', { until });
    await callComputer(client, id, 'companion.later', { id: owner!, item: item.key, ...(until === undefined ? {} : { until }) });
  });
  const setFollow = useStableCallback((root: string, follow: boolean) => void callComputer(client, id, 'companion.follow', { id: owner!, root, follow }).catch(fail));
  const dismissOwn = useStableCallback(async (item: WaitingItem) => {
    if (item.kind === 'suggestion') return void (await callComputer(client, id, 'companion.suggestion', { id: owner!, suggestionId: item.id, action: 'not-now' }));
    if (item.kind === 'own') return void (await respondRemote(client, id, { requestId: item.id }, { behavior: 'deny', message: 'The user dismissed this.' }));
    await callComputer(client, id, 'companion.cardAction', { id: owner!, cardId: item.id, action: 'later' });
  });
  const done = useStableCallback((key: string) => {
    const sessionId = known?.raw.get(key);
    if (!sessionId || sessionId.startsWith('remote:')) return void toast('That session is on another computer.');
    markJobReviewed(key);
    markSeen({ [doneKey(sessionId)]: Math.max(Date.now(), known?.jobs.get(key)?.at ?? 0) });
  });
  const review = useMemo(() => ({ done, later: reviewJobLater, followUp: openSession }), [done, openSession]);
  const face = useMemo(() => (companion ? { ...cardCompanionOf(companion), computerId: id } : null), [companion, id]);
  const suggestions = useMemo(() => (companion?.suggestions ?? []).map((s, i) => ({ id: s.id, text: s.text, createdAt: i })), [companion?.suggestions]);
  const mine = connected ? prompts : NO_PROMPTS;
  const own = useMemo(
    () => mine.map((one) => {
      const ask = waitingAsk({ kind: 'remote', computerId: id, computerName: computer.name, prompt: one })!;
      return { id: one.requestId, text: ask.text, want: ask.want, at: one.createdAt, call: callOf(one) };
    }),
    [mine, id, computer.name],
  );
  const nowLine = useCallback((job: string) => known?.lines.get(job) ?? known?.started.find((s) => s.sessionId === job)?.summary?.lines[0] ?? null, [known]);
  const summaryOf = useCallback((job: string) => known?.started.find((s) => s.sessionId === job)?.summary?.lines ?? null, [known]);
  const draw = useStableCallback(message);
  const ownRequest = useStableCallback((requestId: string) => {
    const one = mine.find((p) => p.requestId === requestId);
    return one ? prompt(one) : null;
  });
  const [shown, setShown] = useState<{ key: string; thread: boolean } | null>(null);
  const showInChat = useStableCallback((key: string, thread: boolean = false) => setShown({ key, thread }));

  const detailed = useDetailedChat(
    {
      chat,
      tabKey: `remote:${id}:${owner ?? ''}`,
      companion: simple ? null : face,
      model,
      rows: flow?.rows ?? NO_ROWS,
      jobs: known?.jobs ?? NO_JOBS,
      threadJobs: known?.threadJobs ?? NO_THREAD_JOBS,
      ready: loaded,
      working: working && connected,
      active: active && connected,
      now,
      seen,
      markSeen,
      follows: companion?.follows ?? NO_FOLLOWS,
      setFollow: threads ? setFollow : null,
      questions: known?.questions ?? NO_QUESTIONS,
      handled,
      decides: companion?.decides ?? NO_CARDS,
      suggestions,
      later: companion?.later ?? NO_LATER,
      own,
      keyOf: (job) => jobKeyThere(job, id),
      openSession,
      showInChat,
      loadEarlier: complete ? null : loadEarlier,
      nowLine,
      cardOf: noCard,
      summaryOf,
      review,
      question,
      putOff: threads ? putOff : null,
      dismissOwn,
      message: draw,
      links,
      ownRequest,
      threadCard: ownRequest,
    },
    scroller,
  );
  const shows = detailed.tab === 'messages';
  // Simple chat's one stream has everything in it, so reading its end reads every thread.
  const simpleFresh = simple && model ? Math.max(0, ...model.lastAt.values()) : 0;
  useReadAtEnd(scroller, active && connected && seen !== null && simpleFresh > (seen['thread:*'] ?? 0), simpleFresh, () => markSeen({ general: simpleFresh, 'thread:*': simpleFresh }));

  const root = shows ? detailed.root : null;
  const closeThread = useStableCallback(() => detailed.openThread(null));
  useThreadEscape(root !== null && active, closeThread);
  const wide = usePreferences((s) => s.prefs.companionThreadWidth);
  const half = usePreferences((s) => s.prefs.companionThreadSizing === 'half');
  const fits = chatRoom({ room, thread: root === null ? null : wide, half, canvas: null });
  /** Messages shows: not another tab, nor a thread in its place. */
  const showChat = !detailed.value || (shows && (root === null || (fits.beside && !detailed.full)));
  // A message to show in the chat itself: once Messages is in front, and only for a moment. Behind the thread that opened
  // with it, it waits for you to come back; an open thread that covers a message of the chat itself closes.
  useEffect(() => {
    if (!shown || !shows) return;
    if (!showChat) {
      if (!shown.thread) closeThread();
      return;
    }
    const frame = requestAnimationFrame(() => {
      const view = scroller.current;
      const row = view?.querySelector<HTMLElement>(`[data-chat-row="${CSS.escape(shown.key)}"]`);
      if (!view || !row) return;
      row.scrollIntoView({ block: 'center' });
      // One longer than the view shows its end, where its thread's line is.
      if (shown.thread && row.offsetHeight > view.clientHeight) view.scrollTop += row.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom + 28;
    });
    const timer = setTimeout(() => setShown(null), 1_500);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [shown, shows, showChat, scroller, closeThread]);
  const to = detailed.to === TO_COMPANION ? null : detailed.to;
  const toRaw = to === null ? null : (known?.raw.get(to) ?? null);
  const destination = toRaw === null ? undefined : list?.sessions.find((one) => one.id === toRaw);
  // Up next of the session the thread writes to, as its computer has it.
  const [queue, setQueue] = useState<{ sessionId: string; queue: QueuedMessage[] } | null>(null);
  const queueId = root !== null && connected && destination && has(REMOTE_FEATURE_COMPANION_RELAY_MODE) ? destination.id : null;
  useEffect(() => {
    setQueue(null);
    if (!queueId) return;
    const off = onComputerEvent(client, id, 'upNext.changed', (e) => { if (e.sessionId === queueId) setQueue(e); });
    const offReplies = onComputerEvent(client, id, 'midTurnReplies.changed', (e) => { if (e.sessionId === queueId) useMidTurnReplies.getState().set(remoteRowId({ computerId: id, sessionId: queueId }), e.replies); });
    void callComputer(client, id, 'companion.queue', { chat: session.id, sessionId: queueId }).catch(fail);
    return () => {
      off();
      offReplies();
      void callComputer(client, id, 'companion.queue', { chat: session.id, sessionId: null }).catch(fail);
    };
  }, [client, id, queueId, session.id]);
  const askOf = useJobAsks();

  if (!companion || !known || !model || !owner) return null;
  const canvasName = companion.canvasName;
  // The canvas runs on that computer: its page opens here, but Show and Undo run its actions, which stay there.
  const itsCanvas = canvases.list.find((c) => c.own) ?? null;
  const old = !computer.features.includes(REMOTE_FEATURE_CANVASES);
  const canvas: CanvasOverview | null = canvasName
    ? { icon: <CanvasIcon name={canvasName} icon={itsCanvas?.icon ?? null} size={16} />, name: canvasName, changes: canvasChangesOf(items, { id: itsCanvas?.id ?? canvasName, name: canvasName }), onOpen: itsCanvas ? () => (detailed.setTab('messages'), canvases.show(itsCanvas.key)) : null, onShow: null, note: old ? `Update Seshboard on ${computer.name} to open it here.` : null }
    : null;
  const simpleJobs: RemoteSimpleJobs = { model: known, queued: model.asks.queued, openSession };
  const out = {
    /** Null in Simple chat, which draws the same conversation as one stream. */
    value: detailed.value,
    simple: simple ? simpleJobs : null,
    model,
    threadJobs: known.threadJobs,
    rows: model.main,
    showChat,
    divider: detailed.divider,
    flash: showChat ? (shown?.key ?? null) : null,
    /** The chat's reply streams in a thread, not here. */
    elsewhere: detailed.value !== null && model.live !== null,
    roots: detailed.roots,
    root,
    openThread: detailed.openThread,
    showMessages: () => detailed.setTab('messages'),
    tabs: detailed.value && <CompanionTabs chat={chat} tab={detailed.tab} waiting={detailed.value.waiting} onTab={detailed.setTab} />,
    view: detailed.value && !shows && (
      <div className="@container flex min-h-0 min-w-0 flex-1 flex-col" data-companion-view={detailed.tab}>
        <WaitingView hidden={detailed.tab !== 'waiting'} />
        <OverviewTab hidden={detailed.tab !== 'overview'} canvas={canvas} />
      </div>
    ),
    pane: null as ReactNode,
  };
  if (!detailed.value || root === null || !detailed.thread) return out;
  const draftKey = threadDraftKey(chat, root);
  const quote = (job: string, text: string, plain: boolean) => {
    detailed.setTo(job);
    useDrafts.getState().requestQuote(draftKey, plain ? text : sessionReply(text).quote, plain ? { plain: true } : undefined);
  };
  const asks = (detailed.session ? [detailed.session] : detailed.thread.jobs).flatMap((job) => {
    const ask = known.jobs.get(job)?.state === 'needs-you' ? askOf(job) : null;
    return ask ? [{ job, ask }] : [];
  });
  return {
    ...out,
    pane: (
      <ThreadPane
        key={root}
        root={root}
        beside={fits.beside}
        width={fits.thread}
        full={detailed.full}
        onFull={fits.beside ? (full) => useCompanionThread.getState().setFull(chat, full) : null}
        onClose={closeThread}
        roots={detailed.roots}
        onStep={detailed.openThread}
        session={detailed.session}
        onSession={detailed.setSession}
        sessionView={(job) => <JobSessionThread key={job} watch={false} job={job} status={known.jobs.get(job)?.status} relays={relays} onReply={(text) => quote(job, text, false)} onPrompt={(text) => quote(job, text, true)} />}
        said={saidOf}
        flash={detailed.flash}
        scrollRef={detailed.threadScroll}
        streaming={model.live === root && streaming}
        asks={asks.length > 0 && asks.map(({ job, ask }) => <JobQuestionCard key={job} chatSessionId={chat} job={job} ask={ask} onOpenSession={() => openSession(job)} />)}
        upNext={queueId && queue?.sessionId === queueId && queue.queue.length > 0 && <RemoteUpNext client={client} computer={computer} sessionId={queueId} queue={queue.queue} limited={false} />}
        to={
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <ThreadTo jobs={detailed.thread.jobs} value={detailed.to} onChange={detailed.setTo} />
            {to === null && <AlsoToChat checked={detailed.also} onChange={detailed.setAlso} />}
          </div>
        }
        composer={
          to !== null && (!destination || !has(REMOTE_FEATURE_THREAD_RELAY)) ? (
            <p className="text-ui text-muted">This session isn’t available for replies on {computer.name}.</p>
          ) : (
            composer(
              () => detailed.setAlso(false),
              { key: draftKey, relay: toRaw === null ? null : { companionId: owner, sessionId: toRaw }, prompt: detailed.replyPrompt },
              destination ?? session,
              to === null ? 'Reply in thread' : 'Message the session',
            )
          )
        }
      />
    ),
  };
}
