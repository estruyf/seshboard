import { useContext, useEffect, useId, useMemo, useRef, type RefObject } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { PermissionDecision, PermissionRequest, RemotePrompt } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useCompanionAnswers } from '../../state/companionAnswersStore.ts';
import { outcomeOf } from '../../state/companionQuestions.ts';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { ComputerPrompt } from '../computers/ComputerPrompt.tsx';
import { promptTitle } from '../computers/computerPrompts.ts';
import { approvalTextOf, respondRemote } from '../computers/remoteActions.ts';
import { RemoteLinkArea } from '../computers/RemoteLinkArea.tsx';
import { CardLookContext, PermissionBody, useCardTitle, useAgentName, Waiting, type CardLook } from '../session/PermissionCard.tsx';
import { SimpleChatContext } from '../simple/SimpleChatContext.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { AnsweredLine } from './CompanionQuestionCard.tsx';
import { jobAsk, jobAskId, jobAskLine, type JobAsk } from './jobAsk.ts';

/*
 * What a job a companion started asks you, where the companion flags it (#424): a card at the foot of the job's
 * thread, above its message box, and Answer (or Allow and Not now) on the job's card in the overview. The answers are
 * the session's own: `session.respond` here, the same call on the job's computer for a session there. The session's
 * own view keeps its card; an answer in either place clears both, since both read the same request.
 */

const DECLINED = 'The user declined this action.';

/** The job's open request (`jobAsk`), from this computer's requests and the other computers' lists. */
export function useJobAsk(job: string | null, needsYou = false): JobAsk | null {
  const permissions = useHosts((s) => s.permissions);
  const lists = useComputers((s) => s.lists);
  const status = useComputers((s) => s.status);
  return useMemo(() => {
    if (!job) return null;
    const computers = (status?.computers ?? []).map((c) => ({ id: c.id, name: c.name, connected: c.state === 'connected' }));
    return jobAsk(job, permissions.values(), lists, computers, needsYou);
  }, [job, permissions, lists, status, needsYou]);
}

/** The same, for any session: read when it is asked for, and again when a request comes or goes. */
export function useJobAsks(): (job: string) => JobAsk | null {
  const permissions = useHosts((s) => s.permissions);
  const lists = useComputers((s) => s.lists);
  const computers = useComputers((s) => s.status?.computers);
  return useMemo(() => {
    const known = (computers ?? []).map((c) => ({ id: c.id, name: c.name, connected: c.state === 'connected' }));
    return (job) => jobAsk(job, permissions.values(), lists, known, true);
  }, [permissions, lists, computers]);
}

/** Notes an answer for the line the card folds to ("Allowed · 12:04"). */
function noteAnswer(job: string, request: Pick<PermissionRequest, 'requestId' | 'createdAt' | 'toolName'>, decision: PermissionDecision, title: string): void {
  useCompanionAnswers.getState().add({ requestId: request.requestId, sessionId: job, askedAt: request.createdAt, at: Date.now(), outcome: outcomeOf(decision, request.toolName), title, context: null });
}

/**
 * Answers a job's request from its card in the overview (Allow, Not now): as the session's own card would, here or on
 * its computer. Resolves to whether it was taken.
 */
export function useAnswerJobAsk(): (job: string, ask: JobAsk, allow: boolean, said?: string) => Promise<boolean> {
  const connection = useEngineConnection();
  return async (job, ask, allow, said = DECLINED) => {
    if (connection.status !== 'connected' || ask.kind === 'unreachable') return false;
    const decision: PermissionDecision = allow ? { behavior: 'allow', always: false } : { behavior: 'deny', message: said };
    const request = ask.kind === 'local' ? ask.request : ask.prompt;
    if (ask.kind === 'remote') {
      if (!(await respondRemote(connection.client, ask.computerId, ask.prompt, decision))) return false;
    } else {
      try {
        await connection.client.call('session.respond', { requestId: ask.request.requestId, decision });
      } catch {
        return false;
      }
    }
    noteAnswer(job, request, decision, jobAskLine(ask));
    return true;
  };
}

/**
 * The card at the foot of a job's thread: the question, permission or plan the job's session waits on, with its own
 * answers, its "or tell Claude what to do instead" field and its keys. It scrolls into view and takes focus when its
 * thread was opened at it (`openAtQuestion`), and when it appears while nothing else has focus.
 */
