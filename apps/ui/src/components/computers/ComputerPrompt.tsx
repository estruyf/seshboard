import { useContext, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ClipboardList, MessageCircleQuestion, Plug, ShieldQuestion, SquareTerminal } from 'lucide-react';
import { plainPermission, type ElicitationCard, type PermissionDecision, type RemotePrompt } from '@seshboard/protocol/client';
import { CardDetails, DenyButton, ErrorLine, FeedbackField, OptionRow, SIMPLE_QUESTION, useCardShortcuts, Waiting } from '../session/PermissionCard.tsx';
import { ElicitationBody } from '../session/ElicitationCard.tsx';
import { formAnswer, initialValues, type FormValues } from '../session/elicitationForm.ts';
import { SimpleChatContext } from '../simple/SimpleChatContext.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { RadioGroup } from '../ui/Radio.tsx';
import { remoteDraftId, usePermissionDrafts, useRequestField } from '../../state/permissionDraftsStore.ts';
import { ComputerApproval } from './ComputerApproval.tsx';
import { DECLINED, promptKind, promptQuestions, promptSubject, promptTitle, questionDecision } from './computerPrompts.ts';
import { RemoteText } from './RemoteText.tsx';

type Respond = (decision: PermissionDecision) => Promise<boolean>;

/** The feedback typed on its card, shared by every place it shows. */
function useRemoteFeedback(prompt: RemotePrompt): [string, (text: string) => void] {
  const id = remoteDraftId(prompt);
  const feedback = usePermissionDrafts((s) => s.feedback.get(id) ?? '');
  return [feedback, (text) => usePermissionDrafts.getState().setFeedback(id, text)];
}

/**
 * What a session on another computer waits on, in the local permission card's layout and with its keys (⌘↵ allows,
 * Esc denies, number keys pick an answer): a command or an edit to allow, questions to answer, a plan to start,
 * Seshboard's approval card, or an MCP server's form.
 * The decisions are the ones the card on that computer sends; `respond` sends them there. The plan is shown as
 * remote text: nothing in it acts here.
 */
export function ComputerPrompt({ prompt, respond, agent = 'Claude', computerName, loadText }: { prompt: RemotePrompt; /** The computer it runs on, for what can only be done there. */ computerName: string; /** One text of its approval card in full (`approvalTextOf`). */ loadText(block: number): Promise<string>; respond(decision: PermissionDecision): Promise<boolean>; /** Who asks, by its short name (Codex); Claude by default. */ agent?: string }) {
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  // Shared by every card of the request: one in a companion's thread and one in its chat send one answer.
  const id = remoteDraftId(prompt);
  const busy = usePermissionDrafts((s) => s.answering.has(id));
  const send: Respond = async (decision) => {
    if (!usePermissionDrafts.getState().begin(id, decision.behavior === 'deny')) return false;
    const ok = await respond(decision);
    // Taken: the card goes with the next list, and a second click meanwhile would only say it was answered.
    if (!ok) usePermissionDrafts.getState().failed(id);
    return ok;
  };
  const kind = promptKind(prompt);
  return (
    <section
      ref={cardRef}
      aria-labelledby={titleId}
      tabIndex={-1}
      className="rounded-xl border border-warn/55 bg-[color-mix(in_oklab,var(--color-warn)_5%,var(--color-card))] px-4 py-3 ring-4 ring-warn/10"
      data-permission-request
      data-permission-session={prompt.sessionId}
      data-computer-prompt={prompt.requestId}
    >
      {prompt.approval ? (
        <div className="grid gap-2.5">
          <Header prompt={prompt} titleId={titleId} agent={agent} icon={<ShieldQuestion size={15} />} wrap />
          <ComputerApproval draftId={id} what={promptTitle(prompt, agent)} key={prompt.requestId} card={prompt.approval} alwaysLabel={prompt.alwaysLabel} computerName={computerName} loadText={loadText} cardRef={cardRef} busy={busy} respond={send} agent={agent} />
        </div>
      ) : prompt.elicitation ? (
        <Form key={prompt.requestId} card={prompt.elicitation} prompt={prompt} titleId={titleId} cardRef={cardRef} busy={busy} respond={send} agent={agent} />
      ) : kind === 'question' ? (
        <Questions prompt={prompt} titleId={titleId} cardRef={cardRef} busy={busy} respond={send} agent={agent} />
      ) : kind === 'plan' ? (
        <Plan prompt={prompt} titleId={titleId} cardRef={cardRef} busy={busy} respond={send} agent={agent} />
      ) : (
        <Tool prompt={prompt} titleId={titleId} cardRef={cardRef} busy={busy} respond={send} agent={agent} />
      )}
    </section>
  );
}

interface CardProps {
  prompt: RemotePrompt;
  titleId: string;
  cardRef: RefObject<HTMLElement | null>;
  busy: boolean;
  respond: Respond;
  agent: string;
}

