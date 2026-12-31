import { CompanionQuestionView } from '../companions/CompanionQuestionCard.tsx';
import { Bot, ChevronRight, ClipboardList, Info, MessagesSquare } from 'lucide-react';
import { useThemes } from '../../state/themeStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { languageFromPath } from '../../lib/highlight.ts';
import type { HookableComponent } from '@seshboard/protocol/client';
import { useMods } from '../../state/modsStore.ts';
import { ModReplaced, useExpectedHooked } from '../mods/ModReplaced.tsx';
import { replaceableOf } from '../mods/modReplace.ts';
import { memo, useContext, useId, useMemo, useState, type ReactNode } from 'react';
import { CanvasFrom } from '../canvas/CanvasFrom.tsx';
import { isAbsolutePath, parseAgentMessage, parseCanvasMessage, parseSessionUpdate, peerName, VISUAL_TOOL } from '@seshboard/protocol/client';
import { CanvasChangeContext } from '../canvas/CanvasChangeCard.tsx';
import { canvasChangeOfItem } from '../canvas/canvasChanges.ts';
import { BlockedCard } from './BlockedCard.tsx';
import { promptParts } from './promptParts.ts';
import { SessionUpdateNote } from '../orchestrator/OrchestratorOverview.tsx';
import { AgentMessageNote } from './AgentMessageNote.tsx';
import { CompanionAskView } from '../companions/CompanionReplies.tsx';
import { RelayRow, ReplyQuoteOf } from '../companions/CompanionReplyParts.tsx';
import { CompanionCardView } from '../companions/CompanionCardView.tsx';
import { useCompanions } from '../../state/companionsStore.ts';
import { LinkedSessions } from './LinkedSessions.tsx';
import { GithubAttached } from './GithubAttached.tsx';
import { ActionResults, LinkedRuns } from '../pipelines/RunPromptRows.tsx';
import { fileLinkChipLabel } from './fileLinkAction.ts';
import { useFileLinkActions } from './useFileLinkActions.tsx';
import { DiffView } from './DiffView.tsx';
import { ActivityGroupView } from './ActivityGroup.tsx';
import { AnsweredQuestions } from './AnsweredQuestions.tsx';
import { answeredQuestions } from './questionAnswers.ts';
import { useFlatMessage, YOUR_BUBBLE } from './flatMessage.ts';
import { ClampedPrompt } from './ClampedPrompt.tsx';
import { CompactedLine } from './CompactedLine.tsx';
import { isOwnThinking, type DisplayItem, type RenderItem } from './displayItems.ts';
import { Markdown } from './Markdown.tsx';
import { MessageToolbar, messageUuid } from './messageActions.tsx';
import { MidTurnReplyNote } from './MidTurnReplyNote.tsx';
import { MessageText, SkimContext, Speaker } from './MessageText.tsx';
import { sentLine } from './turnFormat.ts';
import type { LiveTurnInfo } from './TurnMeta.tsx';
import { useRemote } from '../../state/remoteStore.ts';
import { StartedSessionLine } from './StartedSessionLine.tsx';
import { LiveToolOutput } from './LiveToolOutput.tsx';
import { ToolDetails, ToolImages, type ToolItem } from './ToolDetails.tsx';
import { messageImageSlots } from './imageLayout.ts';
import { TranscriptImage } from './TranscriptImage.tsx';
import { RemoteVisual } from './RemoteVisual.tsx';
import { VisualBlock } from './VisualBlock.tsx';
import { useVisualHost } from './visualHost.ts';
import { McpAppBlock } from './McpAppBlock.tsx';
import { visualOf } from './visuals.ts';
import { parseTodos, TodoList } from './TodoList.tsx';
import { editHunks, thinkingHeading, thinkingShown, toolSummary } from './toolSummary.ts';
import { memoryWriteOf } from './memoryWrites.ts';
import { SavedMemoryLine } from '../memory/SavedMemoryLine.tsx';
import { useKnownMemoryFolders } from '../memory/useMemoryFolders.ts';
import { useSessions } from '../../state/sessionsStore.ts';

