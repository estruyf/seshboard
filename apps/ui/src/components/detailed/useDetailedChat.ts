import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { followsThread, replyingIn, waitingList, type CatchUp, type CompanionQuestion, type CompanionSuggestion, type CompanionTab, type DecisionCard, type HandledQuestion, type QuestionAction, type QuestionReply, type ThreadJob, type WaitingInput, type WaitingItem, type WaitingLater, type WaitingList } from '@seshboard/protocol/client';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { SEEN_DWELL_MS, type SeenMap } from '../../state/companionSeen.ts';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { useDismissals } from '../../state/dismissals.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import type { ChatJob } from '../companions/companionReplyState.ts';
import { useAnswerJobAsk, useJobAsks } from '../companions/JobQuestionCard.tsx';
import { waitingJob } from '../companions/waiting.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import type { DetailedChatValue, DetailedCompanion, JobReviewActions } from './DetailedChatContext.ts';
import { CHAT_SEEN, latestAbout, newInChat, THREADS_SEEN, threadReply, threadSeen, threadSeenKey, type DetailedModel } from './detailedModel.ts';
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
  own: NonNullable<WaitingInput['own']>;
  /** How its own computer names a session, for what Later keeps; undefined when it is the id here. */
  keyOf?(job: string): string | undefined;
  openSession(job: string): void;
  /** Shows a message of the chat itself, once Messages shows. */
  showInChat(key: string): void;
  nowLine(job: string): string | null;
  cardOf(job: string): CatchUp | null;
  summaryOf(job: string): readonly string[] | null;
  review: JobReviewActions;
  question(id: string, action: QuestionAction, reply?: QuestionReply): Promise<void>;
  putOff: DetailedChatValue['putOff'];
  /** Resolves a card, a suggestion or a request of its own chat. */
  dismissOwn(item: WaitingItem): Promise<void>;
  ownRequest?: ((id: string) => ReactNode) | undefined;
  message(row: RenderItem): ReactNode;
}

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

  const dismiss = useStableCallback(async (item: WaitingItem) => {
    if (item.kind === 'question') return input.question(item.id, 'dismiss');
    if (item.kind === 'look') return input.review.done(item.id);
    if (item.kind !== 'request') return input.dismissOwn(item);
    const ask = askOf(item.job!);
    if (!ask || ask.kind === 'unreachable') return input.review.done(item.job!);
    if (!(await answer(item.job!, ask, false, DISMISSED))) throw new Error('It could not be answered from here. Open its session.');
  });

  const replying = model ? replyingIn(model.asks, input.working) : null;
  const value = useMemo<DetailedChatValue | null>(
    () =>
      companion && model
        ? {
            chat,
            companion,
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
            nowLine: input.nowLine,
            cardOf: input.cardOf,
            summaryOf: input.summaryOf,
            review: input.review,
            waiting,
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
    [chat, companion, model, jobs, input.threadJobs, replying, root, now, waiting, input.handled, input.suggestions, input.follows, input.setFollow, input.putOff, input.rows, seen, input.nowLine, input.cardOf, input.summaryOf, input.message, input.ownRequest],
  );

  const shows = on && tab === 'messages';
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
