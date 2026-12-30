import { Check, ChevronDown, ChevronRight, CircleHelp, ClipboardList, ExternalLink, MessageCircleQuestion, PencilLine, Plug, ShieldQuestion, SquareTerminal } from 'lucide-react';
import { requestAttention } from '@seshboard/protocol/client';
import { CARD_LABEL, STATE_BORDER, STATE_TEXT } from '../attention/AttentionLook.tsx';
import { useStateColour } from '../attention/useAttention.ts';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { agentName, midSentence, plainPermission, type ApprovalCard, type ElicitationCard, type PermissionDecision, type PermissionRequest } from '@seshboard/protocol/client';
import { openApprovalEditor, useApprovalEditor } from '../../state/approvalEditorStore.ts';
import { ApprovalBody } from './ApprovalCard.tsx';
import { approvalInput, initialChoices } from './approvalChoices.ts';
import { ElicitationBody } from './ElicitationCard.tsx';
import { formAnswer, initialValues, type FormValues } from './elicitationForm.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useWhy } from '../../state/whyStore.ts';
import { Markdown } from '../transcript/Markdown.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { CheckMark } from '../ui/Checkbox.tsx';
import { RadioGroup } from '../ui/Radio.tsx';
import { SimpleChatContext } from '../simple/SimpleChatContext.ts';
import { toolSummary } from '../transcript/toolSummary.ts';
import { tildify } from '../../lib/format.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { cardKeyAction, OVERLAY_SELECTOR, waitingLabel, type CardKind, type KeyTarget } from './permissionKeys.ts';
import { nextOpenQuestion, toggleAnswer } from './questionFlow.ts';
import { EMPTY_QUESTION_DRAFT, usePermissionDrafts, useRequestField } from '../../state/permissionDraftsStore.ts';

/** Sends the answer; resolves to whether the engine took it (a failure shows under the card). */
type Respond = (decision: PermissionDecision) => Promise<boolean>;

const DECLINED = 'The user declined this action.';

/** A card's body: one column no wider than the card, so a long word or value wraps instead of widening it past a narrow pane. */
const CARD_GRID = 'grid grid-cols-[minmax(0,1fr)] gap-2.5';

/**
 * How a card looks where it shows: above the message box (the default), or inline in a companion's chat (#424), where
 * its own frame draws the head and the question (`CompanionQuestionCard`) and Deny reads Not now. `onAnswered` hears
 * each answer the engine took, for the line the inline card folds to.
 */
export interface CardLook {
  inline: boolean;
  onAnswered?(decision: PermissionDecision): void;
}
export const CardLookContext = createContext<CardLook>({ inline: false });

/** The feedback typed on a card, kept per request so it survives going to another session and back. */
function useFeedbackDraft(requestId: string): [string, (text: string) => void] {
  const feedback = usePermissionDrafts((s) => s.feedback.get(requestId) ?? '');
  const setFeedback = usePermissionDrafts((s) => s.setFeedback);
  return [feedback, (text) => setFeedback(requestId, text)];
}

function useRespond(request: PermissionRequest): { respond: Respond; busy: boolean; error: string | null } {
  const connection = useEngineConnection();
  const look = useContext(CardLookContext);
  // Shared by every card of the request: one in a companion's thread and one in its chat send one answer.
  const busy = usePermissionDrafts((s) => s.answering.has(request.requestId));
  const [error, setError] = useState<string | null>(null);
  const respond: Respond = async (decision) => {
    if (connection.status !== 'connected' || !usePermissionDrafts.getState().begin(request.requestId, decision.behavior === 'deny')) return false;
    setError(null);
    try {
      await connection.client.call('session.respond', { requestId: request.requestId, decision });
      look.onAnswered?.(decision);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      usePermissionDrafts.getState().failed(request.requestId);
      return false;
    }
  };
  return { respond, busy, error };
}


/** What the focused element is, for the shortcut rules in `permissionKeys.ts`. */
function keyTarget(el: Element | null, card: HTMLElement): KeyTarget {
  if (!el || el === document.body || el === document.documentElement) return 'body';
  const session = card.closest('[data-current-session]');
  // Only this session's own message box counts: the other pane's is just a field somewhere else.
  const composer = el.closest('[data-composer]');
  if (composer) return !session || session.contains(composer) ? 'composer' : 'field';
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
  if (card.contains(el)) return field ? 'card-field' : el.matches('[role=radio], [role=checkbox]') ? 'card-option' : 'card';
  // Keys pressed outside this session's view (the sidebar, where Escape clears picks) are never an answer.
  if (session && !session.contains(el)) return 'field';
  return field ? 'field' : 'other';
}

/**
 * Shortcuts belong to the first pending card in the session you are looking at: with two panes,
 * the other pane's cards stay quiet, and with several requests only the top one answers, or the one you are in.
 */
