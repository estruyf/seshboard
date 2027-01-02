import { useCallback, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { blockedNotices } from '@seshboard/protocol/bridge';
import type { CompanionRelay, ToolItems } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useSecondClock } from '../../lib/secondClock.ts';
import { useSteadyValue } from '../../lib/useSteadyValue.ts';
import { holdRead } from '../../state/heldRead.ts';
import { useComputers } from '../../state/computersStore.ts';
import { callComputer } from '../computers/callComputer.ts';
import { useSessionElsewhere } from '../computers/useSessionElsewhere.ts';
import { openPageThere } from '../computers/localPageThere.ts';
import { linkTarget } from '../computers/linkTarget.ts';
import { modKey } from '../../lib/shortcuts.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { openWebLink } from '../../state/browserActions.ts';
import { useDetailed } from '../detailed/DetailedChatContext.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { COMPANION_SCROLL } from '../transcript/chatColumn.ts';
import { VisualHostContext, type VisualHost } from '../transcript/visualHost.ts';
import { remoteTranscript } from '../computers/computerSessions.ts';
import { useRemoteTranscript } from '../computers/useRemoteTranscript.ts';
import { remoteReadRefusal, remoteSessionOf, threadSource } from './jobThreadSource.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import type { RowStatus } from '../../state/sidebarRows.ts';
import { PROVIDER_ICONS } from '../providers/ProviderMark.tsx';
import { agentNameOf } from '../sidebar/rowLabel.ts';
import { formatDuration } from '../transcript/ActivityGroup.tsx';
import { buildDisplayItems, groupActivity, withBlockedCards, type RenderItem } from '../transcript/displayItems.ts';
import { FileLinksProvider, RemoteFileLinksProvider } from '../transcript/FileLink.tsx';
import { TranscriptItem } from '../transcript/TranscriptItem.tsx';
import { useMarkRead } from '../transcript/useMarkRead.ts';
import { useTranscript } from '../transcript/useTranscript.ts';
import { Button } from '../ui/Button.tsx';
import { compactThread, finalMessageKey, fromThread, liveRow, THREAD_TURNS, threadReadSummary } from './jobThread.ts';
import { Copy, CornerUpLeft, Plus, TextQuote } from 'lucide-react';
import { SelectionToolbar, useNewSessionKey, useSelectionChip, type ToolbarAction } from '../memory/SelectionToolbar.tsx';
import { startFromSelection } from '../../state/startUnderStore.ts';
import { newSessionOnFromSelection } from '../computers/remoteActions.ts';

/*
 * A job's thread shows its session (#424, board 16): the session's own transcript, live, with the transcript's own
 * items in a compact form. The last turn or two, "Show earlier" above them, the steps folded into one line each, a "now"
 * row while it works, and the end followed while you are at the bottom. No tools rail, diffs or terminal: ⤢ Open full
 * has them.
 *
 * A job on a paired computer (`remote:<computer>:<session>`) is read there, over the paired channel, as its page reads
 * it (`useRemoteTranscript`), into the same compact form. While that computer is away, or doesn't let this one read the
 * session (its Settings › Remote), the thread says so in place of the conversation.
 */

/** Within this many px of the bottom counts as at the end: the thread follows, and reading it can count. */
const AT_END_PX = 24;