/**
 * A quiet timeline row (26px) that shows or hides the details under it: a status mark, then the
 * label and detail, then a chevron. `after` sits next to the toggle rather than inside it, because
 * a button can't hold another control (screen readers and keyboards lose it).
 */
function Disclosure({ open, onToggle, controls, mark, after, children }: { open: boolean; onToggle: () => void; controls: string; mark: ReactNode; after?: ReactNode; children: ReactNode }) {
  return (
    <div className="group/row flex h-6.5 w-full min-w-0 items-center gap-2">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={open ? controls : undefined} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left">
        <span className="flex w-4 shrink-0 justify-center">{mark}</span>
        {children}
        <ChevronRight size={13} className={`shrink-0 text-faint opacity-0 transition group-hover/row:opacity-100 ${open ? 'rotate-90 opacity-100' : ''}`} aria-hidden />
      </button>
      {after}
    </div>
  );
}

/** Details under a timeline row: lined up with the label, no card around them. */
const below = 'ml-6 mt-1 pb-1';

/** The small status mark at the start of a timeline row. */
function Dot({ state }: { state: 'ok' | 'error' | 'pending' }) {
  const label = state === 'pending' ? 'No result yet' : state === 'error' ? 'Failed' : 'Succeeded';
  return <span className={`size-1.5 shrink-0 rounded-full ${state === 'ok' ? 'bg-ok' : state === 'error' ? 'bg-error' : 'bg-faint'}`} data-tooltip={label} role="img" aria-label={label} />;
}

function Spinner() {
  return <span className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-accent-ink/25 border-t-accent-ink" data-tooltip="Running" role="img" aria-label="Running" />;
}

const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** The file a tool touched (absolute path) and, for Read, the line it started at. */
function fileTarget(item: ToolItem): { path: string; line?: number } | null {
  if (!FILE_TOOLS.has(item.name)) return null;
  const input = item.input as { file_path?: unknown; notebook_path?: unknown; offset?: unknown };
  const path = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : null;
  if (!path || !isAbsolutePath(path)) return null;
  return typeof input.offset === 'number' && input.offset > 0 ? { path, line: input.offset } : { path };
}

/**
 * The chip beside a tool run that touched a file: a click does what Settings › Conversation says for a file link (show it
 * in the file manager, or open it in the editor), Shift-click does the other, and the context menu lists both. It is the
 * same action as a file link in a reply (`useFileLinkActions`), so a file that is gone shows its error here too.
 */
function FileToolChip({ path, line }: { path: string; line?: number }) {
  const { action, tooltip, error, handlers, extras } = useFileLinkActions(path, line);
  const label = fileLinkChipLabel(action);
  return (
    <>
      <button
        type="button"
        {...handlers}
        data-tooltip={error ?? tooltip}
        aria-label={error ?? tooltip}
        data-file-chip={path}
        data-file-link-action={action}
        className={`shrink-0 rounded px-1 text-meta group-hover/row:opacity-100 hover:bg-border/60 focus-visible:opacity-100 ${error ? 'text-error opacity-100' : 'text-muted opacity-0 hover:text-accent-ink'}`}
      >
        {label}
      </button>
      {extras}
    </>
  );
}

const resultState = (item: ToolItem) => (item.result === null ? 'pending' : item.result.isError ? 'error' : 'ok');