function ownsShortcuts(card: HTMLElement): boolean {
  // A session hidden behind another view (Settings makes it inert) can't be answered from the keyboard.
  if (card.closest('[inert]')) return false;
  if (card.closest('[data-pane-active="false"]')) return false;
  const session = card.closest('[data-current-session]');
  if (session?.querySelector('[data-pane-active="false"]')) return false;
  // The card you are in answers; in a companion's thread, the first one there. Its chat, beside it, can have others.
  const active = document.activeElement;
  const within = active?.closest('[data-permission-request]');
  if (within && (session ?? document).contains(within)) return within === card;
  const thread = active?.closest('[data-companion-thread]')?.querySelector('[data-permission-request]');
  return (thread ?? (session ?? document).querySelector('[data-permission-request]')) === card;
}

export interface Shortcuts {
  allow(): void;
  deny(): void;
  pick?(index: number): void;
  enter?(): void;
}

/**
 * ⌘↵ allows, Esc denies (and, for a question, number keys pick and Enter moves on). It listens on
 * the window in the capture phase so it runs before the message box, whose Escape would otherwise
 * stop Claude instead of answering the card.
 */
export function useCardShortcuts(cardRef: RefObject<HTMLElement | null>, kind: CardKind, optionCount: number, busy: boolean, shortcuts: Shortcuts) {
  const latest = useRef({ shortcuts, optionCount, busy });
  useEffect(() => {
    latest.current = { shortcuts, optionCount, busy };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const card = cardRef.current;
      if (!card || event.defaultPrevented || latest.current.busy) return;
      if (!ownsShortcuts(card) || document.querySelector(OVERLAY_SELECTOR)) return;
      const action = cardKeyAction(event, keyTarget(document.activeElement, card), kind, latest.current.optionCount);
      if (!action) return;
      const s = latest.current.shortcuts;
      if (action.type === 'pick' && !s.pick) return;
      if (action.type === 'enter' && !s.enter) return;
      // In a companion's thread and under Waiting on you, Esc also closes or goes back: it denies only from the card itself.
      if (action.type === 'deny' && !card.contains(document.activeElement) && card.closest('[data-companion-thread], [data-waiting-view]')) return;
      event.preventDefault();
      event.stopPropagation();
      // Esc closes "Why Claude asks" before it says no.
      if (action.type === 'deny' && useWhy.getState().open?.sessionId === card.dataset.permissionSession) return useWhy.getState().close();
      if (action.type === 'allow') s.allow();
      else if (action.type === 'deny') s.deny();
      else if (action.type === 'pick') s.pick?.(action.index);
      else s.enter?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cardRef, kind]);
}

/** "Waiting 2m", refreshed every half minute. */
export function Waiting({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const label = waitingLabel(since, now);
  return label ? <span className="shrink-0 text-meta font-medium text-warn">{label}</span> : null;
}

/** "Why?": opens or closes the side panel that explains the request. */
function WhyButton({ request }: { request: PermissionRequest }) {
  const open = useWhy((s) => s.open?.requestId === request.requestId);
  const agent = useAgentName(request.sessionId);
  return (
    <Button
      variant="quiet"
      size="sm"
      icon={<CircleHelp size={13} aria-hidden />}
      selected={open}
      aria-expanded={open}
      aria-label={`Why is ${midSentence(agent)} asking?`}
      data-tooltip={`Why is ${midSentence(agent)} asking?`}
      onClick={() => useWhy.getState().toggle(request.sessionId, request.requestId)}
      className="shrink-0"
      data-permission-why
    >
      Why?
    </Button>
  );
}

function Header({ icon, title, titleId, createdAt, sub, request }: { icon: ReactNode; title: string; titleId: string; createdAt: number; sub?: string | null; request: PermissionRequest }) {
  // Inline, the companion's card draws its head and the question itself.
  if (useContext(CardLookContext).inline) return null;
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex size-6.5 shrink-0 items-center justify-center rounded-md bg-warn/15 text-warn" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="text-body font-semibold [overflow-wrap:anywhere]">
          {title}
        </h2>
        {sub && <p className="text-meta text-muted [overflow-wrap:anywhere]">{sub}</p>}
      </div>
      <Waiting since={createdAt} />
      <WhyButton request={request} />
    </div>
  );
}

/** The always-visible "no, do this instead" field; Enter in it denies with what you typed. */
export function FeedbackField({ value, onChange, onSubmit, busy, agent = 'Claude' }: { value: string; onChange(value: string): void; onSubmit(): void; busy: boolean; agent?: string }) {
  return (
    <input
      value={value}
      disabled={busy}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing && value.trim()) {
          e.preventDefault();
          onSubmit();
        }
      }}
      placeholder={`Or tell ${midSentence(agent)} what to do instead…`}
      aria-label={`Or tell ${midSentence(agent)} what to do instead`}
      className="field h-8 w-full min-w-0 px-2.5 text-ui outline-none placeholder:text-faint"
    />
  );
}