/** The card's heading: in Simple chat the question in plain words, with what exactly it is about under Details. */
function usePromptTitle(prompt: RemotePrompt, agent: string): string {
  const simple = useContext(SimpleChatContext);
  const kind = promptKind(prompt);
  if (simple && kind === 'question') return SIMPLE_QUESTION;
  return (simple && kind === 'tool' && !prompt.elicitation && plainPermission(prompt.toolName, prompt.input, simple.places)) || promptTitle(prompt, agent);
}

function Header({ icon, prompt, titleId, agent, wrap = false }: { /** An approval card's title says what and which: never cut. */ wrap?: boolean; icon: ReactNode; prompt: RemotePrompt; titleId: string; agent: string }) {
  const title = usePromptTitle(prompt, agent);
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex size-6.5 shrink-0 items-center justify-center rounded-md bg-warn/15 text-warn" aria-hidden>
        {icon}
      </span>
      <h2 id={titleId} className={`min-w-0 flex-1 text-body font-semibold ${wrap ? '[overflow-wrap:anywhere]' : 'truncate'}`}>
        {title}
      </h2>
      <Waiting since={prompt.createdAt} />
    </div>
  );
}

/** Stays on the card in Simple chat too, outside Details: Allow approves more than it can show. */
const TRUNCATED = (
  <Notice tone="caution" data-permission-truncated>
    This is too long to show in full. Allow approves all of it.
  </Notice>
);

function Tool({ prompt, titleId, cardRef, busy, respond, agent }: CardProps) {
  const simple = useContext(SimpleChatContext) !== null;
  const [feedback, setFeedback] = useRemoteFeedback(prompt);
  const subject = promptSubject(prompt);
  const command = typeof (prompt.input as { command?: unknown } | null)?.command === 'string';
  const allow = () => void respond({ behavior: 'allow' });
  const deny = () => void respond({ behavior: 'deny', message: feedback.trim() || DECLINED });
  useCardShortcuts(cardRef, 'tool', 0, busy, { allow, deny });
  return (
    <div className="grid gap-2.5">
      <Header prompt={prompt} titleId={titleId} agent={agent} icon={command ? <SquareTerminal size={15} /> : <ShieldQuestion size={15} />} />
      {prompt.truncated && simple && TRUNCATED}
      <CardDetails what={promptTitle(prompt, agent)}>
        {subject && <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-bg px-3 py-2 font-mono text-ui whitespace-pre-wrap break-all select-text">{subject}</pre>}
        {prompt.truncated && !simple && TRUNCATED}
        {prompt.description && prompt.description.trim() !== subject.trim() && <p className="text-ui text-muted">{prompt.description}</p>}
        {simple && <pre className="max-h-56 overflow-auto rounded-lg bg-bg px-3 py-2 font-mono text-meta whitespace-pre-wrap text-muted select-text [overflow-wrap:anywhere]">{JSON.stringify(prompt.input, null, 2)}</pre>}
        {simple && prompt.alwaysLabel && <p className="text-meta text-muted [overflow-wrap:anywhere]">Always allow: {prompt.alwaysLabel}</p>}
      </CardDetails>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="lg" shortcut="permission.allow" disabled={busy} onClick={allow} data-computer-allow>
          Allow
        </Button>
        {prompt.alwaysLabel && (
          <Button size="lg" disabled={busy} onClick={() => void respond({ behavior: 'allow', always: true })} data-tooltip={prompt.alwaysLabel} className="max-w-80">
            <span className="truncate">Always allow</span>
          </Button>
        )}
        <DenyButton label="Deny" busy={busy} onClick={deny} />
      </div>
      <FeedbackField value={feedback} onChange={setFeedback} onSubmit={deny} busy={busy} agent={agent} />
    </div>
  );
}

/** An MCP server's form, as the card on that computer (`ElicitationPermission`): its answer is checked again there. */
function Form({ card, prompt, titleId, cardRef, busy, respond, agent }: CardProps & { card: ElicitationCard }) {
  const [values, setValues] = useRequestField<FormValues>(remoteDraftId(prompt), 'values', () => initialValues(card.fields));
  const [problem, setProblem] = useState<string | null>(null);
  const accept = () => {
    if (card.refused) return;
    const answer = formAnswer(card.fields, values);
    if ('problem' in answer) return setProblem(answer.problem);
    void respond({ behavior: 'allow', always: false, updatedInput: answer.content });
  };
  const decline = () => void respond({ behavior: 'deny', message: DECLINED, interrupt: false });
  useCardShortcuts(cardRef, card.refused ? 'tool' : 'question', 0, busy, { allow: accept, deny: decline });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5" data-elicitation-card={card.mode}>
      <Header prompt={prompt} titleId={titleId} agent={agent} icon={card.source === 'command' ? <SquareTerminal size={15} /> : <Plug size={15} />} wrap />
      {prompt.description && <p className="text-ui text-muted [overflow-wrap:anywhere]">{prompt.description}</p>}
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
          <Button variant="primary" size="lg" shortcut="permission.allow" disabled={busy} onClick={accept} data-computer-allow>
            Accept
          </Button>
        )}
        <DenyButton label="Decline" busy={busy} onClick={decline} />
      </div>
      <ErrorLine error={problem} />
    </div>
  );
}

