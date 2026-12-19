import { useState } from 'react';
import { BookOpen, Check, ChevronRight, CircleDot, Copy, GitPullRequest, Link2, TextQuote } from 'lucide-react';
import { agentMessageSender, approvalNote, parseAgentMessage, parseBriefs, parseCompanionReply, parseGithubBlocks, parseSessionUpdate, withoutContext, withoutMarker, type CompanionReply, type RemoteCompanionRelay, type RemoteMessage } from '@seshboard/protocol/remote-client';
import type { ListedCompanion } from '../lib/companions.ts';
import { PhoneQuote, ReplyButton } from './CompanionReplyParts.tsx';
import { runLabel, stepText, type ToolUse, type TranscriptItem } from '../lib/steps.ts';
import { editLines, type resultsByCall } from '../lib/transcript.ts';
import { Markdown } from './Markdown.tsx';
import { LinkedText } from './LinkedText.tsx';
import { CompanionBox, type BoxCompanion } from './CompanionParts.tsx';
import { ReadAloudButton } from './ReadAloud.tsx';
import { PhoneVisual } from './PhoneVisual.tsx';
import { actionClass } from './messageActions.ts';
import { MidTurnReplyNote } from './MidTurnReplyNote.tsx';
import { toast } from './Toasts.tsx';

/** What a companion's own chat adds to its items (#424, board 10): jobs, quotes, the filter and replies. */
export interface ReplyChat {
  companion: ListedCompanion;
  /** Each item's job (a session the companion started), by its key. */
  tags: ReadonlyMap<string, string>;
  /** Each job's starting message. */
  starts: ReadonlyMap<string, string>;
  /** The companion's answers to your replies, by the answer's key. */
  answers: ReadonlyMap<string, { replyKey: string; reply: CompanionReply }>;
  titles: ReadonlyMap<string, string>;
  relays: readonly RemoteCompanionRelay[];
  /** The job whose thread is open full screen (board 14), or null for the overview. */
  filter: string | null;
  onFilter: (job: string | null) => void;
  /** Every job, with its state and lane. */
  jobs: readonly import('../lib/companionReplies.ts').PhoneJob[];
  /** What you have seen of each job here. */
  seen: Readonly<Record<string, number>>;
  /** Each job's message count. */
  counts: ReadonlyMap<string, number>;
  /** When an item came (its message's time). */
  timeOf: (key: string) => number | null;
  onReply: (key: string) => void;
  /** Reply on a job's card: a reply about the whole job in the overview's message box. Null where you can't send. */
  onJobReply: ((job: string) => void) | null;
}

/** What an item needs to show a reply's quote and offer Reply. */
export interface ItemReply {
  companion: ListedCompanion;
  onReply: (() => void) | null;
  onJump: (key: string) => void;
  /** On a phone: the actions as icons on one line with the turn's time, and no Quote (Reply quotes the message). */
  compact?: boolean;
  /** The finished turn's time and length, at the start of that line. */
  meta?: string | null;
}

/**
 * One item of the conversation. Your messages are cards; Claude's text (markdown, drawn as React elements, never HTML)
 * and tool runs are a quiet timeline (AGENTS.md, Surfaces). A run of calls is one line until you open it; the run
 * Claude is working on stays open. `onRead`: the reply ends a finished turn, so it can be read in full. `onQuote`: Quote
 * under a finished reply puts all of it in the message box; your messages and Claude's replies are `data-quote-source`,
 * so a selection in them can be quoted too (`SelectionQuote`). Listen reads a finished reply aloud (`ReadAloud`).
 */