export function JobSessionThread({ job, status, relays, onReply, onPrompt, watch = true }: { job: string; status: RowStatus | undefined; relays: readonly CompanionRelay[]; watch?: boolean; /** Reply on its final message: quotes it into the thread's box, to the session. */ onReply?(text: string): void; /** A visual's `sendPrompt`: the text in the thread's box, to the session. */ onPrompt(text: string): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const computers = useComputers((s) => s.status?.computers);
  const lists = useComputers((s) => s.lists);
  const source = useMemo(() => threadSource(job, computers), [job, computers]);
  const local = useTranscript(source.kind === 'local' ? job : null);
  const remoteRef = useMemo(() => (source.kind === 'remote' ? { computerId: source.computerId, sessionId: source.sessionId } : null), [source]);
  // In Done there, its list doesn't have it: its computer says so, and still lets its conversation be read.
  const listed = remoteSessionOf(source, lists);
  const elsewhere = useSessionElsewhere(remoteRef);
  const remoteSession = listed ?? (elsewhere?.kind === 'done' ? elsewhere.session : null);
  const remote = useRemoteTranscript(client, remoteRef, remoteSession?.updatedAt ?? null, watch);
  const localSummary = useSessions((s) => (source.kind === 'local' ? (s.sessions.get(job) ?? null) : null));
  // A remote session's own unread and last change, from its computer's list: what the read rule needs.
  const summary = source.kind === 'local' ? localSummary : listed ? { unread: listed.unread, updatedAt: listed.updatedAt } : null;
  // Paths in a remote conversation are that computer's: it says which open, and they open in the preview.
  const cwd = localSummary?.cwd ?? localSummary?.projectRoot ?? null;
  const messages = useMemo(() => (source.kind === 'local' ? local.messages : remoteTranscript(remote.messages)), [source.kind, local.messages, remote.messages]);
  const loadStatus = source.kind === 'local' ? local.status : remote.status === 'ready' ? 'ready' : remote.status === 'error' ? 'error' : 'loading';
  // In place of the conversation: its computer away or refusing it, as a line that says why and where to change it.
  const blocked = source.kind === 'blocked' ? source.line : source.kind === 'remote' && remote.error ? remoteReadRefusal(source.computerName, remote.error, elsewhere) : null;
  const display = useMemo(() => buildDisplayItems(messages), [messages]);
  const grouped = useMemo<RenderItem[]>(() => withBlockedCards(groupActivity(display), blockedNotices(messages)), [display, messages]);
  const [turns, setTurns] = useState(THREAD_TURNS);
  const shown = useMemo(() => compactThread(grouped, turns), [grouped, turns]);
  // What it does now, in the same words as its card (`liveLine`): the call its host says it is in.
  const localStep = useHosts((s) => s.hosts.get(job)?.step);
  const step = source.kind === 'local' ? localStep : remoteSession?.step;
  const live = liveRow({ status, items: display, step });
  // Its words, once they hold: a step of a few ms never flickers through the row.
  const liveText = useSteadyValue(live?.text ?? null);
  const now = useSecondClock(live !== null);

  // Follow the end while you are at the bottom, as the transcript does.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [atEnd, setAtEnd] = useState(true);
  const following = useRef(true);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const end = el.scrollHeight - el.scrollTop - el.clientHeight <= AT_END_PX;
    following.current = end;
    setAtEnd(end);
  }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [shown.items, liveText]);

  // Its visuals: `sendPrompt` goes to the thread's box, and one on a paired computer has its code and its links from there.
  const remoteName = source.kind === 'remote' ? source.computerName : null;
  const prompt = useStableCallback(onPrompt);
  // A localhost page is on the computer the session runs on: its server opens here first.
  const openThere = useStableCallback((url: string, show: (here: string) => void) => {
    const computer = remoteRef && computers?.find((c) => c.id === remoteRef.computerId);
    return !!computer && openPageThere({ client, computer, sessionId: remoteRef.sessionId }, url, show);
  });
  // Its links too, as a remote session's own: ⌘, Shift, Alt, a middle click or the browser off go to the system
  // browser. Any other link is the thread's to open (`ThreadPane`).
  const browserOn = usePreferences((s) => s.prefs.browserEnabled);
  // They open beside the chat this thread is in, not in the job's own browser, which isn't on screen.
  const { chat } = useDetailed();
  const openLink = (event: ReactMouseEvent<HTMLElement>) => {
    const target = linkTarget(event, modKey(event), browserOn);
    const href = target && (event.target as HTMLElement).closest('a[href]')?.getAttribute('href');
    if (href && openThere(href, (here) => (target === 'outside' ? void window.open(here, '_blank') : openWebLink(here, chat)))) event.preventDefault();
  };
  const visualHost = useMemo<VisualHost>(
    () => ({
      computer: remoteName,
      connected: remoteRef !== null && client !== null,
      load: (toolUseId) => (client && remoteRef ? callComputer(client, remoteRef.computerId, 'session.visual', { sessionId: remoteRef.sessionId, toolUseId }) : Promise.reject(new Error('It is not connected'))),
      prompt,
      link: (url) => {
        if (!openThere(url, (here) => openWebLink(here, chat))) openWebLink(url, chat);
      },
      resized: () => {
        const el = scrollRef.current;
        if (el && following.current) el.scrollTop = el.scrollHeight;
      },
    }),
    [client, remoteRef, remoteName, chat, prompt, openThere],
  );

  // Reading it in the thread counts as reading the session, through the session view's own rule (Settings › Projects and sessions):
  // only once the session's last turn shows (it always does) and you are at its end. Held in To review until you leave.
  const loaded = loadStatus === 'ready';
  // A remote one is read on its computer, as its page does (`session.markRead`); the overview's hold works the same.
  useMarkRead(
    client,
    job,
    threadReadSummary({ loaded, atEnd, summary }),
    () => {
      holdRead(job);
      // Read here at once, as Done and Review later do, so the job's state follows before the engine's summary comes.
      if (source.kind === 'local') useSessions.getState().patchSummary(job, { unread: false, viewedAt: Date.now() });
    },
    source.kind === 'local' || !client ? undefined : () => void callComputer(client, source.computerId, 'session.markRead', { sessionId: source.sessionId }).catch(() => {}),
  );
  // "Show earlier" past what came from the other computer reads its page before.
  const earlierThere = source.kind === 'remote' && shown.earlier === 0 && remote.hasMore;

  // Its final message, while its turn is over: Reply quotes it into the box, to the session.
  const finalKey = live ? null : finalMessageKey(shown.items);
  const agentOf = source.kind === 'local' ? localSummary : remoteSession;
  const agent = agentNameOf(agentOf);
  const AgentIcon = PROVIDER_ICONS[agentOf?.provider ?? 'claude'];

  // Text selected in the thread: Quote (into the thread's box, to the session), Copy, and New session from the job's
  // session (its project, here or on its computer), as in a conversation.
  const { chip, toolbarRef, hide } = useSelectionChip(scrollRef);
  const newSession =
    source.kind === 'local'
      ? (text: string) => startFromSelection(text, { kind: 'session', sessionId: job })
      : source.kind === 'remote' && remoteSession
        ? (text: string) => newSessionOnFromSelection(text, { computerId: source.computerId, projectId: remoteSession.projectId, title: remoteSession.title })
        : undefined;
  useNewSessionKey(scrollRef, newSession && ((text) => (hide(), newSession(text))));
  const selectionActions: ToolbarAction[] = chip
    ? [
        ...(onReply ? [{ label: 'Quote', icon: <TextQuote size={13} aria-hidden />, tooltip: 'Quote it in the box, to the session', onSelect: () => (hide(), onReply(chip.text)), data: { 'data-quote-selection': true } }] : []),
        { label: 'Copy', icon: <Copy size={13} aria-hidden />, tooltip: 'Copy', copy: true, data: { 'data-copy-selection': true } },
        ...(newSession ? [{ label: 'New session', icon: <Plus size={13} aria-hidden />, tooltip: 'Open New session with this text', shortcut: 'session.new-from-selection' as const, onSelect: () => (hide(), newSession(chip.text)), data: { 'data-start-session-selection': true } }] : []),
      ]
    : [];
  return (
    <VisualHostContext.Provider value={visualHost}>
    <ThreadFileLinks sessionId={job} cwd={cwd} items={display} remote={remoteRef}>
      {chip && <SelectionToolbar key={`${chip.first.left},${chip.first.top},${chip.text.length}`} anchor={chip} toolbarRef={toolbarRef} container={scrollRef} onClose={hide} hook="data-job-thread-selection" actions={selectionActions} />}
      {/* It scrolls at the edges of the thread's column, so its messages keep the column's own edges. */}
      <div ref={scrollRef} onClick={openLink} onAuxClick={openLink} onScroll={() => (onScroll(), hide())} className={`-mx-[var(--chat-inset)] min-h-0 flex-1 overflow-y-auto pr-[calc(var(--chat-inset)-var(--thread-gutter,0px))] pb-2 pl-[var(--chat-inset)] ${COMPANION_SCROLL}`} data-companion-thread-body data-job-thread-session={job} data-job-thread-source={source.kind} data-job-thread-at-end={atEnd || undefined} data-job-thread-read={summary?.unread === false || undefined}>
        <p className="pt-2 text-meta text-muted" data-job-thread-label>
          The session's own conversation · live
        </p>
        {blocked && (
          <p className="pt-3 text-ui text-muted" role="status" data-job-thread-blocked={source.kind === 'blocked' ? 'computer' : 'refused'}>
            {blocked}
          </p>
        )}
        {(shown.earlier > 0 || earlierThere) && (
          <div className="flex justify-center pt-2">
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                following.current = false;
                if (earlierThere) remote.loadEarlier();
                setTurns((n) => n + THREAD_TURNS);
              }}
              data-job-thread-earlier={shown.earlier || 'there'}
            >
              Show earlier
            </Button>
          </div>
        )}
        {(loadStatus === 'loading' || (source.kind === 'remote' && loadStatus === 'error')) && !blocked && !shown.items.length && <p className="pt-3 text-ui text-muted">Loading the session…</p>}
        {loadStatus === 'error' && source.kind !== 'remote' && !blocked && <p className="pt-3 text-ui text-error">Couldn't read this session.</p>}
        {shown.items.map((item, index) => {
          const prev = shown.items[index - 1];
          // The agent's head on the first of its messages after yours.
          const head = item.kind === 'text' && !item.subagent && (!prev || prev.kind === 'user' || prev.kind === 'command');
          const yours = fromThread(item, relays, job);
          return (
            <div key={item.key} className="pt-3" data-job-thread-item={item.key} data-job-thread-kind={item.kind}>
              {head && (
                <p className="mb-1 flex items-center gap-1.5 text-meta font-semibold text-text" data-job-thread-agent>
                  <AgentIcon size={14} aria-hidden />
                  {agent}
                </p>
              )}
              {yours && (
                <p className="mb-1 text-right text-meta text-muted" data-job-thread-from-thread>
                  You, from this thread
                </p>
              )}
              <TranscriptItem item={item} cwd={cwd} sessionId={job} />
              {onReply && item.kind === 'text' && item.key === finalKey && (
                <div className="mt-1 flex">
                  <Button variant="quiet" size="sm" icon={<CornerUpLeft size={13} aria-hidden />} onClick={() => onReply(item.text)} data-tooltip="Quote it in the box, to the session" data-job-thread-reply={item.key}>
                    Reply
                  </Button>
                </div>
              )}
            </div>
          );
        })}
        {live && (
          // What it does now, in the warning tint, and for how long.
          <div className="mt-3 flex min-w-0 items-center gap-2 rounded-lg bg-warn/10 px-2.5 py-1.5 text-ui" role="status" data-job-thread-now>
            <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-warn" />
            <span className="min-w-0 flex-1 truncate text-text">{liveText ?? live.text}</span>
            {live.since !== null && <span className="shrink-0 text-meta text-muted tabular-nums">{formatDuration(now - live.since)}</span>}
          </div>
        )}
      </div>
    </ThreadFileLinks>
    </VisualHostContext.Provider>
  );
}

/** Paths in the thread are looked up where its session runs: here, or on its paired computer. */
function ThreadFileLinks({ sessionId, cwd, items, remote, children }: { sessionId: string; cwd: string | null; items: ToolItems; remote: { computerId: string; sessionId: string } | null; children: ReactNode }) {
  return remote ? <RemoteFileLinksProvider {...remote}>{children}</RemoteFileLinksProvider> : <FileLinksProvider sessionId={sessionId} cwd={cwd} items={items}>{children}</FileLinksProvider>;
}
