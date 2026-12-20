import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowLeft } from 'lucide-react';
import { doneKey, parseCompanionReply, REMOTE_FEATURE_COMPANION_RELAY, REMOTE_FEATURE_COMPANION_SEEN, REMOTE_FEATURE_COMPANION_RELAY_MODE, REMOTE_FEATURE_THREAD_RELAY, type CompanionCard, type Computer, type Contract, type QueuedMessage, type RemoteCompanion, type RemoteCompanionRelay, type RemoteSession, type RpcClient } from '@seshboard/protocol/client';
import { SEEN_DWELL_MS } from '../../state/companionSeen.ts';
import { setThreadTarget, useThreadTarget } from '../../state/companionSeenStore.ts';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { markJobReviewed, reviewJobLater } from '../../state/useJobReview.ts';
import { CompanionInbox, type InboxCompanion } from '../companions/CompanionInbox.tsx';
import { CompanionOverviewContext, ThreadDivider, ThreadHistory, ThreadPane, ThreadSteps, threadBeside, threadStepKey, type CompanionOverviewValue, type ThreadTarget } from '../companions/CompanionOverview.tsx';
import { chatSide, COMPANION_COMPOSER_FOOT, COMPOSER_AREA, reportLine } from '../companions/companionChatLayout.ts';
import { GENERAL, threadBoundary } from '../companions/companionThreads.ts';
import { JobQuestionCard, useJobAsk } from '../companions/JobQuestionCard.tsx';
import { JobSessionThread } from '../companions/JobSessionThread.tsx';
import { askedIn } from '../companions/companionJobs.ts';
import { useThreadNav } from '../companions/useThreadNav.ts';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { Button } from '../ui/Button.tsx';
import { callComputer, onComputerEvent } from './callComputer.ts';
import { cardCompanionOf, RemoteCardHandlers } from './RemoteCompanionCards.tsx';
import { RemoteText } from './RemoteText.tsx';
import { RemoteUpNext } from './RemoteUpNext.tsx';
import { remoteInbox } from './remoteInbox.ts';

export interface RemoteThreadDraft {
  key: string;
  target: ThreadTarget;
  companionId: string;
  sessionId: string;
  title: string;
}

function message(item: RenderItem, header?: ReactNode) {
  const text = item.kind === 'user' ? reportLine(item) ?? parseCompanionReply(item.text)?.text ?? item.text
    : item.kind === 'text' ? item.text : item.kind === 'companion-relay' ? item.relay.text
    : item.kind === 'command' ? `${item.name} ${item.args}` : '';
  return chatSide(item) === 'you'
    ? <div className="ml-auto w-fit max-w-[85%] rounded-xl bg-selected px-3 py-2 text-body whitespace-pre-wrap wrap-anywhere">{text}</div>
    : <>{header}<RemoteText text={text} /></>;
}

const fail = (e: Error) => toast(e.message, { tone: 'error' });