export function ItemView({ item, results, live, onRead, onQuote, companionOf, onOpenSession, reply = null }: { reply?: ItemReply | null; item: TranscriptItem; results: ReturnType<typeof resultsByCall>; live: boolean; onRead?: () => void; onQuote?: (text: string) => void; /** The companion whose own session this is, for a message one sends (its box, not the dashed note). */ companionOf?: (sessionId: string) => BoxCompanion | null; onOpenSession?: ((sessionId: string) => void) | null }) {
  const compact = reply?.compact ?? false;
  switch (item.kind) {
    case 'message':
      return <UserMessage message={item.message} companionOf={companionOf} onOpenSession={onOpenSession ?? null} reply={reply} />;
    case 'notice':
      return <p className="text-center text-meta break-words whitespace-pre-wrap text-muted">{item.text}</p>;
    case 'text':
      return (
        <div className="flex flex-col gap-1">
          <div data-quote-source>
            <Markdown text={item.text} />
          </div>
          {!live && item.text && (
            <div className={compact ? '-mr-2.5 flex items-center justify-end' : '-ml-1.5 flex flex-wrap items-center gap-1'}>
              {compact && reply?.meta && (
                <span className="mr-auto min-w-0 truncate text-meta text-faint tabular-nums" data-turn-meta>
                  {reply.meta}
                </span>
              )}
              <CopyButton text={item.text} label="Copy as Markdown" kind="reply" compact={compact} />
              {onQuote && !compact && <QuoteButton onClick={() => onQuote(item.text)} />}
              {onRead && <ReadButton onClick={onRead} compact={compact} />}
              <ReadAloudButton id={item.key} text={item.text} compact={compact} />
              {reply?.onReply && <ReplyButton onClick={reply.onReply} compact={compact} />}
            </div>
          )}
        </div>
      );
    case 'thinking':
      return <Collapsible label="Thinking" body={item.text} tone="text-faint italic" />;
    case 'image':
      return <p className="text-meta text-faint">Image (on your computer)</p>;
    case 'visual':
      return <PhoneVisual call={item.call} failed={results.get(item.call.id)?.isError === true} />;
    case 'run':
      return item.steps.length === 1 && item.steps[0]!.type === 'tool_use' ? (
        <ToolRun call={item.steps[0]!} result={results.get(item.steps[0]!.id) ?? null} live={live} />
      ) : (
        <Run steps={item.steps} results={results} live={live} />
      );
  }
}

/** Copies a text as it is (Claude's reply as Markdown, your message). There is no hover on a phone, so it is always there, quiet. */
function CopyButton({ text, label, kind, compact = false }: { text: string; label: string; kind: 'reply' | 'message'; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    } catch {
      toast("Couldn't copy", { tone: 'error' });
    }
  };
  return (
    <button type="button" onClick={() => void copy()} aria-label={copied ? 'Copied' : label} className={`${actionClass(compact)} text-faint`} data-remote-copy={kind}>
      {copied ? <Check className={`${compact ? 'size-4' : 'size-3.5'} text-ok`} aria-hidden /> : <Copy className={compact ? 'size-4' : 'size-3.5'} aria-hidden />}
      {!compact && (copied ? 'Copied' : 'Copy')}
    </button>
  );
}

/** Quote: the whole reply into the message box, as a quote. Quiet, beside Copy under a finished reply. */
function QuoteButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Quote in message" className={`${actionClass(false)} text-faint`} data-remote-quote>
      <TextQuote className="size-3.5" aria-hidden />
      Quote
    </button>
  );
}

/** Read: the turn's replies in full, in a sheet (`ReadSheet`). Quiet, beside Copy under a finished reply. */
function ReadButton({ onClick, compact = false }: { onClick: () => void; compact?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-label={compact ? 'Read' : undefined} className={`${actionClass(compact)} text-faint`} data-remote-read>
      <BookOpen className={compact ? 'size-4' : 'size-3.5'} aria-hidden />
      {!compact && 'Read'}
    </button>
  );
}

/** What Seshboard or another session's agent sent this session (#419): a dashed note with who, not your message. */
function NoteMessage({ who, lines, data, onReply = null }: { who: string; lines: string[]; data: Record<`data-${string}`, string>; onReply?: (() => void) | null }) {
  const note = (
    <div className="rounded-lg border border-dashed border-border px-3 py-2 text-meta text-muted" {...data}>
      <p className="break-words">{who}</p>
      {lines.map((line, i) => (
        <p key={i} className="mt-1 text-ui break-words whitespace-pre-wrap text-text">
          {line}
        </p>
      ))}
    </div>
  );
  if (!onReply) return note;
  return (
    <div className="flex flex-col gap-1">
      {note}
      <ReplyButton onClick={onReply} />
    </div>
  );
}

