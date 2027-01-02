import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { askedInThreads, chatNews, chatRowOf, COMPANION_TABS, doneKey, followsThread, freshReplies, isQueuedJob, newsMarks, nextNews, placeOfWaiting, replyingIn, REMOTE_FEATURE_COMPANION_OWN_ANSWER, REMOTE_FEATURE_COMPANION_SEEN, REMOTE_FEATURE_COMPANION_THREADS, REMOTE_FEATURE_MARK_UNREAD, type AskedHere, type ChatNews, type CompanionTab, type NewsMarks, type PermissionDecision, type QuestionAction, type QuestionReply, type RemoteCompanionCard, type RemotePrompt, type RemoteSessions, type ThreadJob, type WaitingItem, type WaitingList } from '@seshboard/protocol/remote-client';
import { threadJobs, type Results } from '../lib/chatItems.ts';
import type { ListedCompanion } from '../lib/companions.ts';
import { companionJobs, companionWaiting, type CompanionJob } from '../lib/companionWork.ts';
import { CHAT_SEEN, detailedChat, firstLineOf, newInChat, newInThread, threadSeen, THREADS_SEEN, threadSeenKey, type DetailedChat, type PhoneRow } from '../lib/detailedChat.ts';
import { opensJob } from '../lib/inDone.ts';
import type { Client } from './Connected.tsx';
import { dismissLater, useDismissed } from './dismissals.ts';
import { afterOverlays } from './overlayHistory.ts';
import { toast } from './Toasts.tsx';
import { useCompanionSeen } from './useCompanionSeen.ts';

/** The thread each companion's chat had open when you went on to one of its sessions, so going back lands in it. */
const OPEN_THREADS = new Map<string, string>();

/** What you hid of the pill over Messages, and where you have been with it, by companion: for as long as the app is open. */
const NEWS_MARKS = new Map<string, { hidden: NewsMarks; been: NewsMarks }>();
const NO_MARKS: { hidden: NewsMarks; been: NewsMarks } = { hidden: {}, been: {} };

/** A companion's chat in Detailed on the phone: what its tabs, its threads and its cards read and do. */
export interface PhoneDetailed {
  companion: ListedCompanion;
  client: Client;
  /** What its computer can do (`hello`). */
  features: readonly string[];
  now: number;
  chat: DetailedChat;
  /** The thread the companion still writes its first answer in, by its root; null: none. */
  replying: string | null;
  /** The sessions it started, by their id. */
  jobs: ReadonlyMap<string, CompanionJob>;
  /** The same as the shared model names them, for the names in a text. */
  threadJobs: readonly ThreadJob[];
  waiting: WaitingList;
  /** The thread each request of its own chat belongs to, by the prompt's id; one without is in the chat only. */
  ownPlaces: ReadonlyMap<string, string>;
  /** Its questions that wait in a thread. `key`: the row they were asked on. */
  threadQuestions: ReadonlyArray<{ asked: AskedHere; root: string; key: string }>;
  /** The threads where the companion itself waits for your answer. */
  asking: ReadonlySet<string>;
  /** Everything the computer's sessions ask you. */
  prompts: readonly RemotePrompt[];
  cards: readonly RemoteCompanionCard[];
  tab: CompanionTab;
  setTab(tab: CompanionTab): void;
  /** Waiting, with one item open. */
  openWaiting(key?: string): void;
  /** The item Waiting opens at; cleared once it has. */
  wanted: string | null;
  tookWanted(): void;
  /** The root of the open thread. */
  root: string | null;
  /** `write`: with the message box ready to type in. */
  openThread(root: string, write?: boolean): void;
  openJobThread(job: string): void;
  closeThread(): void;
  /** Changing it puts the cursor in the thread's box. */
  focus: number;
  openSession(job: string): void;
  follows(root: string): boolean;
  /** Null from a computer that keeps no Following. */
  setFollow: ((root: string, follow: boolean) => void) | null;
  /** How many replies of a thread you follow you haven't seen. */
  freshOf(root: string): number;
  /** Where the new part of what is open begins, for as long as you look at it. */
  divider: { key: string; count: number } | null;
  /** The end of what is open is on screen. */
  readEnd(): void;
  /** Goes to a message, in its thread or in the chat. */
  jump(key: string): void;
  /** What Messages has for you, in the order `goToNews` goes through it. */
  news: readonly ChatNews[];
  /** What you hid of it. */
  hidden: NewsMarks;
  /** Hides it until something newer comes in. */
  hideNews(): void;
  /** Goes to the next of `among`: Messages at its message, with its thread open at the first new reply. */
  goToNews(among: readonly ChatNews[]): void;
  /** Goes to the message an item of Waiting came from, with its thread open. */
  goTo(item: WaitingItem): void;
  /** Whether `goTo` has a message to go to, and whether that has a thread. */
  placeOf(item: WaitingItem): 'thread' | 'message' | null;
  /** The message `goTo` looks for is in the part that isn't loaded yet, which loads now. */
  finding: boolean;
  /** The message a thread was opened from that way: Messages shows it behind the thread, and marks it once you are back. */
  landed: string | null;
  /** The first line of what a message says, for a link to it. */
  lineOf(key: string): string;
  /** The row a jump went to, for a moment. */
  flash: string | null;
  question(id: string, action: QuestionAction, reply?: QuestionReply): Promise<boolean>;
  /** An answer can have your own words. */
  ownWords: boolean;
  /** Null from a computer whose Later has no times: a question then only goes away. Undefined brings it back now. */
  putOff: ((item: Pick<WaitingItem, 'key' | 'kind' | 'id'>, until: number | null | undefined) => Promise<boolean>) | null;
  dismiss(item: WaitingItem): void;
  suggestion(id: string, action: 'start' | 'not-now' | 'never'): Promise<void>;
  reviewed(job: string): void;
  /** Null from a computer that can't mark one unread. */
  reviewLater: ((job: string) => void) | null;
  done(job: string): void;
}