/** Keep the companion chat watched while its jobs use the paired session reader. */
export function useRemoteInbox(client: RpcClient<Contract>, computer: Computer, companion: RemoteCompanion | null, chat: string, session: RemoteSession,
  items: DisplayItem[], loaded: boolean, cards: CompanionCard[], active: boolean, width: number | null, general: RefObject<HTMLDivElement | null>,
  approvals: { at: number; node: ReactNode }[], composer: (sent: () => void, draft?: RemoteThreadDraft, destination?: RemoteSession) => ReactNode,
  /** Simple chat: one stream with no inbox, board or threads beside it; a job's thread opens with its line's Details. */ simple = false) {
  const id = computer.id;
  const owner = companion?.id;
  const list = useComputers((s) => owner ? s.lists.get(id) : null);
  const connected = computer.state === 'connected';
  const shared = computer.features.includes(REMOTE_FEATURE_COMPANION_SEEN);
  const relay = computer.features.includes(REMOTE_FEATURE_COMPANION_RELAY);
  const [seen, setSeen] = useState<Record<string, number> | null>(null);
  const [replies, setReplies] = useState<RemoteCompanionRelay[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!owner || !connected) return;
    let live = true;
    const sessionId = session.id;
    const offSeen = onComputerEvent(client, id, 'companion.seen', (e) => { if (e.id === owner) setSeen(e.seen); });
    const offReplies = onComputerEvent(client, id, 'companion.relays', (e) => { if (e.sessionId === sessionId) setReplies(e.relays); });
    if (shared) void callComputer(client, id, 'companion.seen', { id: owner }).then((r) => { if (live) setSeen(r.seen); }, (e: Error) => { if (live) { fail(e); setSeen({}); } });
    if (relay) void callComputer(client, id, 'companion.relays', { sessionId }).then((r) => { if (live) setReplies(r.relays); }, fail).finally(() => { if (live) setReady(true); });
    return () => { live = false; offSeen(); offReplies(); };
  }, [client, id, owner, session.id, connected, shared, relay]);
  const model = useMemo(() => companion && list ? remoteInbox(id, companion, list, items, replies, seen ?? {}, Date.now()) : null,
    [id, companion, list, items, replies, seen]);
  const selected = useCompanionThread((s) => s.open[chat]);
  const board = useCompanionThread((s) => !!s.board[chat]) && !simple;
  const onBoard = (value: boolean) => useCompanionThread.getState().setBoard(chat, value);
  const [showGeneral, setGeneral] = useState(false);
  const job = selected ? model?.jobs.get(selected) : undefined;
  const current = job?.id ?? GENERAL;
  const raw = model?.raw.get(current);
  const narrow = !threadBeside(width);
  const showList = !simple && (board || !narrow || (!job && !showGeneral));
  const showChat = simple ? !job || !narrow : !board && !job && (!narrow || showGeneral);
  const open = (key: string) => {
    onBoard(false);
    setGeneral(key === GENERAL);
    useCompanionThread.getState().setThread(chat, key === GENERAL ? null : key);
  };
  const back = () => { open(GENERAL); setGeneral(false); };
  const nav = useThreadNav(job?.id ?? null, open);
  const target = useThreadTarget(chat);
  const ask = useJobAsk(job?.id ?? null, job?.status === 'needs-you');
  const history = useRef<HTMLDivElement>(null);
  const last = model?.history.lastAt.get(current);
  const through = model?.through[current] ?? 0;
  // In Simple chat the stream's end is the end of every job's news too: reading it reads them all.
  const unseen = useMemo(() => {
    if (!model || !last) return null;
    const keys = simple && current === GENERAL ? [...model.history.lastAt.keys()] : [current];
    const fresh = keys.flatMap((key): Array<[string, number]> => {
      const at = model.history.lastAt.get(key) ?? 0;
      const id = model.raw.get(key);
      return id && at > (model.through[key] ?? 0) ? [[id, at]] : [];
    });
    return fresh.length ? Object.fromEntries(fresh) : null;
  }, [model, last, simple, current]);
  const complete = loaded && (!relay || ready) && (!shared || seen !== null);
  const visible = !!owner && !board && (!!job || showChat) && complete;
  const [queue, setQueue] = useState<{ sessionId: string; queue: QueuedMessage[] } | null>(null);
  const queueId = visible && connected && raw && job && model?.sessions.has(raw) && computer.features.includes(REMOTE_FEATURE_COMPANION_RELAY_MODE) ? raw : null;
  useEffect(() => {
    setQueue(null);
    if (!queueId) return;
    const off = onComputerEvent(client, id, 'upNext.changed', (e) => { if (e.sessionId === queueId) setQueue(e); });
    void callComputer(client, id, 'companion.queue', { chat: session.id, sessionId: queueId }).catch(fail);
    return () => {
      off();
      void callComputer(client, id, 'companion.queue', { chat: session.id, sessionId: null }).catch(fail);
    };
  }, [client, id, queueId, session.id]);
  const scroll = job ? history : general;
  const [boundary, setBoundary] = useState<ReturnType<typeof threadBoundary> | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const frame = requestAnimationFrame(() => scroll.current?.querySelector(`[data-message-key="${CSS.escape(flash)}"], [data-thread-item="${CSS.escape(flash)}"]`)?.scrollIntoView({ block: 'center' }));
    const timer = setTimeout(() => setFlash(null), 2_000);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [flash, scroll]);
  useLayoutEffect(() => {
    if (!visible || !scroll.current) return;
    scroll.current.scrollTop = scroll.current.scrollHeight;
    if (current === GENERAL && model) setBoundary(threadBoundary(model.history.byId.get(GENERAL) ?? [], through));
  }, [visible, current, scroll]);
  useEffect(() => {
    const el = scroll.current;
    if (!el || !active || !connected || !visible || !owner || !unseen) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      if (!document.hasFocus() || !el.clientHeight || el.scrollHeight - el.clientHeight - el.scrollTop > 40) return;
      timer = setTimeout(() => {
        if (shared) void callComputer(client, id, 'companion.markSeen', { id: owner, seen: unseen }).catch(fail);
        else setSeen((old) => ({ ...old, ...unseen }));
      }, SEEN_DWELL_MS);
    };
    check();
    el.addEventListener('scroll', check);
    window.addEventListener('focus', check);
    window.addEventListener('blur', check);
    return () => { clearTimeout(timer); el.removeEventListener('scroll', check); window.removeEventListener('focus', check); window.removeEventListener('blur', check); };
  }, [active, connected, visible, owner, unseen, shared, client, id, scroll]);
  if (!companion || !model || !owner) return null;
  const face = cardCompanionOf(companion);
  const inbox: InboxCompanion = { ...face, computerId: id, sessionId: chat,
    suggestions: (companion.suggestions ?? []).map((s, i) => ({ ...s, companionId: owner, projectRoot: s.project, state: 'new', createdAt: i })) };
  const thread = { ...face, started: model.started };
  const openSession = (key: string) => {
    const sessionId = model.raw.get(key);
    if (!sessionId || sessionId.startsWith('remote:')) return toast('That session is on another computer.');
    useComputers.getState().openSession({ computerId: id, sessionId });
  };
  const overview: CompanionOverviewValue = {
    jobs: model.jobs, open, openJob: job?.id ?? null, nav, now: Date.now(), cardOf: () => null,
    nowLine: (key) => model.lines.get(key) ?? model.started.find((s) => s.sessionId === key)?.summary?.lines[0] ?? null,
    questionSource: (q) => {
      const key = askedIn(items, { question: q.question, job: q.job ? model.raw.get(q.job) ?? null : null });
      if (!key) return null;
      const thread = q.job && model.history.byId.get(q.job)?.some((item) => item.key === key) ? q.job : GENERAL;
      return () => { open(thread); setFlash(key); };
    },
    openAtQuestion: (key) => { open(key); useCompanionThread.getState().openAtQuestion(chat, key); },
    review: { later: reviewJobLater, followUp: openSession, done: (key) => {
      const sessionId = model.raw.get(key);
      if (!sessionId || sessionId.startsWith('remote:')) return toast('That session is on another computer.');
      markJobReviewed(key);
      if (shared) void callComputer(client, id, 'companion.markSeen', { id: owner, seen: { [doneKey(sessionId)]: Math.max(Date.now(), model.jobs.get(key)?.at ?? 0) } }).catch(fail);
      nav.moveOn(key);
    } },
  };
  const destination = raw ? model.sessions.get(raw) : undefined;
  const draftKey = `${chat}:thread:${current}`;
  const quote = (text: string) => { setThreadTarget(chat, 'session'); useDrafts.getState().requestQuote(draftKey, text); };
  const generalBox = composer(() => open(GENERAL));
  return {
    simple: simple ? { model, openSession, open } : null,
    hidden: model.hidden, showChat, generalBox: showChat && !showList ? generalBox : null,
    divider: boundary?.fresh && !simple ? { key: boundary.key, node: <ThreadDivider count={boundary.fresh} /> } : null,
    header: !simple && <div className="flex items-center gap-2 px-3 py-2 text-ui font-semibold" onKeyDown={(event) => threadStepKey(event, nav)}>
      {narrow && <Button variant="quiet" iconOnly icon={<ArrowLeft size={15} />} aria-label="Back to inbox" onClick={back} data-inbox-back />}
      You and {companion.name}{nav.place && <ThreadSteps place={nav.place} onGo={open} />}
    </div>,
    board, onBoard,
    panes: <CompanionOverviewContext.Provider value={overview}>
      {showList && <fieldset disabled={!connected} data-tooltip={!connected ? `${computer.name} is offline` : undefined} className={board || narrow ? 'min-w-0 flex-1' : 'w-[450px] min-w-0 shrink-0'}>
        <RemoteCardHandlers client={client} computerId={id} companionId={owner}>
          <CompanionInbox companion={inbox} overview={overview} threads={model.threads} board={board} onOrder={nav.onOrder}
            onFind={back} active={active} cards={cards} approvals={approvals} composer={
              // The room around the box that a companion's chat here has (`generalComposer` in TranscriptView): the box
              // alone would run to the list's edges. On the list's surface, the board's otherwise.
              <div className={`relative shrink-0 ${board ? 'bg-bg' : 'bg-sidebar [--composer-fade-to:var(--sb-sidebar)]'}`} data-composer-area>
                <div className="composer-fade absolute inset-x-0 bottom-full" aria-hidden data-composer-fade />
                <div className={`${COMPOSER_AREA} ${COMPANION_COMPOSER_FOOT}`}>{generalBox}</div>
              </div>
            } />
        </RemoteCardHandlers>
      </fieldset>}
      {!board && job && raw && <ThreadPane key={current} job={job} companion={thread} from={model.from(raw)} back={narrow} scrollRef={history}
        target={target} onTarget={(value) => setThreadTarget(chat, value)} onClose={back} onOpenSession={() => openSession(current)}
        onSee={(key) => { open(GENERAL); setFlash(key); }}
        question={ask && <JobQuestionCard chatSessionId={chat} job={current} ask={ask} onOpenSession={() => openSession(current)} />}
        upNext={queueId && queue?.sessionId === queueId && queue.queue.length > 0 && <RemoteUpNext client={client} computer={computer} sessionId={queueId} queue={queue.queue} limited={false} />}
        composer={target === 'session' && (!destination || !computer.features.includes(REMOTE_FEATURE_THREAD_RELAY))
          ? <p className="text-ui text-muted">This session isn’t available for replies on {computer.name}.</p>
          : composer(() => {}, { key: draftKey, target, companionId: owner, sessionId: raw, title: job.title }, target === 'session' ? destination : session)}>
        {complete && <ThreadHistory job={job} companion={thread} messages={model.history.byId.get(current) ?? []} seen={through} about={model.about} render={message} flash={flash}>
          <JobSessionThread watch={false} job={current} status={job.status} relays={model.relays} onPrompt={quote} onReply={quote} />
        </ThreadHistory>}
      </ThreadPane>}
    </CompanionOverviewContext.Provider>,
  };
}