export function DenyButton({ label, busy, onClick }: { label: string; busy: boolean; onClick(): void }) {
  // Inline in a companion's chat: Not now, the secondary button beside Allow.
  const inline = useContext(CardLookContext).inline;
  return (
    <Button variant={inline ? 'secondary' : 'quiet'} size="lg" disabled={busy} onClick={onClick} shortcut="permission.deny" data-permission-deny className={inline ? '' : 'ml-auto'}>
      {inline ? 'Not now' : label}
    </Button>
  );
}

export function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p className="text-ui text-error" role="alert">
      {error}
    </p>
  ) : null;
}

/**
 * What the card asks, in one line: its heading, and what the session announces when it appears. `agent`: who asks, by
 * its short name ("Codex has a question for you"); Claude by default.
 */
export function permissionTitle(request: PermissionRequest, cwd: string | null, agent = 'Claude'): string {
  if (request.toolName === 'AskUserQuestion') return `${agent} has a question for you`;
  if (request.toolName === 'ExitPlanMode') return `${agent} has a plan. Ready to start?`;
  return request.title ?? (request.toolName === 'Bash' ? `${agent} wants to run a command` : `${agent} wants to use ${toolSummary(request.toolName, request.input, cwd).label}`);
}

/** Simple chat's heading over a question: who asks is the conversation it is in, not the agent a job runs on. */
export const SIMPLE_QUESTION = 'A question for you';

/**
 * The card's heading where it shows: `permissionTitle`, or in Simple chat the question in plain words ("May I look at
 * your diary?"), with what exactly it is about under Details on the card.
 */
export function useCardTitle(request: PermissionRequest, cwd: string | null, agent: string): string {
  const simple = useContext(SimpleChatContext);
  if (simple && request.toolName === 'AskUserQuestion') return SIMPLE_QUESTION;
  const own = request.toolName === 'ExitPlanMode' || request.elicitation;
  return (simple && !own && plainPermission(request.toolName, request.input, simple.places)) || permissionTitle(request, cwd, agent);
}

/**
 * Simple chat's Details on a card: the exact command, path or tool it asks about, one click away and never left out.
 * Anywhere else its content shows as it is.
 */
export function CardDetails({ children, what }: { children: ReactNode; /** The heading Detailed shows, such as "Claude wants to run a command". */ what: string }) {
  const simple = useContext(SimpleChatContext);
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!simple) return children;
  return (
    <>
      <Button variant="quiet" size="sm" icon={open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)} className="-ml-1.5 w-fit" data-permission-details>
        Details
      </Button>
      {open && (
        <div id={id} className={CARD_GRID} data-permission-exact>
          <p className="text-ui text-muted [overflow-wrap:anywhere]">{what}</p>
          {children}
        </div>
      )}
    </>
  );
}

/** Who asks in a session, by its short name: its provider's (Codex, Copilot), from its host here; Claude otherwise. */
export function useAgentName(sessionId: string): string {
  return agentName(useHosts((s) => s.hosts.get(sessionId)?.provider));
}

/** "Allow Bash(npm test:*) in this project" reads as "Always allow Bash(npm test:*) in this project". */
function alwaysText(label: string): string {
  return /^allow\s/i.test(label) ? `Always allow ${label.slice(6)}` : `Always allow: ${label}`;
}

/**
 * Puts focus on the main answer, but only when nothing else has it: a prompt that pops up while
 * you type in the message box must not catch your Enter and approve something you didn't read.
 * Otherwise the session announces it, and ⇧Tab from the message box reaches it.
 */
function useFocusIfIdle() {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus();
  }, []);
  return ref;
}

interface CardProps {
  request: PermissionRequest;
  titleId: string;
  cardRef: RefObject<HTMLElement | null>;
}

const TRUNCATED = (
  <Notice tone="caution" data-permission-truncated>
    This is too long to show in full. Allow approves all of it.
  </Notice>
);