function UserMessage({ message, companionOf, onOpenSession, reply }: { message: RemoteMessage; companionOf?: (sessionId: string) => BoxCompanion | null; onOpenSession: ((sessionId: string) => void) | null; reply: ItemReply | null }) {
  const raw = message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
  // A reply in a companion's chat: its quote is drawn from the parsed reply, never its head (#424, board 10).
  const replied = parseCompanionReply(raw);
  const sent = replied ? replied.text : raw;
  const update = parseSessionUpdate(sent);
  if (update) return <NoteMessage who={`Session update: ${update.title}`} lines={update.lines} data={{ 'data-session-update': update.sessionId }} onReply={reply?.onReply ?? null} />;
  const fromAgent = parseAgentMessage(sent);
  // A companion's message (`message_session`, on this computer) comes in its own box; other agents keep the note.
  const companion = fromAgent && !fromAgent.computer ? (companionOf?.(fromAgent.sessionId) ?? null) : null;
  // A relayed approval (`on_behalf_of_user`) says so in its sender: "Nova, approved by you".
  const approved = fromAgent?.approval ? { 'data-agent-message-approved': fromAgent.approval } : ({} as Record<`data-${string}`, string>);
  if (fromAgent && companion) {
    const open = onOpenSession ? () => onOpenSession(fromAgent.sessionId) : null;
    return <CompanionBox companion={companion} name={companion.name} note={fromAgent.approval ? approvalNote(fromAgent.approval) : null} face="done" at={message.timestamp} text={fromAgent.text} line={null} onOpen={open} data={{ 'data-agent-message': fromAgent.sessionId, 'data-companion-message': companion.name, ...approved }} />;
  }
  if (fromAgent) return <NoteMessage who={`Message from ${agentMessageSender(fromAgent)}`} lines={[fromAgent.text]} data={{ 'data-agent-message': fromAgent.sessionId, ...approved }} />;
  // A linked session's brief and an attached issue are one line each here; what you typed shows as it is.
  const text = withoutContext(sent);
  const attached = parseGithubBlocks(sent);
  const linked = parseBriefs(attached.text).briefs;
  return (
    <div className="flex flex-col gap-1">
      <div className="ml-8 rounded-xl border border-border bg-card px-3 py-2 sm:ml-16" data-quote-source data-companion-reply-to={replied?.to.key}>
        {replied && <PhoneQuote to={replied.to} companion={reply?.companion ?? null} onJump={reply?.onJump ?? null} className="mb-2" />}
        {text && (
          <p className="text-body break-words whitespace-pre-wrap">
            <LinkedText text={text} />
          </p>
        )}
        {linked.map((brief) => (
          <p key={brief.sessionId} className="mt-1 flex items-center gap-1.5 border-t border-border pt-1 text-meta text-muted" data-linked-session={brief.sessionId}>
            <Link2 aria-hidden className="size-3 shrink-0 text-accent-ink" />
            <span className="min-w-0 truncate">Linked: {brief.label}</span>
          </p>
        ))}
        {attached.blocks.map((block) => (
          <p key={`${block.type}:${block.repo}#${block.number}`} className="mt-1 flex items-center gap-1.5 border-t border-border pt-1 text-meta text-muted" data-github-attached={`${block.type}:${block.number}`}>
            {block.type === 'pr' ? <GitPullRequest aria-hidden className="size-3 shrink-0 text-ok" /> : <CircleDot aria-hidden className="size-3 shrink-0 text-ok" />}
            <span className="min-w-0 truncate">
              Attached: #{block.number} {block.title}
            </span>
          </p>
        ))}
        {message.blocks.some((b) => b.type === 'image') && <p className="text-meta text-faint">Image (on your computer)</p>}
        {message.device && <p className="pt-1 text-meta text-faint">From {message.device}</p>}
      </div>
      <MidTurnReplyNote messageUuid={message.uuid} className="ml-8 px-1 sm:ml-16" />
      {(text || reply?.onReply) && (
        <div className="flex justify-end">
          {reply?.onReply && <ReplyButton onClick={reply.onReply} compact={reply.compact} />}
          {text && <CopyButton text={text} label="Copy message" kind="message" compact={reply?.compact} />}
        </div>
      )}
    </div>
  );
}