function ToolCard({ item, cwd, sessionId }: { item: ToolItem; cwd: string | null; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const target = fileTarget(item);
  // The diff's lines in the theme's code colours, highlighted again when they change.
  const syntaxKey = useThemes((s) => s.syntaxKey);
  const hunks = editHunks(item);
  const isAgent = item.name === 'Task' || item.name === 'Agent';
  const { label, detail } = toolSummary(item.name, item.input, cwd);
  const failed = item.result?.isError ?? false;
  const detailsId = useId();

  return (
    <div data-tool={item.name}>
      <Disclosure
        open={open}
        onToggle={() => setOpen((o) => !o)}
        controls={detailsId}
        // A running agent spins; everything else shows how it went.
        mark={isAgent && item.result === null ? <Spinner /> : <Dot state={resultState(item)} />}
        after={target && <FileToolChip path={target.path} line={target.line} />}
      >
        {isAgent && <Bot size={13} className="shrink-0 text-muted" aria-hidden />}
        <span className="shrink-0 text-ui font-medium">{label}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-meta text-muted">{detail}</span>
      </Disclosure>
      {/* A session it started: a link that opens it. */}
      <StartedSessionLine item={item} />

      {/* File changes show their diff without expanding, like the CLI. */}
      {hunks && !failed && (
        <div className="ml-6">
          <DiffView hunks={hunks} truncated={item.inputTruncated} language={target ? languageFromPath(target.path) : undefined} syntaxKey={syntaxKey} />
        </div>
      )}

      {/* Images a tool returned (e.g. reading a screenshot) are shown right away. */}
      <div className="ml-6">
        <ToolImages item={item} sessionId={sessionId} />
      </div>

      {open && (
        <div id={detailsId} className={below}>
          <ToolDetails item={item} cwd={cwd} sessionId={sessionId} />
        </div>
      )}
      {/* While it runs, the last lines it printed. */}
      {!open && item.result === null && (
        <div className="mt-0.5 ml-6">
          <LiveToolOutput sessionId={sessionId} toolUseId={item.id} lines={4} />
        </div>
      )}
      {!open && failed && item.result && (
        <p className="mt-0.5 ml-6 line-clamp-2 font-mono text-meta text-error select-text">
          <span className="sr-only">Failed: </span>
          {item.result.text}
        </p>
      )}
    </div>
  );
}

function PlanCard({ item }: { item: ToolItem }) {
  const plan = (item.input as { plan?: unknown }).plan;
  const verdict = item.result === null ? null : item.result.isError ? 'Not approved' : 'Approved';
  return (
    <div className="rounded-xl border border-accent-ink/30 bg-card px-4 py-3 text-body" data-plan>
      <p className="mb-1 flex items-center gap-2 text-ui font-medium text-muted">
        <ClipboardList size={14} className="text-accent-ink" aria-hidden /> Plan
        {verdict && <span className={`rounded px-1.5 text-meta ${verdict === 'Approved' ? 'bg-ok/15 text-ok' : 'bg-border text-muted'}`}>{verdict}</span>}
      </p>
      <Markdown text={typeof plan === 'string' ? plan : ''} />
    </div>
  );
}

/** A background agent's final report (Every step mode; summarised, it's a step in the group). */
function AgentReport({ title, text, failed }: { title: string; text: string; failed: boolean }) {
  const [open, setOpen] = useState(false);
  const reportId = useId();
  return (
    <div data-agent-report>
      <Disclosure open={open} onToggle={() => setOpen((o) => !o)} controls={reportId} mark={<Dot state={failed ? 'error' : 'ok'} />}>
        <Bot size={13} className="shrink-0 text-muted" aria-hidden />
        <span className={`min-w-0 flex-1 truncate text-ui ${failed ? 'text-error' : 'text-muted'}`}>
          {title}
          {failed && <span className="sr-only"> (did not complete)</span>}
        </span>
      </Disclosure>
      {open && (
        <div id={reportId} className={`${below} text-body`}>
          <Markdown text={text} />
        </div>
      )}
    </div>
  );
}

/** Claude's task list as a timeline row ("Tasks · 2 of 4 done") with the list under it. */
function TodoRow({ item, className }: { item: ToolItem; className: string }) {
  const todos = parseTodos(item.input);
  const done = todos.filter((t) => t.status === 'completed').length;
  const working = todos.some((t) => t.status === 'in_progress');
  return (
    <div className={className} data-tool="TodoWrite">
      <div className="flex h-6.5 min-w-0 items-center gap-2">
        <span className="flex w-4 shrink-0 justify-center" aria-hidden>
          <span className={`size-1.5 rounded-full ${done === todos.length && todos.length > 0 ? 'bg-ok' : working ? 'bg-accent-ink' : 'bg-faint'}`} />
        </span>
        <span className="shrink-0 text-ui font-medium">Tasks</span>
        <span className="min-w-0 truncate font-mono text-meta text-muted">
          {done} of {todos.length} done
        </span>
      </div>
      <div className="ml-6 pb-1">
        <TodoList todos={todos} />
      </div>
    </div>
  );
}

/** Thinking lines shown before Show more, when Show thinking has it open. */
const THINKING_LINES = 8;

/** The thinking as it is: folded behind its heading, or (Show thinking) open as a faint italic block of its own. */
function Thinking({ item }: { item: Extract<DisplayItem, { kind: 'thinking' }> }) {
  const skim = useContext(SkimContext);
  const shown = usePreferences((s) => s.prefs.showThinking) && isOwnThinking(item) && !skim?.foldedThinking.has(item.key);
  if (shown) {
    return (
      <div data-thinking-block>
        <ClampedPrompt itemKey={item.key} lines={THINKING_LINES} className="text-ui whitespace-pre-wrap text-faint italic select-text [overflow-wrap:anywhere]">
          {thinkingShown(item.text)}
        </ClampedPrompt>
      </div>
    );
  }
  return <FoldedThinking text={item.text} />;
}

function FoldedThinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const thoughtsId = useId();
  // A thought with a heading of its own (Copilot's) shows it in place of the bare word.
  const titled = thinkingHeading(text);
  return (
    <div className="text-ui text-muted">
      <Disclosure open={open} onToggle={() => setOpen((o) => !o)} controls={thoughtsId} mark={<span className="size-1.5 rounded-full bg-faint/70" aria-hidden />}>
        <span className="italic">{titled?.heading ?? 'Thinking'}</span>
      </Disclosure>
      {open && (
        <p id={thoughtsId} className={`${below} whitespace-pre-wrap text-muted italic select-text`}>
          {titled?.rest || text}
        </p>
      )}
    </div>
  );
}

