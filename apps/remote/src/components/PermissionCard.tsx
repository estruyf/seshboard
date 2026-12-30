import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, MessagesSquare } from 'lucide-react';
import { plainPermission, type PermissionDecision, type PlainPlaces, type RemoteApproval, type RemotePrompt } from '@seshboard/protocol/remote-client';
import { allowApproval, allowWithPicks, approvalBlocks, DECLINED, initialPicks, promptAsk, promptKind, promptText, toolLabel } from '../lib/prompts.ts';
import { editLines } from '../lib/transcript.ts';
import { answer } from './answer.ts';
import { useAskDraft } from './askDrafts.ts';
import { ChoiceChip } from './ChoiceChip.tsx';
import type { Client } from './Connected.tsx';
import { Markdown } from './Markdown.tsx';
import { Button, Kbd } from './ui.tsx';

interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: Array<{ label: string; description?: string }>;
}

/** The panel's heading: what Claude asks, as the card on the computer says it. */
export function promptTitle(prompt: RemotePrompt, agent = 'Claude'): string {
  const kind = promptKind(prompt);
  if (kind === 'question') return `${agent} has a question for you`;
  if (kind === 'plan') return `${agent} has a plan. Ready to start?`;
  return prompt.title ?? `Allow ${toolLabel(prompt.toolName)}?`;
}

/** The heading in Simple chat: the question in plain words. What exactly it allows is under Details on the same card. */
export function plainTitle(prompt: RemotePrompt, places: PlainPlaces, agent: string): string {
  const kind = promptKind(prompt);
  if (kind === 'question') return 'A question for you';
  return (kind === 'tool' && plainPermission(prompt.toolName, prompt.input, places)) || promptTitle(prompt, agent);
}

/** In Simple chat, what exactly a card allows, one tap away on the card itself; in Detailed it is simply there. */
function CardDetails({ plain, what, children }: { plain: boolean; /** The heading Detailed shows. */ what: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!plain) return children;
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} className="-ml-1.5 flex min-h-9 items-center gap-1 self-start rounded-lg px-1.5 text-ui text-muted active:bg-selected pointer-fine:min-h-7 pointer-fine:hover:bg-border/45" data-remote-prompt-details>
        <ChevronRight className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
        Details
      </button>
      {open && (
        <div id={id} className="flex flex-col gap-2" data-remote-prompt-exact>
          <p className="text-ui break-words text-muted">{what}</p>
          {children}
        </div>
      )}
    </>
  );
}

/**
 * The prompts a session waits on, docked above the message box so they never scroll away: a pink frame, "Claude needs
 * you", and the same choices as the card on the computer. The chevron folds it to one line to read the conversation
 * first; a new prompt opens it again. With more than one, "1 of 2" and arrows step through them. `about`: the thread of
 * a companion's chat a prompt belongs to, which the card names and opens.
 */
