import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { askedInThreads, chatNews, chatRowOf, followsThread, freshReplies, nextNews, placeOfWaiting, replyingIn, waitingList, type ChatNews, type CatchUp, type CompanionQuestion, type CompanionSuggestion, type CompanionTab, type DecisionCard, type HandledQuestion, type QuestionAction, type QuestionReply, type ThreadJob, type WaitingItem, type WaitingLater, type WaitingList } from '@seshboard/protocol/client';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { matches } from '../../lib/shortcuts.ts';
import { escapeTarget } from '../../state/companionNavigation.ts';
import { useCompanionNews } from '../../state/companionNewsStore.ts';
import { SEEN_DWELL_MS, type SeenMap } from '../../state/companionSeen.ts';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { useDismissals } from '../../state/dismissals.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { useSessionRequests } from '../../state/paletteBus.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import type { ChatJob } from '../companions/companionReplyState.ts';
import { useAnswerJobAsk, useJobAsks } from '../companions/JobQuestionCard.tsx';
import { waitingJob, type OwnAsk } from '../companions/waiting.ts';
import { OVERLAY_SELECTOR } from '../session/permissionKeys.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import type { DetailedChatValue, DetailedCompanion, JobReviewActions, LinkHandlers } from './DetailedChatContext.ts';
import { CHAT_SEEN, latestAbout, newFrom, newInChat, THREADS_SEEN, threadReply, threadSeen, threadSeenKey, type DetailedModel } from './detailedModel.ts';
import { threadOn, TO_COMPANION } from './ThreadPane.tsx';

/** What whoever asked hears when you resolve something without answering it. */
const DISMISSED = 'The user dismissed this. Go on without an answer, or ask again if you can’t.';

/** The draft of a thread's box, apart from the chat's own. */
export const threadDraftKey = (chat: string, root: string): string => `${chat}:thread:${root}`;

/** What a companion's chat gives, here or on a paired computer. Its actions go to wherever it runs. */
export interface DetailedChatInput {
  /** The chat's row id. */
  chat: string;
  /** What its tab is remembered by: the companion's id, with its computer's for a paired one. */
  tabKey: string;
  companion: DetailedCompanion | null;
  model: DetailedModel | null;
  rows: readonly RenderItem[];
  jobs: ReadonlyMap<string, ChatJob>;
  threadJobs: readonly ThreadJob[];
  /** The conversation has loaded. */
  ready: boolean;
  /** The companion works on a turn now. */
  working: boolean;
  /** This pane is the one in front. */
  active: boolean;
  now: number;
  /** What you have seen of it; null until it is known. */
  seen: SeenMap | null;
  markSeen(upTo: Readonly<Record<string, number>>): void;
  follows: Readonly<Record<string, boolean>>;
  setFollow: ((root: string, follow: boolean) => void) | null;
  questions: readonly CompanionQuestion[];
  handled: readonly HandledQuestion[];
  decides: readonly DecisionCard[];
  suggestions: readonly Pick<CompanionSuggestion, 'id' | 'text' | 'createdAt'>[];
  later: readonly WaitingLater[];
  own: readonly OwnAsk[];
  /** How its own computer names a session, for what Later keeps; undefined when it is the id here. */
  keyOf?(job: string): string | undefined;
  openSession(job: string): void;
  /** Shows a message of the chat itself, once Messages shows. `thread`: its thread opens too, so where that takes the place of Messages, it waits there for you to come back. */
  showInChat(key: string, thread?: boolean): void;
  /** Loads the part of the conversation before this one; null when all of it is here. */
  loadEarlier: (() => Promise<void>) | null;
  nowLine(job: string): string | null;
  cardOf(job: string): CatchUp | null;
  summaryOf(job: string): readonly string[] | null;
  review: JobReviewActions;
  question(id: string, action: QuestionAction, reply?: QuestionReply): Promise<void>;
  putOff: DetailedChatValue['putOff'];
  /** Resolves a card, a suggestion or a request of its own chat. */
  dismissOwn(item: WaitingItem): Promise<void>;
  ownRequest?: ((id: string) => ReactNode) | undefined;
  /** The card of a request of its own chat, in the thread it belongs to. */
  threadCard(id: string): ReactNode;
  message(row: RenderItem): ReactNode;
  /** What a click and a right-click on a link do in Messages: the chat's other views do the same. */
  links: LinkHandlers;
}