/** One rendered transcript item. Memoised by item, since finished items never change. */
/** A tool call, or, when it saved a memory, the Saved memory line. */
function ToolOrMemory({ item, cwd, sessionId }: { item: ToolItem; cwd: string | null; sessionId: string }) {
  const folders = useKnownMemoryFolders();
  const root = useSessions((s) => s.sessions.get(sessionId)?.projectRoot ?? null);
  const write = memoryWriteOf(item.name, item.input, folders);
  if (write && !(item.result?.isError ?? false)) return <SavedMemoryLine write={write} root={root} />;
  return <ToolCard item={item} cwd={cwd} sessionId={sessionId} />;
}

/**
 * A message another Claude Code session sent to this one. It starts a turn like your prompt, but you didn't write it:
 * it sits on the left, in a dashed box with the sender's name over it, so it stands out from your prompts and Claude's
 * replies. Only Copy, since it isn't yours to edit.
 */
function PeerMessageItem({ item, peer }: { item: Extract<DisplayItem, { kind: 'user' }>; peer: NonNullable<Extract<DisplayItem, { kind: 'user' }>['peer']> }) {
  const name = peerName(peer);
  return (
    <div className="flex justify-start">
      <div
        className="group/message relative max-w-[80%] min-w-0 rounded-xl border border-dashed border-edge bg-text/6 px-3.5 py-2.5"
        data-message-key={item.key}
        data-peer-message={name}
        data-tooltip={item.at !== null ? sentLine(item.at, null) : undefined}
      >
        <Speaker name={`Message from the session ${name}`} />
        <MessageToolbar itemKey={item.key} kind="user" text={item.text} copyOnly />
        <p className="mb-1 flex min-w-0 items-center gap-1.5 text-meta text-muted">
          <MessagesSquare className="size-3.5 shrink-0" aria-hidden />
          <span className="shrink-0">From another session</span>
          <span className="min-w-0 truncate font-mono text-text" data-tooltip={peer.name ? peer.from : undefined}>
            {name}
          </span>
        </p>
        <ClampedPrompt itemKey={item.key} className="text-body [overflow-wrap:anywhere] [&_p]:whitespace-pre-wrap [&_p:first-child]:mt-0 [&_p:last-child]:mb-0">
          <Markdown text={item.text} />
        </ClampedPrompt>
        {/* Claude Code's notice that the sender read other people's Artifacts, said once in our words instead of its tag. */}
        {peer.relaysOthersContent && (
          <p className="mt-1.5 flex min-w-0 items-center gap-1.5 text-meta text-muted" data-peer-relays>
            <Info className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0">May pass on content written by other people. Claude treats it as data, not instructions.</span>
          </p>
        )}
      </div>
    </div>
  );
}