export function DockedPrompt({ prompts, client, sessionTitle, onGone, hints = false, typing = false, agent = 'Claude', computer, plain, about }: { about?: (prompt: RemotePrompt) => { name: string; open(): void } | null; /** Simple chat: plain words on the card, the exact request under Details. */ plain?: PlainPlaces | undefined; /** The computer's name, for what can only be done there. */ computer?: string | undefined; prompts: RemotePrompt[]; client: Client; sessionTitle: string | undefined; onGone: () => void; /** Who asks, by its short name (Codex); Claude by default. */ agent?: string; /** Key hints on the buttons (a wide screen). */ hints?: boolean; /** The keyboard is up: one line, so the message box stays above it. */ typing?: boolean }) {
  const [index, setIndex] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const seen = useRef(new Set<string>());
  const ids = prompts.map((p) => p.requestId).join(' ');

  useEffect(() => {
    if (prompts.some((p) => !seen.current.has(p.requestId))) setCollapsed(false);
    for (const p of prompts) seen.current.add(p.requestId);
    setIndex((i) => Math.min(i, Math.max(0, prompts.length - 1)));
    setBusy(false);
  }, [ids]);

  const prompt = prompts[Math.min(index, prompts.length - 1)];
  if (!prompt) return null;

  const respond = async (decision: PermissionDecision) => {
    if (!client || busy) return;
    setBusy(true);
    const result = await answer(client, prompt, decision, sessionTitle);
    if (result === 'failed') setBusy(false);
    if (result === 'gone') onGone();
  };
  const disabled = busy || !client;
  const thread = about?.(prompt) ?? null;

  // While you type, one line: a tap unfolds it and puts the keyboard away, so there is room to read it.
  if (typing) {
    return (
      <section aria-label={`${agent} needs you`} className="px-3 pt-2 sm:px-6" data-remote-prompt={prompt.requestId} data-remote-prompt-line>
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            setCollapsed(false);
            (document.activeElement as HTMLElement | null)?.blur();
          }}
          className="mx-auto flex min-h-11 w-full max-w-3xl items-center gap-2 rounded-xl border-2 border-warn bg-card px-3 text-left"
        >
          <span className="shrink-0 text-meta font-semibold text-warn">{agent} needs you</span>
          <span aria-hidden className="text-faint">
            ·
          </span>
          <span className="min-w-0 flex-1 truncate text-ui font-semibold">{plain ? plainTitle(prompt, plain, agent) : promptAsk(prompt)}</span>
          {prompts.length > 1 && <span className="shrink-0 text-meta text-muted tabular-nums">{prompts.length}</span>}
          <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
        </button>
      </section>
    );
  }

  return (
    <section aria-label={`${agent} needs you`} className="px-3 pt-2 sm:px-6" data-remote-prompt={prompt.requestId}>
      <div className="mx-auto flex max-h-[min(55dvh,32rem)] w-full max-w-3xl flex-col rounded-xl border-2 border-warn bg-card">
        <div className="flex shrink-0 items-center gap-2 py-1.5 pr-1.5 pl-3">
          <span className="rounded-md bg-warn/12 px-1.5 py-0.5 text-meta font-semibold text-warn">{agent} needs you</span>
          {collapsed && <span className="min-w-0 flex-1 truncate text-ui font-semibold">{plain ? plainTitle(prompt, plain, agent) : promptTitle(prompt, agent)}</span>}
          {!collapsed && <span className="flex-1" />}
          {prompts.length > 1 && (
            <span className="flex items-center text-meta text-muted tabular-nums" data-remote-prompt-pager>
              <Button variant="quiet" size="md" aria-label="Previous prompt" disabled={index === 0} onClick={() => setIndex(index - 1)} className="px-1.5!">
                <ChevronLeft className="size-4" aria-hidden />
              </Button>
              {index + 1} of {prompts.length}
              <Button variant="quiet" size="md" aria-label="Next prompt" disabled={index >= prompts.length - 1} onClick={() => setIndex(index + 1)} className="px-1.5!">
                <ChevronRight className="size-4" aria-hidden />
              </Button>
            </span>
          )}
          <Button variant="quiet" size="md" aria-label={collapsed ? 'Show the prompt' : 'Fold the prompt'} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)} className="px-2!" data-remote-prompt-fold>
            <ChevronDown className={`size-4 transition-transform ${collapsed ? 'rotate-180' : ''}`} aria-hidden />
          </Button>
        </div>
        {!collapsed && thread && (
          <button type="button" onClick={thread.open} className="mx-1.5 flex min-h-9 min-w-0 shrink-0 items-center gap-1.5 rounded-lg px-1.5 text-left text-ui text-muted active:bg-selected pointer-fine:min-h-7" data-remote-prompt-thread>
            <MessagesSquare className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">In the thread “{thread.name}”</span>
            <span className="ml-auto shrink-0 text-link">Open thread</span>
          </button>
        )}
        {!collapsed && (
          <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3">
            <PromptBody key={prompt.requestId} prompt={prompt} disabled={disabled} respond={respond} loadText={approvalTextFrom(client, prompt.requestId)} computer={computer} hints={hints} agent={agent} plain={plain} />
          </div>
        )}
      </div>
    </section>
  );
}

type Props = {
  prompt: RemotePrompt;
  disabled: boolean;
  respond: (decision: PermissionDecision) => Promise<void>;
  /** One text of an approval card in full (`approvalTextFrom`). */
  loadText: (block: number) => Promise<string>;
  /** The computer's name, for what can only be done there. */
  computer?: string | undefined;
  /** Key hints on the buttons: D, A, ↩ (a wide screen; the keys are in `Connected.tsx`). */
  hints?: boolean;
  /** On a card that has its own heading (the home view): no title, a question's options as chips. */
  compact?: boolean;
  /** Who asks, by its short name (Codex); Claude by default. */
  agent?: string;
  /** Simple chat (`plainTitle`): the question in plain words, what it exactly allows under Details. */
  plain?: PlainPlaces | undefined;
};