export const PhoneDetailedContext = createContext<PhoneDetailed | null>(null);

export function useDetailedChat(): PhoneDetailed {
  const chat = useContext(PhoneDetailedContext);
  if (!chat) throw new Error('Not in a companion’s chat');
  return chat;
}

const tabKeyOf = (companion: ListedCompanion | null) => (companion ? `seshboard.companionTab.${companion.key}` : null);

function readTab(key: string | null): CompanionTab {
  try {
    const stored = key && localStorage.getItem(key);
    return COMPANION_TABS.find((tab) => tab === stored) ?? 'messages';
  } catch {
    return 'messages';
  }
}

const PUT_OFF = 'The user dismissed this. Go on without an answer, or ask again if you can’t.';

/**
 * The state of a companion's chat in Detailed (boards 22 to 24), on the same model as the computer's. A computer from
 * before `REMOTE_FEATURE_COMPANION_THREADS` has the same view, without a time in Later, Edit and Following. Null for a
 * session that isn't a companion's chat. `simple`: it shows as one stream, so reading its end reads every thread.
 */
export function usePhoneDetailed({ client, features, companion, sessions, rows, results, timeOf, loaded, working, cards, now, simple, onOpenSession, hasMore, onOlder }: {
  client: Client;
  features: readonly string[];
  companion: ListedCompanion | null;
  sessions: RemoteSessions;
  rows: readonly PhoneRow[];
  results: Results;
  timeOf: (key: string) => number | null;
  /** Its conversation is here. */
  loaded: boolean;
  /** It works on a turn now. */
  working: boolean;
  cards: readonly RemoteCompanionCard[];
  now: number;
  simple: boolean;
  onOpenSession: ((sessionId: string) => void) | undefined;
  /** The conversation has a part before this one, and what loads it. */
  hasMore: boolean;
  onOlder(): Promise<void>;
}): PhoneDetailed | null {
  const has = (feature: string) => features.includes(feature);
  const { seen, markSeen } = useCompanionSeen(client, features, companion);
  const dismissed = useDismissed();
  const tabKey = tabKeyOf(companion);
  const [tab, setTabState] = useState<CompanionTab>(() => readTab(tabKey));
  const [root, setRoot] = useState<string | null>(() => (companion ? (OPEN_THREADS.get(companion.key) ?? null) : null));
  const [focus, setFocus] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => void (companion && OPEN_THREADS.delete(companion.key)), [companion?.key]);

  const model = useMemo(() => (companion ? detailedChat({ rows, results, companion, timeOf, now }) : null), [companion, rows, results, timeOf, now]);
  const jobs = useMemo(() => new Map(companion ? companionJobs(companion, sessions.sessions).map((job) => [job.id, job]) : []), [companion, sessions.sessions]);
  const named = useMemo(() => (companion ? threadJobs(companion) : []), [companion]);
  const waiting = useMemo((): WaitingList | null => {
    if (!companion) return null;
    const list = companionWaiting(companion, sessions, now, cards);
    const here = (items: WaitingItem[]) => items.filter((item) => !dismissed.has(item.key));
    return { call: here(list.call), look: here(list.look), later: { overdue: here(list.later.overdue), upcoming: here(list.later.upcoming), aside: here(list.later.aside) } };
  }, [companion, sessions, now, cards, dismissed]);

  const own = sessions.prompts.filter((p) => companion?.sessionId && p.sessionId === companion.sessionId);
  const ownPlaces = new Map(model ? own.flatMap((prompt) => ((at) => (at === null ? [] : [[prompt.requestId, at] as const]))(model.placePrompt(prompt))) : []);
  /** The model with where its own requests are, for what goes to them. */
  const placed = model && { ...model, requests: ownPlaces };

  // The first look at a chat with threads: what is there counts as seen.
  const known = loaded && model !== null && seen !== null;
  const lastAt = model?.lastAt;
  useEffect(() => {
    if (known && !(THREADS_SEEN in seen!)) markSeen({ [THREADS_SEEN]: Date.now(), [CHAT_SEEN]: lastAt?.get(CHAT_SEEN) ?? 0 });
  }, [known]);

  // Where the new part begins is read once as you come to it, and stays while you look.
  const place = simple ? null : (root ?? (tab === 'messages' ? CHAT_SEEN : null));
  const held = useRef<string | null>(null);
  const [divider, setDivider] = useState<{ place: string; key: string; count: number } | null>(null);
  useEffect(() => {
    if (!known || held.current === place) return;
    held.current = place;
    const thread = root === null ? null : model!.asks.threads.get(root);
    const from = place === null || !(THREADS_SEEN in seen!) ? null : root === null ? newInChat(model!, seen![CHAT_SEEN] ?? 0) : thread ? newInThread(model!, thread, threadSeen(root, seen!)) : null;
    setDivider(from && { place: place!, ...from });
  }, [known, place]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1_500);
    return () => clearTimeout(timer);
  }, [flash]);

  const [marks, setMarksState] = useState(() => (companion && NEWS_MARKS.get(companion.key)) || NO_MARKS);
  const [landed, setLanded] = useState<string | null>(null);
  useEffect(() => {
    if (landed === null || root !== null || tab !== 'messages') return;
    setLanded(null);
    setFlash(landed);
  }, [landed, root, tab]);
  // What you go to can be in the part that isn't loaded yet: earlier parts load until its message is here.
  const [looking, setLooking] = useState<WaitingItem | null>(null);
  const loadingOlder = useRef(false);
  const [loads, setLoads] = useState(0);
  const arrive = useRef<(item: WaitingItem) => void>(() => {});
  useEffect(() => {
    if (!looking || !model || !loaded) return;
    if (hasMore && !placeOfWaiting(placed!, looking)) {
      if (!client) return void (setLooking(null), toast('Not connected', { tone: 'error' }));
      // One part at a time, also when a message comes in meanwhile.
      if (loadingOlder.current) return;
      loadingOlder.current = true;
      onOlder()
        .catch((error: Error) => (setLooking(null), toast(error.message, { tone: 'error' })))
        .finally(() => {
          loadingOlder.current = false;
          setLoads((n) => n + 1);
        });
      return;
    }
    setLooking(null);
    arrive.current(looking);
  }, [looking, model, loaded, hasMore, loads]);

  if (!companion || !model || !waiting) return null;
  const threads = has(REMOTE_FEATURE_COMPANION_THREADS);
  const fail = (error: Error) => toast(error.message, { tone: 'error' });
  /** Asks the computer something; whether it went through. */
  const ask = (run: (client: NonNullable<Client>) => Promise<unknown>): Promise<boolean> =>
    (client ? run(client) : Promise.reject(new Error('Not connected'))).then(() => true, (error: Error) => (fail(error), false));

  const setTab = (next: CompanionTab) => {
    setTabState(next);
    try {
      if (tabKey) localStorage.setItem(tabKey, next);
    } catch {
      // Storage off: for now only.
    }
  };
  const openThread = (next: string, write = false) => {
    setRoot(next);
    if (write) setFocus((n) => n + 1);
  };
  const jump = (key: string) => {
    const row = model.rowOf.get(key) ?? key;
    const inChat = model.main.some((one) => one.key === row);
    const thread = inChat ? null : (model.asks.threadOf.get(key) ?? model.asks.threadOf.get(row) ?? null);
    if (thread) setRoot(thread);
    else {
      setTab('messages');
      setRoot(null);
    }
    setFlash(row);
  };
  const openSession = (id: string) => {
    const job = jobs.get(id);
    if (!job || !opensJob(job, features) || !onOpenSession) {
      if (!isQueuedJob(id)) toast(job?.where ? `That session is on ${job.where}.` : job?.cantSend === 'gone' ? 'That session was deleted.' : 'That session is no longer in this list.');
      return;
    }
    if (root === null) return onOpenSession(id);
    // The open thread's own step back goes first; coming back opens it again.
    OPEN_THREADS.set(companion.key, root);
    setRoot(null);
    setTimeout(() => afterOverlays(() => onOpenSession(id)));
  };
  const question = (questionId: string, action: QuestionAction, reply: QuestionReply = {}) => {
    // Before Later had times, a question could only be answered or put off.
    const can = threads || action === 'answer' ? action : 'not-now';
    return ask((c) => c.call('companion.question', { id: companion.id, questionId, action: can, ...(can === action ? reply : {}) }));
  };
  const done = (id: string) => {
    if (!jobs.get(id)?.listed) return void toast(jobs.get(id)?.where ? `That session is on ${jobs.get(id)!.where}.` : 'That session is already in Done.');
    if (has(REMOTE_FEATURE_COMPANION_SEEN)) markSeen({ [doneKey(id)]: Math.max(Date.now(), jobs.get(id)!.at) });
    else void ask((c) => c.call('session.setFlags', { sessionId: id, archived: true }));
  };
  const respond = (requestId: string, decision: PermissionDecision) => client!.call('session.respond', { requestId, decision });
  const resolve = async (item: WaitingItem) => {
    if (!client) throw new Error('Not connected');
    if (item.kind === 'question') return client.call('companion.question', { id: companion.id, questionId: item.id, action: threads ? 'dismiss' : 'not-now' });
    if (item.kind === 'suggestion') return client.call('companion.suggestion', { id: companion.id, suggestionId: item.id, action: 'not-now' });
    if (item.kind === 'card') return client.call('companion.cardAction', { id: companion.id, cardId: item.id, action: 'later' });
    if (item.kind === 'look' || !sessions.prompts.some((p) => p.requestId === item.id)) return done(item.job ?? item.id);
    return respond(item.id, { behavior: 'deny', message: item.kind === 'own' ? 'The user dismissed this.' : PUT_OFF });
  };
  const follows = (key: string) => {
    const thread = model.asks.threads.get(key);
    return thread ? followsThread(thread, companion.follows?.[key]) : true;
  };
  const freshOf = (key: string) => {
    const thread = model.asks.threads.get(key);
    return thread && seen && THREADS_SEEN in seen && follows(key) ? freshReplies(thread, threadSeen(key, seen)) : 0;
  };
  const news = simple || !known ? [] : chatNews({ ...model, requests: ownPlaces, waiting, seenAt: (key) => (THREADS_SEEN in seen! && follows(key) ? threadSeen(key, seen!) : Infinity), complete: !hasMore });
  const setMarks = (next: typeof marks) => {
    NEWS_MARKS.set(companion.key, next);
    setMarksState(next);
  };
  /** Shows a message in Messages, and its thread over it: at the first new reply, else at what waits. */
  const show = (place: { key: string; thread: string | null }, waits: WaitingItem | null) => {
    if (place.thread === null) return jump(place.key);
    setTab('messages');
    setLanded(chatRowOf(model, new Map(model.main.map((one, i) => [one.key, i])), place.thread));
    openThread(place.thread);
    // At a question nothing newer follows; anything else that waits is at the thread's end, where it opens.
    if (waits?.kind === 'question' && place.key !== place.thread && !freshOf(place.thread)) setFlash(place.key);
  };
  const hasMessage = (item: WaitingItem) => item.kind !== 'own' && item.kind !== 'suggestion';
  const goTo = (item: WaitingItem) => {
    const place = placeOfWaiting(placed!, item);
    if (place) return show(place, item);
    if (hasMore && hasMessage(item)) {
      setTab('messages');
      return setLooking(item);
    }
    if (item.job) return openSession(item.job);
    toast('That message is no longer in this chat');
  };
  arrive.current = goTo;
  const threadQuestions = askedInThreads(model);
  return {
    companion,
    client,
    features,
    now,
    chat: model,
    replying: replyingIn(model.asks, working),
    jobs,
    threadJobs: named,
    waiting,
    ownPlaces,
    threadQuestions,
    asking: new Set([...ownPlaces.values(), ...threadQuestions.map((one) => one.root)]),
    prompts: sessions.prompts,
    cards,
    tab,
    setTab,
    openWaiting: (key) => {
      setRoot(null);
      setWanted(key ?? null);
      setTab('waiting');
    },
    wanted,
    tookWanted: () => setWanted(null),
    root,
    openThread,
    openJobThread: (job) => {
      const found = model.asks.rootOf.get(job);
      if (found) openThread(found);
      else openSession(job);
    },
    closeThread: () => setRoot(null),
    focus,
    openSession,
    follows,
    setFollow: threads ? (key, follow) => void ask((c) => c.call('companion.follow', { id: companion.id, root: key, follow })) : null,
    freshOf,
    divider: divider?.place === place ? divider : null,
    readEnd: () => {
      if (!known || document.visibilityState !== 'visible') return;
      if (simple) {
        const all = Math.max(0, ...model.lastAt.values());
        markSeen({ [CHAT_SEEN]: all, [THREADS_SEEN]: all });
      } else if (root !== null) markSeen({ [threadSeenKey(root)]: model.lastAt.get(root) ?? 0 });
      else if (tab === 'messages') markSeen({ [CHAT_SEEN]: model.lastAt.get(CHAT_SEEN) ?? 0 });
    },
    jump,
    news,
    hidden: marks.hidden,
    hideNews: () => setMarks({ ...marks, hidden: newsMarks(news) }),
    goToNews: (among) => {
      const step = nextNews(among, marks.been);
      if (!step) return;
      setMarks({ ...marks, been: step.been });
      if (step.next.row === null) goTo(step.next.waits!);
      else show(step.next, step.next.waits);
    },
    goTo,
    placeOf: (item) => {
      const place = placeOfWaiting(placed!, item);
      return place ? (place.thread === null ? 'message' : 'thread') : hasMore && hasMessage(item) ? 'message' : null;
    },
    finding: looking !== null,
    landed,
    lineOf: (key) => firstLineOf(model.rootRow(key)),
    flash,
    question,
    ownWords: has(REMOTE_FEATURE_COMPANION_OWN_ANSWER),
    putOff: threads
      ? (item, until) => (item.kind === 'question' ? (until === undefined ? question(item.id, 'open') : question(item.id, 'later', { until })) : ask((c) => c.call('companion.later', { id: companion.id, item: item.key, ...(until === undefined ? {} : { until }) })))
      : null,
    dismiss: (item) => dismissLater(item.key, item.title, () => resolve(item)),
    suggestion: async (id, action) => {
      if (await ask((c) => c.call('companion.suggestion', { id: companion.id, suggestionId: id, action }))) toast(action === 'start' ? `Sent to ${companion.name}` : action === 'never' ? 'It won’t suggest that again' : 'Put away for now');
    },
    reviewed: (job) => void ask((c) => c.call('session.markRead', { sessionId: job })),
    reviewLater: has(REMOTE_FEATURE_MARK_UNREAD) ? (job) => void ask((c) => c.call('session.markUnread', { sessionId: job })) : null,
    done,
  };
}
