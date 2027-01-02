import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Copy, CornerDownLeft, FileDiff, LoaderCircle, MessageCircleQuestion, MoreHorizontal, Send, Square, X, Zap } from 'lucide-react';
import { agentName, apiRetryLine, appendMessages, applyUpdate, blockedNotices, NO_CONVERSATION, withEarlier, type ApiRetry, PARENT_PLACEHOLDER, PROVIDER_NAMES, REMOTE_FEATURE_COMPANION_RELAY, REMOTE_FEATURE_COMPANION_SIMPLE, REMOTE_FEATURE_COMPANION_CARDS, REMOTE_FEATURE_COMPANION_CARD_PARTS, REMOTE_FEATURE_COMPANION_RELAY_MODE, REMOTE_FEATURE_THREAD_RELAY, REMOTE_FEATURE_COMPANIONS, REMOTE_FEATURE_FILES, REMOTE_FEATURE_PIPELINES, REMOTE_FEATURE_PROJECT_FILES, REMOTE_FEATURE_PROVIDER_EFFORT, REMOTE_FEATURE_QUEUE_MOVE, REMOTE_FEATURE_QUEUE_SEND_NOW, REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY, REMOTE_FEATURE_STOP_ON_DONE, remoteOrchestratorOf, remoteOrchestratorOfWorker, replyToStepPlaceholder, waitsOnStep, type CatchUp, type PlainPlaces, type Effort, type RemoteModel, type RemotePermissionMode, type MidTurnReply, type QueuedMessage, type RemotePrompt, type RemoteCompanionAsk, type RemoteCompanionRelay, type RemoteLimitStanding, type RemoteFile, type RemoteImage, type RemoteMessage, type RemoteOptions, type RemoteSessions, type SendMode } from '@seshboard/protocol/remote-client';
import { backgroundLine, doneQuestion, inBackground } from '../lib/background.ts';
import { isAtEnd, scrolledUp } from '../lib/followEnd.ts';
import { useReceivedRetry } from '../lib/receivedRetry.ts';
import { runsOf } from '../lib/runs.ts';
import { RunBar, RunPipelineSheet, RunSheet } from './RunParts.tsx';
import { AgentLinksBar, BackToOrchestrator, OrchestratorBar, OrchestratorSheet, overviewOf } from './OrchestratorParts.tsx';
import { CompanionActivityBar, CompanionActivitySheet, CompanionNotesSheet, RenameCompanionSheet, StartedByCompanion, SuggestionCards } from './CompanionParts.tsx';
import { companionLine, companionOwning, companionPanelView, companionStarting, listCompanions, withCompanionAsks } from '../lib/companions.ts';
import { asksSomething, catchUpView, commitTitle, showsCatchUp } from '../lib/catchUp.ts';
import { useCatchUpFirst } from '../lib/catchUpChoice.ts';
import { loadDraft, saveDraft, type DraftKey } from '../lib/drafts.ts';
import { transcriptItems, type TranscriptItem } from '../lib/steps.ts';
import { applyStream, NOT_STREAMING, resultsByCall, type Streaming } from '../lib/transcript.ts';
import { takeAskWords } from './askDrafts.ts';
import type { Client } from './Connected.tsx';
import { MidTurnRepliesContext, MidTurnReplyNote } from './MidTurnReplyNote.tsx';
import { PhoneVisualContext, VisualResizedContext, type PhoneVisualHost } from './PhoneVisual.tsx';
import { MessageRows, useShowFlash } from './PhoneRows.tsx';
import { PhoneOverview } from './PhoneOverview.tsx';
import { CanvasesButton, CanvasOffer, CanvasOverlays, PhoneCanvasesContext, usePhoneCanvases } from './PhoneCanvases.tsx';
import { PhoneWriting } from './PhoneMessageRow.tsx';
import { PhoneNews } from './PhoneNews.tsx';
import { PhoneTabs, PhoneWorkingLine } from './PhoneTabs.tsx';
import { PhoneThread, type ThreadTarget } from './PhoneThread.tsx';
import { PhoneWaiting } from './PhoneWaiting.tsx';
import { AskRow, TranscriptRow, useReading, type RowParts } from './TranscriptRow.tsx';
import { PhoneDetailedContext, usePhoneDetailed, type PhoneDetailed } from './usePhoneDetailed.ts';
import { CardPartsContext, type LoadCardParts } from './DutyResult.tsx';
import { cardJumpDone, useCardJump, type CardJump } from '../lib/cardJump.ts';
import { PhoneCompanionCards, PhoneDuties, PhoneWaitingFold, usePhoneCards } from './CompanionCards.tsx';
import { phoneCards, phoneWaitingLine } from '../lib/companionCards.ts';
import { phoneJobSteps, phoneKeyOf, phoneMoveOn, phoneThreadSend, companionPhoneJobs, type PhoneThreadTarget } from '../lib/companionReplies.ts';
import { cantMessage, cantRelay, canvasChangesOf } from '../lib/companionWork.ts';
import { itemTimes, phoneRows } from '../lib/detailedChat.ts';
import { PhoneSendTo } from './PhoneSendTo.tsx';
import { cardKey, parseCompanionReply, replyPrompt, replyToPart, replyWords, textAfterSend, type RemoteCompanionCard, type ReplyTarget } from '@seshboard/protocol/remote-client';
import { SimpleConversation, type PhoneSimpleChat } from './SimpleChat.tsx';
import { PhoneReplyStrip, swipesIn } from './CompanionReplyParts.tsx';
import type { BoxCompanion } from './CompanionParts.tsx';
import { SelectionQuote } from './SelectionQuote.tsx';
import { newSessionPrompt } from '../lib/quote.ts';
import { StreamingMarkdown } from './Markdown.tsx';
import { LatestReplyContext } from './DecisionScope.tsx';
import { waitingReply } from '../lib/highlights.ts';
import { formatDuration, turnStart, workingLabel } from '../lib/working.ts';
import { turnEnds } from '../lib/turns.ts';
import { answer } from './answer.ts';
import { CatchUpCard, CatchUpStrip } from './CatchUpCard.tsx';
import { ChangesSheet, CommitSheet, type ChangesState } from './ChangesSheet.tsx';
import { useFileResolver } from './fileOpener.ts';
import { SessionFiles } from './SessionFiles.tsx';
import { FileSheet } from './FileSheet.tsx';
import { useNow } from './SessionList.tsx';
import { AnchoredMenu, MenuButton, type MenuItem } from './Menu.tsx';
import { EffortChip, ModeChip, ModelChip, ModelModeChip, ProviderSessionChips, type ProviderChoices } from './OptionChips.tsx';
import { providerEffortLevels, providerModelKnown, providerProfileOf } from '@seshboard/protocol/remote-client';
import { lastReply, turnPrompt } from '../lib/promptTitle.ts';
import { continueListKey } from '../lib/listEdit.ts';
import { offeredReply, replyLabel, takesReply } from '../lib/quickReply.ts';
import { startState } from '../lib/newOptions.ts';
import { waitingLines } from '../lib/prompts.ts';
import { DockedPrompt } from './PermissionCard.tsx';
import { WorkingPanel } from './WorkingPanel.tsx';
import { toast, ToastHost } from './Toasts.tsx';
import { stopSpeaking } from './ReadAloud.tsx';
import { useFinePointer, useMedia } from '../lib/media.ts';
import { useLookup } from './useLookup.ts';
import { notHereLine } from '../lib/inDone.ts';
import { useVisualViewport } from './useVisualViewport.ts';
import { usePlaceLeft, type LeftPlace } from './usePlaceLeft.ts';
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
/** Longer than the computer waits for another one (30 s), so its own words say what went wrong there. */
const RELAY_CALL = { timeoutMs: 45_000 };
/** By a companion's chat: the message to go to once it opens (a job's "Started by" line, board 16), by its uuid. */
const START_JUMPS = new Map<string, string>();
/** How long a notification's message stays at the top while its answer and its visuals load. */
const CARD_HELD_MS = 10_000;