const NO_NEWS: readonly ChatNews[] = [];
const NOTHING: WaitingList = { call: [], look: [], later: { overdue: [], upcoming: [], aside: [] } };

/** Marks what a scroll area shows as seen, once you stayed at its end for a moment with the window in front. */
export function useReadAtEnd(el: RefObject<HTMLElement | null>, on: boolean, fresh: number | null, mark: () => void): void {
  const seen = useStableCallback(mark);
  useEffect(() => {
    const node = el.current;
    if (!on || fresh === null || !node) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const atEnd = () => document.hasFocus() && node.clientHeight > 0 && node.scrollHeight - node.scrollTop - node.clientHeight <= 40;
    const check = () => {
      clearTimeout(timer);
      if (atEnd()) timer = setTimeout(() => atEnd() && seen(), SEEN_DWELL_MS);
    };
    const observer = new ResizeObserver(check);
    observer.observe(node);
    node.addEventListener('scroll', check);
    window.addEventListener('focus', check);
    window.addEventListener('blur', check);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      node.removeEventListener('scroll', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('blur', check);
    };
  }, [el, on, fresh, seen]);
}

/**
 * Detailed's state for one chat: its tab, the open thread and what it holds, what you have seen, and the value its
 * views read. Null while the chat isn't in Detailed (`companion` or `model` null).
 */
