import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Copy, CornerDownLeft, FileDiff, LoaderCircle, MessageCircleQuestion, MoreHorizontal, Send, Square, X, Zap } from 'lucide-react';
import { BlockedCard } from './BlockedCard.tsx';
import { agentName, apiRetryLine, blockedNotices, type ApiRetry, PARENT_PLACEHOLDER, PROVIDER_NAMES, canvasChangeCall, REMOTE_FEATURE_COMPANION_RELAY, REMOTE_FEATURE_COMPANION_SEEN, REMOTE_FEATURE_COMPANION_SIMPLE, REMOTE_FEATURE_COMPANION_CARDS, REMOTE_FEATURE_COMPANION_OWN_ANSWER, REMOTE_FEATURE_THREAD_RELAY, REMOTE_FEATURE_COMPANIONS, REMOTE_FEATURE_FILES, REMOTE_FEATURE_PIPELINES, REMOTE_FEATURE_PROJECT_FILES, REMOTE_FEATURE_PROVIDER_EFFORT, REMOTE_FEATURE_QUEUE_MOVE, REMOTE_FEATURE_QUEUE_SEND_NOW, REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY, REMOTE_FEATURE_STOP_ON_DONE, remoteOrchestratorOf, remoteOrchestratorOfWorker, replyToStepPlaceholder, waitsOnStep, type CatchUp, type PlainPlaces, type Effort, type RemoteModel, type RemotePermissionMode, type JobFilterState, type QueuedMessage, type RemoteCompanionAsk, type RemoteCompanionRelay, type RemoteLimitStanding, type RemoteFile, type RemoteImage, type RemoteMessage, type RemoteOptions, type RemoteSessions, type SendMode } from '@seshboard/protocol/remote-client';
import { backgroundLine, doneQuestion, inBackground } from '../lib/background.ts';
import { useReceivedRetry } from '../lib/receivedRetry.ts';
import { runsOf } from '../lib/runs.ts';
import { RunBar, RunPipelineSheet, RunSheet } from './RunParts.tsx';
import { AgentLinksBar, BackToOrchestrator, OrchestratorBar, OrchestratorSheet, overviewOf } from './OrchestratorParts.tsx';
import { CompanionActivityBar, CompanionActivitySheet, CompanionAskView, CompanionNotesSheet, RenameCompanionSheet, StartedByCompanion, SuggestionCards } from './CompanionParts.tsx';
import { companionLine, companionOwning, companionPanelView, companionStarting, listCompanions, withCompanionAsks, type ListedCompanion } from '../lib/companions.ts';
import { asksSomething, catchUpView, commitTitle, showsCatchUp } from '../lib/catchUp.ts';
import { useCatchUpFirst } from '../lib/catchUpChoice.ts';
import { clearDraft, loadDraft, saveDraft, type DraftKey } from '../lib/drafts.ts';
import { transcriptItems } from '../lib/steps.ts';
import { appendMessages, applyStream, applyUpdate, NOT_STREAMING, prependMessages, resultsByCall, type Streaming } from '../lib/transcript.ts';
import type { Client } from './Connected.tsx';
import { ItemView, type ReplyChat } from './MessageView.tsx';
import { PhoneVisualContext, VisualResizedContext, type PhoneVisualHost } from './PhoneVisual.tsx';
import { PhoneHeaderJobs, PhoneTrayRow, PhoneTraySheet, usePhoneTray, type PhoneAnswer, type PhoneQuestion } from './PhoneJobTray.tsx';
import { PhoneQuote, PhoneRelayRow, PhoneReplyStrip, SwipeToReply } from './CompanionReplyParts.tsx';
import { PhoneCompanionCards, PhoneDuties, PhoneWaitingFold, usePhoneCards } from './CompanionCards.tsx';
import { phoneCards, phoneWaitingLine } from '../lib/companionCards.ts';
import { companionPhoneJobs, phoneAnswerQuotes, phoneItemFacts, phoneJobReplyDraft, phoneJobSteps, phoneMoveOn, phoneJobsMentioned, phoneCardLine, phoneKeyOf, phoneJobStarts, phoneJobTags, phoneOverview, phoneReplySend, phoneReplyTarget, phoneSeenAfter, phoneBaselineSeen, phoneThreadMessage, phoneThreadSend, phoneTrayNews, phoneSeenThrough, phoneMessageHeaders, type PhoneReplyDraft, type PhoneThreadTarget } from '../lib/companionReplies.ts';
import { PhoneJobCard, PhoneSendTo, PhoneThreadHeader } from './CompanionOverview.tsx';
import { replyExcerpt, startOfDay } from '@seshboard/protocol/remote-client';
import { ReadSheet } from './ReadSheet.tsx';
import { PhoneCanvasChange, SimpleConversation, type PhoneSimpleChat } from './SimpleChat.tsx';
import { SelectionQuote } from './SelectionQuote.tsx';
import { newSessionPrompt } from '../lib/quote.ts';
import { StreamingMarkdown } from './Markdown.tsx';
import { formatDuration, turnStart, workingLabel } from '../lib/working.ts';
import { turnEnds, turnLine } from '../lib/turns.ts';
import { answer } from './answer.ts';
import { CatchUpCard, CatchUpStrip } from './CatchUpCard.tsx';
import { ChangesSheet, CommitSheet, type ChangesState } from './ChangesSheet.tsx';
import { FileOpenerContext, useFileResolver } from './fileOpener.ts';
import { FileSheet } from './FileSheet.tsx';
import { useNow } from './SessionList.tsx';
import { AnchoredMenu, MenuButton, type MenuItem } from './Menu.tsx';
import { EffortChip, ModeChip, ModelChip, ModelModeChip, ProviderSessionChips, type ProviderChoices } from './OptionChips.tsx';
import { providerEffortLevels, providerModelKnown, providerProfileOf } from '../lib/providerChips.ts';
import { lastReply, turnPrompt } from '../lib/promptTitle.ts';
import { continueListKey } from '../lib/listEdit.ts';
import { offeredReply, replyLabel, takesReply } from '../lib/quickReply.ts';
import { startState } from '../lib/newOptions.ts';
import { waitingLines } from '../lib/prompts.ts';
import { DockedPrompt } from './PermissionCard.tsx';
import { WorkingPanel } from './WorkingPanel.tsx';
import { toast } from './Toasts.tsx';
import { stopSpeaking } from './ReadAloud.tsx';
import { useFinePointer, useMedia } from '../lib/media.ts';
import { useVisualViewport } from './useVisualViewport.ts';
import { AttachButton, AttachmentTray, useAttachments } from './Attachments.tsx';
import { autoFace, MODE_DOT, MODE_SHORT, modelLabel, PROFILE_DOT, sessionCan, takesEffort } from '../lib/options.ts';
import { ChangesPanel, panelWasOpen, rememberPanel } from './ChangesPanel.tsx';
import { AskPanel, AskSheet } from './AskPanel.tsx';
import { BackgroundTasks } from './BackgroundTasks.tsx';
import { LimitNotice } from './LimitNotice.tsx';
import { closeAsk, openAsk, useSessionAsk } from './askStore.ts';
import { withQuote, withText } from '../lib/ask.ts';
import { SEND_MODES, SEND_MODES_NOTE, sendKey } from '../lib/sendMode.ts';
import { keys, MAC } from '../lib/platform.ts';
import { Button, ComputerTag, RoundButton, STATUS_LABEL, StatusDot } from './ui.tsx';
import { TriggerOrigin } from './TriggerOrigin.tsx';

const PAGE = 50;
/** The job each companion's chat shows, by its list key: kept while the app runs, not across a restart. */
const JOB_FILTERS = new Map<string, string>();
/** By a companion's chat: the message to go to once it opens (a job's "Started by" line, board 16), by its uuid. */
const START_JUMPS = new Map<string, string>();

/** What goes in the message box: Ask Claude to fix… replaces what is there, Quote in message adds to it. */
type Fill = { text: string; id: number; quote?: boolean; /** After what is in the box, not in its place (a visual's button). */ append?: boolean };

/** The connection dropped while it was asked: the banner says so, not an error line. */
const lostConnection = (error: unknown) => (error as { code?: string }).code === 'DISCONNECTED';

/**
 * One session: its conversation (the last page, older pages on request, live updates), what Claude is writing, the
 * prompts it waits on (docked above the message box), Up next and the message box. A finished session starts with its
 * catch-up, the conversation folded under it. After a reconnect it resumes after the last message it has.
 */