/** What goes in the message box: Ask Claude to fix… replaces what is there, Quote in message adds to it. */
type Fill = { text: string; id: number; quote?: boolean; /** After what is in the box, not in its place (a visual's button). */ append?: boolean; /** Without the focus: it came by itself. */ quiet?: boolean; /** The thread whose box it is for; null: the chat's. */ thread?: string | null };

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
  returned = false,
  computerName,
  computerId,
  onOpenSession,
  onMoved,
  onNewSession,
  app = null,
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
  /** You came back to it: it opens where you left it. */
  returned?: boolean;
  /** The computer it runs on, with more than one paired: the header says it. */
  computerName?: string | undefined;
  /** Opens another session (or run row) of this computer: a pipeline run's parent or one of its steps. */
  onOpenSession?: (sessionId: string) => void;
  /** The session went on under another id (/clear): show that one. */
  onMoved?: (sessionId: string) => void;
  /** New session from a selection: New session in `projectId`, with `prompt` in its box. */
  onNewSession?: (prompt: string, projectId: string | null) => void;
  /**
   * The view of a companion's own app: its name, and its menu's own rows. The computer refuses such an app everything
   * but this chat (`appAccess.ts`), so the view neither asks for the rest nor shows a way to it.
   */
  app?: { name: string; menu: MenuItem[] } | null;
}) {
  const listedHere = sessions.sessions.find((s) => s.id === sessionId) ?? null;
  // Pipelines (#179): the run this session started, or the run and step it is a sub-session of.
  const takesPipelines = features.includes(REMOTE_FEATURE_PIPELINES);
  const runs = runsOf(sessions, sessionId);
  const runState = runs.parent ?? runs.step?.state ?? null;
  // Not in the list: in Done on its computer, where it can be read and stays in Done, or gone. A companion's own chat is its own.
  const unlisted = !listedHere && !runState && !app && !(sessions.companions ?? []).some((c) => c.sessionId === sessionId);
  const found = useLookup(client, features, sessionId, sessions, unlisted);
  const inDone = found?.state === 'done' && found.session !== null;
  const session = listedHere ?? (inDone ? found.session : null);
  const [runSheet, setRunSheet] = useState(false);
  /** The file a path in Claude's text opened; paths are links only when the computer reads its sessions' files. */
  const [file, setFile] = useState<string | null>(null);
  const readsImages = features.includes(REMOTE_FEATURE_FILES);
  const readsFiles = readsImages && !app;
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
  // Simple chat: the message you reply to, over the box; picking one puts the cursor in it.
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
  const [replies, setReplies] = useState(0);
  /** Counts the replies sent: each brings the conversation down to it. */
  const [replied, setReplied] = useState(0);
  useEffect(() => setReplyTo(null), [sessionId]);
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
  const companionCards: RemoteCompanionCard[] = usePhoneCards(client, ownCompanion?.id ?? null, cardsOn);
  const shownCards = cardsOn && client ? phoneCards(companionCards, Date.now(), Boolean(onOpenSession)) : [];
  // The others are in Simple chat's stream, each in its place.
  const pinned = shownCards.map((card) => card.id).join(' ');
  const chatCards = useMemo(() => companionCards.filter((card) => !pinned.split(' ').includes(card.id)), [companionCards, pinned]);
  /** A phone folds both into one line over the messages. */
  const waitingLine = calm && simple ? phoneWaitingLine(ownCompanion?.suggestions ?? [], shownCards) : null;
  const cardStrip = client && ownCompanion && shownCards.length ? <PhoneCompanionCards client={client} companionId={ownCompanion.id} name={ownCompanion.name} cards={companionCards} onOpenSession={onOpenSession} /> : null;
  const runParentId = runs.step && !runs.parent ? (runs.step.state.run.parentSessionId ?? runs.step.state.run.id) : null;
  const canOpenParent = runParentId !== null && (listed.has(runParentId) || runs.step?.state.run.parentSessionId === null);
  const stepName = runs.step ? runs.step.state.run.pipeline.steps[runs.step.index]?.name : undefined;
  // A companion's own chat names the companion in its box, whatever agent runs it.
  const idlePlaceholder = ownCompanion ? `Message ${ownCompanion.name}` : runs.parent ? PARENT_PLACEHOLDER : runs.step && waitsOnStep(runs.step.state, runs.step.index, runs.step.round) ? replyToStepPlaceholder(stepName ?? 'the step') : undefined;
  const prompts = sessions.prompts.filter((p) => p.sessionId === sessionId);
  const [{ messages, hasMore }, setConversation] = useState(NO_CONVERSATION);
  /** The canvases it reaches on its computer (docs/canvases.md, On a phone); null when that computer can't show them here. */
  const canvases = usePhoneCanvases(client, features, sessionId, messages);
  /** The connection the conversation came over: until it is this one, what is here may end in a question answered since. */
  const [readFrom, setReadFrom] = useState<Client>(null);
  const [streaming, setStreaming] = useState<Streaming>(NOT_STREAMING);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  /** Claude's answers to messages sent while it worked; all of them come when the watch starts. */
  const [midTurnReplies, setMidTurnReplies] = useState<MidTurnReply[]>([]);
  /** How the session stands with its profile's usage limit; null while it isn't at one. */
  const [limit, setLimit] = useState<RemoteLimitStanding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  // What you asked companions from here (`@Nova …`) and their answers, apart from the transcript.
  const [companionAsks, setCompanionAsks] = useState<RemoteCompanionAsk[]>([]);
  const takesCompanions = features.includes(REMOTE_FEATURE_COMPANIONS);
  const takesAsks = takesCompanions && !app;
  // While the connection is away, what was there stays.
  useEffect(() => {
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
  // Your messages straight to its sessions, in its chat.
  const [relays, setRelays] = useState<RemoteCompanionRelay[]>([]);
  const chatOn = Boolean(ownCompanion) && features.includes(REMOTE_FEATURE_COMPANION_RELAY);
  useEffect(() => {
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
  const [fill, setFillState] = useState<Fill | null>(null);
  // It goes in the box you see: the open thread's, or the chat's.
  const openThread = useRef<string | null>(null);
  const setFill = useCallback((next: Fill) => setFillState({ ...next, thread: openThread.current }), []);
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
     * The watch starts with the whole transcript, or its newest part (a `replace`), and the page asked for first can land after it: the
     * page was read earlier, so it may miss what came since (your first message in a new session), and later updates
     * only append. Once a replace is in, the page has nothing to add.
     */
    let whole = false;
    const after = lastUuid.current;
    void client
      .call('transcript.get', { sessionId, limit: PAGE, ...(after ? { after } : {}) })
      .then((page) => {
        if (!live || whole) return;
        // More after this page: it may end at an older reply. The watch's `replace` brings the rest.
        if (!after || page.reset || !page.hasMore) setReadFrom(client);
        setConversation((current) => (page.reset || !after ? page : { ...current, messages: appendMessages(current.messages, page.messages) }));
      })
      .catch((e: Error) => live && !lostConnection(e) && setError(e.message));
    void client.call('transcript.watch', { sessionId }).catch(() => {});
    const offs = [
      client.on('transcript.updated', (update) => {
        if (update.sessionId !== sessionId) return;
        if (update.mode === 'replace') {
          whole = true;
          setReadFrom(client);
        }
        setConversation((current) => applyUpdate(current, update));
      }),
      client.on('session.stream', (delta) => delta.sessionId === sessionId && setStreaming((current) => applyStream(current, delta))),
      client.on('upNext.changed', (event) => event.sessionId === sessionId && setQueue(event.queue)),
      client.on('midTurnReplies.changed', (event) => event.sessionId === sessionId && setMidTurnReplies(event.replies)),
      client.on('session.idChanged', (event) => event.from === sessionId && onMoved?.(event.to)),
      client.on('limits.changed', (event) => event.sessionId === sessionId && setLimit(event.limit)),
      client.on('catchup.changed', (event) => event.sessionId === sessionId && setCatchUp(event.catchUp)),
    ];
    if (!app) void client.call('catchup.get', { sessionId }).then((r) => live && setCatchUp(r.catchUp), () => {});
    return () => {
      live = false;
      offs.forEach((off) => off());
      void client.call('transcript.unwatch', { sessionId }).catch(() => {});
    };
    // `inDone`: its computer ends the watch of a session that leaves the list, and one in Done takes a watch of its own.
  }, [client, sessionId, inDone]);

  // Opening a session reads it, as on the computer; so does news arriving while it is open.
  const unread = listedHere?.unread ?? false;
  useEffect(() => {
    if (client && unread && document.visibilityState === 'visible') void client.call('session.markRead', { sessionId }).catch(() => {});
  }, [client, sessionId, unread]);

  // What changed in its checkout: again whenever a turn ends (the status leaves working) or a new catch-up comes.
  const status = session?.status;
  const loadChanges = () => {
    if (!client || app) return;
    void client.call('changes.get', { sessionId }).then(setChanges, (e: Error) => setChanges({ files: [], branch: null, error: e.message }));
  };
  // A session running in Seshboard can change its model and mode from here: the chips need the lists.
  const running = session?.permissionMode != null;
  useEffect(() => {
    // Another provider's session too: what its provider can do there (Ask) is in its profiles.
    if (client && !app && (running || session?.provider) && !options) void client.call('options.get', {}).then(setOptions, () => {});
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
    setConversation((current) => withEarlier(current, before, page));
  };

  const working = session?.status === 'working';
  // Claude Code retries a failed API call: the line counts the wait down from when the phone heard of it, not from the computer's clock.
  const retry = useReceivedRetry(working ? session?.apiRetry : null);
  /** Its turn ended but a task it started still runs: still at work, so no catch-up yet. */
  const background = inBackground(session);
  const tasks = session?.background ?? [];
  const results = useMemo(() => resultsByCall(messages), [messages]);
  const items = useMemo(() => transcriptItems(messages), [messages]);
  const timeOf = useMemo(() => itemTimes(messages), [messages]);
  const blocked = useMemo(() => blockedNotices(messages), [messages]);
  const ends = useMemo(() => turnEnds(messages, working), [messages, working]);
  const since = useMemo(() => turnStart(messages), [messages]);
  // What it asked companions, its messages to its sessions and its cards, put in by time.
  const rows = useMemo(() => (ownCompanion ? phoneRows(withCompanionAsks(items, companionAsks, new Map(messages.map((m) => [m.uuid, m.timestamp]))), relays, companionCards, timeOf, !hasMore) : []), [ownCompanion === null, items, companionAsks, messages, relays, companionCards, timeOf, hasMore]);
  // A companion's chat as its threads (boards 22 to 24); Simple chat reads its sessions from the same model.
  const chat = usePhoneDetailed({ client, features, companion: takesCompanions ? ownCompanion : null, sessions, rows, results, timeOf, loaded: messages.length > 0, working, cards: companionCards, now, simple, onOpenSession, hasMore, onOlder: loadOlder });
  const detail = simple ? null : chat;
  const root = chat?.root ?? null;
  openThread.current = root;
  // What was put in one box isn't for the next.
  useEffect(() => setFillState(null), [root]);
  // A prompt that went without what you typed on its card (answered on the computer, or allowed): it is in the box again.
  const cards = useRef<ReadonlySet<string>>(new Set());
  const promptIds = prompts.map((p) => p.requestId).join(' ');
  useEffect(() => {
    const open = new Set(promptIds.split(' ').filter(Boolean));
    const words = [...cards.current].filter((id) => !open.has(id)).map(takeAskWords).filter(Boolean);
    cards.current = open;
    if (words.length) setFill({ text: words.join('\n'), id: Date.now(), append: true, quiet: true });
  }, [promptIds, setFill]);
  const answerQuestion = chat && ownCompanion?.questions ? (questionId: string, choice: { choice: string } | null) => chat.question(questionId, choice ? 'answer' : 'not-now', choice ?? {}) : null;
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
  // Previous and next on a job's page: the jobs in its state, in the order their companion has them, that the phone lists (#424).
  const jobSteps = useMemo(() => {
    if (!starter || !onMoved) return null;
    const there = new Set(sessions.sessions.map((s) => s.id));
    return phoneJobSteps(companionPhoneJobs(starter, sessions.sessions), sessionId, (id) => there.has(id));
  }, [starter, onMoved, sessions.sessions, sessionId]);
  // The message this job started from, for its "Started by" line (board 16); null for an older job.
  const startedFrom = starter ? ((starter.startedSessions ?? []).find((s) => s.id === sessionId)?.startedFrom ?? null) : null;
  // Opened from a job's "Started by" line: the message to go to, once.
  const [startJump] = useState(() => {
    const key = START_JUMPS.get(sessionId) ?? null;
    START_JUMPS.delete(sessionId);
    return key;
  });
  // Done that stops the session first takes a few seconds: a second tap meanwhile sends nothing.
  const archiving = useRef(false);
  const [reopening, setReopening] = useState(false);
  const simpleProjects = ownCompanion?.projectNames;
  const places = useMemo<PlainPlaces>(() => ({ projects: simpleProjects ?? [] }), [simpleProjects]);
  const simpleChat: PhoneSimpleChat | null =
    simple && ownCompanion && chat
      ? {
          companion: ownCompanion,
          places,
          jobs: [...chat.jobs.values()],
          prompts: sessions.prompts,
          client,
          suggestion: session?.suggestion ?? null,
          timeOf,
          send: (text) => send(text),
          // With a prompt open the box answers that: no reply until then.
          reply: session?.readOnly || prompts.length > 0 ? null : (to) => (setReplyTo(to), setReplies((n) => n + 1)),
          answerQuestion: answerQuestion,
          // One the phone's list no longer has (Done) opens as its thread in this chat.
          openJob: app ? null : (job) => (chat.jobs.get(job)?.listed ? chat.openSession(job) : chat.openJobThread(job)),
          onRefresh,
          computer: computerName ?? undefined,
          cards: chatCards,
          openSession: onOpenSession ?? null,
        }
      : null;
  // Why there is no conversation, in place of the computer's "No such session".
  const notHere = unlisted && messages.length === 0 && (found !== null || error !== null) ? notHereLine(found?.state ?? null, features, computerName ?? null) : null;
  const fail = (e: Error) => !lostConnection(e) && setError(e.message);
  // A run's parent goes to Archived with its sub-sessions, as on the computer.
  const treeRun = takesPipelines ? runs.parent : null;
  const treeSteps = treeRun ? new Set(treeRun.steps.flatMap((s) => (s.sessionId ? [s.sessionId] : []))).size : 0;
  const setArchived = (archived: boolean) => (treeRun ? client!.call('runs.archive', { runId: treeRun.run.id, archived }) : client!.call('session.setFlags', { sessionId, archived }));
  const companionItems: MenuItem[] = ownCompanion
    ? [
        ...(simpleStyle ? [{ label: simple ? 'Show details' : 'Simple chat', hint: simple ? 'Until you leave' : undefined, hook: 'companion-details', onSelect: () => (chat?.closeThread(), setDetailed(simple)) }] : []),
        ...(calm && activity && !simple ? [{ label: 'Activity', hint: activity.line, hook: 'companion-activity', onSelect: () => setCompanionSheet('activity') }] : []),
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
    ...(takesPipelines && listedHere && !runs.step && !simple ? [{ label: 'Run pipeline…', disabled: !client, onSelect: () => setPipelineSheet(true) }] : []),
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
  const reopen = () => {
    if (!client || archiving.current) return;
    archiving.current = true;
    setReopening(true);
    void client
      .call('session.setFlags', { sessionId, archived: false })
      .then(() => toast(`Reopened: ${session?.title ?? 'the session'}`))
      .catch(fail)
      .finally(() => ((archiving.current = false), setReopening(false)));
  };
  const doneItem: MenuItem = inDone ? { label: 'Reopen', disabled: !client, hook: 'reopen', onSelect: reopen } : archiveItem;
  /** The sidebar layout's `⋯`, with Ask and Changes as buttons in the header. */
  const menu: MenuItem[] = [...others, doneItem];
  const open = prompts[0];
  const card = !simple && showsCatchUp(catchUp, working || background, Boolean(open)) && (!calm || asksSomething(catchUp)) ? catchUp : null;
  const shown = catchUpView(card, catchUpFirst, catchUpOpen);
  const files = changes?.files.length ?? 0;
  const send = (text: string, images: RemoteImage[] = [], files: RemoteFile[] = [], mode: SendMode = 'queue') => client!.call('session.send', { sessionId, text, mode, images, ...(files.length ? { files } : {}) }).then(() => setUnfolded(true));
  // The reply the session waits on you with: its Decision can be answered from here (Highlights in replies).
  const latestKey = waitingReply({ items, status, readOnly: Boolean(session?.readOnly), prompts: prompts.length, queued: queue.length, upToDate: client !== null && readFrom === client });
  const answerDecision = useRef(send);
  answerDecision.current = async (text) => {
    // A job's own chat: as its message box sends to the session, so its companion reads the answer too.
    if (jobThread && starter && features.includes(REMOTE_FEATURE_THREAD_RELAY)) await client!.call('companion.relay', { id: starter.id, sessionId, text });
    else await send(text);
  };
  const latestReply = useMemo(() => (latestKey ? { key: latestKey, send: (text: string) => answerDecision.current(text) } : null), [latestKey]);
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
  const ownId = ownCompanion?.id ?? null;
  const partsOn = features.includes(REMOTE_FEATURE_COMPANION_CARD_PARTS);
  /** What its duties' results show of a session, kept with the card on the computer. */
  const loadCardParts = useMemo<LoadCardParts | null>(
    () => (client && ownId && partsOn ? (cardId, index) => client.call('companion.cardParts', { id: ownId, cardId, ...(index === undefined ? {} : { index }) }).then((r) => r.parts) : null),
    [client, ownId, partsOn],
  );
  const cardJump = useCardJump(sessionId);
  // From Waiting, Overview or a thread: the message is in the chat.
  const cardJumpId = cardJump?.id ?? null;
  useEffect(() => {
    if (cardJumpId === null || !chat || simple) return;
    chat.setTab('messages');
    chat.closeThread();
  }, [cardJumpId]);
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
  const canAsk = !simple && !inDone && sessionCan(options, session?.provider, 'ask');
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
  const phoneMenu: MenuItem[] = app ? [
    ...(working ? [{ label: 'Stop', icon: <Square aria-hidden />, disabled: !client, onSelect: () => stop(), hook: 'stop' }] : []),
    { label: 'Copy the last reply', icon: <Copy aria-hidden />, disabled: !reply, onSelect: copyReply, hook: 'copy' },
    ...app.menu,
  ] : [
    // Ask forks the session in its own tool: another provider's when it can (Copilot can, on a recent computer).
    ...(!canAsk ? [] : [{ label: ask.ready ? 'Ask about this session, an answer is ready' : 'Ask about this session', icon: <MessageCircleQuestion aria-hidden />, hint: ask.ready ? 'Ready' : undefined, onSelect: () => openAsk(client, sessionId), hook: 'ask' } satisfies MenuItem]),
    ...(changes && !simple && !inDone ? [{ label: 'Changes', icon: <FileDiff aria-hidden />, hint: `${files} ${files === 1 ? 'file' : 'files'}`, disabled: files === 0, onSelect: openChanges, hook: 'changes' }] : []),
    { label: 'Copy the last reply', icon: <Copy aria-hidden />, disabled: !reply, onSelect: copyReply, hook: 'copy' },
    { kind: 'separator' },
    doneItem,
    ...others,
  ];
  /** The header's title and the line under it: how it is, the project, the branch and the profile. */
  const titleLine = (
    <>
      <h1 className="truncate text-title font-semibold">{app?.name ?? session?.title ?? ownCompanion?.name ?? 'Session'}</h1>
      {!session && ownCompanion && (
        // Its computer's list isn't there yet.
        <p className="flex items-center gap-1.5 truncate text-meta text-muted">
          {computerName && <ComputerTag name={computerName} />}
          {simple && <span className="min-w-0 truncate" data-simple-header>{ownCompanion.projects}</span>}
        </p>
      )}
      {session && (
        <p className="flex items-center gap-1.5 truncate text-meta text-muted">
          {computerName && <ComputerTag name={computerName} />}
          <StatusDot status={session.status} />
          {simple && ownCompanion ? (
            <span className="min-w-0 truncate" data-simple-header>{companionLine({ ...ownCompanion, working: 0, needsYou: 0 })}{ownCompanion.projects && ` · ${ownCompanion.projects}`}</span>
          ) : (
            <>
          {/* A companion works in a folder of its own, named after it: no project or branch to say. */}
          {inDone ? 'Done' : STATUS_LABEL[session.status]}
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
  const parts: RowParts = { results, ends, blocked, live: working ? (items.at(-1)?.key ?? null) : null, companions: companionList, onOpenSession: onOpenSession ?? null, onQuote: quote };
  const tab = detail?.tab ?? 'messages';
  /** What it writes or does now, at the end of the chat, or of the thread its turn is in. */
  const writes =
    streaming.kind === 'text' ? (
      <div data-remote-streaming>
        <StreamingMarkdown text={streaming.text} />
        <span className="mt-0.5 block h-3.5 w-1.5 animate-pulse bg-accent-ink" aria-hidden />
      </div>
    ) : working || streaming.kind ? (
      <WorkingLine streaming={streaming} since={since} retry={retry} />
    ) : background ? (
      <BackgroundLine text={backgroundLine(session?.background) ?? ''} />
    ) : null;
  const tail = detail && writes ? <PhoneWriting writing={streaming.kind === 'text'}>{writes}</PhoneWriting> : writes;
  /** Whether a message in Up next is a reply in a thread (in this one, when named). */
  const inThread = (item: QueuedMessage, thread?: string) => {
    const key = parseCompanionReply(item.text)?.to.key ?? null;
    return key !== null && (thread === undefined ? chat?.chat.asks.threads.has(key) : key === thread);
  };
  const upNext = (items: QueuedMessage[]) =>
    items.length > 0 && (
      <UpNext
        queue={items}
        onRemove={(id) => void client?.call('session.queue.remove', { sessionId, id }).catch((e: Error) => setError(e.message))}
        onSendNow={features.includes(REMOTE_FEATURE_QUEUE_SEND_NOW) ? (id) => void client?.call('session.queue.sendNow', { sessionId, id }).catch((e: Error) => setError(e.message)) : null}
        onMove={features.includes(REMOTE_FEATURE_QUEUE_MOVE) && items.length === queue.length ? (id, toIndex) => void client?.call('session.queue.move', { sessionId, id, toIndex }).catch((e: Error) => setError(e.message)) : null}
      />
    );
  /** With a prompt open, what you type is the answer: no, and do this instead (as on the computer). */
  const answerWith = async (prompt: RemotePrompt, text: string, images: RemoteImage[], files: RemoteFile[]) => {
    if (images.length || files.length) throw new Error("Attachments can't go with an answer. Remove them, or answer the prompt first.");
    const result = await answer(client!, prompt, { behavior: 'deny', message: text }, session?.title);
    if (result === 'gone') onRefresh();
    if (result === 'failed') throw new Error("The answer didn't reach your computer.");
  };
  /** What the chat's message box and a thread's have in common. */
  const box = {
    computerId,
    features,
    wide,
    disabled: !client,
    who: ownCompanion?.name ?? 'Claude',
    onStop: stop,
    onFocusChange: setTyping,
    modelMode:
      !simple && (claudeChips || providerChoices) && options && session ? <ModelModeChip options={options} session={session} {...(providerChoices ? { provider: providerChoices } : {})} disabled={!client} onModel={setModel} onEffort={setEffort} onMode={setMode} /> : null,
    chips: simple ? null : claudeChips && options && session ? (
      <>
        <ModelChip options={options} value={session.model} auto={session.auto} placement="above" disabled={!client} onPick={setModel} />
        {/* Only from a Seshboard that sends the effort, and for a model that takes one. */}
        {session.effort !== undefined && takesEffort(options.models, session.model) && <EffortChip options={options} value={session.effort} placement="above" disabled={!client} onPick={setEffort} />}
        <ModeChip options={options} value={session.permissionMode!} placement="above" disabled={!client} onPick={setMode} />
      </>
    ) : providerChoices && options && session ? (
      <ProviderSessionChips options={options} provider={providerChoices} session={session} placement="above" disabled={!client} onModel={setModel} onEffort={setEffort} onMode={setMode} />
    ) : null,
  };
  /** The thread a prompt belongs to, for the card in the chat. */
  const promptThread = (prompt: RemotePrompt) => {
    const at = chat?.ownPlaces.get(prompt.requestId);
    return at === undefined ? null : { name: chat!.lineOf(at) || 'Thread', open: () => chat!.openThread(at) };
  };
  /** A thread's box: to the companion, as a reply in the thread, or to one of its sessions. */
  const threadBox = ({ session: to, prompt, sent }: ThreadTarget) => {
    if (session?.readOnly || !chat || root === null) return null;
    const asks = to === null && chat.ownPlaces.size ? prompts.find((p) => chat.ownPlaces.get(p.requestId) === root) : undefined;
    return (
      <Composer
        key={root}
        {...box}
        {...(to ? { modelMode: null, chips: null } : {})}
        sessionId={`${sessionId}:thread:${root}`}
        fill={fill?.thread === root ? fill : null}
        focus={chat.focus}
        working={working && to === null}
        elsewhere={to !== null}
        queues={to?.state === 'running'}
        answering={Boolean(asks)}
        idle={to ? 'Message the session' : 'Reply in thread'}
        onError={(message) => toast(message, { tone: 'error' })}
        onSend={async (text, images, files, mode) => {
          if (asks) return answerWith(asks, text, images, files);
          const why = to && (cantMessage(to, features) ?? cantRelay(to, { text, files: files.length }));
          if (why) throw new Error(why);
          if (to === null) await send(prompt(text), images, files, mode);
          else if (features.includes(REMOTE_FEATURE_THREAD_RELAY) && !files.length && text.trim() && (!images.length || features.includes(REMOTE_FEATURE_COMPANION_RELAY_MODE))) await client!.call('companion.relay', { id: chat.companion.id, sessionId: to.id, text: text.trim(), ...(features.includes(REMOTE_FEATURE_COMPANION_RELAY_MODE) ? { mode, images } : {}) }, RELAY_CALL);
          else await client!.call('session.send', { sessionId: to.id, text, mode, images, ...(files.length ? { files } : {}) });
          sent();
        }}
      />
    );
  };
  // The whole prompt behind the catch-up's Show the prompt, when its message is among those loaded.
  const asked = card ? turnPrompt(messages, card.turnId) : null;

  return (
    <SessionFiles client={client} computerId={computerId} sessionId={sessionId} opener={fileOpener} images={readsImages}>
    <PhoneVisualContext.Provider value={visualHost}>
    <CardPartsContext.Provider value={loadCardParts}>
    <PhoneCanvasesContext.Provider value={canvases}>
    <MidTurnRepliesContext.Provider value={midTurnReplies}>
    <PhoneDetailedContext.Provider value={chat}>
    <LatestReplyContext.Provider value={latestReply}>
      <div className="flex h-full bg-bg" style={frame ? { position: 'fixed', left: 0, right: 0, top: frame.top, height: frame.height, zIndex: 20 } : undefined} data-remote-session-view>
        <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Under an open thread: still there, but not to reach. */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={root !== null}>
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
              {(files > 0 || changes) && !simple && !inDone && (
                <Button variant="quiet" size="md" onClick={openChanges} aria-pressed={panelOpen || undefined} aria-label={`Changes, ${files} ${files === 1 ? 'file' : 'files'}`} className={`px-2! ${panelOpen ? 'bg-selected text-text!' : ''}`} data-remote-changes>
                  <FileDiff className="size-4" aria-hidden />
                  <span>Changes</span>
                  <span className="tabular-nums">{files}</span>
                </Button>
              )}
              <CanvasesButton canvases={canvases} />
              <MenuButton label="Session actions" items={menu} />
            </header>
          ) : (
            // A phone: the menu button, the title and its line, and `⋯` with Ask, Changes and the rest.
            <header className="safe-top flex items-center gap-1 bg-bg px-2 pb-2">
              {lead}
              <div className="min-w-0 flex-1 pl-1">{titleLine}</div>
              <CanvasesButton canvases={canvases} />
              <AnchoredMenu label={app ? 'More' : 'Session actions'} items={phoneMenu} align="right">
                {(trigger) => (
                  <RoundButton {...trigger} aria-label={app ? 'More' : ask.ready ? 'Session actions, an answer is ready' : 'Session actions'} data-remote-session-more badge={ask.ready && <span aria-hidden className="absolute top-1 right-1 size-2.5 rounded-full bg-link ring-2 ring-bg" data-remote-ask-ready />}>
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
          {ownCompanion && activity && wide && !simple && <CompanionActivityBar companion={ownCompanion} line={ownCompanion.suggestions?.length ? `${activity.line} · ${ownCompanion.suggestions.length} ${ownCompanion.suggestions.length === 1 ? 'suggestion' : 'suggestions'}` : activity.line} waiting={activity.ownAsks || activity.needs.some((r) => r.state === 'waiting')} onOpen={() => setCompanionSheet('activity')} />}
          {waitingLine && ownCompanion && companionSheet !== 'activity' && (
            <PhoneWaitingFold key={sessionId} name={ownCompanion.name} line={waitingLine}>
              {suggestionCards}
              {cardStrip}
            </PhoneWaitingFold>
          )}
          {suggestionCards && simple && !calm && companionSheet !== 'activity' && <div className="border-b border-border bg-sidebar px-3 py-2 sm:px-6"><div className="mx-auto w-full max-w-3xl">{suggestionCards}</div></div>}
          {cardStrip && simple && !calm && companionSheet !== 'activity' && <div className="max-h-[45vh] overflow-y-auto border-b border-border bg-sidebar px-3 py-2 sm:px-6"><div className="mx-auto w-full max-w-3xl">{cardStrip}</div></div>}
          {starter && (
            <StartedByCompanion
              companion={starter}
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
          {detail && <PhoneTabs />}
          {detail && tab === 'waiting' && <PhoneWaiting parts={parts} onRefresh={onRefresh} computer={computerName} />}
          {detail && tab === 'overview' && <PhoneOverview changes={ownCompanion?.canvasName ? canvasChangesOf(items, results, ownCompanion.canvasName, timeOf) : []} computer={computerName ?? 'your computer'} />}
          <div className={tab === 'messages' ? 'contents' : 'hidden'}>
          <Transcript
            messages={messages}
            items={items}
            parts={parts}
            detailed={detail}
            onRead={chat ? chat.readEnd : null}
            shows={tab === 'messages' && root === null}
            simple={simpleChat}
            streaming={streaming}
            working={working}
            slow={retry !== null}
            tail={detail && detail.chat.live !== null ? null : tail}
            hasMore={hasMore}
            onOlder={() => void loadOlder()}
            folded={shown.folds && !unfolded}
            onUnfold={() => setUnfolded(true)}
            onNewSession={onNewSession && session ? (text) => {
              // A companion's chat is in no project: New session asks for one.
              const prompt = newSessionPrompt(text, session.title);
              if (prompt) onNewSession(prompt, ownCompanion ? null : session.projectId);
            } : undefined}
            asks={companionAsks}
            startJump={startJump}
            cardJump={cardJump}
            knowsCard={cardJump !== null && companionCards.some((card) => cardKey(card.id) === cardJump.key)}
            left={{ key: `${computerId}:${sessionId}`, returned, companion: Boolean(ownCompanion) }}
            strip={shown.strip && card && <CatchUpStrip card={card} now={now} committed={committed === card.turnId} open={catchUpOpen} onToggle={() => setCatchUpOpen(!catchUpOpen)} />}
            toTop={shown.card && !catchUpFirst}
            toEndOn={replied}
            header={shown.card && card && <CatchUpCard card={card} prompt={asked} now={now} wide={wide} committed={committed === card.turnId} onChanges={() => (panelFits ? showPanel(true) : setSheet('changes'))} onCommit={() => (panelFits ? showPanel(true) : setSheet('commit'))} canCommit={Boolean(client) && files > 0} />}
          />
          {/* Behind another tab this has no size: then a message goes above the bottom of the screen. */}
          {tab === 'messages' && <ToastHost level="page" />}
          {notHere && (
            <p role="status" className="px-3 pt-2 sm:px-6" data-remote-not-here={found?.state ?? 'older'}>
              <span className="mx-auto block w-full max-w-3xl rounded-lg bg-text/6 px-3 py-2 text-ui text-muted">{notHere}</span>
            </p>
          )}
          {error && !notHere && (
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
          {/* A reply in a thread waits there. */}
          {upNext(detail ? queue.filter((item) => !inThread(item)) : queue)}
          {tasks.length > 0 && !simple && <BackgroundTasks tasks={tasks} onStop={client ? stopTask : null} />}
          <DockedPrompt prompts={prompts} client={client} sessionTitle={session?.title} onGone={onRefresh} hints={wide} typing={typing && !fine} agent={simple && ownCompanion ? ownCompanion.name : agentName(session?.provider)} computer={computerName} plain={simpleChat?.places} {...(chat && !simple ? { about: promptThread } : {})} />
          {client &&
            waitingLines(sessionId, session?.status === 'needs-you', prompts.length, sessions.waiting, computerName).map((line, i) => (
              <p key={i} role="status" className="px-3 pt-2 sm:px-6" data-remote-waiting-there>
                <span className="mx-auto block w-full max-w-3xl rounded-lg bg-warn/10 px-3 py-2 text-ui">{line}</span>
              </p>
            ))}
          {detail && <PhoneWorkingLine working={working} />}
          {canvases && <CanvasOffer canvases={canvases} />}
          {inDone && (
            <div role="status" className="px-3 pt-2 sm:px-6" data-remote-in-done>
              <div className="mx-auto flex w-full max-w-3xl items-center gap-2 rounded-lg bg-text/6 px-3 py-1.5 text-ui">
                <span className="min-w-0 flex-1">{session?.readOnly ? 'This session is in Done.' : 'This session is in Done. A message reopens it.'}</span>
                <Button size="md" disabled={!client || reopening} aria-busy={reopening || undefined} onClick={reopen} data-remote-reopen>
                  {reopening ? 'Reopening…' : 'Reopen'}
                </Button>
              </div>
            </div>
          )}
          {/* A job's own chat: the box sends to the session, or to its companion (board 16). */}
          {jobThread && starter && <PhoneSendTo name={starter.name} value={threadTarget} onChange={setThreadTarget} />}
          {session?.readOnly ? (
            <ReadOnlyNote provider={(session.provider && PROVIDER_NAMES[session.provider]) || "its provider's"} command={session.readOnly.resumeCommand} />
          ) : (
            <Composer
              {...box}
              onError={setError}
              sessionId={sessionId}
              fill={fill?.thread ? null : fill}
              working={working}
              elsewhere={jobThread && threadTarget === 'companion'}
              answering={Boolean(open)}
              // In Simple chat it is a chip under the last reply.
              reply={simple ? null : (session?.suggestion ?? null)}
              focus={replies}
              {...(simple && replyTo && !open ? { replying: { to: replyTo, companion: ownCompanion ?? null, cancel: () => setReplyTo(null) } } : {})}
              idle={jobThread && starter ? (threadTarget === 'session' ? 'Message the session' : `Ask ${starter.name} about this job`) : idlePlaceholder}
              onSend={async (text, images, files, mode) => {
                if (open) return answerWith(open, text, images, files);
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
                const to = simple ? replyTo : null;
                await send(replyPrompt(to, text), images, files, mode);
                // Another message picked while it was on its way stays over the box.
                setReplyTo((now) => (now === to ? null : now));
                if (to) setReplied((n) => n + 1);
              }}
            />
          )}
          {jobThread && starter && (
            <p className="px-4 pb-1 text-meta text-muted" data-job-thread-sees>
              {starter.name} sees what you send here
            </p>
          )}
          </div>
        </div>
        {chat && root !== null && (
          <PhoneThread
            key={root}
            root={root}
            parts={parts}
            tail={chat.chat.live === root ? tail : null}
            foot={
              <>
                <DockedPrompt prompts={prompts.filter((p) => chat.ownPlaces.get(p.requestId) === root)} client={client} sessionTitle={session?.title} onGone={onRefresh} hints={wide} typing={typing && !fine} agent={chat.companion.name} computer={computerName} plain={simpleChat?.places} />
                {upNext(queue.filter((item) => inThread(item, root)))}
              </>
            }
            box={threadBox}
            onRefresh={onRefresh}
            computer={computerName}
          />
        )}
        </div>
        <CanvasOverlays canvases={canvases} client={client} sessionId={sessionId} computer={computerName ?? 'your computer'} chat={ownCompanion?.name ?? 'the session'} onOpenSession={onOpenSession} />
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
    </LatestReplyContext.Provider>
    </PhoneDetailedContext.Provider>
    </MidTurnRepliesContext.Provider>
    </PhoneCanvasesContext.Provider>
    </CardPartsContext.Provider>
    </PhoneVisualContext.Provider>
    </SessionFiles>
  );
}

/**
 * The conversation, kept scrolled to the end while you are at the end. Scrolled up to read, a button takes you back
 * down, and says when something new arrived below.
 */
function Transcript({
  messages,
  items,
  parts,
  detailed,
  onRead,
  shows,
  streaming,
  working,
  slow,
  tail,
  hasMore,
  onOlder,
  header,
  strip = null,
  toTop = false,
  toEndOn = 0,
  folded,
  onUnfold,
  onNewSession,
  asks,
  startJump = null,
  cardJump = null,
  knowsCard = false,
  left,
  simple = null,
}: {
  items: readonly TranscriptItem[];
  /** What each row reads from the session. */
  parts: RowParts;
  /** A companion's chat in Detailed: its messages with their threads instead of the rows below. */
  detailed: PhoneDetailed | null;
  /** The end of the conversation was on screen for a moment. */
  onRead: (() => void) | null;
  /** It is on screen: not another tab, nor a thread over it. */
  shows: boolean;
  /** Simple chat: bubbles and plain lines instead of the rows below. */
  simple?: PhoneSimpleChat | null;
  /** The message (its uuid) to go to once it is loaded: a job's "Started by" line opened this chat (board 16). */
  startJump?: string | null;
  /** A notification was about this card: go to its message. `knowsCard`: it is one of this chat's. */
  cardJump?: CardJump | null;
  knowsCard?: boolean;
  /** Whose place this is (`usePlaceLeft`). */
  left: LeftPlace;
  messages: RemoteMessage[];
  streaming: Streaming;
  working: boolean;
  /** The agent's service is slow to answer. */
  slow: boolean;
  /** What it writes or does now, at the end. */
  tail: ReactNode;
  hasMore: boolean;
  onOlder: () => void;
  /** The catch-up, over the conversation. */
  header: ReactNode;
  /** The catch-up's one line, fixed over the conversation (Show catch-up first off). */
  strip?: ReactNode;
  /** Back to the top when it turns true: the strip opened the card there. */
  toTop?: boolean;
  /** To the end when it changes: you sent a reply, maybe from further up. */
  toEndOn?: number;
  /** The conversation folds under the catch-up until you ask for it. */
  folded: boolean;
  onUnfold: () => void;
  /** New session with what you selected quoted. */
  onNewSession?: (text: string) => void;
  /** Your `@Nova …` questions from this session, put in where you asked them. */
  asks: readonly RemoteCompanionAsk[];
}) {
  const { results, blocked } = parts;
  const rows = useMemo(() => (detailed ? [] : withCompanionAsks(items, asks, new Map(messages.map((m) => [m.uuid, m.timestamp])))), [detailed === null, items, asks, messages]);
  const reading = useReading(parts);
  // A jump goes to a message and flashes it, over earlier pages when it isn't loaded; in Detailed it may be in a thread.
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
    if (detailed) detailed.jump(key);
    else jump(key);
  }, [startJump, items]);
  // The ages on the job lines.
  const now = useNow();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  /** Where the conversation was left: its `scrollTop` after its last scroll, or when it was last kept at the end. */
  const leftAt = useRef(0);
  const [away, setAway] = useState(false);
  const [missed, setMissed] = useState(false);
  const last = messages.at(-1)?.uuid;
  /**
   * Keeps the end in view while you follow it, not when you just scrolled up (`scrolledUp`). Also when a visual or an image
   * grows (`VisualResizedContext`), before the observer below reads where you are. A swipe on a
   * message holds it off, and calls it once it ends.
   */
  const place = usePlaceLeft({ scroller, atEnd, last: messages.at(-1)?.uuid ?? null, jumps: startJump !== null || cardJump !== null, ...left });
  /** The message a notification opened, kept at the top while the rest of it comes in, until you scroll or for a while. */
  const held = useRef<{ key: string; until: number } | null>(null);
  const keepEnd = useCallback(() => {
    if (held.current) {
      const row = Date.now() < held.current.until ? scroller.current?.querySelector(`[data-remote-item="${CSS.escape(held.current.key)}"]`) : null;
      if (row) {
        atEnd.current = false;
        row.scrollIntoView({ block: 'start' });
        return void (leftAt.current = scroller.current!.scrollTop);
      }
      held.current = null;
    }
    if (place.restore()) return void (leftAt.current = scroller.current?.scrollTop ?? 0);
    const el = scroller.current;
    if (!el || !atEnd.current || scrolledUp(el, leftAt.current) || swipesIn(el)) return;
    el.scrollTop = el.scrollHeight;
    leftAt.current = el.scrollTop;
  }, []);
  useLayoutEffect(keepEnd);
  // A notification's message: at its start, as the messages before it may still have to load, and its own text too.
  const cardAsked = useRef<string | null>(null);
  useEffect(() => {
    if (!cardJump || !knowsCard || !shows) return;
    if (folded) return onUnfold();
    if (scroller.current?.querySelector(`[data-remote-item="${CSS.escape(cardJump.key)}"]`)) {
      held.current = { key: cardJump.key, until: Date.now() + CARD_HELD_MS };
      cardJumpDone(cardJump.id);
      keepEnd();
      setFlash(null);
      requestAnimationFrame(() => setFlash(cardJump.key));
    } else if (items.length && !hasMore) cardJumpDone(cardJump.id);
    else if (items.length && cardAsked.current !== items[0]!.key) {
      cardAsked.current = items[0]!.key;
      onOlder();
    }
  });
  const letGo = () => {
    held.current = null;
  };
  // Left in earlier messages: those first.
  useEffect(() => {
    if (hasMore && !folded && place.missing()) onOlder();
  }, [items, hasMore, folded]);
  useEffect(() => {
    if (!atEnd.current && last) setMissed(true);
  }, [last]);
  /** Where you are, from the geometry: at the end (or past it), or reading further up. */
  const settle = (follow: boolean) => {
    const el = scroller.current;
    // Behind another tab: it has no size, and stays where it was.
    if (!el || !el.clientHeight) return;
    if (follow || isAtEnd(el)) {
      // Also past the end: iOS keeps the old offset when the content shrinks, and shows blank space under it.
      el.scrollTop = el.scrollHeight;
      leftAt.current = el.scrollTop;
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
      if (swipesIn(el)) return;
      // A notification's message stays at its start, also when that is near the end.
      if (held.current) keepEnd();
      else settle(resized && atEnd.current);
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
  useLayoutEffect(() => {
    if (!toEndOn) return;
    letGo();
    settle(true);
  }, [toEndOn]);
  // Its end on screen for a moment: read.
  useShowFlash(scroller, folded ? null : (detailed?.flash ?? null), shows);
  // Behind the thread it opened, the message is in view already, so going back lands on it.
  const landed = detailed?.landed ?? null;
  useEffect(() => {
    if (landed === null) return;
    if (folded) return onUnfold();
    const frame = requestAnimationFrame(() => {
      const el = scroller.current;
      const row = el?.querySelector<HTMLElement>(`[data-remote-item="${CSS.escape(landed)}"]`);
      if (!el || !row) return;
      atEnd.current = false;
      // One longer than the view shows its end, where its thread's line is.
      row.scrollIntoView({ block: row.offsetHeight > el.clientHeight ? 'end' : 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [landed, folded]);
  const wantsFlash = folded && shows && detailed?.flash != null;
  useEffect(() => {
    if (wantsFlash) onUnfold();
  }, [wantsFlash]);
  const read = useRef(onRead);
  read.current = onRead;
  useEffect(() => {
    if (away || !shows || folded) return;
    const timer = setTimeout(() => read.current?.(), 800);
    return () => clearTimeout(timer);
  }, [away, shows, folded, rows]);
  /** In Simple chat a part of a message you quote is a reply to it with those words; elsewhere they go in the box. */
  const quoteSelection = (text: string, source: Element) => {
    const key = source.closest<HTMLElement>('[data-remote-item]')?.dataset.remoteItem;
    const side = source.closest<HTMLElement>('[data-simple-bubble]')?.dataset.simpleBubble;
    const part = simple?.reply && key && side ? replyToPart({ key, side: side === 'you' ? 'you' : 'companion' }, text) : null;
    if (part) simple!.reply!(part);
    else parts.onQuote(text);
  };
  const toEnd = () => {
    const el = scroller.current;
    letGo();
    if (!el) return;
    // Nothing left to scroll to: no scroll event will come to say you're at the end.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) settle(true);
    else el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };
  return (
    <VisualResizedContext.Provider value={keepEnd}>
      {strip}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={(event) => {
            const el = event.currentTarget;
            atEnd.current = isAtEnd(el);
            leftAt.current = el.scrollTop;
            setAway(!atEnd.current);
            if (atEnd.current) setMissed(false);
          }}
          onTouchStart={letGo}
          onWheel={letGo}
          onKeyDown={letGo}
          onPointerDown={letGo}
          className="h-full overflow-x-hidden overflow-y-auto overscroll-contain py-3"
        >
          {/* A message you swipe goes past the edge here, and doesn't make the list scroll sideways. */}
          <div className="overflow-x-clip px-4 sm:px-6">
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
                    <SimpleConversation chat={simple} items={items} results={results} blocked={blocked} streaming={streaming} working={working} slow={slow} flash={flash} onJump={jump} hasMore={hasMore} now={now} />
                  ) : (
                    <div className="flex flex-col gap-4">
                      {detailed ? <MessageRows parts={parts} onRead={reading.read} /> : rows.map((row) => (row.kind === 'ask' ? <AskRow key={row.key} ask={row.ask} companions={parts.companions} onOpenSession={parts.onOpenSession} /> : <TranscriptRow key={row.key} item={row.item} parts={parts} flash={flash === row.key} onRead={reading.read} />))}
                      {tail}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
        <SelectionQuote root={scroller} onQuote={quoteSelection} onNewSession={onNewSession} />
        {reading.sheet}
        {away && (
          <Button size="md" onClick={toEnd} data-remote-jump className={`absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md ${missed ? 'border-accent-ink!' : ''}`}>
            <ArrowDown className="size-4" aria-hidden />
            {missed ? 'New messages' : 'Jump to latest'}
          </Button>
        )}
        {detailed && !folded && <PhoneNews scroller={scroller} />}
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
            <li key={item.id}>
              <div className="flex items-center gap-2 py-0.5">
              <span className="min-w-0 flex-1 truncate text-ui">{replyWords(item.text)}</span>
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
              </div>
              <MidTurnReplyNote messageUuid={item.id} className="pb-1 pl-2" />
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
          Read-only here. Continue it in {provider} CLI on your computer: <code className="wrap-anywhere text-text select-all">{command}</code>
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
  queues = false,
  answering,
  reply,
  idle,
  who = 'Claude',
  focus = 0,
  replying,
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
  /** That other session works now, so Queue, Steer and Send now differ there too. */
  queues?: boolean;
  answering: boolean;
  /** Claude Code's guess at your next message after its turn ("go"): a chip over the empty box sends it, and with a keyboard Tab puts it in the box. */
  reply?: string | null;
  /** What the box says while Claude waits for you: a run's parent and a step the run waits on say what writing does. */
  idle?: string | undefined;
  /** Who the box speaks to when nothing else says: Claude, or a companion in its own chat. */
  who?: string;
  /** Changing it focuses the box (a reply started). */
  focus?: number;
  /** Simple chat: the message this one answers, shown over the text. */
  replying?: { to: ReplyTarget; companion: BoxCompanion | null; cancel: () => void };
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
  /**
   * On a touch screen, a tap on Send, Stop or a suggested reply leaves the focus in the box, as New session's buttons do.
   * Otherwise the box loses it as the finger's mousedown comes, the view lets go of what the keyboard left it
   * (`lib/viewport.ts`) and moves, and iOS gives the rest of the tap to what is under the finger now: nothing is sent.
   */
  const keepFocus = (event: ReactMouseEvent) => {
    if (!fine && document.activeElement === box.current) event.preventDefault();
  };
  useEffect(() => {
    if (!fill) return;
    const next = fill.quote ? withQuote(box.current?.value ?? '', fill.text) : fill.append ? withText(box.current?.value ?? '', fill.text) : fill.text;
    setText(next);
    if (fill.quiet) return;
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
  const modes = (working || queues) && !answering;
  const send = async (mode: SendMode = 'queue') => {
    const message = text.trim();
    if ((!message && !attached) || busy || reading || disabled) return;
    setBusy(true);
    try {
      await onSend(message, attachments.images, attachments.files, mode);
      // Also when you went to another view while it was sending. The box is open meanwhile: what you added since stays.
      saveDraft(draft, textAfterSend(loadDraft(draft), text));
      setText((now) => textAfterSend(now, text));
      attachments.items.forEach((item) => attachments.remove(item.id));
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
          onMouseDown={keepFocus}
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
        // Esc takes the message you reply to off the box.
        if (replying && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          replying.cancel();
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
        <AttachmentTray state={attachments} className="pb-2" />
        <div className={`flex flex-col rounded-[24px] border bg-card px-2.5 pt-1 pb-1.5 transition-[border-color,box-shadow] focus-within:border-accent-ink focus-within:ring-4 focus-within:ring-accent/20 ${dragging ? 'border-accent-ink ring-4 ring-accent/20' : 'border-edge'}`}>
          {replying && <PhoneReplyStrip to={replying.to} companion={replying.companion} onCancel={replying.cancel} className="pt-1.5" />}
          {field('max-h-48 min-h-11 w-full resize-none bg-transparent px-1.5 py-2.5 text-body text-text outline-none [field-sizing:content] placeholder:text-faint')}
          <div className="flex min-w-0 items-center gap-1.5">
            <AttachButton state={attachments} look="plus" disabled={disabled || answering} title={answering ? 'Answer the prompt first' : undefined} />
            <div className="flex min-w-0 flex-1">{modelMode}</div>
            {working && (
              <button type="button" onClick={onStop} onMouseDown={keepFocus} disabled={disabled} aria-label="Stop" title="Stop Claude" className="flex size-9 shrink-0 items-center justify-center rounded-full border border-error/60 text-error enabled:active:bg-error/15 disabled:opacity-50" data-remote-stop>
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
              onMouseDown={keepFocus}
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
      <AttachmentTray state={attachments} className="mx-auto w-full max-w-3xl pb-2" />
      {replying && <PhoneReplyStrip to={replying.to} companion={replying.companion} onCancel={replying.cancel} className="mx-auto w-full max-w-3xl pb-2" />}
      <div className={`mx-auto flex w-full max-w-3xl items-end gap-2 rounded-xl border bg-card p-1.5 pl-1.5 transition-[border-color,box-shadow] focus-within:border-accent-ink focus-within:ring-4 focus-within:ring-accent/20 ${dragging ? 'border-accent-ink ring-4 ring-accent/20' : 'border-edge'}`}>
        <AttachButton state={attachments} disabled={disabled || answering} title={answering ? 'Answer the prompt first' : undefined} />
        {field('max-h-48 min-h-9 flex-1 resize-none bg-transparent py-2 text-body text-text outline-none [field-sizing:content] placeholder:text-faint pointer-fine:min-h-7 pointer-fine:py-1')}
        {working && (
          <Button variant="danger" size="md" onClick={onStop} onMouseDown={keepFocus} disabled={disabled} aria-label="Stop" title="Stop Claude" className="px-3!" data-remote-stop>
            <Square className="size-3 fill-current" aria-hidden />
            <span className="hidden sm:inline">Stop</span>
          </Button>
        )}
        <div className="flex shrink-0">
          <Button type="submit" variant="primary" size="md" onMouseDown={keepFocus} disabled={cantSend} aria-label={sendLabel} className={`px-3! ${modes ? 'rounded-r-none' : ''}`}>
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