export function JobQuestionCard({ chatSessionId, job, ask, onOpenSession }: { chatSessionId: string; job: string; ask: JobAsk; onOpenSession(): void }) {
  const cardRef = useRef<HTMLElement>(null);
  const id = jobAskId(ask);
  const wanted = useCompanionThread((s) => s.askFocus[chatSessionId] === job);
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    if (wanted) {
      card.scrollIntoView({ block: 'nearest' });
      card.focus({ preventScroll: true });
      useCompanionThread.getState().clearAskFocus(chatSessionId);
      return;
    }
    // Appearing on its own, it takes focus only while nothing has it: never from a message you are typing.
    const active = document.activeElement;
    if (!active || active === document.body) card.focus({ preventScroll: true });
  }, [wanted, id, chatSessionId]);
  return (
    <section
      ref={cardRef}
      role="group"
      aria-label="The job's question"
      tabIndex={-1}
      className="min-w-0 rounded-xl border border-border bg-card px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      data-job-question={id ?? 'unreachable'}
      data-job-question-kind={ask.kind}
      // The permission card's keys (⌘↵, Esc, number keys) look for these on the card itself.
      data-permission-request={ask.kind === 'local' || undefined}
      data-permission-session={ask.kind === 'local' ? ask.request.sessionId : undefined}
    >
      {ask.kind === 'local' ? (
        <LocalBody job={job} request={ask.request} cardRef={cardRef} />
      ) : ask.kind === 'remote' ? (
        <RemoteBody job={job} computerId={ask.computerId} computerName={ask.computerName} prompt={ask.prompt} />
      ) : (
        <div className="grid gap-2">
          <Notice tone="caution" data-job-question-unreachable>
            {ask.reason}
          </Notice>
          <Button size="sm" icon={<ArrowUpRight size={13} aria-hidden />} onClick={onOpenSession} className="w-fit" data-job-question-open>
            Open the session
          </Button>
        </div>
      )}
    </section>
  );
}

/** A request on this computer: the permission card's body, in the inline look (Allow and Not now). */
function LocalBody({ job, request, cardRef }: { job: string; request: PermissionRequest; cardRef: RefObject<HTMLElement | null> }) {
  const titleId = useId();
  const agent = useAgentName(request.sessionId);
  const hostCwd = useHosts((s) => s.hosts.get(job)?.cwd);
  const sessionCwd = useSessions((s) => s.sessions.get(job)?.cwd);
  const cwd = hostCwd ?? sessionCwd ?? null;
  const title = useCardTitle(request, cwd, agent);
  // Simple chat has what it says about the request under Details.
  const simple = useContext(SimpleChatContext) !== null;
  const context = request.description ?? request.decisionReason ?? null;
  const look = useMemo<CardLook>(() => ({ inline: true, onAnswered: (decision) => noteAnswer(job, request, decision, title) }), [job, request, title]);
  return (
    <>
      <div className="mb-2.5 flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-body leading-snug font-semibold text-text [overflow-wrap:anywhere]" data-job-question-title>
            {title}
          </h3>
          {context && !simple && <p className="mt-0.5 text-ui text-muted [overflow-wrap:anywhere]">{context}</p>}
        </div>
        <Waiting since={request.createdAt} />
      </div>
      <CardLookContext.Provider value={look}>
        <PermissionBody request={request} cwd={cwd} titleId={titleId} cardRef={cardRef} />
      </CardLookContext.Provider>
    </>
  );
}

/** A request on another computer: that computer's card (`ComputerPrompt`), answered there as its own view does. */
function RemoteBody({ job, computerId, computerName, prompt }: { job: string; computerId: string; computerName: string; prompt: RemotePrompt }) {
  const connection = useEngineConnection();
  const respond = async (decision: PermissionDecision): Promise<boolean> => {
    if (connection.status !== 'connected') return false;
    const ok = await respondRemote(connection.client, computerId, prompt, decision);
    if (ok) noteAnswer(job, prompt, decision, promptTitle(prompt));
    return ok;
  };
  return (
    <div className="grid gap-1.5">
      <p className="text-meta text-remote" data-job-question-computer>
        On {computerName}
      </p>
      <RemoteLinkArea computerId={computerId} sessionId={prompt.sessionId}>
        <ComputerPrompt
          prompt={prompt}
          respond={respond}
          computerName={computerName}
          loadText={(block) => (connection.status === 'connected' ? approvalTextOf(connection.client, computerId, prompt.requestId)(block) : Promise.reject(new Error('Not connected')))}
        />
      </RemoteLinkArea>
    </div>
  );
}

/** The questions of this job you answered from the companion, folded to a line each, at the foot of its thread. */
export function JobAnsweredLines({ job, pending }: { job: string; pending: string | null }) {
  const answers = useCompanionAnswers((s) => s.answers);
  const mine = useMemo(() => answers.filter((a) => a.sessionId === job && a.requestId !== pending), [answers, job, pending]);
  if (!mine.length) return null;
  return (
    <div className="grid gap-1 pt-3" data-job-question-answered-lines>
      {mine.map((a) => (
        <AnsweredLine key={a.requestId} answer={a} />
      ))}
    </div>
  );
}