function Questions({ prompt, titleId, cardRef, busy, respond, agent }: CardProps) {
  const simple = useContext(SimpleChatContext) !== null;
  const questions = promptQuestions(prompt);
  const [picks, setPicks] = useRequestField<Record<string, string[]>>(remoteDraftId(prompt), 'picks', () => ({}));
  const [step, setStep] = useRequestField(remoteDraftId(prompt), 'step', () => 0);
  const last = Math.max(0, questions.length - 1);
  const current = questions[Math.min(step, last)];
  const complete = questions.length > 0 && questions.every((q) => (picks[q.question] ?? []).length > 0);
  const choose = (qi: number, question: string, label: string, multi: boolean) => {
    setPicks((all) => {
      const picked = all[question] ?? [];
      return { ...all, [question]: multi ? (picked.includes(label) ? picked.filter((l) => l !== label) : [...picked, label]) : [label] };
    });
    setStep(!multi && qi < last ? qi + 1 : qi);
  };
  const submit = () => complete && void respond(questionDecision(prompt, picks));
  const skip = () => void respond({ behavior: 'deny', message: DECLINED });
  useCardShortcuts(cardRef, 'question', current?.options.length ?? 0, busy, {
    allow: submit,
    deny: skip,
    pick: (index) => {
      const option = current?.options[index];
      if (current && option) choose(Math.min(step, last), current.question, option.label, current.multiSelect === true);
    },
    enter: () => (step < last ? setStep(step + 1) : submit()),
  });
  return (
    <div className="grid gap-3">
      <Header prompt={prompt} titleId={titleId} agent={agent} icon={<MessageCircleQuestion size={15} />} />
      {questions.map((q, qi) => {
        const picked = picks[q.question] ?? [];
        const rows = q.options.map((option, i) => (
          <OptionRow
            key={option.label}
            n={i + 1}
            label={option.label}
            description={option.description}
            checked={picked.includes(option.label)}
            multi={q.multiSelect === true}
            tabbable={picked.length === 0 && i === 0}
            onSelect={() => choose(qi, q.question, option.label, q.multiSelect === true)}
          />
        ));
        return (
          <fieldset key={q.question} className="grid gap-1.5" onFocus={() => setStep(qi)}>
            <legend className="mb-1.5 text-body font-medium">
              {q.header && !simple && <span className="mr-2 rounded bg-border/70 px-1.5 py-0.5 text-meta text-muted uppercase">{q.header}</span>}
              {q.question}
            </legend>
            {q.multiSelect ? (
              rows
            ) : (
              <RadioGroup label={q.question} className="grid gap-1.5">
                {rows}
              </RadioGroup>
            )}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="lg" shortcut="permission.allow" disabled={busy || !complete} onClick={submit} data-computer-allow>
          Answer
        </Button>
        <DenyButton label="Skip" busy={busy} onClick={skip} />
      </div>
    </div>
  );
}

function Plan({ prompt, titleId, cardRef, busy, respond, agent }: CardProps) {
  const [feedback, setFeedback] = useRemoteFeedback(prompt);
  const [error, setError] = useState<string | null>(null);
  const plan = typeof (prompt.input as { plan?: unknown } | null)?.plan === 'string' ? (prompt.input as { plan: string }).plan : '';
  const start = () => void respond({ behavior: 'allow' }).then((ok) => !ok && setError('It wasn’t answered. Try again.'));
  const keepPlanning = () => void respond({ behavior: 'deny', message: feedback.trim() || 'Keep planning.' });
  useCardShortcuts(cardRef, 'plan', 0, busy, { allow: start, deny: keepPlanning });
  return (
    <div className="grid gap-2.5">
      <Header prompt={prompt} titleId={titleId} agent={agent} icon={<ClipboardList size={15} />} />
      <div className="max-h-[45vh] overflow-y-auto rounded-lg border border-border bg-bg px-3 py-2">
        <RemoteText text={plan} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="lg" shortcut="permission.allow" disabled={busy} onClick={start} data-computer-allow>
          Start
        </Button>
        <DenyButton label="Keep planning" busy={busy} onClick={keepPlanning} />
      </div>
      <FeedbackField value={feedback} onChange={setFeedback} onSubmit={keepPlanning} busy={busy} agent={agent} />
      <ErrorLine error={error} />
    </div>
  );
}