export function SessionView({
  client,
  features,
  sessionId,
  sessions,
  banner,
  lead,
  onLeave,
  onRefresh,
  wide = false,
  initialChanges = false,
  computerName,
  computerId,
  onOpenSession,
  onMoved,
  onNewSession,
}: {
  client: Client;
  /** The paired computer it is on (drafts are kept per computer). */
  computerId: string;
  /** What the computer takes beyond what every version does (its hello). */
  features: readonly string[];
  sessionId: string;
  sessions: RemoteSessions;
  banner: ReactNode;
  /** In the header's left corner: the drawer button on a phone, the sidebar's toggle where it can fold. */
  lead: ReactNode;
  /** Back to the list (after Archive): the back gesture on a phone, the empty view on a wide screen. */
  onLeave: () => void;
  onRefresh: () => void;
  /** A wide screen: the header has the model and mode, Changes and Stop, and the prompt's buttons show their keys. */
  wide?: boolean;
  /** Opened from a card's Changes: Changes open from the start. */
  initialChanges?: boolean;
  /** The computer it runs on, with more than one paired: the header says it. */
  computerName?: string | undefined;
  /** Opens another session (or run row) of this computer: a pipeline run's parent or one of its steps. */
  onOpenSession?: (sessionId: string) => void;
  /** The session went on under another id (/clear): show that one. */
  onMoved?: (sessionId: string) => void;
  /** New session from a selection: New session in `projectId`, with `prompt` in its box. */
  onNewSession?: (prompt: string, projectId: string | null) => void;
}) {
  const session = sessions.sessions.find((s) => s.id === sessionId) ?? null;
  // Pipelines (#179): the run this session started, or the run and step it is a sub-session of.
  const takesPipelines = features.includes(REMOTE_FEATURE_PIPELINES);
  const runs = runsOf(sessions, sessionId);
  const runState = runs.parent ?? runs.step?.state ?? null;
  const [runSheet, setRunSheet] = useState(false);
  /** The file a path in Claude's text opened; paths are links only when the computer reads its sessions' files. */
  const [file, setFile] = useState<string | null>(null);
  const readsFiles = features.includes(REMOTE_FEATURE_FILES);
  const fileResolver = useFileResolver(client, sessionId, features.includes(REMOTE_FEATURE_PROJECT_FILES));
  const fileOpener = useMemo(() => (readsFiles ? { open: setFile, resolver: fileResolver } : null), [readsFiles, fileResolver]);
  const [pipelineSheet, setPipelineSheet] = useState(false);
  const listed = new Set(sessions.sessions.map((s) => s.id));
  // The orchestrator this session is, with its overview, or the one that started it (docs/orchestrator.md).
  const orchestrator = remoteOrchestratorOf(sessions.orchestrators, sessionId);
  const overview = useMemo(() => (orchestrator ? overviewOf(orchestrator, sessions) : null), [orchestrator, sessions]);
  const [overviewSheet, setOverviewSheet] = useState(false);
  const startedBy = orchestrator ? null : remoteOrchestratorOfWorker(sessions.orchestrators, sessionId);
  const startedByTitle = startedBy && listed.has(startedBy.sessionId) ? (sessions.sessions.find((s) => s.id === startedBy.sessionId)?.title ?? 'Orchestrator') : null;
  // Companions (#424): the one whose chat this is (its menu has Rename, Pause and Notes), or the one that started it.
  const companionList = useMemo(() => listCompanions([{ id: computerId, sessions }]), [computerId, sessions]);
  const ownCompanion = companionOwning(companionList, `${computerId}:${sessionId}`);
  /** A companion's chat on a phone: as few bars around the messages as it can (its Activity is in the ⋯ menu). */
  const calm = Boolean(ownCompanion) && !wide;
  // Simple chat: its Chat style on the computer, until you pick Show details for this visit.
  const simpleStyle = ownCompanion?.chatStyle === 'simple' && features.includes(REMOTE_FEATURE_COMPANION_SIMPLE);
  const [detailed, setDetailed] = useState(false);
  useEffect(() => setDetailed(false), [sessionId]);
  const simple = simpleStyle && !detailed;
  const starter = ownCompanion ? null : companionStarting(companionList, `${computerId}:${sessionId}`);
  const [companionSheet, setCompanionSheet] = useState<'rename' | 'activity' | { notes: string | null } | null>(null);
  // Its Activity, from this computer's list (the keys are the list's, `<computer>:<id>`).
  const activity = useMemo(() => {
    if (!ownCompanion) return null;
    const keyed = sessions.sessions.map((s) => ({ ...s, id: `${computerId}:${s.id}` }));
    return companionPanelView(ownCompanion, keyed, sessions.prompts.map((p) => ({ sessionId: `${computerId}:${p.sessionId}` })), Date.now());
  }, [ownCompanion, sessions, computerId]);
  const [activityTokens, setActivityTokens] = useState<{ today: number; week: number } | null>(null);
  useEffect(() => {
    if (companionSheet !== 'activity' || !ownCompanion || !client) return;
    void client.call('companion.activity', { id: ownCompanion.id }).then(setActivityTokens, () => setActivityTokens(null));
  }, [companionSheet, ownCompanion?.id, client]);
  const unkey = (key: string) => key.slice(computerId.length + 1);
  /** Answers one of its suggestions; Start sends it to the companion, whose chat this is. */
  const answerSuggestion = (id: string, action: 'start' | 'not-now' | 'never') =>
    client && ownCompanion
      ? client.call('companion.suggestion', { id: ownCompanion.id, suggestionId: id, action }).then(
          () => toast(action === 'start' ? `Sent to ${ownCompanion.name}` : action === 'never' ? 'It won’t suggest that again' : 'Put away for now'),
          (e: Error) => void fail(e),
        )
      : Promise.resolve();
  const suggestionCards = ownCompanion?.suggestions?.length ? <SuggestionCards name={ownCompanion.name} suggestions={ownCompanion.suggestions} onAnswer={answerSuggestion} /> : null;
  // Its cards (#424, board 23): its brief, proposed duties and changes, what it did on its own, drafts.
  const cardsOn = Boolean(ownCompanion) && features.includes(REMOTE_FEATURE_COMPANION_CARDS);
  const companionCards = usePhoneCards(client, ownCompanion?.id ?? null, cardsOn);
  const shownCards = cardsOn && client ? phoneCards(companionCards, Date.now()) : [];
  /** A phone folds both into one line over the messages. */
  const waitingLine = calm ? phoneWaitingLine(ownCompanion?.suggestions ?? [], shownCards) : null;
  const cardStrip = client && ownCompanion && shownCards.length ? <PhoneCompanionCards client={client} companionId={ownCompanion.id} name={ownCompanion.name} cards={companionCards} onOpenSession={onOpenSession} /> : null;
  const runParentId = runs.step && !runs.parent ? (runs.step.state.run.parentSessionId ?? runs.step.state.run.id) : null;
  const canOpenParent = runParentId !== null && (listed.has(runParentId) || runs.step?.state.run.parentSessionId === null);
  const stepName = runs.step ? runs.step.state.run.pipeline.steps[runs.step.index]?.name : undefined;
  // A companion's own chat names the companion in its box, whatever agent runs it.
  const idlePlaceholder = simple && ownCompanion ? `Message ${ownCompanion.name}` : ownCompanion ? `Message ${ownCompanion.name}, or start a new job` : runs.parent ? PARENT_PLACEHOLDER : runs.step && waitsOnStep(runs.step.state, runs.step.index, runs.step.round) ? replyToStepPlaceholder(stepName ?? 'the step') : undefined;
  const prompts = sessions.prompts.filter((p) => p.sessionId === sessionId);
  const [messages, setMessages] = useState<RemoteMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [streaming, setStreaming] = useState<Streaming>(NOT_STREAMING);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  /** How the session stands with its profile's usage limit; null while it isn't at one. */
  const [limit, setLimit] = useState<RemoteLimitStanding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  // What you asked companions from here (`@Nova …`) and their answers, apart from the transcript.
  const [companionAsks, setCompanionAsks] = useState<RemoteCompanionAsk[]>([]);
  const takesAsks = features.includes(REMOTE_FEATURE_COMPANIONS);
  useEffect(() => {
    setCompanionAsks([]);
    if (!client || !takesAsks) return;
    let live = true;
    // An older computer has no `companion.asks`: nothing to show.
    void client.call('companion.asks', { sessionId }).then((r) => live && setCompanionAsks(r.asks), () => {});
    const off = client.on('companion.asks', (event) => event.sessionId === sessionId && setCompanionAsks(event.asks));
    return () => {
      live = false;
      off();
    };
  }, [client, sessionId, takesAsks]);
  // Replies in a companion's chat (#424, board 10): the one being written, the job its chips show (kept while the app
  // runs), and the replies sent straight to a session.
  const [replyDraft, setReplyDraft] = useState<PhoneReplyDraft | null>(null);
  useEffect(() => setReplyDraft(null), [sessionId]);
  const [jobFilter, setJobFilterState] = useState<string | null>(() => (ownCompanion ? (JOB_FILTERS.get(ownCompanion.key) ?? null) : null));
  const setJobFilter = (job: string | null) => {
    if (ownCompanion) job ? JOB_FILTERS.set(ownCompanion.key, job) : JOB_FILTERS.delete(ownCompanion.key);
    setJobFilterState(job);
  };
  const [relays, setRelays] = useState<RemoteCompanionRelay[]>([]);
  const chatOn = Boolean(ownCompanion) && features.includes(REMOTE_FEATURE_COMPANION_RELAY);
  useEffect(() => {
    setRelays([]);
    if (!client || !chatOn) return;
    let live = true;
    // An older computer has no `companion.relays`: nothing to show.
    void client.call('companion.relays', { sessionId }).then((r) => live && setRelays(r.relays), () => {});
    const off = client.on('companion.relays', (event) => event.sessionId === sessionId && setRelays(event.relays));
    return () => {
      live = false;
      off();
    };
  }, [client, sessionId, chatOn]);
  const [changes, setChanges] = useState<ChangesState | null>(null);
  const ask = useSessionAsk(sessionId);
  /** At 1280px and wider Changes is a panel on the right (remembered in this browser); below that, a sheet. */
  const panelFits = useMedia('(min-width: 1280px)') && wide;
  const [panel, setPanel] = useState(() => (initialChanges || panelWasOpen()));
  /** Ask takes the right side while it is open; Changes comes back when it closes. */
  const panelOpen = panelFits && panel && !ask.open;
  const [sheet, setSheet] = useState<'changes' | 'commit' | null>(() => (initialChanges && !(wide && window.matchMedia('(min-width: 1280px)').matches) ? 'changes' : null));
  const [unfolded, setUnfolded] = useState(false);
  /** Settings › Projects and sessions › Show catch-up first (this device); off, the strip opens the card. */
  const catchUpFirst = useCatchUpFirst();
  const [catchUpOpen, setCatchUpOpen] = useState(false);
  /** The turn committed from here, so its card says Committed. */
  const [committed, setCommitted] = useState<string | null>(null);
  const [fill, setFill] = useState<Fill | null>(null);
  const [options, setOptions] = useState<RemoteOptions | null>(null);
  const now = useNow();
  /** The message box has focus on a touch screen: the keyboard is up. */
  const [typing, setTyping] = useState(false);
  const fine = useFinePointer();
  // On an iPhone the view takes what the keyboard leaves, so the box stays above it (`lib/viewport.ts`).
  const frame = useVisualViewport(typing && !wide);
  const lastUuid = useRef<string | undefined>(undefined);
  lastUuid.current = messages.at(-1)?.uuid;

  // Load (or resume) and watch whenever the connection is (re)made.
  useEffect(() => {
    if (!client) return;
    let live = true;
    /**
     * The watch starts with the whole transcript (a `replace`), and the page asked for first can land after it: the
     * page was read earlier, so it may miss what came since (your first message in a new session), and later updates
     * only append. Once a replace is in, the page has nothing to add.
     */
    let whole = false;
    const after = lastUuid.current;
    void client
      .call('transcript.get', { sessionId, limit: PAGE, ...(after ? { after } : {}) })
      .then((page) => {
        if (!live || whole) return;
        setMessages((current) => (page.reset || !after ? page.messages : appendMessages(current, page.messages)));
        if (page.reset || !after) setHasMore(page.hasMore);
      })
      .catch((e: Error) => live && !lostConnection(e) && setError(e.message));
    void client.call('transcript.watch', { sessionId }).catch(() => {});
    const offs = [
      client.on('transcript.updated', (update) => {
        if (update.sessionId !== sessionId) return;
        if (update.mode === 'replace') {
          whole = true;
          setHasMore(false);
        }
        setMessages((current) => applyUpdate(current, update));
      }),
      client.on('session.stream', (delta) => delta.sessionId === sessionId && setStreaming((current) => applyStream(current, delta))),
      client.on('upNext.changed', (event) => event.sessionId === sessionId && setQueue(event.queue)),
      client.on('session.idChanged', (event) => event.from === sessionId && onMoved?.(event.to)),
      client.on('limits.changed', (event) => event.sessionId === sessionId && setLimit(event.limit)),
      client.on('catchup.changed', (event) => event.sessionId === sessionId && setCatchUp(event.catchUp)),
    ];
    void client.call('catchup.get', { sessionId }).then((r) => live && setCatchUp(r.catchUp), () => {});
    return () => {
      live = false;
      offs.forEach((off) => off());
      void client.call('transcript.unwatch', { sessionId }).catch(() => {});
    };
  }, [client, sessionId]);

  // Opening a session reads it, as on the computer; so does news arriving while it is open.
  const unread = session?.unread ?? false;
  useEffect(() => {
    if (client && unread && document.visibilityState === 'visible') void client.call('session.markRead', { sessionId }).catch(() => {});
  }, [client, sessionId, unread]);

  // What changed in its checkout: again whenever a turn ends (the status leaves working) or a new catch-up comes.
  const status = session?.status;
  const loadChanges = () => {
    if (!client) return;
    void client.call('changes.get', { sessionId }).then(setChanges, (e: Error) => setChanges({ files: [], branch: null, error: e.message }));
  };
  // A session running in Seshboard can change its model and mode from here: the chips need the lists.
  const running = session?.permissionMode != null;
  useEffect(() => {
    // Another provider's session too: what its provider can do there (Ask) is in its profiles.
    if (client && (running || session?.provider) && !options) void client.call('options.get', {}).then(setOptions, () => {});
  }, [client, running, options, session?.provider]);
  const profile = session?.profile ?? null;
  // Another provider's model list (its profile's own order, hidden ones left out): asked once its session runs here.
  const providerProfile = providerProfileOf(options, session ?? null);
  const providerProfileId = running ? (providerProfile?.id ?? null) : null;
  const [providerModels, setProviderModels] = useState<{ profileId: string; models: RemoteModel[]; hidden: RemoteModel[]; problem: string | null } | null>(null);
  const askProviderModels = (profileId: string) =>
    void client?.call('providers.ready', { profileId }).then(
      (result) => setProviderModels({ profileId, models: result.models, hidden: result.hidden ?? [], problem: result.problem }),
      () => {},
    );
  useEffect(() => {
    if (providerProfileId) askProviderModels(providerProfileId);
  }, [client, providerProfileId]);
  // A model the list lacks (changed in Settings since it was asked) asks again once, per profile and model.
  const askedFor = useRef(new Set<string>());
  const sessionModel = session?.model ?? null;
  useEffect(() => {
    if (!providerProfileId || providerModels?.profileId !== providerProfileId || providerModelKnown(providerModels.models, providerModels.hidden, sessionModel)) return;
    const key = `${providerProfileId}\n${sessionModel}`;
    if (askedFor.current.has(key)) return;
    askedFor.current.add(key);
    askProviderModels(providerProfileId);
  }, [providerProfileId, providerModels, sessionModel]);

  const turnEnded = status !== 'working';
  useEffect(loadChanges, [client, sessionId, turnEnded, catchUp?.turnId]);

  // What Claude was writing is in the transcript once its turn moves on.
  useEffect(() => setStreaming(NOT_STREAMING), [messages.length]);

  const loadOlder = async () => {
    const before = messages[0]?.uuid;
    if (!client || !before) return;
    const page = await client.call('transcript.get', { sessionId, before, limit: PAGE });
    setMessages((current) => prependMessages(current, page.messages));
    setHasMore(page.hasMore);
  };

  const working = session?.status === 'working';
  // Claude Code retries a failed API call: the line counts the wait down from when the phone heard of it, not from the computer's clock.
  const retry = useReceivedRetry(working ? session?.apiRetry : null);
  /** Its turn ended but a task it started still runs: still at work, so no catch-up yet. */
  const background = inBackground(session);
  const tasks = session?.background ?? [];
  const results = useMemo(() => resultsByCall(messages), [messages]);
  // Each item's job, the jobs for the filter, and what a reply needs (a companion's own chat only).
  const chat = useMemo(() => {
    if (!ownCompanion || !takesAsks) return null;
    const items = transcriptItems(messages);
    const tags = phoneJobTags(items, ownCompanion.started, results, ownCompanion.startedSessions ?? []);
    const titles = new Map(sessions.sessions.map((s) => [s.id, s.title]));
    // Its jobs with their lanes, starts, pull requests, pending work and Done, as the computer says them.
    const jobs = companionPhoneJobs(ownCompanion, sessions.sessions);
    const starts = phoneJobStarts(items, tags);
    // When each job's newest message came, for the tray's NEW dots and what counts as seen.
    const times = new Map(messages.map((m) => [m.uuid, m.timestamp]));
    const timeOf = (key: string) => times.get(key.split(':')[0]!) ?? null;
    const cards = phoneOverview(items, (i) => tags.get(i.key) ?? null, starts, (i) => phoneItemFacts(i, timeOf(i.key)), {});
    const lastAt = new Map<string, number | null>();
    const newsAt = new Map<string, number | null>();
    const counts = new Map<string, number>();
    for (const c of cards) if (c.kind === 'job-card') (lastAt.set(c.job, c.lastAt), newsAt.set(c.job, c.newsAt), counts.set(c.job, c.count));
    return { items, tags, starts, answers: phoneAnswerQuotes(items), titles, jobs, lastAt, newsAt, counts, timeOf };
  }, [ownCompanion, takesAsks, messages, sessions, results]);
  // What you have seen of each job here (by the companion), on this phone: NEW on its card and the tray's dots.
  // What you have seen of its jobs: the computer's (shared with its windows), or this phone's own from a computer
  // without it. The first look marks what is there as seen.
  const seenOnComputer = features.includes(REMOTE_FEATURE_COMPANION_SEEN);
  const seenKey = ownCompanion ? `seshboard.companionSeen.${ownCompanion.key}` : null;
  const [seen, setSeen] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    setSeen(null);
    if (!ownCompanion || !takesAsks) return;
    if (seenOnComputer && client) {
      let live = true;
      void client.call('companion.seen', { id: ownCompanion.id }).then((r) => live && setSeen(r.seen), () => live && setSeen({}));
      const off = client.on('companion.seen', (event) => event.id === ownCompanion.id && setSeen(event.seen));
      return () => {
        live = false;
        off();
      };
    }
    try {
      const stored = seenKey ? localStorage.getItem(seenKey) : null;
      setSeen(stored ? (JSON.parse(stored) as Record<string, number>) : {});
    } catch {
      // Storage off: start from nothing.
      setSeen({});
    }
  }, [ownCompanion?.id, seenOnComputer, client, takesAsks]);
  const saveSeen = (next: Record<string, number>) => {
    setSeen(next);
    if (!ownCompanion) return;
    if (seenOnComputer && client) {
      const changed = Object.fromEntries(Object.entries(next).filter(([job, at]) => at !== seen?.[job]));
      void client.call('companion.markSeen', { id: ownCompanion.id, seen: changed }).catch(() => {});
      return;
    }
    try {
      if (seenKey) localStorage.setItem(seenKey, JSON.stringify(next));
    } catch {
      // Storage off: seen for now only.
    }
  };
  useEffect(() => {
    if (!seen || !chat) return;
    const base = phoneBaselineSeen(seen, chat.lastAt);
    if (base) saveSeen(base);
  }, [seen === null, chat === null]);
  const markSeen = (job: string) => {
    if (!seen || !chat) return;
    const next = phoneSeenAfter(seen, job, chat.lastAt.get(job) ?? null);
    if (next) saveSeen(next);
  };
  // The open thread counts as seen, also when something new comes in while it is open.
  useEffect(() => {
    if (jobFilter) markSeen(jobFilter);
  }, [jobFilter, chat, seen === null]);
  // The job tray (board 17): its states with counts above the box, a state's cards in a sheet, NEW dots from `seen`.
  const questions = useMemo<PhoneQuestion[]>(() => ownCompanion?.questions ?? [], [ownCompanion?.questions]);
  const tray = usePhoneTray(chat?.jobs ?? [], questions);
  const trayNews = useMemo(() => (chat && seen ? phoneTrayNews(chat.jobs.filter((j) => j.id !== jobFilter), chat.newsAt, seen) : { jobs: new Set<string>(), states: new Set<JobFilterState>() }), [chat, seen, jobFilter]);
  const [traySheet, setTraySheet] = useState<JobFilterState | null>(null);
  const answerQuestion = client && ownCompanion?.questions
    ? async (questionId: string, answer: PhoneAnswer) => {
        try {
          await client.call('companion.question', { id: ownCompanion.id, questionId, ...(answer === null ? { action: 'not-now' as const } : { action: 'answer' as const, ...answer }) });
          return true;
        } catch (e) {
          fail(e as Error);
          return false;
        }
      }
    : null;
  // A job's thread is its session's own chat, full screen (board 16): picking a job opens it, where the phone lists it.
  const openJob = (job: string | null) => {
    if (job && onOpenSession && listed.has(job)) {
      markSeen(job);
      onOpenSession(job);
      return;
    }
    setJobFilter(job);
  };
  // In a job's own chat: where its box sends (the session, or its companion), remembered per companion on this phone.
  const targetKey = starter ? `seshboard.companionThreadTarget.${starter.key}` : null;
  const [threadTarget, setThreadTargetState] = useState<PhoneThreadTarget>('session');
  useEffect(() => {
    try {
      setThreadTargetState(targetKey && localStorage.getItem(targetKey) === 'companion' ? 'companion' : 'session');
    } catch {
      setThreadTargetState('session');
    }
  }, [targetKey]);
  const setThreadTarget = (target: PhoneThreadTarget) => {
    setThreadTargetState(target);
    try {
      if (targetKey) localStorage.setItem(targetKey, target);
    } catch {
      // Storage off: for now only.
    }
  };
  const jobThread = Boolean(starter) && !session?.readOnly;
  // Previous and next on a job's page: the jobs in its state, in the tray's order, that the phone lists (#424).
  const jobSteps = useMemo(() => {
    if (!starter || !onMoved) return null;
    const there = new Set(sessions.sessions.map((s) => s.id));
    return phoneJobSteps(companionPhoneJobs(starter, sessions.sessions), sessionId, startOfDay(Date.now()), (id) => there.has(id));
  }, [starter, onMoved, sessions.sessions, sessionId]);
  // The message this job started from, for its "Started by" line (board 16); null for an older job.
  const startedFrom = starter ? ((starter.startedSessions ?? []).find((s) => s.id === sessionId)?.startedFrom ?? null) : null;
  // Opened from a job's "Started by" line: the message to go to, once.
  const [startJump] = useState(() => {
    const key = START_JUMPS.get(sessionId) ?? null;
    START_JUMPS.delete(sessionId);
    return key;
  });
  const [replyFocus, setReplyFocus] = useState(0);
  // Done that stops the session first takes a few seconds: a second tap meanwhile sends nothing.
  const archiving = useRef(false);
  /** Starts a reply to an item (a swipe, or Reply under it): the strip over the box, and the box takes focus. */
  const startReply = (key: string) => {
    if (!chat) return;
    const item = chat.items.find((i) => i.key === key);
    const job = chat.tags.get(key) ?? null;
    const target = item ? phoneReplyTarget(item, job ? { sessionId: job, title: chat.titles.get(job) ?? 'A session' } : null) : null;
    if (!target) return;
    setReplyDraft(target);
    setReplyFocus((n) => n + 1);
  };
  const replyChat: ReplyChat | null =
    chat && ownCompanion
      ? {
          companion: ownCompanion,
          tags: chat.tags,
          starts: chat.starts,
          answers: chat.answers,
          titles: chat.titles,
          relays,
          filter: jobFilter,
          onFilter: openJob,
          jobs: chat.jobs,
          // Each job seen up to when you saw, read or closed it, so its card says NEW as the tray does.
          seen: phoneSeenThrough(seen ?? {}, chat.jobs),
          counts: chat.counts,
          timeOf: chat.timeOf,
          onReply: (key) => startReply(key),
          onJobReply: session?.readOnly
            ? null
            : (job) => {
                setReplyDraft(phoneJobReplyDraft({ sessionId: job, title: chat.titles.get(job) ?? 'A session' }, chat.jobs.find((j) => j.id === job)?.lane ?? 0));
                setReplyFocus((n) => n + 1);
              },
        }
      : null;
  const simpleProjects = ownCompanion?.projectNames;
  const places = useMemo<PlainPlaces>(() => ({ projects: simpleProjects ?? [] }), [simpleProjects]);
  const simpleTimes = useMemo(() => new Map(messages.map((m) => [m.uuid, m.timestamp])), [messages]);
  const simpleTimeOf = useCallback((key: string) => simpleTimes.get(key.split(':')[0]!.split('#')[0]!) ?? null, [simpleTimes]);
  // A job whose session the phone's list no longer has (Done) opens as its part of this chat, so that one is never bubbles.
  const simpleChat: PhoneSimpleChat | null =
    simple && ownCompanion && !jobFilter
      ? {
          companion: ownCompanion,
          places,
          jobs: chat?.jobs ?? [],
          prompts: sessions.prompts,
          client,
          suggestion: session?.suggestion ?? null,
          timeOf: simpleTimeOf,
          send: (text) => send(text),
          answerQuestion: answerQuestion,
          openJob,
          onRefresh,
          computer: computerName ?? undefined,
        }
      : null;
  const fail = (e: Error) => !lostConnection(e) && setError(e.message);
  // A run's parent goes to Archived with its sub-sessions, as on the computer.
  const treeRun = takesPipelines ? runs.parent : null;
  const treeSteps = treeRun ? new Set(treeRun.steps.flatMap((s) => (s.sessionId ? [s.sessionId] : []))).size : 0;
  const setArchived = (archived: boolean) => (treeRun ? client!.call('runs.archive', { runId: treeRun.run.id, archived }) : client!.call('session.setFlags', { sessionId, archived }));
  const companionItems: MenuItem[] = ownCompanion
    ? [
        ...(simpleStyle ? [{ label: simple ? 'Show details' : 'Simple chat', hint: simple ? 'Until you leave' : undefined, hook: 'companion-details', onSelect: () => (setDetailed(simple), setJobFilter(null)) }] : []),
        ...(calm && activity && !simple ? [{ label: 'Activity', hint: activity.line, hook: 'companion-activity', onSelect: () => setCompanionSheet('activity') }] : []),
        // Done has no button in the tray while nothing finished today: what finished before is here.
        ...(calm && !simple && !tray.counts.done && tray.groups.earlier.length ? [{ label: 'Earlier jobs', hint: String(tray.groups.earlier.length), hook: 'companion-earlier-jobs', onSelect: () => setTraySheet('done') }] : []),
        { label: `Rename ${ownCompanion.name}…`, disabled: !client, hook: 'companion-rename', onSelect: () => setCompanionSheet('rename') },
        {
          label: ownCompanion.paused ? 'Resume' : 'Pause',
          hint: ownCompanion.paused ? undefined : 'Starts no sessions',
          disabled: !client,
          hook: 'companion-pause',
          onSelect: () =>
            void client
              ?.call('companion.pause', { id: ownCompanion.id, paused: !ownCompanion.paused })
              .then(() => toast(ownCompanion.paused ? `${ownCompanion.name} is back` : `${ownCompanion.name} is paused`))
              .catch(fail),
        },
        {
          label: 'Notes',
          disabled: !client,
          hook: 'companion-notes',
          onSelect: () => {
            setCompanionSheet({ notes: null });
            void client?.call('companion.notes', { id: ownCompanion.id }).then(({ text }) => setCompanionSheet({ notes: text }), (e: Error) => (setCompanionSheet(null), fail(e)));
          },
        },
        { kind: 'separator' },
      ]
    : [];
  const others: MenuItem[] = [
    ...companionItems,
    ...(working ? [{ label: 'Stop', onSelect: () => void client?.call('session.interrupt', { sessionId }).catch(fail) }] : []),
    { label: 'Mark as read', disabled: !client || !unread, onSelect: () => void client?.call('session.markRead', { sessionId }).catch(fail) },
    ...(takesPipelines && session && !runs.step && !simple ? [{ label: 'Run pipeline…', disabled: !client, onSelect: () => setPipelineSheet(true) }] : []),
  ];
  const archiveItem: MenuItem = {
    label: treeSteps ? `Done, with ${treeSteps === 1 ? 'its step' : `its ${treeSteps} steps`}` : 'Done',
    disabled: !client,
    hook: 'archive',
    onSelect: () => {
      // One that still works asks first: the computer stops it, then moves it to Done. A run's tree says so itself.
      const question = treeRun || !features.includes(REMOTE_FEATURE_STOP_ON_DONE) ? null : doneQuestion(session);
      if (archiving.current || (question && !confirm(question))) return;
      archiving.current = true;
      if (question && session?.permissionMode != null) toast(`Stopping ${session?.title ?? 'the session'}…`);
      void setArchived(true)
        .then(() => {
          toast(`Done: ${session?.title ?? 'the session'}`, { action: { label: 'Undo', run: () => void setArchived(false).catch(fail) } });
          // A job's page goes on to the next job in its state, as its thread does in the app; with none left, back.
          const next = phoneMoveOn(jobSteps);
          if (next && onMoved) onMoved(next);
          else onLeave();
        })
        .catch(fail)
        .finally(() => (archiving.current = false));
    },
  };
  /** The sidebar layout's `⋯`, with Ask and Changes as buttons in the header. */
  const menu: MenuItem[] = [...others, archiveItem];
  const open = prompts[0];
  const card = !simple && showsCatchUp(catchUp, working || background, Boolean(open)) && (!calm || asksSomething(catchUp)) ? catchUp : null;
  const shown = catchUpView(card, catchUpFirst, catchUpOpen);
  const files = changes?.files.length ?? 0;
  const send = (text: string, images: RemoteImage[] = [], files: RemoteFile[] = [], mode: SendMode = 'queue') => client!.call('session.send', { sessionId, text, mode, images, ...(files.length ? { files } : {}) }).then(() => setUnfolded(true));
  const askToFix = (path: string | null) => {
    setSheet(null);
    setFill({ text: path ? `In ${path}, ` : '', id: Date.now() });
  };
  const showPanel = (open: boolean) => {
    setPanel(open);
    rememberPanel(open);
  };
  const openChanges = () => {
    if (!panelFits) return setSheet('changes');
    if (ask.open) closeAsk(sessionId);
    showPanel(ask.open || !panelOpen);
  };
  const toggleAsk = () => (ask.open ? closeAsk(sessionId) : openAsk(client, sessionId));
  // Ask belongs to the session on screen: leaving it closes the sheet or panel (an answer still coming keeps coming).
  useEffect(() => () => closeAsk(sessionId), [sessionId]);
  // A reply read aloud stops when you leave its session.
  useEffect(() => () => stopSpeaking(), [sessionId]);
  const quote = (answer: string) => {
    // On a phone the sheet covers the message box: it goes, so you see the quote land.
    if (!panelFits) closeAsk(sessionId);
    setFill({ text: answer, id: Date.now(), quote: true });
  };
  const visualHost = useMemo<PhoneVisualHost>(
    () => ({
      computer: computerName ?? 'your computer',
      load: client ? (toolUseId) => client.call('session.visual', { sessionId, toolUseId }) : null,
      prompt: (text) => setFill({ text, id: Date.now(), append: true }),
    }),
    [client, sessionId, computerName],
  );
  // Esc closes the panel once nothing over it (the palette, a sheet, a menu) took the key.
  const askPanel = panelFits && ask.open;
  useEffect(() => {
    if (!panelOpen && !askPanel) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role=dialog],[role=menu]')) return;
      event.preventDefault();
      if (askPanel) closeAsk(sessionId);
      else showPanel(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panelOpen, askPanel, sessionId]);
  const stop = () => void client?.call('session.interrupt', { sessionId }).catch(fail);
  const stopTask = async (taskId: string) => {
    try {
      await client!.call('session.stopTask', { sessionId, taskId });
    } catch (e) {
      fail(e as Error);
      throw e;
    }
  };
  // Claude Code's chips; another provider's session has its own, once its models are in.
  const claudeChips = Boolean(running && options && session && !session.provider);
  const providerChoices: ProviderChoices | null =
    // Signed out or not installed: its own message is New session's, so a running session shows no chips. A computer from before `providers.effort` sends no per-model efforts: no effort chip (its `session.effort` is there for every running session, so it says nothing).
    running && options && session?.provider && providerProfile && providerModels?.profileId === providerProfile.id && !providerModels.problem
      ? { name: providerProfile.provider.name, models: providerModels.models, hidden: providerModels.hidden, modes: providerProfile.provider.modes, levels: providerEffortLevels(providerProfile.provider, [...providerModels.models, ...providerModels.hidden], session.model, options.efforts, features.includes(REMOTE_FEATURE_PROVIDER_EFFORT)) }
      : null;
  const setModel = (model: string | null) => void client?.call('session.setModel', { sessionId, model }).catch(fail);
  const setEffort = (effort: Effort | null) => void client?.call('session.setEffort', { sessionId, effort }).catch(fail);
  const setMode = (mode: RemotePermissionMode) => void client?.call('session.setPermissionMode', { sessionId, mode }).catch(fail);
  const canAsk = !simple && sessionCan(options, session?.provider, 'ask');
  const modelAndMode =
    claudeChips && options && session
      ? `${autoFace(session.auto) ?? modelLabel(options.models, session.model)} · ${MODE_SHORT[session.permissionMode!]}`
      : providerChoices && session
        ? `${[...providerChoices.models, ...providerChoices.hidden].find((m) => m.value === session.model)?.displayName ?? session.model ?? 'Default model'} · ${providerChoices.modes.find((m) => m.value === session.permissionMode)?.label ?? MODE_SHORT[session.permissionMode!]}`
        : null;
  const reply = lastReply(messages);
  const copyReply = () => {
    if (!reply) return;
    void navigator.clipboard.writeText(reply).then(
      () => toast('Copied the last reply'),
      () => toast("Couldn't copy the reply.", { tone: 'error' }),
    );
  };
  /**
   * A phone's `⋯`: Ask about this session and Changes (the header has no room for their buttons), Copy the last reply,
   * then Archive and the rest. Rename isn't here: the remote contract can't rename a session yet.
   */
  const phoneMenu: MenuItem[] = [
    // Ask forks the session in its own tool: another provider's when it can (Copilot can, on a recent computer).
    ...(!canAsk ? [] : [{ label: ask.ready ? 'Ask about this session, an answer is ready' : 'Ask about this session', icon: <MessageCircleQuestion aria-hidden />, hint: ask.ready ? 'Ready' : undefined, onSelect: () => openAsk(client, sessionId), hook: 'ask' } satisfies MenuItem]),
    ...(changes && !simple ? [{ label: 'Changes', icon: <FileDiff aria-hidden />, hint: `${files} ${files === 1 ? 'file' : 'files'}`, disabled: files === 0, onSelect: openChanges, hook: 'changes' }] : []),
    { label: 'Copy the last reply', icon: <Copy aria-hidden />, disabled: !reply, onSelect: copyReply, hook: 'copy' },
    { kind: 'separator' },
    archiveItem,
    ...others,
  ];
  /** The header's title and the line under it: how it is, the project, the branch and the profile. */
  const titleLine = (
    <>
      <h1 className="truncate text-title font-semibold">{session?.title ?? 'Session'}</h1>
      {session && (
        <p className="flex items-center gap-1.5 truncate text-meta text-muted">
          {computerName && <ComputerTag name={computerName} />}
          <StatusDot status={session.status} />
          {simple && ownCompanion ? (
            <span className="min-w-0 truncate" data-simple-header>{companionLine({ ...ownCompanion, working: 0, needsYou: 0 })} · {ownCompanion.projects}</span>
          ) : (
            <>
          {/* A companion works in a folder of its own, named after it: no project or branch to say. */}
          {STATUS_LABEL[session.status]}
          {calm ? '' : ` · ${session.projectName}${session.branch ? ` · ${session.branch}` : ''}`}
          {profile && (
            <>
              {' · '}
              <span className="inline-flex items-center gap-1" title={`Claude profile: ${profile.name}`} data-remote-profile>
                <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${PROFILE_DOT[profile.color]}`} />
                {profile.name}
              </span>
            </>
          )}
            </>
          )}
        </p>
      )}
    </>
  );
  // The whole prompt behind the catch-up's Show the prompt, when its message is among those loaded.
  const asked = card ? turnPrompt(messages, card.turnId) : null;

  return (
    <FileOpenerContext.Provider value={fileOpener}>
      <div className="flex h-full bg-bg" style={frame ? { position: 'fixed', left: 0, right: 0, top: frame.top, height: frame.height, zIndex: 20 } : undefined} data-remote-session-view>
        <div className="flex min-w-0 flex-1 flex-col">
          {wide ? (
            <header className={`safe-top flex items-center gap-2 border-b border-border bg-bg pb-2 pointer-fine:pb-2.5 ${lead ? 'px-2' : 'px-5'}`}>
              {lead}
              <div className="min-w-0 flex-1">{titleLine}</div>
              {modelAndMode && !simple && (
                <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-meta text-muted lg:inline-flex" title="Model and permission mode. Change them under the message box." data-remote-model-mode>
                  <span aria-hidden className={`size-1.5 rounded-full ${MODE_DOT[session!.permissionMode!]}`} />
                  {modelAndMode}
                </span>
              )}
              {/* Ask forks the session in its own tool: another provider's when it can. */}
              {canAsk && (
              <Button
                variant="quiet"
                size="md"
                onClick={toggleAsk}
                aria-pressed={ask.open}
                aria-label={ask.ready ? 'Ask about this session, an answer is ready' : 'Ask about this session'}
                title="Ask about this session"
                className={`relative px-2! text-link! ${ask.open ? 'bg-link/15' : ''}`}
                data-remote-ask
              >
                <MessageCircleQuestion className="size-4" aria-hidden />
                <span>Ask</span>
                {ask.ready && <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-link ring-2 ring-bg" data-remote-ask-ready />}
              </Button>
              )}
              {(files > 0 || changes) && !simple && (
                <Button variant="quiet" size="md" onClick={openChanges} aria-pressed={panelOpen || undefined} aria-label={`Changes, ${files} ${files === 1 ? 'file' : 'files'}`} className={`px-2! ${panelOpen ? 'bg-selected text-text!' : ''}`} data-remote-changes>
                  <FileDiff className="size-4" aria-hidden />
                  <span>Changes</span>
                  <span className="tabular-nums">{files}</span>
                </Button>
              )}
              <MenuButton label="Session actions" items={menu} />
            </header>
          ) : (
            // A phone: the menu button, the title and its line, and `⋯` with Ask, Changes and the rest.
            <header className="safe-top flex items-center gap-1 bg-bg px-2 pb-2">
              {lead}
              <div className="min-w-0 flex-1 pl-1">{titleLine}</div>
              <AnchoredMenu label="Session actions" items={phoneMenu} align="right">
                {(trigger) => (
                  <RoundButton {...trigger} aria-label={ask.ready ? 'Session actions, an answer is ready' : 'Session actions'} data-remote-session-more badge={ask.ready && <span aria-hidden className="absolute top-1 right-1 size-2.5 rounded-full bg-link ring-2 ring-bg" data-remote-ask-ready />}>
                    <MoreHorizontal aria-hidden />
                  </RoundButton>
                )}
              </AnchoredMenu>
            </header>
          )}
          <TriggerOrigin value={session?.trigger} now={Date.now()} />
          {banner}
          {runState && (
            <RunBar
              state={runState}
              step={runs.parent ? null : runs.step && { index: runs.step.index, round: runs.step.round }}
              client={client}
              onSteps={() => setRunSheet(true)}
              onParent={canOpenParent && onOpenSession ? () => onOpenSession(runParentId!) : null}
            />
          )}
          {overview && <OrchestratorBar groups={overview} onOpen={() => setOverviewSheet(true)} />}
          {startedBy && startedByTitle && onOpenSession && <BackToOrchestrator title={startedByTitle} onOpen={() => onOpenSession(startedBy.sessionId)} />}
          {session?.agentLinks?.length && onOpenSession && !simple ? <AgentLinksBar links={session.agentLinks} canOpen={(id) => listed.has(id)} onOpen={onOpenSession} /> : null}
          {ownCompanion && activity && wide && !simple && <CompanionActivityBar line={ownCompanion.suggestions?.length ? `${activity.line} · ${ownCompanion.suggestions.length} ${ownCompanion.suggestions.length === 1 ? 'suggestion' : 'suggestions'}` : activity.line} waiting={activity.ownAsks || activity.needs.some((r) => r.state === 'waiting')} onOpen={() => setCompanionSheet('activity')} />}
          {waitingLine && ownCompanion && companionSheet !== 'activity' && (
            <PhoneWaitingFold key={sessionId} name={ownCompanion.name} line={waitingLine}>
              {suggestionCards}
              {cardStrip}
            </PhoneWaitingFold>
          )}
          {suggestionCards && !calm && companionSheet !== 'activity' && <div className="border-b border-border bg-sidebar px-3 py-2 sm:px-6"><div className="mx-auto w-full max-w-3xl">{suggestionCards}</div></div>}
          {cardStrip && !calm && companionSheet !== 'activity' && <div className="max-h-[45vh] overflow-y-auto border-b border-border bg-sidebar px-3 py-2 sm:px-6"><div className="mx-auto w-full max-w-3xl">{cardStrip}</div></div>}
          {starter && (
            <StartedByCompanion
              name={starter.name}
              from={startedFrom}
              steps={jobSteps && onMoved ? { ...jobSteps, onGo: onMoved } : null}
              onOpen={
                starter.sessionId && onOpenSession
                  ? () => {
                      // Its chat opens at the message the job started from.
                      if (startedFrom) START_JUMPS.set(starter.sessionId!, startedFrom.key);
                      onOpenSession(starter.sessionId!);
                    }
                  : null
              }
            />
          )}
          <PhoneVisualContext.Provider value={visualHost}>
          <Transcript
            messages={messages}
            chat={replyChat}
            simple={simpleChat}
            compact={calm}
            results={results}
            streaming={streaming}
            working={working}
            background={background && !working ? backgroundLine(session?.background) : null}
            retry={retry}
            hasMore={hasMore}
            onOlder={() => void loadOlder()}
            folded={shown.folds && !unfolded}
            onUnfold={() => setUnfolded(true)}
            onQuote={quote}
            onNewSession={onNewSession && session ? (text) => {
              // A companion's chat is in no project: New session asks for one.
              const prompt = newSessionPrompt(text, session.title);
              if (prompt) onNewSession(prompt, ownCompanion ? null : session.projectId);
            } : undefined}
            asks={companionAsks}
            companions={companionList}
            onOpenSession={onOpenSession ?? null}
            startJump={startJump}
            strip={shown.strip && card && <CatchUpStrip card={card} now={now} committed={committed === card.turnId} open={catchUpOpen} onToggle={() => setCatchUpOpen(!catchUpOpen)} />}
            toTop={shown.card && !catchUpFirst}
            header={shown.card && card && <CatchUpCard card={card} prompt={asked} now={now} wide={wide} committed={committed === card.turnId} onChanges={() => (panelFits ? showPanel(true) : setSheet('changes'))} onCommit={() => (panelFits ? showPanel(true) : setSheet('commit'))} canCommit={Boolean(client) && files > 0} />}
          />
          </PhoneVisualContext.Provider>
          {error && (
            <div className="px-3 pt-2 sm:px-6">
              <p role="alert" className="mx-auto flex w-full max-w-3xl items-start gap-2 rounded-lg bg-error/10 px-3 py-2 text-ui text-error">
                <span className="flex-1">{error}</span>
                <Button variant="quiet" size="md" aria-label="Dismiss" onClick={() => setError(null)} className="-my-1 -mr-2 px-2! text-error!">
                  <X className="size-4" aria-hidden />
                </Button>
              </p>
            </div>
          )}
          {client && (
            <LimitNotice client={client} sessionId={sessionId} limit={limit} held={queue.length} busy={working || prompts.length > 0} now={now} />
          )}
          {queue.length > 0 && (
            <UpNext
              queue={queue}
              onRemove={(id) => void client?.call('session.queue.remove', { sessionId, id }).catch((e: Error) => setError(e.message))}
              onSendNow={features.includes(REMOTE_FEATURE_QUEUE_SEND_NOW) ? (id) => void client?.call('session.queue.sendNow', { sessionId, id }).catch((e: Error) => setError(e.message)) : null}
              onMove={features.includes(REMOTE_FEATURE_QUEUE_MOVE) ? (id, toIndex) => void client?.call('session.queue.move', { sessionId, id, toIndex }).catch((e: Error) => setError(e.message)) : null}
            />
          )}
          {tasks.length > 0 && !simple && <BackgroundTasks tasks={tasks} onStop={client ? stopTask : null} />}
          <DockedPrompt prompts={prompts} client={client} sessionTitle={session?.title} onGone={onRefresh} hints={wide} typing={typing && !fine} agent={simple && ownCompanion ? ownCompanion.name : agentName(session?.provider)} computer={computerName} plain={simpleChat?.places} />
          {client &&
            waitingLines(sessionId, session?.status === 'needs-you', prompts.length, sessions.waiting, computerName).map((line, i) => (
              <p key={i} role="status" className="px-3 pt-2 sm:px-6" data-remote-waiting-there>
                <span className="mx-auto block w-full max-w-3xl rounded-lg bg-warn/10 px-3 py-2 text-ui">{line}</span>
              </p>
            ))}
          {/* A companion's job tray, just above the message box (under the prompts and Up next), in its column. */}
          {chat && !simple && (chat.jobs.length > 0 || questions.length > 0) && <PhoneTrayRow counts={tray.counts} news={trayNews.states} onOpen={setTraySheet} wide={wide} />}
          {/* A job's own chat: the box sends to the session, or to its companion (board 16). */}
          {jobThread && starter && <PhoneSendTo name={starter.name} value={threadTarget} onChange={setThreadTarget} />}
          {session?.readOnly ? (
            <ReadOnlyNote provider={(session.provider && PROVIDER_NAMES[session.provider]) || "its provider's"} command={session.readOnly.resumeCommand} />
          ) : (
            <Composer
              computerId={computerId}
              sessionId={sessionId}
              fill={fill}
              features={features}
              wide={wide}
              modelMode={
                !simple && (claudeChips || providerChoices) && options && session ? <ModelModeChip options={options} session={session} {...(providerChoices ? { provider: providerChoices } : {})} disabled={!client} onModel={setModel} onEffort={setEffort} onMode={setMode} /> : null
              }
              chips={
                simple ? null : claudeChips && options && session ? (
                  <>
                    <ModelChip options={options} value={session.model} auto={session.auto} placement="above" disabled={!client} onPick={setModel} />
                    {/* Only from a Seshboard that sends the effort, and for a model that takes one. */}
                    {session.effort !== undefined && takesEffort(options.models, session.model) && <EffortChip options={options} value={session.effort} placement="above" disabled={!client} onPick={setEffort} />}
                    <ModeChip options={options} value={session.permissionMode!} placement="above" disabled={!client} onPick={setMode} />
                  </>
                ) : providerChoices && options && session ? (
                  <ProviderSessionChips options={options} provider={providerChoices} session={session} placement="above" disabled={!client} onModel={setModel} onEffort={setEffort} onMode={setMode} />
                ) : null
              }
              disabled={!client}
              working={working}
              elsewhere={jobThread && threadTarget === 'companion'}
              answering={Boolean(open)}
              // In Simple chat it is a chip under the last reply.
              reply={simple ? null : (session?.suggestion ?? null)}
              idle={replyDraft?.to.job ? `Reply about ${replyDraft.to.job.title}` : jobFilter && chat ? `Reply about ${chat.titles.get(jobFilter) ?? 'this job'}` : jobThread && starter ? (threadTarget === 'session' ? 'Message the session' : `Ask ${starter.name} about this job`) : idlePlaceholder}
              who={ownCompanion?.name ?? 'Claude'}
              focus={replyFocus}
              top={
                replyDraft && ownCompanion ? (
                  <PhoneReplyStrip draft={replyDraft} companion={ownCompanion} onCancel={() => setReplyDraft(null)} />
                ) : null
              }
              onCancelTop={replyDraft ? () => setReplyDraft(null) : undefined}
              onStop={stop}
              onSend={async (text, images, files, mode) => {
                // With a prompt open, what you type is the answer: no, and do this instead (as on the computer).
                if (open) {
                  if (images.length || files.length) throw new Error("Attachments can't go with an answer. Remove them, or answer the prompt first.");
                  const result = await answer(client!, open, { behavior: 'deny', message: text }, session?.title);
                  if (result === 'gone') onRefresh();
                  if (result === 'failed') throw new Error("The answer didn't reach your computer.");
                  return;
                }
                // A job's own chat (board 16): to the session (a relay its companion reads with its next turn), or to
                // the companion about this job.
                if (jobThread && starter) {
                  const out = phoneThreadSend(threadTarget, text, { sessionId, title: session?.title ?? 'A session' }, features.includes(REMOTE_FEATURE_THREAD_RELAY), images.length + files.length > 0);
                  if (out.kind === 'relay') {
                    await client!.call('companion.relay', { id: starter.id, sessionId, text: out.text });
                    return;
                  }
                  if (out.kind === 'companion') {
                    if (!starter.sessionId) throw new Error(`${starter.name} has no chat yet.`);
                    await client!.call('session.send', { sessionId: starter.sessionId, text: out.prompt, mode: 'queue', images, ...(files.length ? { files } : {}) });
                    return;
                  }
                }
                // A reply in a companion's chat: to the companion, with its quote.
                if (replyDraft && ownCompanion) {
                  await send(phoneReplySend(replyDraft, text).prompt, images, files, mode);
                  setReplyDraft(null);
                  return;
                }
                // In a job's thread: about that job, quoting nothing (board 14).
                if (jobFilter && ownCompanion) {
                  const job = { sessionId: jobFilter, title: chat?.titles.get(jobFilter) ?? 'A session' };
                  await send(phoneThreadMessage(text, job, false), images, files, mode);
                  return;
                }
                await send(text, images, files, mode);
              }}
              onError={setError}
              onFocusChange={setTyping}
            />
          )}
          {jobThread && starter && (
            <p className="px-4 pb-1 text-meta text-muted" data-job-thread-sees>
              {starter.name} sees what you send here
            </p>
          )}
        </div>
        {runSheet && runState && <RunSheet state={runState} client={client} canOpen={(id) => listed.has(id) && id !== sessionId} onOpenStep={(id) => onOpenSession?.(id)} onClose={() => setRunSheet(false)} />}
        {overviewSheet && overview && <OrchestratorSheet groups={overview} canOpen={(id) => listed.has(id) && id !== sessionId && Boolean(onOpenSession)} onOpenSession={(id) => onOpenSession?.(id)} onClose={() => setOverviewSheet(false)} />}
        {companionSheet === 'activity' && ownCompanion && activity && (
          <CompanionActivitySheet
            name={ownCompanion.name}
            activity={activity}
            tokens={activityTokens}
            ownKey={ownCompanion.sessionKey}
            onOpen={(key) => {
              setCompanionSheet(null);
              if (unkey(key) !== sessionId) onOpenSession?.(unkey(key));
            }}
            onClose={() => setCompanionSheet(null)}
            suggestions={
              <>
                {suggestionCards}
                {cardsOn && client && <PhoneDuties client={client} companionId={ownCompanion.id} />}
              </>
            }
          />
        )}
        {traySheet && ownCompanion && chat && (
          <PhoneTraySheet
            state={traySheet}
            jobs={chat.jobs}
            questions={questions}
            companion={ownCompanion}
            news={trayNews.jobs}
            onOpenJob={(job) => {
              setTraySheet(null);
              openJob(job);
            }}
            onAnswer={answerQuestion}
            started={ownCompanion.startedSessions}
            ownAnswers={features.includes(REMOTE_FEATURE_COMPANION_OWN_ANSWER)}
            onClose={() => setTraySheet(null)}
          />
        )}
        {companionSheet === 'rename' && ownCompanion && client && <RenameCompanionSheet name={ownCompanion.name} onSave={(name) => client.call('companion.rename', { id: ownCompanion.id, name }).then(() => undefined)} onClose={() => setCompanionSheet(null)} />}
        {companionSheet && typeof companionSheet === 'object' && ownCompanion && <CompanionNotesSheet name={ownCompanion.name} text={companionSheet.notes} read={async (path) => (await client!.call('companion.notes', { id: ownCompanion.id, path })).text} onClose={() => setCompanionSheet(null)} />}
        {pipelineSheet && session && <RunPipelineSheet client={client} projectId={session.projectId} sessionId={sessionId} onClose={() => setPipelineSheet(false)} />}
        {ask.open && !panelFits && <AskSheet client={client} sessionId={sessionId} state={ask} working={working} onQuote={quote} onClose={() => closeAsk(sessionId)} />}
        {askPanel && <AskPanel client={client} sessionId={sessionId} state={ask} working={working} onQuote={quote} onClose={() => closeAsk(sessionId)} />}
        {sheet === 'changes' && <ChangesSheet client={client} sessionId={sessionId} changes={changes} onClose={() => setSheet(null)} onAsk={askToFix} onCommit={() => setSheet('commit')} />}
        {panelOpen && (
          <ChangesPanel
            client={client}
            sessionId={sessionId}
            changes={changes}
            initialMessage={commitTitle(catchUp)}
            onClose={() => showPanel(false)}
            onAsk={askToFix}
            onCommitted={() => {
              setCommitted(catchUp?.turnId ?? null);
              loadChanges();
            }}
          />
        )}
        {sheet === 'commit' && (
          <CommitSheet
            client={client}
            sessionId={sessionId}
            initial={commitTitle(catchUp)}
            files={files}
            onClose={() => setSheet(null)}
            onCommitted={() => {
              setCommitted(catchUp?.turnId ?? null);
              loadChanges();
            }}
          />
        )}
      </div>
      {file && <FileSheet client={client} sessionId={sessionId} path={file} onOpen={setFile} onClose={() => setFile(null)} />}
    </FileOpenerContext.Provider>
  );
}

/**
 * The conversation, kept scrolled to the end while you are at the end. Scrolled up to read, a button takes you back
 * down, and says when something new arrived below.
 */
function Transcript({
  messages,
  results,
  streaming,
  working,
  background,
  retry,
  hasMore,
  onOlder,
  header,
  strip = null,
  toTop = false,
  folded,
  onUnfold,
  onQuote,
  onNewSession,
  asks,
  companions,
  onOpenSession,
  startJump = null,
  chat = null,
  simple = null,
  compact = false,
}: {
  /** Simple chat: bubbles and plain lines instead of the rows below. */
  simple?: PhoneSimpleChat | null;
  /** The message (its uuid) to go to once it is loaded: a job's "Started by" line opened this chat (board 16). */
  startJump?: string | null;
  /** A companion's own chat: its jobs, quotes, filter and replies (#424, board 10). */
  chat?: ReplyChat | null;
  /** A companion's chat on a phone: each message's actions are icons on one line with the turn's time. */
  compact?: boolean;
  messages: RemoteMessage[];
  results: ReturnType<typeof resultsByCall>;
  streaming: Streaming;
  working: boolean;
  /** What still runs after the turn, for the line at the end (null: nothing). */
  background: string | null;
  /** Claude Code is retrying a failed API call: the line says so instead of what Claude is doing (null: it isn't). */
  retry: ApiRetry | null;
  hasMore: boolean;
  onOlder: () => void;
  /** The catch-up, over the conversation. */
  header: ReactNode;
  /** The catch-up's one line, fixed over the conversation (Show catch-up first off). */
  strip?: ReactNode;
  /** Back to the top when it turns true: the strip opened the card there. */
  toTop?: boolean;
  /** The conversation folds under the catch-up until you ask for it. */
  folded: boolean;
  onUnfold: () => void;
  /** Quote: a reply, or what you selected, into the message box. */
  onQuote: (text: string) => void;
  /** New session with what you selected quoted. */
  onNewSession?: (text: string) => void;
  /** Your `@Nova …` questions from this session, put in where you asked them. */
  asks: readonly RemoteCompanionAsk[];
  companions: readonly ListedCompanion[];
  onOpenSession: ((sessionId: string) => void) | null;
}) {
  const items = useMemo(() => transcriptItems(messages), [messages]);
  /** What Seshboard stopped in this session, one card per reason, under the run that has the call. */
  const blocked = useMemo(() => blockedNotices(messages), [messages]);
  const asked = useMemo(() => withCompanionAsks(items, asks, new Map(messages.map((m) => [m.uuid, m.timestamp]))), [items, asks, messages]);
  // A companion's chat: its replies sent straight to a session put in by time, then the job filter.
  const rows = useMemo<Array<(typeof asked)[number] | { kind: 'relay'; key: string; relay: RemoteCompanionRelay }>>(() => {
    if (!chat) return asked;
    const times = new Map(messages.map((m) => [m.uuid, m.timestamp]));
    const relays = [...chat.relays].sort((a, b) => a.at - b.at);
    const merged: Array<(typeof asked)[number] | { kind: 'relay'; key: string; relay: RemoteCompanionRelay }> = [];
    let next = 0;
    for (const row of asked) {
      const at = row.kind === 'item' ? (times.get(row.key.split(':')[0]!) ?? null) : row.ask.at;
      while (next < relays.length && at !== null && relays[next]!.at < at) merged.push({ kind: 'relay', key: `relay:${relays[next]!.id}`, relay: relays[next++]! });
      merged.push(row);
    }
    while (next < relays.length) merged.push({ kind: 'relay', key: `relay:${relays[next]!.id}`, relay: relays[next++]! });
    const job = chat.filter;
    if (!job) return merged;
    const start = chat.starts.get(job);
    return merged.filter((row) => (row.kind === 'relay' ? row.relay.sessionId === job : row.kind === 'item' ? chat.tags.get(row.key) === job || row.key === start : false));
  }, [asked, chat, messages]);
  // The overview (board 14): the rows about no job, each job as a card where it started (NEW while it has news you haven't seen).
  const overview = useMemo(() => {
    if (!chat || chat.filter) return null;
    const jobOf = (row: (typeof rows)[number]) => (row.kind === 'relay' ? row.relay.sessionId : row.kind === 'item' ? (chat.tags.get(row.key) ?? null) : null);
    const facts = (row: (typeof rows)[number]) =>
      row.kind === 'item' ? phoneItemFacts(row.item, chat.timeOf(row.key)) : row.kind === 'relay' ? { at: row.relay.at, message: true, report: null, line: row.relay.text.split('\n')[0] ?? null, alsoPosted: false, relay: true } : { at: row.ask.at, message: false, report: null, line: null, alsoPosted: false };
    // The jobs a message of the companion's is about, for the job chips in its header (board 17).
    const named = chat.jobs.map((j) => ({ id: j.id, title: j.title }));
    const aboutOf = (row: (typeof rows)[number], job: string | null) => [...new Set([...(job ? [job] : []), ...(row.kind === 'item' && row.item.kind === 'text' ? phoneJobsMentioned(row.item.text, named) : [])])];
    return phoneOverview(rows, jobOf, chat.starts, facts, chat.seen, aboutOf);
  }, [rows, chat]);
  const jobById = useMemo(() => new Map((chat?.jobs ?? []).map((j) => [j.id, j])), [chat]);
  // The job in each of the companion's messages' headers (board 17): one header per run about the same jobs.
  const headers = useMemo(() => (overview ? phoneMessageHeaders(overview, (row) => row.kind === 'item' && row.item.kind === 'text') : new Map<string, { jobs: readonly string[]; first: boolean }>()), [overview]);
  // A quote jumps to what it quotes and flashes it: All first when the filter hides it, earlier pages when it isn't loaded.
  const [flash, setFlash] = useState<string | null>(null);
  const jumping = useRef<string | null>(null);
  const tryJump = () => {
    const key = jumping.current;
    if (!key) return;
    if (folded) return onUnfold();
    const el = scroller.current?.querySelector(`[data-remote-item="${CSS.escape(key)}"]`);
    if (el) {
      jumping.current = null;
      atEnd.current = false;
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      setFlash(null);
      requestAnimationFrame(() => setFlash(key));
      return;
    }
    if (chat?.filter && items.some((i) => i.key === key)) return chat.onFilter(null);
    if (hasMore) return onOlder();
    jumping.current = null;
    toast('That message is no longer in this chat');
  };
  useEffect(tryJump, [rows, hasMore, folded]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1_200);
    return () => clearTimeout(timer);
  }, [flash]);
  const jump = (key: string) => {
    jumping.current = key;
    tryJump();
  };
  // Opened from a job's "Started by" line: to the message it started from, once it is loaded.
  const startJumped = useRef(false);
  useEffect(() => {
    if (!startJump || startJumped.current || !items.length) return;
    const key = phoneKeyOf(items, startJump);
    if (!key) return;
    startJumped.current = true;
    jump(key);
  }, [startJump, items]);
  const lastKey = items.at(-1)?.key;
  const companionOf = (sessionId: string) => companions.find((c) => c.sessionId === sessionId) ?? null;
  const openChat = (c: ListedCompanion | null) => (c?.sessionId && onOpenSession ? () => onOpenSession(c.sessionId!) : null);
  const since = useMemo(() => turnStart(messages), [messages]);
  // When each finished turn ended and how long it took, under its last reply.
  const ends = useMemo(() => turnEnds(messages, working), [messages, working]);
  // The ages on the job lines.
  const now = useNow();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [away, setAway] = useState(false);
  const [missed, setMissed] = useState(false);
  /** The key of the reply whose turn is open in Read. */
  const [reading, setReading] = useState<string | null>(null);
  const readingEnd = reading ? ends.get(reading) : undefined;
  const last = messages.at(-1)?.uuid;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  });
  useEffect(() => {
    if (!atEnd.current && last) setMissed(true);
  }, [last]);
  /** Where you are, from the geometry: at the end (or past it), or reading further up. */
  const settle = (follow: boolean) => {
    const el = scroller.current;
    if (!el) return;
    if (follow || el.scrollHeight - el.scrollTop - el.clientHeight < 80) {
      // Also past the end: iOS keeps the old offset when the content shrinks, and shows blank space under it.
      el.scrollTop = el.scrollHeight;
      atEnd.current = true;
      setAway(false);
      setMissed(false);
    } else {
      atEnd.current = false;
      setAway(true);
    }
  };
  // The size changes without a scroll event: a step you open or close, a run that folds once Claude moves on, a prompt
  // docked under the conversation. Following the end, a smaller view keeps it in view; otherwise, it says where you are.
  useEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner) return;
    let height = el.clientHeight;
    const observer = new ResizeObserver(() => {
      const resized = el.clientHeight !== height;
      height = el.clientHeight;
      settle(resized && atEnd.current);
    });
    observer.observe(el);
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!toTop || !el) return;
    atEnd.current = false;
    el.scrollTop = 0;
    setAway(el.scrollHeight - el.clientHeight >= 80);
  }, [toTop]);
  // A visual that grows keeps the end in view, before the observer above reads where you are.
  const onVisualResized = useCallback(() => {
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, []);
  const toEnd = () => {
    const el = scroller.current;
    if (!el) return;
    // Nothing left to scroll to: no scroll event will come to say you're at the end.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) settle(true);
    else el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };
  return (
    <VisualResizedContext.Provider value={onVisualResized}>
      {strip}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={(event) => {
            const el = event.currentTarget;
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            setAway(!atEnd.current);
            if (atEnd.current) setMissed(false);
          }}
          className="h-full overflow-y-auto overscroll-contain px-4 py-3 sm:px-6"
        >
          <div ref={content} className="mx-auto w-full max-w-3xl">
            {header && <div className="pb-4">{header}</div>}
            {folded ? (
              <div className="flex justify-center">
                <button type="button" onClick={onUnfold} aria-label={`Show the conversation, ${items.length} ${items.length === 1 ? 'message' : 'messages'}`} className="flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-ui text-text hover:bg-border/45 active:bg-selected pointer-fine:min-h-8" data-remote-unfold>
                  <ChevronDown className="size-4 text-muted" aria-hidden />
                  Show the conversation · <span className="tabular-nums">{items.length}</span>
                </button>
              </div>
            ) : (
              <>
                {hasMore && (
                  <div className="pb-3 text-center">
                    <Button variant="quiet" size="md" onClick={onOlder}>
                      Show earlier messages
                    </Button>
                  </div>
                )}
                {simple ? (
                  <SimpleConversation chat={simple} items={items} results={results} blocked={blocked} streaming={streaming} working={working} slow={retry !== null} flash={flash} now={now} />
                ) : (
                <div className="flex flex-col gap-4">
                  {/* A job's thread, full screen: back to the overview. */}
                  {chat?.filter && jobById.get(chat.filter) && <PhoneThreadHeader job={jobById.get(chat.filter)!} count={chat.counts.get(chat.filter) ?? 0} onBack={() => chat.onFilter(null)} />}
                  {(overview ?? rows.map((row) => ({ kind: 'row' as const, row, job: null, about: [] as readonly string[] }))).map((entry) => {
                    if (entry.kind === 'job-card') {
                      const job = jobById.get(entry.job);
                      if (!job || !chat) return null;
                      return <PhoneJobCard key={entry.key} job={job} count={entry.count} line={phoneCardLine(job, entry.latest)} lastAt={entry.lastAt} fresh={entry.fresh} onOpen={() => chat.onFilter(entry.job)} onReply={chat.onJobReply ? () => chat.onJobReply!(entry.job) : undefined} />;
                    }
                    const row = entry.row;
                    if (row.kind === 'relay') return <PhoneRelayRow key={row.key} relay={row.relay} companion={chat?.companion ?? null} onJump={jump} onOpen={onOpenSession} />;
                    if (row.kind === 'ask') {
                      const companion = companions.find((c) => c.id === row.ask.companionId) ?? null;
                      return <CompanionAskView key={row.key} ask={row.ask} companion={companion} onOpen={openChat(companion)} />;
                    }
                    const changed = row.item.kind === 'run' ? row.item.steps.flatMap((step) => (step.type === 'tool_use' ? (canvasChangeCall({ ...step, result: results.get(step.id) ?? null }) ?? []) : [])) : [];
                    const item = changed.length && row.item.kind === 'run' ? { ...row.item, steps: row.item.steps.filter((step) => step.type !== 'tool_use' || !changed.some((c) => c.callId === step.id)) } : row.item;
                    const end = item.kind === 'text' ? ends.get(item.key) : undefined;
                    const replyable = chat && !(working && item.key === lastKey) ? phoneReplyTarget(item, null) !== null : false;
                    const answer = chat?.answers.get(item.key);
                    const job = chat?.tags.get(item.key);
                    const view = (
                      <ItemView
                        item={item}
                        results={results}
                        live={working && item.key === lastKey}
                        onRead={end ? () => setReading(item.key) : undefined}
                        onQuote={onQuote}
                        companionOf={companionOf}
                        onOpenSession={onOpenSession}
                        reply={chat ? { companion: chat.companion, onReply: replyable ? () => chat.onReply(item.key) : null, onJump: jump, compact, meta: end ? turnLine(end) : null } : null}
                      />
                    );
                    return (
                      <Fragment key={item.key}>
                        <div className={`rounded-xl ${flash === item.key ? 'reply-flash' : ''}`} data-remote-item={item.key} data-reply-job-of={job}>
                          {/* The job it is about, in its header (board 17). */}
                          {chat && headers.get(item.key)?.first && <PhoneHeaderJobs name={chat.companion.name} jobs={headers.get(item.key)!.jobs.flatMap((id) => (jobById.get(id) ? [jobById.get(id)!] : []))} onOpen={(id) => chat.onFilter(id)} />}
                          {/* The companion's answer to your reply: its name and the job, then a quote of what you wrote. */}
                          {chat && answer && !headers.has(item.key) && (
                            <div className="mb-1.5" data-reply-answer={answer.replyKey}>
                              <p className="mb-1 flex min-w-0 items-center gap-1.5 text-meta">
                                <span className="shrink-0 font-semibold text-text">{chat.companion.name}</span>
                                {job && <span className="min-w-0 truncate rounded bg-text/6 px-1.5 text-muted">{chat.titles.get(job) ?? 'A session'}</span>}
                              </p>
                              <PhoneQuote to={{ key: answer.replyKey, who: 'you', job: null, excerpt: replyExcerpt(answer.reply.text) }} companion={chat.companion} onJump={jump} />
                            </div>
                          )}
                          {/* What a canvas's action changed is a card in place of its step. */}
                          {item.kind === 'run' && !item.steps.length ? null : replyable ? <SwipeToReply onReply={() => chat!.onReply(item.key)}>{view}</SwipeToReply> : view}
                          {changed.map((call) => <div key={call.callId} className={item.kind === 'run' && item.steps.length ? 'mt-2' : ''}><PhoneCanvasChange call={call} color={null} /></div>)}
                        </div>
                        {item.kind === 'run' && blocked.map((notice) => item.steps.some((step) => step.type === 'tool_use' && step.id === notice.callId) && <BlockedCard key={notice.key} notice={notice} />)}
                        {end && !(compact && chat) && (
                          <p className="-mt-3 text-meta whitespace-nowrap text-faint tabular-nums" data-turn-meta>
                            {turnLine(end)}
                          </p>
                        )}
                      </Fragment>
                    );
                  })}
                  {streaming.kind === 'text' ? (
                    <div data-remote-streaming>
                      <StreamingMarkdown text={streaming.text} />
                      <span className="mt-0.5 block h-3.5 w-1.5 animate-pulse bg-accent-ink" aria-hidden />
                    </div>
                  ) : working || streaming.kind ? (
                    <WorkingLine streaming={streaming} since={since} retry={retry} />
                  ) : (
                    background && <BackgroundLine text={background} />
                  )}
                </div>
                )}
              </>
            )}
          </div>
        </div>
        <SelectionQuote root={scroller} onQuote={onQuote} onNewSession={onNewSession} />
        {readingEnd && (
          <ReadSheet
            texts={readingEnd.texts}
            onClose={() => setReading(null)}
            onQuote={(text) => {
              // The sheet covers the message box: it goes, so you see the quote land.
              setReading(null);
              onQuote(text);
            }}
          />
        )}
        {away && (
          <Button size="md" onClick={toEnd} data-remote-jump className={`absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md ${missed ? 'border-accent-ink!' : ''}`}>
            <ArrowDown className="size-4" aria-hidden />
            {missed ? 'New messages' : 'Jump to latest'}
          </Button>
        )}
      </div>
    </VisualResizedContext.Provider>
  );
}

/**
 * Claude is working, at the end of the conversation, as on the computer: the patch panel, how long the turn has taken and
 * what Claude is doing (thinking, using a tool), so a quiet stretch doesn't look like a session that stopped.
 */
function WorkingLine({ streaming, since, retry }: { streaming: Streaming; since: number | null; retry: ApiRetry | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="flex min-w-0 items-center gap-2 text-ui text-muted" data-remote-working>
      <span className="flex w-4 shrink-0 justify-center">
        <WorkingPanel />
      </span>
      {since !== null && <span className="shrink-0 text-faint tabular-nums">{formatDuration(now - since)} ·</span>}
      {/* The countdown changes every second: it stays out of the live region, which has the cause and the count of tries. */}
      <span className="shrink-0" aria-live="polite">
        {retry ? apiRetryLine(retry, null) : workingLabel(streaming)}
      </span>
      {retry && <span className="shrink-0 text-faint tabular-nums">{retryWait(retry, now)}</span>}
      {streaming.kind === 'thinking' && streaming.text && <span className="min-w-0 truncate text-faint italic">{streaming.text.slice(-160)}</span>}
    </p>
  );
}

/** "in 8s": the wait that is left, outside the live region. */
function retryWait(retry: ApiRetry, now: number): string {
  const line = apiRetryLine(retry, now);
  const bare = apiRetryLine(retry, null);
  return line.startsWith(bare) ? line.slice(bare.length).trim() : '';
}

/** Claude's turn ended but something it started still runs, in the background's green: it carries on when that finishes. */
function BackgroundLine({ text }: { text: string }) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-ui text-ok" data-remote-background-line>
      <span className="flex w-4 shrink-0 justify-center" aria-hidden>
        <LoaderCircle className="size-3.5 animate-[spin_2s_linear_infinite]" />
      </span>
      <span className="min-w-0 truncate" aria-live="polite">
        {text}
      </span>
    </p>
  );
}

/**
 * What waits for the turn to end. Send now (from a computer that takes it) stops Claude and sends that one at once, and
 * Move up (from a computer that takes it) puts one before the message above it.
 */
function UpNext({ queue, onRemove, onSendNow, onMove }: { queue: QueuedMessage[]; onRemove: (id: string) => void; onSendNow: ((id: string) => void) | null; onMove: ((id: string, toIndex: number) => void) | null }) {
  return (
    <section aria-label="Up next" className="px-3 pt-2 sm:px-6">
      <div className="mx-auto w-full max-w-3xl px-1">
        <h2 className="text-meta font-semibold tracking-wide text-faint uppercase">Up next</h2>
        <ul>
          {queue.map((item, index) => (
            <li key={item.id} className="flex items-center gap-2 py-0.5">
              <span className="min-w-0 flex-1 truncate text-ui">{item.text}</span>
              {onMove && index > 0 && (
                <Button variant="quiet" size="md" aria-label="Move up" title="Move up" onClick={() => onMove(item.id, index - 1)} className="px-2!" data-remote-move-up={item.id}>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
              )}
              {onSendNow && (
                <Button variant="quiet" size="md" onClick={() => onSendNow(item.id)} title="Stop Claude and send this now" className="px-2!" data-remote-send-now={item.id}>
                  <Zap className="size-3.5" aria-hidden />
                  Send now
                </Button>
              )}
              <Button variant="quiet" size="md" aria-label="Remove from Up next" onClick={() => onRemove(item.id)} className="px-2!">
                <X className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * The message box. While Claude works, Stop sits next to Send, and a message waits in Up next for the turn to end, as
 * on the computer; the menu next to Send can steer it or send it now instead (`lib/sendMode.ts`). While a prompt is
 * open, what you send answers it instead. Images and files come from the attach button, a paste or a drop
 * (`Attachments.tsx`), and show above the box with a remove button.
 *
 * On a phone it is one rounded box: the text on top, and under it, inside the box, a round +, the model and mode in one
 * chip (`modelMode`, its sheet has the choices) and a round Send, grey until there is text. On a wide screen the chips
 * sit under the box, as on the computer.
 */
/** In place of the message box for a session its provider can't continue here (a read-only provider): the command that continues it. */
function ReadOnlyNote({ provider, command }: { provider: string; command: string }) {
  const copy = () =>
    void navigator.clipboard.writeText(command).then(
      () => toast('Copied the command'),
      () => toast("Couldn't copy the command.", { tone: 'error' }),
    );
  return (
    <div className="safe-bottom px-3 pt-2 sm:px-6" data-remote-read-only>
      <div className="mx-auto flex w-full max-w-3xl items-center gap-2 rounded-lg border border-edge bg-card px-3 py-2 text-ui text-muted">
        <p className="min-w-0 flex-1">
          Read-only here. Continue it in {provider} CLI on your computer: <code className="break-all text-text select-all">{command}</code>
        </p>
        <Button variant="quiet" size="md" aria-label="Copy the command" onClick={copy} className="shrink-0 px-2!">
          <Copy className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

function Composer({
  computerId,
  sessionId,
  fill,
  features,
  wide,
  modelMode,
  chips,
  disabled,
  working,
  elsewhere = false,
  answering,
  reply,
  idle,
  who = 'Claude',
  focus = 0,
  top = null,
  onCancelTop,
  onStop,
  onSend,
  onError,
  onFocusChange,
}: {
  computerId: string;
  /** Whose draft the box keeps when you go to another view and come back. */
  sessionId: string;
  /** Text to put in the box and focus it (Ask Claude to fix…), or to quote at its end; a new `id` each time. */
  fill: Fill | null;
  features: readonly string[];
  wide: boolean;
  /** A phone's one chip for the running session's model and mode, in the box. */
  modelMode: ReactNode;
  /** The running session's model and mode, under the box on a wide screen. */
  chips: ReactNode;
  disabled: boolean;
  working: boolean;
  /** What you type goes to another session (a job's companion, board 16): never to this one's Up next. */
  elsewhere?: boolean;
  answering: boolean;
  /** Claude Code's guess at your next message after its turn ("go"): a chip over the empty box sends it, and with a keyboard Tab puts it in the box. */
  reply?: string | null;
  /** What the box says while Claude waits for you: a run's parent and a step the run waits on say what writing does. */
  idle?: string | undefined;
  /** Who the box speaks to when nothing else says: Claude, or a companion in its own chat. */
  who?: string;
  /** Changing it focuses the box (a reply started). */
  focus?: number;
  /** A strip over the box (the message you reply to, in a companion's chat). */
  top?: ReactNode;
  /** Escape in the box takes the strip away. */
  onCancelTop?: () => void;
  onStop: () => void;
  onSend: (text: string, images: RemoteImage[], files: RemoteFile[], mode: SendMode) => Promise<void>;
  onError: (message: string) => void;
  /** The box got or lost focus: on a touch screen, the keyboard came up or went. */
  onFocusChange: (focused: boolean) => void;
}) {
  const draft: DraftKey = { kind: 'session', computer: computerId, sessionId };
  const [text, setText] = useState(() => loadDraft(draft));
  const [busy, setBusy] = useState(false);
  const attachments = useAttachments({ features, blocked: answering ? "Attachments can't go with an answer. Answer the prompt first." : null, onError });
  const { reading, dragging } = attachments;
  const fine = useFinePointer();
  const box = useRef<HTMLTextAreaElement>(null);
  // With a keyboard, the box is ready to type in when the session opens (after a draft you left there); on a phone
  // the keyboard waits for a tap.
  useEffect(() => {
    const el = box.current;
    if (!fine || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [fine]);
  useEffect(() => saveDraft(draft, text), [sessionId, text]);
  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (!fill) return;
    const next = fill.quote ? withQuote(box.current?.value ?? '', fill.text) : fill.append ? withText(box.current?.value ?? '', fill.text) : fill.text;
    setText(next);
    const el = box.current;
    el?.focus();
    // After React has put the text in: the caret at its end, ready to say what to fix.
    requestAnimationFrame(() => {
      el?.setSelectionRange(next.length, next.length);
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [fill]);
  // Images or files alone are a message too, as on the computer, where that computer takes them without text.
  const attached = features.includes(REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY) && attachments.items.length > 0;
  const cantSend = disabled || busy || reading || (!text.trim() && !attached);
  const sendState = startState({ connected: !disabled, project: true, text, attached, busy, reading });
  /** While Claude works, Send queues; its menu can steer or send now instead. An answer to a prompt has one way. */
  const modes = working && !answering;
  const send = async (mode: SendMode = 'queue') => {
    const message = text.trim();
    if ((!message && !attached) || busy || reading || disabled) return;
    setBusy(true);
    try {
      await onSend(message, attachments.images, attachments.files, mode);
      // Also when you went to another view while it was sending.
      clearDraft(draft);
      setText('');
      attachments.clear();
    } catch (error) {
      onError(error instanceof Error ? error.message : "The message wasn't sent.");
    } finally {
      setBusy(false);
    }
  };
  // Only over an empty box after a turn, so it never covers or joins what you wrote.
  const offered = offeredReply({ reply, text, attachments: attachments.items.length, working, answering, disabled });
  const sendReply = async (message: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await onSend(message, [], [], 'queue');
    } catch (error) {
      onError(error instanceof Error ? error.message : "The message wasn't sent.");
    } finally {
      setBusy(false);
    }
  };
  const replyChip = (className: string) =>
    offered ? (
      <div className={className}>
        <button
          type="button"
          onClick={() => void sendReply(offered)}
          disabled={busy}
          aria-label={`Send suggested reply: ${offered}`}
          title={fine ? `Send "${offered}". Tab puts it in the box.` : undefined}
          className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-text/6 px-3 py-1.5 text-ui text-text enabled:active:bg-selected disabled:opacity-50 pointer-fine:hover:bg-selected"
          data-remote-quick-reply
        >
          <CornerDownLeft className="size-3.5 shrink-0 text-muted" aria-hidden />
          <span className="truncate">{replyLabel(offered)}</span>
        </button>
      </div>
    ) : null;
  // With a keyboard the box also shows the reply in grey, for Tab to take; a phone's box keeps its own words.
  const placeholder = disabled ? 'Sending waits for the connection' : answering ? `Or tell ${who} what to do instead` : working && !elsewhere ? 'Add to Up next' : ((fine ? offered : null) ?? idle ?? `Message ${who}`);
  const sendLabel = answering ? 'Send instead' : working && !elsewhere ? 'Add to Up next' : 'Send';
  const field = (className: string) => (
    <textarea
      ref={box}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onPaste={attachments.onPaste}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && onCancelTop) {
          event.preventDefault();
          onCancelTop();
          return;
        }
        // A new line on a list item starts the next one: Shift+Enter with a keyboard, Return on a phone's.
        if (continueListKey(event, fine, setText)) return;
        // Tab takes the suggested reply into the empty box, to change it before it goes.
        if (fine && offered && takesReply({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, isComposing: event.nativeEvent.isComposing })) {
          event.preventDefault();
          const value = offered;
          setText(value);
          requestAnimationFrame(() => box.current?.setSelectionRange(value.length, value.length));
          return;
        }
        // With a keyboard, Enter sends and Shift+Enter starts a new line, as on the computer; ⌥↵ steers, ⌘⇧↵ sends now.
        const mode = fine ? sendKey({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing }, MAC) : null;
        if (mode) {
          event.preventDefault();
          void send(mode);
        }
      }}
      rows={1}
      placeholder={placeholder}
      aria-label="Message"
      data-remote-message
      className={className}
    />
  );
  if (!wide)
    return (
      <form
        className="safe-bottom px-3 pt-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        onDragOver={(event) => {
          if (!disabled) attachments.dropProps.onDragOver(event);
        }}
        onDragLeave={attachments.dropProps.onDragLeave}
        onDrop={attachments.dropProps.onDrop}
        data-remote-composer
      >
        {replyChip('flex min-w-0 pb-2')}
        {top}
        <AttachmentTray state={attachments} className="pb-2" />
        <div className={`flex flex-col rounded-[24px] border bg-card px-2.5 pt-1 pb-1.5 transition-[border-color,box-shadow] focus-within:border-accent-ink focus-within:ring-4 focus-within:ring-accent/20 ${dragging ? 'border-accent-ink ring-4 ring-accent/20' : 'border-edge'}`}>
          {field('max-h-48 min-h-11 w-full resize-none bg-transparent px-1.5 py-2.5 text-body text-text outline-none [field-sizing:content] placeholder:text-faint')}
          <div className="flex min-w-0 items-center gap-1.5">
            <AttachButton state={attachments} look="plus" disabled={disabled || answering} title={answering ? 'Answer the prompt first' : undefined} />
            <div className="flex min-w-0 flex-1">{modelMode}</div>
            {working && (
              <button type="button" onClick={onStop} disabled={disabled} aria-label="Stop" title="Stop Claude" className="flex size-9 shrink-0 items-center justify-center rounded-full border border-error/60 text-error enabled:active:bg-error/15 disabled:opacity-50" data-remote-stop>
                <Square className="size-3 fill-current" aria-hidden />
              </button>
            )}
            {modes && (
              <AnchoredMenu
                label="More ways to send"
                side="above"
                align="right"
                items={[
                  ...SEND_MODES.map(({ mode, label, shortcut }) => ({ label, hint: fine ? keys(shortcut) : undefined, onSelect: () => void send(mode) })),
                  { kind: 'separator' as const },
                  { kind: 'note' as const, label: SEND_MODES_NOTE },
                ]}
              >
                {(trigger) => (
                  <button {...trigger} type="button" disabled={cantSend} aria-label="More ways to send" className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted enabled:active:bg-selected disabled:opacity-50" data-remote-send-menu>
                    <ChevronDown className="size-4" aria-hidden />
                  </button>
                )}
              </AnchoredMenu>
            )}
            {/* Focusable while it can't send, saying why ("Type a message first"). */}
            <button
              type="submit"
              aria-disabled={cantSend || undefined}
              aria-label={sendState.reason ? `${sendLabel}. ${sendState.reason}` : sendLabel}
              title={sendState.reason ?? undefined}
              className={`flex size-9 shrink-0 items-center justify-center rounded-full transition-colors ${cantSend ? 'bg-border text-faint' : 'bg-accent text-on-accent active:brightness-90'}`}
              data-remote-send={cantSend ? 'empty' : 'ready'}
            >
              <ArrowUp className="size-[18px]" strokeWidth={2.5} aria-hidden />
            </button>
          </div>
        </div>
      </form>
    );
  return (
    <form
      className="safe-bottom px-3 pt-2 sm:px-6"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        if (!disabled) attachments.dropProps.onDragOver(event);
      }}
      onDragLeave={attachments.dropProps.onDragLeave}
      onDrop={attachments.dropProps.onDrop}
    >
      {replyChip('mx-auto flex w-full max-w-3xl min-w-0 pb-2')}
      {top && <div className="mx-auto w-full max-w-3xl">{top}</div>}
      <AttachmentTray state={attachments} className="mx-auto w-full max-w-3xl pb-2" />
      <div className={`mx-auto flex w-full max-w-3xl items-end gap-2 rounded-xl border bg-card p-1.5 pl-1.5 transition-[border-color,box-shadow] focus-within:border-accent-ink focus-within:ring-4 focus-within:ring-accent/20 ${dragging ? 'border-accent-ink ring-4 ring-accent/20' : 'border-edge'}`}>
        <AttachButton state={attachments} disabled={disabled || answering} title={answering ? 'Answer the prompt first' : undefined} />
        {field('max-h-48 min-h-9 flex-1 resize-none bg-transparent py-2 text-body text-text outline-none [field-sizing:content] placeholder:text-faint pointer-fine:min-h-7 pointer-fine:py-1')}
        {working && (
          <Button variant="danger" size="md" onClick={onStop} disabled={disabled} aria-label="Stop" title="Stop Claude" className="px-3!" data-remote-stop>
            <Square className="size-3 fill-current" aria-hidden />
            <span className="hidden sm:inline">Stop</span>
          </Button>
        )}
        <div className="flex shrink-0">
          <Button type="submit" variant="primary" size="md" disabled={cantSend} aria-label={sendLabel} className={`px-3! ${modes ? 'rounded-r-none' : ''}`}>
            <Send className="size-4" aria-hidden />
          </Button>
          {modes && (
            <AnchoredMenu
              label="More ways to send"
              side="above"
              items={[
                ...SEND_MODES.map(({ mode, label, shortcut }) => ({ label, hint: fine ? keys(shortcut) : undefined, onSelect: () => void send(mode) })),
                { kind: 'separator' as const },
                { kind: 'note' as const, label: SEND_MODES_NOTE },
              ]}
            >
              {(trigger) => (
                <Button {...trigger} variant="primary" size="md" disabled={cantSend} aria-label="More ways to send" className="rounded-l-none border-l border-on-accent/20 px-1.5!" data-remote-send-menu>
                  <ChevronDown className="size-4" aria-hidden />
                </Button>
              )}
            </AnchoredMenu>
          )}
        </div>
      </div>
      {/* Wraps on a narrow phone rather than scrolling: a scrolling row would clip the lists that open above the chips. */}
      {chips && <div className="mx-auto flex w-full max-w-3xl flex-wrap gap-1.5 pt-1.5">{chips}</div>}
    </form>
  );
}