function ToolPermission({ request, cwd, titleId, cardRef }: CardProps & { cwd: string | null }) {
  const { respond, busy, error } = useRespond(request);
  const agent = useAgentName(request.sessionId);
  const simple = useContext(SimpleChatContext) !== null;
  const title = useCardTitle(request, cwd, agent);
  const [showInput, setShowInput] = useState(simple);
  const [feedback, setFeedback] = useFeedbackDraft(request.requestId);
  const allowRef = useFocusIfIdle();
  const inputId = useId();
  const home = useHomeFolder();
  // Seshboard's own cards say what the call does (a browser click names its element, not its ref).
  const detail = request.detail ?? toolSummary(request.toolName, request.input, cwd).detail;
  const command = request.toolName === 'Bash' ? (request.input as { command?: string }).command : undefined;
  const allow = () => void respond({ behavior: 'allow' });
  const deny = () => void respond({ behavior: 'deny', message: feedback.trim() || DECLINED });
  useCardShortcuts(cardRef, 'tool', 0, busy, { allow, deny });
  // Inline, the card's own context line says what the description and the reason say; Simple chat has them in Details.
  const inline = useContext(CardLookContext).inline && !simple;
  return (
    <div className={CARD_GRID}>
      <Header
        request={request}
        icon={command !== undefined ? <SquareTerminal size={15} /> : <ShieldQuestion size={15} />}
        title={title}
        titleId={titleId}
        createdAt={request.createdAt}
        sub={request.agentId ? 'From a subagent' : null}
      />
      {request.truncated && simple && TRUNCATED}
      <CardDetails what={permissionTitle(request, cwd, agent)}>
      {command ? (
        <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-bg px-3 py-2 font-mono text-ui whitespace-pre-wrap select-text [overflow-wrap:anywhere]">{command}</pre>
      ) : (
        detail && <p className={`rounded-lg border border-border bg-bg px-3 py-2 font-mono text-ui text-muted ${simple ? '[overflow-wrap:anywhere]' : 'truncate'}`}>{detail}</p>
      )}
      {request.truncated && !simple && TRUNCATED}
      {/* Claude Code often describes a command with the command itself: it shows once, above. */}
      {!inline && request.description && request.description.trim() !== command?.trim() && <p className="text-ui text-muted [overflow-wrap:anywhere]">{request.description}</p>}
      {!(inline && !request.description) && request.decisionReason && <p className="text-meta text-muted [overflow-wrap:anywhere]">{request.decisionReason}</p>}
      {/* Simple chat's Details has it all at once. */}
      {!simple && (
        <button
          type="button"
          onClick={() => setShowInput((v) => !v)}
          aria-expanded={showInput}
          aria-controls={showInput ? inputId : undefined}
          className="w-fit text-meta text-muted hover:text-text"
        >
          {showInput ? 'Hide details' : 'Show details'}
        </button>
      )}
      {showInput && (
        <pre id={inputId} className="max-h-56 overflow-auto rounded-lg bg-bg px-3 py-2 font-mono text-meta whitespace-pre-wrap text-muted select-text [overflow-wrap:anywhere]">
          {JSON.stringify(request.input, null, 2)}
        </pre>
      )}
      {showInput && request.alwaysDetail && (
        <div className="grid gap-1" data-permission-always-detail>
          <p className="text-meta text-muted">Always allow saves:</p>
          <ul className="grid gap-0.5 rounded-lg bg-bg px-3 py-2 font-mono text-meta text-muted select-text">
            {request.alwaysDetail.split('\n').map((line, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}
      </CardDetails>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button ref={allowRef} variant="primary" size="lg" shortcut="permission.allow" data-permission-allow disabled={busy} onClick={allow} data-tooltip={`Allow this once; ${midSentence(agent)} asks again next time`}>
          Allow
        </Button>
        {request.sessionAllow && (
          <Button size="lg" disabled={busy} data-permission-session-allow data-tooltip="Allow it until this session ends or Seshboard restarts" onClick={() => void respond({ behavior: 'allow', session: true })}>
            Allow for this session
          </Button>
        )}
        {request.alwaysLabel && (
          <Button
            size="lg"
            disabled={busy}
            data-permission-always
            data-tooltip={request.alwaysDetail ?? alwaysText(request.alwaysLabel)}
            onClick={() => void respond({ behavior: 'allow', always: true })}
            className="max-w-[min(20rem,100%)] min-w-0"
          >
            <span className="truncate">{alwaysText(request.alwaysLabel)}</span>
          </Button>
        )}
        {request.alwaysFolder && (
          <Button
            size="lg"
            disabled={busy}
            data-permission-always-folder={request.alwaysFolder}
            data-tooltip={`Add ${request.alwaysFolder} to its folders, so it reaches it without asking`}
            onClick={() => void respond({ behavior: 'allow', folder: true })}
            className="max-w-[min(20rem,100%)] min-w-0"
          >
            <span className="truncate">Always allow {tildify(request.alwaysFolder, home)}</span>
          </Button>
        )}
        <DenyButton label="Deny" busy={busy} onClick={deny} />
      </div>
      <FeedbackField value={feedback} onChange={setFeedback} onSubmit={deny} busy={busy} agent={agent} />
      <ErrorLine error={error} />
    </div>
  );
}

interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: Array<{ label: string; description?: string }>;
}

/** One answer as a row with its number key. Single choice rows are radios, multi-select rows checkboxes. */
export function OptionRow({
  n,
  label,
  description,
  checked,
  multi,
  tabbable,
  onSelect,
}: {
  n: number;
  label: string;
  description?: string;
  checked: boolean;
  multi: boolean;
  tabbable: boolean;
  onSelect(): void;
}) {
  return (
    <button
      type="button"
      role={multi ? 'checkbox' : 'radio'}
      aria-checked={checked}
      aria-keyshortcuts={n <= 9 ? String(n) : undefined}
      tabIndex={multi || checked || tabbable ? 0 : -1}
      onClick={onSelect}
      data-question-option={label}
      className={`flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left ${checked ? 'border-accent-ink/60 bg-accent/10' : 'border-border bg-card hover:bg-border/45'}`}
    >
      <span
        aria-hidden
        className={`flex size-5 shrink-0 items-center justify-center rounded-md border text-meta font-semibold tabular-nums ${checked ? 'border-accent-ink bg-accent text-on-accent' : 'border-border text-muted'}`}
      >
        {n <= 9 ? n : '·'}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-body leading-snug [overflow-wrap:anywhere]">{label}</span>
        {description && <span className="block text-meta text-muted [overflow-wrap:anywhere]">{description}</span>}
      </span>
      {multi && <CheckMark checked={checked} className="mt-0.5" />}
    </button>
  );
}

function AskUserQuestion({ request, titleId, cardRef }: CardProps) {
  const simple = useContext(SimpleChatContext) !== null;
  const { respond, busy, error } = useRespond(request);
  const agent = useAgentName(request.sessionId);
  const input = request.input as { questions?: Question[] };
  const questions = input.questions ?? [];
  // Kept in a store, not the card, so going to another session and back doesn't lose them.
  // `step` is the question the number keys answer; it moves on as you pick and with Enter.
  const { answers, other, step } = usePermissionDrafts((s) => s.questions.get(request.requestId) ?? EMPTY_QUESTION_DRAFT);
  const update = usePermissionDrafts((s) => s.updateQuestion);
  const setStep = (next: number) => update(request.requestId, () => ({ step: next }));
  const last = questions.length - 1;
  const current = questions[Math.min(step, last)];

  const toggle = (q: Question, label: string) =>
    update(request.requestId, (d) => ({ answers: { ...d.answers, [q.question]: toggleAnswer(d.answers[q.question] ?? [], label, q.multiSelect ?? false) } }));

  const final = (q: Question) => [...(answers[q.question] ?? []), ...(other[q.question]?.trim() ? [other[q.question]!.trim()] : [])];
  const complete = questions.every((q) => final(q).length > 0);

  const nextUnanswered = (from: number) => nextOpenQuestion(questions.map((q) => final(q).length > 0), from);
  /** One way to answer, for a click and a number key. A single choice that is the first answer moves on; changing or clearing an answer, or a multi-select, stays. */
  const choose = (qi: number, q: Question, label: string) => {
    const first = final(q).length === 0;
    toggle(q, label);
    setStep(qi);
    const next = !q.multiSelect && first ? nextUnanswered(qi) : undefined;
    if (next !== undefined) setStep(next);
  };
  /** Enter, and Enter in the answer field: on to the next open question, or send when none is left. */
  const advance = () => {
    const next = nextUnanswered(Math.min(step, last));
    if (next !== undefined) setStep(next);
    else submit();
  };

  // Bring the question you move on to into view, when it isn't (a tall card scrolls with the conversation).
  const fieldsets = useRef<Array<HTMLFieldSetElement | null>>([]);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) {
      moved.current = true;
      return;
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    fieldsets.current[Math.min(step, last)]?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [step, last]);
  const submit = () => {
    if (!complete) return;
    const result = Object.fromEntries(questions.map((q) => [q.question, final(q).join(', ')]));
    void respond({ behavior: 'allow', updatedInput: { ...(request.input as Record<string, never>), answers: result } });
  };
  const skip = () => void respond({ behavior: 'deny', message: DECLINED });

  useCardShortcuts(cardRef, 'question', current?.options.length ?? 0, busy, {
    allow: submit,
    deny: skip,
    pick: (index) => {
      const option = current?.options[index];
      if (!current || !option) return;
      choose(Math.min(step, last), current, option.label);
    },
    enter: advance,
  });

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-3"
      aria-labelledby={titleId}
      onSubmit={(e) => {
        e.preventDefault();
        advance();
      }}
    >
      <Header request={request} icon={<MessageCircleQuestion size={15} />} title={simple ? SIMPLE_QUESTION : permissionTitle(request, null, agent)} titleId={titleId} createdAt={request.createdAt} sub={request.agentId ? 'From a subagent' : null} />
      {questions.map((q, qi) => {
        const picked = answers[q.question] ?? [];
        const rows = q.options.map((option, i) => (
          <OptionRow
            key={option.label}
            n={i + 1}
            label={option.label}
            description={option.description}
            checked={picked.includes(option.label)}
            multi={q.multiSelect ?? false}
            tabbable={picked.length === 0 && i === 0}
            onSelect={() => choose(qi, q, option.label)}
          />
        ));
        // With several questions, a rail and a counter mark the one the number keys answer now. Questions you have answered
        // fade back (hover or focus brings them back); the ones still to come stay fully readable, as you read ahead.
        const several = questions.length > 1;
        const isCurrent = several && qi === step;
        const answered = final(q).length > 0;
        return (
          <fieldset
            key={q.question}
            ref={(el) => void (fieldsets.current[qi] = el)}
            className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 transition-opacity ${several ? `border-l-2 pl-3 ${isCurrent ? 'border-accent-ink' : 'border-border'}` : ''} ${several && answered && !isCurrent ? 'opacity-60 focus-within:opacity-100 hover:opacity-100' : ''}`}
            data-question-current={several ? isCurrent : undefined}
            onFocus={() => setStep(qi)}
          >
            <legend className="mb-1.5 max-w-full text-body font-medium [overflow-wrap:anywhere]">
              {several && <span className={`mr-2 text-meta tabular-nums ${isCurrent ? 'font-semibold text-accent-ink' : 'text-muted'}`}>{`${qi + 1} of ${questions.length}`}</span>}
              {q.header && !simple && <span className="mr-2 rounded bg-border/70 px-1.5 py-0.5 text-meta text-muted uppercase">{q.header}</span>}
              {q.question}
              {several && answered && (
                <span className="ml-2 inline-flex items-center gap-0.5 align-middle text-meta font-normal text-ok">
                  <Check size={12} aria-hidden />
                  Answered
                </span>
              )}
            </legend>
            {q.multiSelect ? (
              rows
            ) : (
              <RadioGroup label={q.question} className="grid gap-1.5">
                {rows}
              </RadioGroup>
            )}
            <input
              value={other[q.question] ?? ''}
              onChange={(e) => {
                const value = e.target.value;
                update(request.requestId, (d) => ({ other: { ...d.other, [q.question]: value } }));
              }}
              placeholder={q.multiSelect ? 'Something else (optional)' : 'Or type your own answer'}
              aria-label={`Your own answer to: ${q.question}`}
              className="field h-8 px-2.5 text-ui outline-none placeholder:text-faint"
            />
            {isCurrent && q.multiSelect && nextUnanswered(qi) !== undefined && (
              <div>
                <Button type="button" variant="quiet" size="sm" onClick={advance} data-question-next>
                  Next question
                </Button>
              </div>
            )}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="submit" variant="primary" size="lg" shortcut="permission.allow" disabled={busy || !complete}>
          Answer
        </Button>
        {current && current.options.length > 0 && !busy && (
          <span className="text-meta text-muted">
            {`Press 1${current.options.length > 1 ? ` to ${Math.min(9, current.options.length)}` : ''} to pick, Enter for ${nextUnanswered(Math.min(step, last)) !== undefined ? 'the next question' : 'send'}`}
          </span>
        )}
        <DenyButton label="Skip" busy={busy} onClick={skip} />
      </div>
      {!complete && !busy && step >= last && <p className="text-meta text-muted">{questions.length > 1 ? 'Answer every question to send.' : 'Pick an answer to send.'}</p>}
      <ErrorLine error={error} />
    </form>
  );
}

/**
 * Seshboard's approval card for one of its own tools (docs/seshboard-tools.md): Allow with the choices ticked, Open in
 * editor where an editor fits (the card waits for what you save or close there), or Deny.
 */
function ApprovalPermission({ request, card, titleId, cardRef }: CardProps & { card: ApprovalCard }) {
  const { respond, busy, error } = useRespond(request);
  const agent = useAgentName(request.sessionId);
  const simple = useContext(SimpleChatContext) !== null;
  const inline = useContext(CardLookContext).inline;
  const asks = request.title ?? `${agent} wants to use Seshboard`;
  const plain = useCardTitle(request, null, agent);
  const title = simple ? plain : asks;
  const [feedback, setFeedback] = useFeedbackDraft(request.requestId);
  const [ticked, setTicked] = useRequestField<Record<string, boolean>>(request.requestId, 'ticked', () => Object.fromEntries(card.options.map((o) => [o.key, o.checked])));
  const [picked, setPicked] = useRequestField<Record<string, string>>(request.requestId, 'picked', () => initialChoices(card));
  const editing = useApprovalEditor((s) => s.open?.requestId === request.requestId);
  const allowRef = useFocusIfIdle();
  const allow = () => void respond({ behavior: 'allow', updatedInput: approvalInput(ticked, picked) });
  const deny = () => void respond({ behavior: 'deny', message: feedback.trim() || DECLINED });
  useCardShortcuts(cardRef, 'tool', 0, busy || editing, { allow, deny });
  return (
    <div className={CARD_GRID} data-approval-card={card.kind}>
      <Header request={request} icon={<ShieldQuestion size={15} />} title={title} titleId={titleId} createdAt={request.createdAt} />
      <CardDetails what={asks}>
        {(simple || !inline) && request.description && <p className="text-ui text-muted [overflow-wrap:anywhere]">{request.description}</p>}
        <ApprovalBody card={card} ticked={ticked} onTick={(key, on) => setTicked((t) => ({ ...t, [key]: on }))} picked={picked} onPick={(key, value) => setPicked((p) => ({ ...p, [key]: value }))} />
      </CardDetails>
      {editing && <Notice tone="info">Open in the editor. Save there, or close it to deny.</Notice>}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button ref={allowRef} variant="primary" size="lg" shortcut="permission.allow" data-permission-allow disabled={busy || editing} onClick={allow}>
          {card.allowLabel}
        </Button>
        {request.alwaysLabel && (
          <Button
            size="lg"
            disabled={busy || editing}
            data-permission-always
            data-tooltip={alwaysText(request.alwaysLabel)}
            onClick={() => void respond({ behavior: 'allow', always: true, updatedInput: approvalInput(ticked, picked) })}
            className="max-w-[min(20rem,100%)] min-w-0"
          >
            <span className="truncate">{alwaysText(request.alwaysLabel)}</span>
          </Button>
        )}
        {card.editor && card.draft !== null && (
          <Button
            size="lg"
            icon={<PencilLine size={13} aria-hidden />}
            disabled={busy || editing}
            data-approval-editor
            data-tooltip="Change it in the editor first. Saving there answers this card."
            onClick={() => openApprovalEditor({ requestId: request.requestId, sessionId: request.sessionId, editor: card.editor!, draft: card.draft })}
          >
            Open in editor
          </Button>
        )}
        <DenyButton label="Deny" busy={busy || editing} onClick={deny} />
      </div>
      <FeedbackField value={feedback} onChange={setFeedback} onSubmit={deny} busy={busy || editing} agent={agent} />
      <ErrorLine error={error} />
    </div>
  );
}

function PlanApproval({ request, titleId, cardRef }: CardProps) {
  const { respond, busy, error } = useRespond(request);
  const agent = useAgentName(request.sessionId);
  const connection = useEngineConnection();
  const [feedback, setFeedback] = useFeedbackDraft(request.requestId);
  const plan = (request.input as { plan?: string }).plan ?? '';
  const approveWithEdits = async () => {
    // Only switch modes once the plan is really approved: a failed answer leaves the card up.
    if (!(await respond({ behavior: 'allow' }))) return;
    if (connection.status === 'connected') {
      await connection.client.call('session.setPermissionMode', { sessionId: request.sessionId, mode: 'acceptEdits' }).catch(() => {});
    }
  };
  const keepPlanning = () => void respond({ behavior: 'deny', message: feedback.trim() || DECLINED });
  useCardShortcuts(cardRef, 'plan', 0, busy, { allow: () => void approveWithEdits(), deny: keepPlanning });
  return (
    <div className={CARD_GRID}>
      <Header request={request} icon={<ClipboardList size={15} />} title={permissionTitle(request, null, agent)} titleId={titleId} createdAt={request.createdAt} sub={request.agentId ? 'From a subagent' : null} />
      <div className="max-h-[45vh] overflow-y-auto rounded-lg border border-border bg-bg px-3 py-2">
        <Markdown text={plan} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="lg" shortcut="permission.allow" disabled={busy} onClick={() => void approveWithEdits()} data-tooltip={`Start, and let ${midSentence(agent)} edit files without asking each time`}>
          Approve and accept edits
        </Button>
        <Button size="lg" disabled={busy} onClick={() => void respond({ behavior: 'allow' })} data-tooltip="Start, and ask before each file edit">
          Approve, ask before edits
        </Button>
        <DenyButton label="Keep planning" busy={busy} onClick={keepPlanning} />
      </div>
      <FeedbackField value={feedback} onChange={setFeedback} onSubmit={keepPlanning} busy={busy} agent={agent} />
      <ErrorLine error={error} />
    </div>
  );
}

/**
 * An MCP server asks you something mid-call: fill in its form and Accept, or open its page (in the system browser, never
 * the session's) with Open. Decline says no. A refused one (a secret, a field Seshboard can't show) offers Decline only.
 */
function ElicitationPermission({ request, card, titleId, cardRef }: CardProps & { card: ElicitationCard }) {
  const { respond, busy, error } = useRespond(request);
  const [values, setValues] = useRequestField<FormValues>(request.requestId, 'values', () => initialValues(card.fields));
  const [problem, setProblem] = useState<string | null>(null);
  const primaryRef = useFocusIfIdle();
  const decline = () => void respond({ behavior: 'deny', message: DECLINED });
  const accept = () => {
    if (card.refused) return;
    if (card.mode === 'url') {
      // The window's open handler hands web links to the system browser.
      window.open(card.url ?? '', '_blank', 'noopener,noreferrer');
      void respond({ behavior: 'allow' });
      return;
    }
    const answer = formAnswer(card.fields, values);
    if ('problem' in answer) return setProblem(answer.problem);
    void respond({ behavior: 'allow', updatedInput: answer.content });
  };
  // A form is a question: ⌘↵ sends it from inside a field, and Escape there keeps what you typed.
  useCardShortcuts(cardRef, card.mode === 'form' && !card.refused ? 'question' : 'tool', 0, busy, { allow: accept, deny: decline });
  return (
    <div className={CARD_GRID} data-elicitation-card={card.mode}>
      <Header request={request} icon={card.source === 'command' ? <SquareTerminal size={15} /> : <Plug size={15} />} title={request.title ?? `${card.server} has a question`} titleId={titleId} createdAt={request.createdAt} sub={request.description} />
      <ElicitationBody
        card={card}
        values={values}
        busy={busy}
        onChange={(key, value) => {
          setProblem(null);
          setValues((v) => ({ ...v, [key]: value }));
        }}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        {!card.refused && (
          <Button ref={primaryRef} variant="primary" size="lg" shortcut="permission.allow" disabled={busy} onClick={accept} data-elicitation-accept icon={card.mode === 'url' ? <ExternalLink size={13} aria-hidden /> : undefined}>
            {card.mode === 'url' ? 'Open' : 'Accept'}
          </Button>
        )}
        <DenyButton label="Decline" busy={busy} onClick={decline} />
      </div>
      <ErrorLine error={problem ?? error} />
    </div>
  );
}

/**
 * A pending permission prompt, rendered above the composer. It's a labelled region, so VoiceOver
 * users can jump to it; the session view announces it when it appears.
 */
export function PermissionCard({ request, cwd }: { request: PermissionRequest; cwd: string | null }) {
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  // Settings › Attention: a question or an OK, framed and labelled in its state's ink while its colour is on.
  const state = requestAttention(request.toolName);
  const colour = useStateColour(state);
  return (
    <section
      ref={cardRef}
      aria-labelledby={titleId}
      // A faint pink tint over the card colour, so the card reads as waiting on you in both themes.
      // The margin keeps the 4px ring inside the scrolling list that holds the cards.
      className={`min-w-0 rounded-xl ${colour ? `border-[1.5px] ${STATE_BORDER[state]}` : 'border border-warn/55'} bg-[color-mix(in_oklab,var(--color-warn)_5%,var(--color-card))] px-4 py-3 ring-4 ring-warn/10`}
      data-permission-request
      data-permission-session={request.sessionId}
      data-attention={state}
    >
      {colour && (
        <p className={`mb-1 text-meta font-semibold tracking-wider uppercase ${STATE_TEXT[state]}`} data-permission-label>
          {CARD_LABEL[state]}
        </p>
      )}
      <PermissionBody request={request} cwd={cwd} titleId={titleId} cardRef={cardRef} />
    </section>
  );
}

/** What a card asks and its answers, by kind: the logic every frame shares (above the message box, or inline). */
export function PermissionBody({ request, cwd, titleId, cardRef }: { request: PermissionRequest; cwd: string | null; titleId: string; cardRef: RefObject<HTMLElement | null> }) {
  if (request.toolName === 'AskUserQuestion') return <AskUserQuestion request={request} titleId={titleId} cardRef={cardRef} />;
  if (request.toolName === 'ExitPlanMode') return <PlanApproval request={request} titleId={titleId} cardRef={cardRef} />;
  if (request.approval) return <ApprovalPermission request={request} card={request.approval} titleId={titleId} cardRef={cardRef} />;
  // Keyed by request: a card that stays mounted (a job's or companion's question) starts the next form empty.
  if (request.elicitation) return <ElicitationPermission key={request.requestId} request={request} card={request.elicitation} titleId={titleId} cardRef={cardRef} />;
  return <ToolPermission request={request} cwd={cwd} titleId={titleId} cardRef={cardRef} />;
}