/** Your prompt, on the right as a card; hovering it says when you sent it, and from which paired device. */
function PromptItem({ item, sessionId }: { item: Extract<DisplayItem, { kind: 'user' }>; sessionId: string }) {
  const flat = useFlatMessage();
  const device = useRemote((s) => s.sentFrom.get(messageUuid(item.key)) ?? null);
  const sent = item.at !== null ? sentLine(item.at, device) : undefined;
  // Linked sessions' briefs, attached issues, a pipeline run's brief and the project actions a step ran first show as
  // rows under what you typed, not as code blocks in it.
  // A reply's quote (a companion's chat) is drawn from the parsed reply, never its head (#424, board 10).
  const { reply, text, briefs, issues, runs, actions } = useMemo(() => promptParts(item.text, item.subagent), [item.text, item.subagent]);
  // What Seshboard told an orchestrator about one of its sessions is a note, not something you wrote.
  const update = useMemo(() => (item.subagent ? null : parseSessionUpdate(item.text)), [item.text, item.subagent]);
  // So is what another session's agent sent it (message_session).
  const message = useMemo(() => (item.subagent ? null : parseAgentMessage(item.text)), [item.text, item.subagent]);
  // What you sent from a canvas (`host.send`) is yours, with the canvas named over it.
  const canvas = useMemo(() => (item.subagent ? null : parseCanvasMessage(item.text)), [item.text, item.subagent]);
  if (update) return <SessionUpdateNote update={update} />;
  if (message) return <AgentMessageNote message={message} at={item.at} />;
  if (canvas) {
    return (
      <div className={flat ? '' : 'flex flex-col items-end'}>
        <div className={`group/message relative min-w-0 ${flat ? '' : YOUR_BUBBLE}`} data-remember-from="user" data-message-key={item.key} data-prompt-bubble data-tooltip={sent}>
          <Speaker name="You" />
          <MessageToolbar itemKey={item.key} kind="user" text={canvas.text} copyOnly />
          <CanvasFrom message={canvas} className="mb-1" />
          <ClampedPrompt itemKey={item.key} className="text-body whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
            {canvas.text}
          </ClampedPrompt>
        </div>
        <MidTurnReplyNote messageUuid={messageUuid(item.key)} />
      </div>
    );
  }
  return (
    // Your prompt sits on the right as a card, so the conversation reads like a chat; in Detailed it is a row like the others.
    <div className={flat ? '' : 'flex flex-col items-end'}>
      <div
        className={`group/message relative min-w-0 ${flat ? '' : YOUR_BUBBLE}`}
        data-remember-from={item.subagent ? undefined : 'user'}
        data-message-key={item.key}
        data-prompt-bubble={item.subagent ? undefined : true}
        data-companion-reply-to={reply?.to.key}
        data-tooltip={item.subagent ? undefined : sent}
      >
        <Speaker name={item.subagent ? 'Prompt to the subagent' : 'You'} />
        {(item.text || !item.subagent) && <MessageToolbar itemKey={item.key} kind="user" text={text} copyOnly={item.subagent} />}
        {reply && <ReplyQuoteOf reply={reply} sessionId={sessionId} />}
        {/* Images come first, so "Show more" never hides them: one large, a few as thumbnails, many as tiles. */}
        {item.images.length > 0 && (
          <div className={`flex flex-wrap gap-1.5 ${text ? 'mb-2' : ''}`} data-prompt-images={item.images.length}>
            {messageImageSlots(item.images.length).map((slot) => {
              const image = item.images[slot.index]!;
              return <TranscriptImage key={image.imageId} sessionId={sessionId} image={image} variant={slot.variant} gallery={item.images} index={slot.index} more={slot.more} />;
            })}
          </div>
        )}
        {/* Your prompts render as Markdown too, so code and code blocks are styled. */}
        {text && (
          <ClampedPrompt itemKey={item.key} className="text-body [overflow-wrap:anywhere] [&_p]:whitespace-pre-wrap [&_p:first-child]:mt-0 [&_p:last-child]:mb-0">
            <Markdown text={text} />
          </ClampedPrompt>
        )}
        <ActionResults actions={actions} />
        <LinkedSessions briefs={briefs} />
        <LinkedRuns runs={runs} divided={briefs.length === 0} />
        <GithubAttached blocks={issues} at={item.at} divided={briefs.length === 0 && runs.length === 0} />
      </div>
      {!item.subagent && <MidTurnReplyNote messageUuid={messageUuid(item.key)} />}
    </div>
  );
}