/** "6 steps · edited 3 files, ran 2 commands" (or the step Claude is on); opened, each step as before. */
function Run({ steps, results, live }: { steps: Extract<TranscriptItem, { kind: 'run' }>['steps']; results: ReturnType<typeof resultsByCall>; live: boolean }) {
  // Closed while it runs too: its line already says the step the agent is on.
  const [open, setOpen] = useState(false);
  const failed = steps.some((s) => s.type === 'tool_use' && results.get(s.id)?.isError);
  return (
    <div className="text-ui" data-remote-run>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group -mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-border/45">
        <Chevron open={open} />
        <span className={`min-w-0 flex-1 truncate ${failed ? 'text-error' : 'text-muted group-hover:text-text'}`}>{runLabel(steps, live)}</span>
        {live && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent-ink pulse-dot" />}
      </button>
      {open && (
        <div className="ml-[7px] flex flex-col border-l border-border pl-3">
          {steps.map((step, i) =>
            step.type === 'tool_use' ? (
              <ToolRun key={step.id} call={step} result={results.get(step.id) ?? null} />
            ) : step.text ? (
              <Collapsible key={i} label="Thinking" body={step.text} tone="text-faint italic" />
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}

function ToolRun({ call, result, live = false }: { call: ToolUse; result: { text: string; isError: boolean } | null; live?: boolean }) {
  const [open, setOpen] = useState(false);
  const { name, input } = call;
  const diff = editLines(name, input);
  return (
    <div className="text-ui">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="group -mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-border/45">
        <Chevron open={open} />
        <span className={`min-w-0 flex-1 truncate ${result?.isError ? 'text-error' : 'text-muted group-hover:text-text'}`}>{stepText(call, live ? 'present' : 'past')}</span>
      </button>
      {open && (
        <div className="mt-1 flex flex-col gap-1">
          {diff ? (
            // The rows take the widest line's width, so their colour runs on when the diff scrolls sideways.
            <div className="overflow-x-auto overscroll-x-contain rounded-lg bg-code py-2">
              <pre className="w-max min-w-full font-mono text-meta">
                {diff.map((line, i) => (
                  <div key={i} className={`px-2 ${line.kind === '+' ? 'bg-diff-added' : 'bg-diff-removed'}`}>
                    {line.kind} {line.text}
                  </div>
                ))}
              </pre>
            </div>
          ) : (
            <pre className="overflow-x-auto rounded-lg bg-code p-2 font-mono text-meta whitespace-pre-wrap">{JSON.stringify(input, null, 2)}</pre>
          )}
          {result && <pre className={`max-h-72 overflow-auto rounded-lg bg-code p-2 font-mono text-meta whitespace-pre-wrap ${result.isError ? 'text-error' : 'text-muted'}`}>{withoutMarker(result.text) || '(no output)'}</pre>}
        </div>
      )}
    </div>
  );
}

function Collapsible({ label, body, tone }: { label: string; body: string; tone: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-ui">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="-mx-1.5 flex items-center gap-2 rounded-md px-1.5 py-1 text-faint hover:bg-border/45 hover:text-muted">
        <Chevron open={open} />
        {label}
      </button>
      {open && <p className={`whitespace-pre-wrap ${tone}`}>{body}</p>}
    </div>
  );
}

/** Says a row opens, and turns when it is open. */
function Chevron({ open }: { open: boolean }) {
  return <ChevronRight aria-hidden className={`size-3.5 shrink-0 text-faint transition-transform ${open ? 'rotate-90' : ''}`} />;
}