/** A prompt's choices: a tool's Deny, Always and Allow, a question's options, or a plan's Keep planning and Start. */
export function PromptBody(props: Props) {
  if (props.prompt.approval) return <Approval {...props} card={props.prompt.approval} />;
  const kind = promptKind(props.prompt);
  return kind === 'question' ? <Questions {...props} /> : kind === 'plan' ? <Plan {...props} /> : <ToolPrompt {...props} />;
}

/** Loads an approval card's long texts over this connection; `requestId` is the computer's own. */
export const approvalTextFrom = (client: Client, requestId: string) => async (block: number): Promise<string> => {
  if (!client) throw new Error('Not connected');
  return (await client.call('session.approvalText', { requestId, block })).text;
};

/**
 * Seshboard's approval card, as text: what it saves or starts, its texts in full, its ticks and pickers. The long texts
 * come when it opens, and Allow stays off until all of them are here, so nothing is approved unseen (the computer
 * checks the same). Open in editor needs the computer.
 */
function Approval({ prompt, card, disabled, respond, loadText, computer, hints, compact, agent = 'Claude', plain }: Props & { card: RemoteApproval }) {
  const [loaded, setLoaded] = useState<ReadonlyMap<number, string>>(new Map());
  const [failed, setFailed] = useState(false);
  const [ticked, setTicked] = useAskDraft<Record<string, boolean>>(prompt.requestId, 'ticked', () => Object.fromEntries(card.options.map((o) => [o.key, o.checked])));
  const [picks, setPicks] = useAskDraft(prompt.requestId, 'picks', () => initialPicks(card.choices));
  const [feedback, setFeedback] = useAskDraft(prompt.requestId, 'feedback', () => '');
  const latest = useRef(loadText);
  useEffect(() => void (latest.current = loadText));
  const missing = card.blocks.flatMap((b, i) => (b.text === null ? [i] : [])).join(' ');
  const load = useCallback(() => {
    setFailed(false);
    for (const block of missing.split(' ').filter(Boolean).map(Number)) latest.current(block).then((text) => setLoaded((all) => new Map(all).set(block, text)), () => setFailed(true));
  }, [missing]);
  useEffect(load, [load]);
  const blocks = [...(card.icon?.kind === 'svg' ? [{ label: 'Icon (SVG)', text: card.icon.svg }] : []), ...approvalBlocks(card, loaded)];
  const ready = blocks.every((b) => b.text !== null);
  const deny = () => void respond({ behavior: 'deny', message: feedback.trim() || DECLINED });
  return (
    <div className="flex flex-col gap-2" data-remote-approval={card.kind} data-remote-approval-ready={ready}>
      {compact ? <p className="text-ui font-semibold break-words">{promptTitle(prompt, agent)}</p> : <h2 className="text-title font-semibold break-words">{plain ? plainTitle(prompt, plain, agent) : promptTitle(prompt, agent)}</h2>}
      <CardDetails plain={plain !== undefined} what={promptTitle(prompt, agent)}>
      {card.description && <p className="text-ui text-muted break-words">{card.description}</p>}
      {card.lines.length > 0 && (
        <ul className="flex flex-col gap-1">
          {card.lines.map((line, i) => (
            <li key={i} className="text-ui break-words" style={{ paddingLeft: `${line.depth * 0.875}rem` }} data-remote-approval-line>
              {line.text}
              {line.detail && <span className="text-muted"> · {line.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {/* A canvas's icon, as text: its name, or its SVG in full. */}
      {card.icon?.kind === 'lucide' && <p className="text-ui">Icon · <span className="text-muted">{card.icon.name}</span></p>}
      {blocks.map((block, i) => (
        <div key={i} className="flex flex-col gap-1" data-remote-approval-block={block.label}>
          <span className="text-meta text-muted">{block.label}</span>
          {block.text === null ? <p className="rounded-lg bg-code p-2 text-ui text-muted">This text hasn’t arrived yet.</p> : <pre className="max-h-48 overflow-auto rounded-lg bg-code p-2 font-mono text-meta break-words whitespace-pre-wrap">{block.text}</pre>}
        </div>
      ))}
      </CardDetails>
      {(card.choices ?? []).map((choice) => (
        <div key={choice.key} className="flex items-center justify-between gap-3 text-ui" data-remote-prompt-choice={choice.key}>
          <span className="min-w-0 text-muted">{choice.label}</span>
          <ChoiceChip
            label={choice.label}
            face={choice.options.find((o) => o.value === picks[choice.key])?.label ?? choice.value}
            selected={picks[choice.key] ?? choice.value}
            options={choice.options.map((o) => ({ value: o.value, label: o.label, ...(o.detail ? { description: o.detail } : {}) }))}
            onPick={(value) => setPicks((now) => ({ ...now, [choice.key]: value }))}
            placement="above"
            disabled={disabled}
            hook={`prompt-${choice.key}`}
          />
        </div>
      ))}
      {card.options.map((option) => {
        const on = ticked[option.key] === true;
        return (
          <button
            key={option.key}
            type="button"
            role="checkbox"
            aria-checked={on}
            disabled={disabled}
            onClick={() => setTicked((now) => ({ ...now, [option.key]: !on }))}
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${on ? 'border-accent-ink bg-accent/15' : 'border-edge hover:border-faint hover:bg-border/45'}`}
            data-remote-approval-option={option.key}
          >
            <span aria-hidden className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border ${on ? 'border-accent-ink text-accent-ink' : 'border-edge'}`}>
              {on && <Check className="size-3" />}
            </span>
            <span className="min-w-0">
              <span className="block text-body break-words">{option.label}</span>
              {option.detail && <span className="block text-meta text-muted break-words">{option.detail}</span>}
            </span>
          </button>
        );
      })}
      {!ready && (
        <p role="status" className="flex items-center gap-2 text-ui text-warn" data-remote-approval-incomplete>
          <span className="min-w-0 flex-1">
            {failed ? 'Some of the text didn’t arrive.' : 'Loading the rest of the text…'} {card.allowLabel} works once all of it is here.
          </span>
          {failed && (
            <Button size="md" onClick={load}>
              Try again
            </Button>
          )}
        </p>
      )}
      <input value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder={`Or deny and tell ${agent} what to do instead`} aria-label={`What ${agent} should do instead`} className="field min-h-11 px-3 text-body pointer-fine:min-h-8" data-remote-approval-feedback />
      {card.editor && <p className="text-meta text-muted">Open in editor on {computer ?? 'your computer'}</p>}
      {/* Simple chat has the description under Details: what Always allow covers stays in sight. */}
      {plain && prompt.alwaysLabel && <p className="text-meta text-muted [overflow-wrap:anywhere]">Always allow: {prompt.alwaysLabel}</p>}
      <div className="flex gap-2 pt-1">
        <Button variant="danger" disabled={disabled} onClick={deny} className={prompt.alwaysLabel ? 'px-4!' : 'flex-1'} data-remote-deny>
          Deny
          {hints && <Kbd shortcut="d" />}
        </Button>
        {prompt.alwaysLabel && (
          <Button disabled={disabled || !ready} onClick={() => void respond(allowApproval(ticked, picks, true))} aria-label={`Always allow: ${prompt.alwaysLabel}`} className="min-w-0 flex-1 px-3!" data-remote-always>
            <span className="truncate">Always allow</span>
          </Button>
        )}
        <Button variant="primary" disabled={disabled || !ready} onClick={() => void respond(allowApproval(ticked, picks))} className={prompt.alwaysLabel ? 'px-5!' : 'flex-[2]'} data-remote-allow>
          {card.allowLabel}
          {hints && <Kbd shortcut="a" tone="on-accent" />}
        </Button>
      </div>
    </div>
  );
}

function ToolPrompt({ prompt, disabled, respond, hints, compact, agent = 'Claude', plain }: Props) {
  const diff = editLines(prompt.toolName, prompt.input);
  // The card's pickers (the tool a pipeline's steps run with), text only, starting on the computer's own default.
  const choices = prompt.choices ?? [];
  const [picks, setPicks] = useAskDraft(prompt.requestId, 'picks', () => initialPicks(prompt.choices));
  return (
    <div className="flex flex-col gap-2">
      {!compact && <h2 className="text-title font-semibold">{plain ? plainTitle(prompt, plain, agent) : promptTitle(prompt, agent)}</h2>}
      <CardDetails plain={plain !== undefined} what={promptTitle(prompt, agent)}>
      {prompt.detail && <p className="text-ui font-medium break-words">{prompt.detail}</p>}
      {prompt.description && <p className="text-ui text-muted">{prompt.description}</p>}
      {/* All of it, every line: Allow approves all of it. */}
      <pre className="max-h-48 overflow-auto rounded-lg bg-code p-2 font-mono text-meta break-words whitespace-pre-wrap" data-remote-prompt-text>
        {diff ? diff.map((line, i) => <div key={i} className={line.kind === '+' ? 'bg-diff-added' : 'bg-diff-removed'}>{`${line.kind} ${line.text}`}</div>) : promptText(prompt)}
      </pre>
      {/* Simple chat's question leaves out the fields its one line doesn't name: here is all of it. */}
      {plain && <pre className="max-h-48 overflow-auto rounded-lg bg-code p-2 font-mono text-meta break-words whitespace-pre-wrap text-muted">{JSON.stringify(prompt.input, null, 2)}</pre>}
      {plain && prompt.alwaysLabel && <p className="text-meta break-words text-muted">Always allow: {prompt.alwaysLabel}</p>}
      </CardDetails>
      {prompt.truncated && <p className="text-meta text-warn">This is too long to show in full. Allow approves all of it.</p>}
      {choices.map((choice) => (
        <div key={choice.key} className="flex items-center justify-between gap-3 text-ui" data-remote-prompt-choice={choice.key}>
          <span className="min-w-0 text-muted">{choice.label}</span>
          <ChoiceChip
            label={choice.label}
            face={choice.options.find((o) => o.value === picks[choice.key])?.label ?? choice.value}
            selected={picks[choice.key] ?? choice.value}
            options={choice.options.map((o) => ({ value: o.value, label: o.label, ...(o.detail ? { description: o.detail } : {}) }))}
            onPick={(value) => setPicks((now) => ({ ...now, [choice.key]: value }))}
            placement="above"
            disabled={disabled}
            hook={`prompt-${choice.key}`}
          />
        </div>
      ))}
      <div className="flex gap-2 pt-1">
        {/* With Always allow, Deny and Allow take what their word needs and Always the rest, so its label fits a phone. */}
        <Button variant="danger" disabled={disabled} onClick={() => void respond({ behavior: 'deny', message: DECLINED })} className={prompt.alwaysLabel ? 'px-4!' : 'flex-1'} data-remote-deny>
          Deny
          {hints && <Kbd shortcut="d" />}
        </Button>
        {prompt.alwaysLabel && (
          <Button disabled={disabled} onClick={() => void respond({ behavior: 'allow', always: true })} className="min-w-0 flex-1 px-3!" data-remote-always>
            <span className="truncate">{prompt.alwaysLabel}</span>
          </Button>
        )}
        <Button variant="primary" disabled={disabled} onClick={() => void respond(allowWithPicks(picks, prompt.choices))} className={prompt.alwaysLabel ? 'px-5!' : 'flex-[2]'} data-remote-allow>
          Allow
          {hints && <Kbd shortcut="a" tone="on-accent" />}
        </Button>
      </div>
    </div>
  );
}

function Questions({ prompt, disabled, respond, hints, compact, agent = 'Claude', plain }: Props) {
  const questions = ((prompt.input as { questions?: Question[] } | null)?.questions ?? []).filter((q) => q && typeof q.question === 'string');
  const [answers, setAnswers] = useAskDraft<Record<string, string[]>>(prompt.requestId, 'answers', () => ({}));
  const [other, setOther] = useAskDraft<Record<string, string>>(prompt.requestId, 'other', () => ({}));
  const final = (q: Question) => [...(answers[q.question] ?? []), ...(other[q.question]?.trim() ? [other[q.question]!.trim()] : [])];
  const complete = questions.length > 0 && questions.every((q) => final(q).length > 0);
  const toggle = (q: Question, label: string) =>
    setAnswers((current) => {
      const picked = current[q.question] ?? [];
      return { ...current, [q.question]: q.multiSelect ? (picked.includes(label) ? picked.filter((l) => l !== label) : [...picked, label]) : [label] };
    });
  const submit = () => {
    const result = Object.fromEntries(questions.map((q) => [q.question, final(q).join(', ')]));
    void respond({ behavior: 'allow', updatedInput: { ...(prompt.input as Record<string, never>), answers: result } });
  };
  return (
    <div className="flex flex-col gap-3">
      {!compact && <h2 className="text-title font-semibold">{plain ? plainTitle(prompt, plain, agent) : promptTitle(prompt, agent)}</h2>}
      {questions.map((q) => (
        <fieldset key={q.question} className={compact ? 'flex flex-wrap gap-1.5' : 'flex flex-col gap-2'}>
          <legend className="pb-1 text-body">{q.question}</legend>
          {q.options.map((option) => {
            const picked = (answers[q.question] ?? []).includes(option.label);
            if (compact)
              return (
                <button
                  key={option.label}
                  type="button"
                  role={q.multiSelect ? 'checkbox' : 'radio'}
                  aria-checked={picked}
                  title={option.description}
                  onClick={() => toggle(q, option.label)}
                  className={`min-h-7 rounded-full border px-3 text-ui transition-colors ${picked ? 'border-accent-ink bg-accent/15 font-semibold' : 'border-edge hover:border-faint hover:bg-border/45'}`}
                >
                  {option.label}
                </button>
              );
            return (
              <button
                key={option.label}
                type="button"
                role={q.multiSelect ? 'checkbox' : 'radio'}
                aria-checked={picked}
                onClick={() => toggle(q, option.label)}
                className={`rounded-lg border px-3 py-2 text-left transition-colors ${picked ? 'border-accent-ink bg-accent/15' : 'border-edge hover:border-faint hover:bg-border/45 active:bg-selected'}`}
              >
                <span className="block text-body">{option.label}</span>
                {option.description && <span className="block text-meta text-muted">{option.description}</span>}
              </button>
            );
          })}
          <input
            value={other[q.question] ?? ''}
            onChange={(event) => setOther((current) => ({ ...current, [q.question]: event.target.value }))}
            onKeyDown={(event) => {
              // ↩ answers once every question has one, as the hint on Answer says.
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && complete && !disabled) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={q.multiSelect ? 'Something else (optional)' : 'Or type your own answer'}
            className={`field px-3 text-body ${compact ? 'min-h-7 w-full basis-full' : 'min-h-11 pointer-fine:min-h-8'}`}
          />
        </fieldset>
      ))}
      <div className="flex gap-2">
        <Button disabled={disabled} onClick={() => void respond({ behavior: 'deny', message: DECLINED })} className="flex-1" data-remote-deny>
          Skip
          {hints && <Kbd shortcut="d" />}
        </Button>
        <Button variant="primary" disabled={disabled || !complete} onClick={submit} className="flex-[2]" data-remote-answer>
          Answer
          {hints && <Kbd shortcut="enter" tone="on-accent" />}
        </Button>
      </div>
    </div>
  );
}

function Plan({ prompt, disabled, respond, hints, compact, agent }: Props) {
  const plan = (prompt.input as { plan?: unknown } | null)?.plan;
  return (
    <div className="flex flex-col gap-2">
      {!compact && <h2 className="text-title font-semibold">{promptTitle(prompt, agent)}</h2>}
      {typeof plan === 'string' && (
        <div className="max-h-72 overflow-auto rounded-lg bg-code p-3">
          <Markdown text={plan} />
        </div>
      )}
      {!compact && <p className="text-meta text-muted">To change it, say what in the message box below.</p>}
      <div className="flex gap-2">
        <Button disabled={disabled} onClick={() => void respond({ behavior: 'deny', message: DECLINED })} className="flex-1" data-remote-deny>
          Keep planning
          {hints && <Kbd shortcut="d" />}
        </Button>
        <Button variant="primary" disabled={disabled} onClick={() => void respond({ behavior: 'allow' })} className="flex-[2]" data-remote-allow>
          Start
          {hints && <Kbd shortcut="a" tone="on-accent" />}
        </Button>
      </div>
    </div>
  );
}