const NO_HOOKED: readonly HookableComponent[] = [];

export const TranscriptItem = memo(function TranscriptItem(props: {
  item: RenderItem;
  cwd: string | null;
  sessionId: string;
  active?: boolean;
  activeLabel?: string | null;
  /** For the activity group Claude is on: the live part of the working line. */
  live?: LiveTurnInfo | null;
  /** For an activity group: find's current match is in it. */
  reveal?: boolean;
}) {
  // A mod that replaces this kind of item draws it, with the built-in one where it puts its `engine` node.
  const hooked = useMods((s) => s.sessions.get(props.sessionId)?.state.hooked) ?? NO_HOOKED;
  const expected = useExpectedHooked(props.sessionId);
  const target = replaceableOf(props.item, hooked.length ? hooked : expected);
  const builtIn = <BuiltInItem {...props} />;
  return target ? (
    <ModReplaced sessionId={props.sessionId} target={target}>
      {builtIn}
    </ModReplaced>
  ) : (
    builtIn
  );
});

function BuiltInItem({
  item,
  cwd,
  sessionId,
  active = false,
  activeLabel = null,
  live = null,
  reveal = false,
}: {
  item: RenderItem;
  cwd: string | null;
  sessionId: string;
  /** For an activity group: Claude is working on it now. */
  active?: boolean;
  activeLabel?: string | null;
  live?: LiveTurnInfo | null;
  reveal?: boolean;
}) {
  // In a conversation from another computer: its visuals draw through that computer.
  const visualHost = useVisualHost();
  const flat = useFlatMessage();
  const changeCard = useContext(CanvasChangeContext);
  // `@Nova …` from here: your question, and the companion's answer under it (#424). Never a prompt to this session.
  if (item.kind === 'companion-ask') return <CompanionAskView ask={item.ask} />;
  // A companion's question in its own chat: its card while it waits, then one line (#424).
  if (item.kind === 'companion-question') return <CompanionQuestionView item={item} cwd={cwd} />;
  // A reply from a companion's chat that went straight to one of its sessions (#424, board 10).
  if (item.kind === 'companion-relay') return <RelayRow relay={item.relay} />;
  // A companion's card in its own chat: the brief, an event, what it did on its own, a draft, a proposed duty (#424).
  if (item.kind === 'companion-card') return <CompanionCardRow card={item.card} />;
  // Seshboard stopped the agent's call above: what fixes it.
  if (item.kind === 'blocked') return <BlockedCard notice={item.notice} sessionId={sessionId} />;
  // Simple chat's own rows are drawn by the view (`SimpleRowView`).
  if (item.kind === 'simple') return null;
  if (item.kind === 'activity') return <ActivityGroupView group={item} cwd={cwd} sessionId={sessionId} active={active} activeLabel={activeLabel} live={live} reveal={reveal} />;
  if (item.kind === 'user') return item.peer ? <PeerMessageItem item={item} peer={item.peer} /> : <PromptItem item={item} sessionId={sessionId} />;
  const indent = 'subagent' in item && item.subagent ? 'ml-6 border-l border-border pl-3' : '';
  switch (item.kind) {
    case 'command':
      return (
        // A prompt card like your other messages: the command as a chip, then everything you wrote after it.
        <div className={flat ? '' : 'flex justify-end'} data-command-item>
          <div className={`group/message relative min-w-0 ${flat ? '' : YOUR_BUBBLE}`}>
            <Speaker name="You ran a command" />
            <MessageToolbar itemKey={item.key} kind="command" text={item.args ? `${item.name} ${item.args}` : item.name} />
            <ClampedPrompt itemKey={item.key} className="text-body whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
              <span className="mr-1.5 rounded bg-accent/15 px-1.5 py-0.5 font-mono text-ui text-accent-ink [box-decoration-break:clone]">{item.name}</span>
              {item.args}
            </ClampedPrompt>
          </div>
        </div>
      );
    case 'text':
      return <MessageText item={item} className={indent} />;
    case 'thinking':
      return <Thinking item={item} />;
    case 'tool':
      if (item.name === 'TodoWrite') return <TodoRow item={item} className={indent} />;
      if (item.name === 'ExitPlanMode') return <PlanCard item={item} />;
      // A visual draws from the call's own code, also when its server is an MCP App (Seshboard's `visualize`, in Codex):
      // that needs no server, so it shows in a session that has ended too. One cut short, or whose call failed, is a step.
      if (item.name === VISUAL_TOOL) {
        if (visualHost?.computer) return <RemoteVisual id={item.id} input={item.input} truncated={item.inputTruncated} failed={item.result?.isError === true} sessionId={sessionId} />;
        const visual = item.inputTruncated || item.result?.isError ? null : visualOf(item.input);
        if (visual) return <VisualBlock id={item.id} visual={visual} sessionId={sessionId} />;
      }
      // Another MCP App draws the call with its server's page; a failed call is a step like any other.
      if (item.app && !item.subagent && !item.result?.isError) return <McpAppBlock item={item} app={item.app} cwd={cwd} sessionId={sessionId} />;
      if (item.name === 'AskUserQuestion') {
        const answered = answeredQuestions(item);
        if (answered) return <AnsweredQuestions questions={answered} />;
      }
      // What a canvas's action changed, when it said so: a card with Show and Undo, in place of the call.
      if (changeCard && item.name.endsWith('canvas_action')) {
        const changed = canvasChangeOfItem(item);
        if (changed) return <>{changeCard(changed)}</>;
      }
      return (
        <div className={indent}>
          <ToolOrMemory item={item} cwd={cwd} sessionId={sessionId} />
        </div>
      );
    case 'agent-report':
      return <AgentReport title={item.title} text={item.text} failed={item.status !== 'completed'} />;
    case 'notice':
      if (item.summary) {
        return (
          <CompactedLine itemKey={item.key} label={item.text}>
            <Markdown text={item.summary} />
          </CompactedLine>
        );
      }
      return <p className="text-center text-meta whitespace-pre-wrap text-muted">{item.text}</p>;
  }
}

/** A companion's card, with its companion (found by the card's companion id). */
function CompanionCardRow({ card }: { card: import('@seshboard/protocol/client').CompanionCard }) {
  const companion = useCompanions((s) => s.companions.find((c) => c.id === card.companionId) ?? null);
  return companion ? <CompanionCardView companion={companion} card={card} /> : null;
}