export function useDetailedChat(input: DetailedChatInput, chatScroll: RefObject<HTMLElement | null>) {
  const { chat, companion, model, jobs, seen, ready, active, now } = input;
  const on = companion !== null && model !== null;
  const tab = usePreferences((s) => s.prefs.companionTabs[input.tabKey] ?? 'messages');
  const setTab = useStableCallback((next: CompanionTab) => {
    const { [input.tabKey]: _, ...rest } = usePreferences.getState().prefs.companionTabs;
    usePreferences.getState().update({ companionTabs: next === 'messages' ? rest : { ...rest, [input.tabKey]: next } });
  });
  const root = useCompanionThread((s) => (on ? (s.open[chat] ?? null) : null));
  const session = useCompanionThread((s) => (on && root !== null ? (s.session[chat] ?? null) : null));
  const full = useCompanionThread((s) => !!s.full[chat]);
  const wanted = useCompanionThread((s) => (on ? (s.wanted[chat] ?? null) : null));
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1_500);
    return () => clearTimeout(timer);
  }, [flash]);
  // Who each thread's box writes to, and whether the reply also goes to the chat.
  const [tos, setTos] = useState<Readonly<Record<string, string>>>({});
  const [also, setAlso] = useState(false);

  // A thread you open, from anywhere (back and forward too), shows in Messages. The tab you left on stays on a first look.
  const shownRoot = useRef(root);
  useEffect(() => {
    if (shownRoot.current === root) return;
    shownRoot.current = root;
    setAlso(false);
    if (root !== null) setTab('messages');
  }, [root, setTab]);

  const openThread = useStableCallback((next: string | null, write = false) => {
    useCompanionThread.getState().setThread(chat, next);
    if (next !== null) setTab('messages');
    if (next !== null && write) requestAnimationFrame(() => useDrafts.getState().requestFocus(threadDraftKey(chat, next)));
  });
  const jump = useStableCallback((key: string) => {
    if (!model) return;
    const row = model.rowOf.get(key) ?? key;
    const place = model.asks.threadOf.get(key) ?? null;
    if (place === null || model.asks.inChat.has(key)) {
      setTab('messages');
      input.showInChat(row);
      return;
    }
    openThread(place);
    if (session) useCompanionThread.getState().setSession(chat, null);
    requestAnimationFrame(() => setFlash(row));
  });
  const openSession = useStableCallback(input.openSession);
  // One that started before this conversation has no thread: its session, then.
  const openJobThread = useStableCallback((job: string) => (model?.asks.rootOf.has(job) ? useCompanionThread.getState().want(chat, job) : openSession(job)));
  // Something asked for a session's thread: the one that holds it, at its latest message about it. Without one, the chat
  // shows, and what the session asks is under Waiting on you.
  useEffect(() => {
    if (!wanted || !model || !ready) return;
    const { job, ask } = wanted;
    useCompanionThread.getState().settle(chat);
    const place = model.asks.rootOf.get(job);
    if (place === undefined) {
      if (!ask) return;
      setTab('waiting');
      const item = waiting.call.find((one) => one.job === job);
      if (item) useCompanionThread.getState().setWaiting(chat, item.key);
      return;
    }
    openThread(place);
    if (ask) useCompanionThread.getState().focusAsk(chat, job);
    const row = latestAbout(model, place, job);
    if (row !== place) requestAnimationFrame(() => setFlash(row));
  }, [wanted, model, ready, chat, openThread, openSession]);

  // The first look at threads: what is there counts as seen, so an old chat doesn't open with everything new.
  const markSeen = useStableCallback(input.markSeen);
  const first = on && ready && seen !== null && !(THREADS_SEEN in seen);
  useEffect(() => {
    if (first) markSeen({ [THREADS_SEEN]: Date.now(), [CHAT_SEEN]: model!.lastAt.get(CHAT_SEEN) ?? 0 });
  }, [first, markSeen]);

  // Read while drawing, so not stable callbacks: those answer from the render before, and a count would stay one behind.
  const follows = (key: string) => (model ? followsThread(threadOn(model, key), input.follows[key]) : false);
  const seenAt = (key: string) => (seen === null ? Infinity : threadSeen({ root: key }, seen));
  const freshOf = (key: string) => (model && follows(key) ? freshReplies(threadOn(model, key), seenAt(key)) : 0);

  const askOf = useJobAsks();
  const answer = useAnswerJobAsk();
  const pending = useDismissals((s) => s.pending);
  const waiting = useMemo(() => {
    if (!on) return NOTHING;
    const list = waitingList(
      {
        questions: input.questions,
        cards: input.decides,
        own: input.own,
        later: input.later,
        suggestions: input.suggestions.map((s) => ({ id: s.id, text: s.text, at: s.createdAt })),
        jobs: [...jobs.values()].map((job) => waitingJob(job, job.state === 'needs-you' ? askOf(job.id) : null, input.keyOf?.(job.id))),
      },
      now,
    );
    if (!pending.size) return list;
    const left = (items: WaitingItem[]) => items.filter((item) => !pending.has(item.key));
    return { ...list, call: left(list.call), look: left(list.look) };
  }, [on, input.questions, input.decides, input.own, input.later, input.suggestions, jobs, askOf, now, pending]);

  // What it asks for work on a thread: its card shows there and in Messages, and counts once, at the thread.
  const ownPlaces = useMemo(() => {
    const places = new Map<string, { root: string; title: string }>();
    for (const one of model && on ? input.own : []) {
      const place = model!.placeRequest(one.call);
      if (place !== null) places.set(one.id, { root: place, title: `${one.want}: ${one.text}` });
    }
    return places;
  }, [model, on, input.own]);
  const placed = useMemo(() => model && { ...model, requests: new Map([...ownPlaces].map(([id, place]) => [id, place.root])) }, [model, ownPlaces]);
  const threadQuestions = useMemo(() => (placed ? askedInThreads(placed) : []), [placed]);
  const asking = useMemo(() => new Set([...[...ownPlaces.values()].map((one) => one.root), ...threadQuestions.map((one) => one.root)]), [ownPlaces, threadQuestions]);

  const shows = on && tab === 'messages';
  const complete = input.loadEarlier === null;
  const news = useMemo(
    () => (placed && on && ready && seen !== null ? chatNews({ ...placed, waiting, seenAt: (key) => (follows(key) ? seenAt(key) : Infinity), complete }) : NO_NEWS),
    [placed, on, ready, seen, waiting, input.follows, complete],
  );
  const count = news.length;
  useEffect(() => {
    if (!on) return;
    useCompanionNews.getState().setCount(chat, count);
    return () => useCompanionNews.getState().setCount(chat, 0);
  }, [on, chat, count]);

  /** Shows a message in Messages, marked for a moment, and its thread beside it: at the first new reply, else at what waits. */
  const show = useStableCallback((place: { key: string; thread: string | null }, waits: WaitingItem | null) => {
    if (!model) return;
    const { thread } = place;
    const row = chatRowOf(model, new Map(model.main.map((one, i) => [one.key, i])), thread ?? place.key);
    const open = shows && root === thread && session === null;
    setTab('messages');
    if (row !== null) input.showInChat(row, thread !== null);
    if (thread === null) return;
    openThread(thread);
    if (session !== null) useCompanionThread.getState().setSession(chat, null);
    if (waits?.kind === 'request' && waits.job) useCompanionThread.getState().focusAsk(chat, waits.job);
    if (waits?.kind === 'own' || waits?.kind === 'question') useCompanionThread.getState().focusAsk(chat, waits.id);
    // One that opens starts at its first new reply by itself (`ThreadPane`).
    const fresh = freshOf(thread) ? newFrom(model, threadOn(model, thread), seenAt(thread))!.key : null;
    const to = fresh !== null ? (open ? fresh : null) : waits?.kind === 'question' ? place.key : waits?.job ? latestAbout(model, thread, waits.job) : null;
    if (to !== null && to !== thread) requestAnimationFrame(() => setFlash(to));
  });
  // What you go to can be in the part that isn't loaded yet: earlier parts load until its message is here.
  const [looking, setLooking] = useState<WaitingItem | null>(null);
  const loading = useRef(false);
  const [loads, setLoads] = useState(0);
  const noMessage = useStableCallback((item: WaitingItem) => {
    if (item.job) return openSession(item.job);
    setTab('messages');
    if (item.kind !== 'own') toast('That message is no longer in this chat');
  });
  useEffect(() => {
    if (!looking || !model || !ready) return;
    const place = placeOfWaiting(placed!, looking);
    if (!place && input.loadEarlier) {
      // One part at a time, also when a message comes in meanwhile.
      if (loading.current) return;
      loading.current = true;
      void input
        .loadEarlier()
        .catch((error: Error) => {
          setLooking(null);
          toast(`Couldn’t load the earlier messages: ${error.message}`, { tone: 'error' });
        })
        .finally(() => {
          loading.current = false;
          setLoads((n) => n + 1);
        });
      return;
    }
    setLooking(null);
    if (place) show(place, looking);
    else noMessage(looking);
  }, [looking, input.rows, ready, loads]);
  const goTo = useStableCallback((item: WaitingItem) => {
    const place = placed && placeOfWaiting(placed, item);
    if (place) show(place, item);
    else if (!complete && item.kind !== 'own' && item.kind !== 'suggestion') {
      setTab('messages');
      setLooking(item);
    } else noMessage(item);
  });
  const goToNews = useStableCallback((among?: readonly ChatNews[]) => {
    // The open thread is where you are already, unless it is all there is.
    const others = (among ?? news).filter((one) => !shows || one.thread === null || one.thread !== root);
    const { been, went } = useCompanionNews.getState();
    const step = nextNews(others.length ? others : news, been[chat] ?? {});
    if (!step) return void toast('Nothing new in this chat');
    went(chat, step.been);
    if (step.next.row === null) goTo(step.next.waits!);
    else show(step.next, step.next.waits);
  });
  const placeOf = useStableCallback((item: WaitingItem) => {
    const place = placed && placeOfWaiting(placed, item);
    if (place) return place.thread === null ? 'message' as const : 'thread' as const;
    return !complete && item.kind !== 'own' && item.kind !== 'suggestion' ? 'message' as const : null;
  });
  // ⌥⇧↓, wherever you are in the chat: not while a dialog or menu is open, and not in a box you wrote in, where it selects.
  useEffect(() => {
    if (!on || !active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matches(event, 'companion.news-next') || useSessions.getState().view !== 'session' || document.querySelector(OVERLAY_SELECTOR)) return;
      const { target, composerEmpty } = escapeTarget();
      if (target === 'field' || !composerEmpty) return;
      event.preventDefault();
      goToNews();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on, active, goToNews]);
  useSessionRequests(on && active, (request) => request.kind === 'companion-news' && goToNews());

  const dismiss = useStableCallback(async (item: WaitingItem) => {
    if (item.kind === 'question') return input.question(item.id, 'dismiss');
    if (item.kind === 'look') return input.review.done(item.id);
    if (item.kind !== 'request') return input.dismissOwn(item);
    const ask = askOf(item.job!);
    if (!ask || ask.kind === 'unreachable') return input.review.done(item.job!);
    if (!(await answer(item.job!, ask, false, DISMISSED))) throw new Error('It could not be answered from here. Open its session.');
  });

  const replying = model ? replyingIn(model.asks, input.working) : null;
  const onLinkClick = useStableCallback((event: MouseEvent<HTMLElement>) => input.links.onClick(event));
  const onLinkMenu = useStableCallback((event: MouseEvent<HTMLElement>) => input.links.onContextMenu(event));
  const links = useMemo<LinkHandlers>(() => ({ onClick: onLinkClick, onContextMenu: onLinkMenu }), [onLinkClick, onLinkMenu]);
  const value = useMemo<DetailedChatValue | null>(
    () =>
      companion && model
        ? {
            chat,
            companion,
            links,
            model,
            jobs,
            threadJobs: input.threadJobs,
            replying,
            open: root,
            now,
            openThread,
            openJobThread,
            openSession,
            jump,
            openWaiting: (key) => {
              setTab('waiting');
              if (key) useCompanionThread.getState().setWaiting(chat, key);
            },
            follows,
            setFollow: input.setFollow,
            seenAt,
            freshOf,
            news,
            goToNews,
            goTo,
            placeOf,
            finding: looking !== null,
            nowLine: input.nowLine,
            cardOf: input.cardOf,
            summaryOf: input.summaryOf,
            review: input.review,
            waiting,
            ownPlaces,
            threadQuestions,
            asking,
            threadCard: input.threadCard,
            handled: input.handled,
            suggestions: input.suggestions,
            question: input.question,
            putOff: input.putOff,
            dismiss,
            rowAt: (key) => {
              const row = model.rowOf.get(key) ?? key;
              return input.rows.find((one) => one.key === row) ?? null;
            },
            message: input.message,
            ownRequest: input.ownRequest,
          }
        : null,
    // The views read what these say when they draw; a new list or a new minute is what makes them draw again.
    [chat, companion, links, model, jobs, input.threadJobs, replying, root, now, waiting, ownPlaces, threadQuestions, asking, input.threadCard, news, looking, input.handled, input.suggestions, input.follows, input.setFollow, input.putOff, input.rows, seen, input.nowLine, input.cardOf, input.summaryOf, input.message, input.ownRequest],
  );

  // Reading it: the chat's end marks the chat, a thread's end that thread.
  const threadScroll = useRef<HTMLDivElement>(null);
  const fresh = (key: string, from: number) => {
    const last = model?.lastAt.get(key) ?? 0;
    return on && ready && seen !== null && last > from ? last : null;
  };
  const chatFresh = fresh(CHAT_SEEN, seen?.[CHAT_SEEN] ?? 0);
  const threadFresh = root === null ? null : fresh(root, threadSeen({ root }, seen ?? {}));
  useReadAtEnd(chatScroll, shows && active && !(root !== null && full), chatFresh, () => markSeen({ [CHAT_SEEN]: chatFresh! }));
  useReadAtEnd(threadScroll, shows && active && root !== null && session === null, threadFresh, () => markSeen({ [threadSeenKey(root!)]: threadFresh! }));

  // Where the new messages of the chat begin, held for as long as you look at it.
  const [divider, setDivider] = useState<{ key: string; count: number } | null>(null);
  const looked = useRef(false);
  useLayoutEffect(() => {
    if (!shows) {
      looked.current = false;
      return setDivider(null);
    }
    if (looked.current || !model || !ready || seen === null || !(CHAT_SEEN in seen)) return;
    looked.current = true;
    setDivider(newInChat(model, seen[CHAT_SEEN]!));
  }, [shows, model, ready, seen]);

  const thread = model && root !== null ? threadOn(model, root) : null;
  const picked = root === null ? undefined : tos[root];
  const to = thread && picked && thread.jobs.includes(picked) && jobs.has(picked) ? picked : TO_COMPANION;
  const setTo = useStableCallback((next: string) => root !== null && setTos((all) => ({ ...all, [root]: next })));
  const setSession = useStableCallback((job: string | null) => {
    useCompanionThread.getState().setSession(chat, job);
    // Reading a session's own conversation, you write to it; back in the thread, to the companion.
    setTo(job ?? TO_COMPANION);
  });
  /** What the thread's box sends the companion. A thread about one session names it. */
  const replyPrompt = (text: string): string => {
    const only = thread?.jobs.filter((id) => jobs.has(id)) ?? [];
    const job = only.length === 1 ? input.threadJobs.find((one) => one.id === only[0]) : undefined;
    return threadReply(model!, root!, job ? { sessionId: job.sessionId ?? job.id, title: job.title } : null, text, also);
  };
  /** The threads in the order of the chat, for K and J. */
  const roots = useMemo(() => (model ? [...new Set(model.main.flatMap((row) => (model.asks.threads.has(row.key) ? [row.key] : [])))] : []), [model]);
  return { value, tab, setTab, root: ready ? root : null, thread, session, setSession, full, flash, openThread, jump, threadScroll, to, setTo, also, setAlso, replyPrompt, divider, roots };
}
