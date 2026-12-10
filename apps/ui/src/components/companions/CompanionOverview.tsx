import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Undo2, X } from 'lucide-react';
import { jobStatusWord } from '@seshboard/protocol/client';
import { JobReplyButton, jobReplyKey, jobReplyKeys, laneVars } from './JobReply.tsx';
import { shortAge } from '../../lib/format.ts';
import { useReducedMotion } from '../../lib/useMedia.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { PanelResizeEdge, sidePanelClass } from '../transcript/PanelSize.tsx';
import type { JobCardRow, JobEchoRow } from './companionChatLayout.ts';
export { threadBeside, THREAD_SIDE_BY_SIDE } from './companionChatLayout.ts';
import { CHIP_DOT, type ChatJob } from './companionReplyState.ts';
import { STATE_FILL, STATE_TEXT } from '../attention/AttentionLook.tsx';
import type { FollowUpAction } from '../../state/jobReview.ts';
import { answersOnCard, jobAskLine } from './jobAsk.ts';
import { useAnswerJobAsk, useJobAsk } from './JobQuestionCard.tsx';

/*
 * A companion's overview and a job's thread (#424, boards 14 and 15): each job as one card where it started, a one-line
 * echo at the bottom when something new came in, "Since you looked" above the message box, and the job's thread in a
 * pane beside the overview. The lane colour shows only in the card's and echo's stripe, the thread's bar and the chip's
 * square.
 */

export { laneVars };

/** What the overview's rows need from the session view. */
export interface CompanionOverviewValue {
  /** Every job the companion started, by its session id. */
  jobs: ReadonlyMap<string, ChatJob>;
  /** Opens a job's thread. */
  open(job: string): void;
  /** Starts a reply about a job in the overview's message box (its card's Reply). */
  reply(job: string): void;
  /** Opens a job's thread at what it asks you, its question card focused. */
  openAtQuestion(job: string): void;
  /** The job whose thread is open, or null. */
  openJob: string | null;
  /** What a job does now, for a card without a report yet (its row's last line). */
  nowLine(job: string): string | null;
  now: number;
  /** To review's buttons: Done, Review later, and the pending step's own action (`useJobReview.ts`). */
  review?: JobReviewActions;
}

export interface JobReviewActions {
  done(job: string): void;
  later(job: string): void;
  followUp(job: string, action: FollowUpAction): void;
}

export const CompanionOverviewContext = createContext<CompanionOverviewValue | null>(null);

/** A job's state dot: the review colour of Settings › Attention while it is to review, else its row status's. */
export const jobDot = (job: Pick<ChatJob, 'state' | 'status'>): string => (job.state === 'review' ? STATE_FILL.review : CHIP_DOT[job.status ?? 'none']);

/** The job's state: the dot in the state colour and its word. */
function JobState({ job }: { job: ChatJob }) {
  return (
    <span className={`flex shrink-0 items-center gap-1.5 text-meta ${job.state === 'review' ? STATE_TEXT.review : 'text-muted'}`} data-job-state={job.state} data-job-follow-up={job.followUp || undefined}>
      <span aria-hidden className={`size-1.5 rounded-full ${jobDot(job)}`} />
      {jobStatusWord(job)}
    </span>
  );
}

/**
 * Under a job to review (its card, its thread's header): the step still pending ("Not pushed") with the app's action
 * for it, Review later once read, and Done, which moves it to Done today at once.
 */
export function JobReviewBar({ job, actions, className = '' }: { job: ChatJob; actions: JobReviewActions; className?: string }) {
  if (job.state !== 'review') return null;
  const read = job.status !== 'unread';
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-1.5 ${className}`} data-job-review={job.id}>
      {job.pending && (
        <>
          <span className={`min-w-0 truncate text-meta font-semibold ${STATE_TEXT.review}`} data-job-pending={job.pending.kind}>
            {job.pending.label}
          </span>
          <Button size="sm" onClick={() => actions.followUp(job.id, job.pending!.action)} data-job-pending-action={job.pending.action}>
            {job.pending.actionLabel}
          </Button>
        </>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {read && (
          <Button variant="quiet" size="sm" icon={<Undo2 size={13} aria-hidden />} onClick={() => actions.later(job.id)} data-tooltip="Back to To review, unread" data-job-review-later>
            Review later
          </Button>
        )}
        <Button variant="quiet" size="sm" icon={<Check size={13} aria-hidden />} onClick={() => actions.done(job.id)} data-tooltip="Move it to Done today" data-job-done>
          Done
        </Button>
      </span>
    </div>
  );
}

/** The 4px stripe on a card's or an echo's left edge, in the job's lane colour. */
const Stripe = () => <span aria-hidden className="lane-fill absolute inset-y-0 left-0 w-1 rounded-l-xl" data-lane-stripe />;

/**
 * A job's card in the overview, where it started (board 14): the lane stripe, its project and title, its state, one
 * line (the latest report's, or what it does now), and "n messages · last 2m · Open thread". NEW while something came
 * in that you haven't seen; a short glow when a report lands, in place.
 */
export function JobCard({ row }: { row: JobCardRow }) {
  const overview = useContext(CompanionOverviewContext);
  const job = overview?.jobs.get(row.job);
  const project = useProjects((s) => (job ? s.projects.get(job.root) : undefined));
  const reduced = useReducedMotion();
  // The glow: when its newest message changes while it is on screen, not when it first shows.
  const last = useRef(row.lastAt);
  const [glow, setGlow] = useState(false);
  useEffect(() => {
    if (row.lastAt === last.current) return;
    last.current = row.lastAt;
    setGlow(true);
    const timer = setTimeout(() => setGlow(false), 2_000);
    return () => clearTimeout(timer);
  }, [row.lastAt]);
  // What its session asks you: its title on the line, and Answer (or Allow and Not now) at the card's foot.
  const ask = useJobAsk(job ? row.job : null, job?.status === 'needs-you');
  if (row.queued !== undefined) return <QueuedCard title={row.queued} />;
  if (!overview || !job) return null;
  const line = ask ? jobAskLine(ask) : (row.latest ?? overview.nowLine(row.job) ?? 'Started');
  const open = overview.openJob === row.job;
  return (
    // One frame for the card: the tint, the card's button, its Reply (on hover or focus, over the top edge) and, at its
    // foot, its answer while it asks you, else To review's buttons (a button can't hold buttons).
    <div
      style={laneVars(job.lane)}
      data-lane={job.lane}
      className={`group/job relative my-0.5 flex min-w-0 flex-col rounded-xl ${open ? 'bg-selected' : 'bg-text/6 hover:bg-text/10'}`}
      data-job-card-frame={row.job}
      data-companion-job-wrap={row.job}
      data-job-card-state={job.state}
      data-job-card-wrap={ask ? row.job : undefined}
    >
      <Stripe />
      <button
        type="button"
        onClick={() => overview.open(row.job)}
        onKeyDown={jobReplyKey(overview.reply, row.job)}
        aria-current={open || undefined}
        aria-keyshortcuts={jobReplyKeys()}
        className={`relative flex w-full min-w-0 flex-col gap-0.5 rounded-xl py-2.5 pr-3 pl-4 text-left ${glow ? 'job-glow' : ''}`}
        data-lane={job.lane}
        data-companion-job-card={row.job}
        data-job-card-count={row.count}
        data-job-card-new={row.fresh || undefined}
        data-job-card-glow={glow ? (reduced ? 'still' : 'on') : undefined}
      >
        <span className="flex min-w-0 items-center gap-2">
          <ProjectIcon project={project} root={job.root} size={16} />
          <span className="min-w-0 flex-1 truncate text-body font-semibold text-text" data-job-card-title>
            {job.title}
          </span>
          <JobState job={job} />
        </span>
        <span className={`truncate text-ui ${ask ? 'text-warn' : 'text-muted'}`} data-job-card-line data-job-card-asks={ask ? ask.kind : undefined}>
          {line}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
          <span className="truncate">
            {row.count} {row.count === 1 ? 'message' : 'messages'}
            {row.lastAt !== null && ` · last ${shortAge(row.lastAt, overview.now)}`} · <span className="text-link">Open thread</span>
          </span>
          {row.fresh && (
            <span className="ml-auto shrink-0 rounded bg-warn/15 px-1.5 text-meta font-semibold text-warn" data-job-card-new-tag>
              NEW
            </span>
          )}
        </span>
      </button>
      <JobReplyButton job={row.job} title={job.title} onReply={overview.reply} />
      {/* A job that asks you shows its answer, never To review's buttons as well. */}
      {ask ? (
        <JobCardAnswer job={row.job} ask={ask} onAnswer={() => overview.openAtQuestion(row.job)} />
      ) : (
        overview.review && <JobReviewBar job={job} actions={overview.review} className="-mt-1 pr-2 pb-2 pl-4" />
      )}
    </div>
  );
}

/**
 * A start that waits in the queue (the focus limit or a usage limit): a quiet card where it was asked for, with no lane and no thread
 * yet. Once a slot frees and it starts, the job's own card takes its place.
 */
function QueuedCard({ title }: { title: string }) {
  return (
    <div className="my-0.5 flex w-full min-w-0 flex-col gap-0.5 rounded-xl bg-text/6 py-2.5 pr-3 pl-4" data-companion-job-queued={title}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-body font-semibold text-text">{title}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-meta text-muted" data-job-state="queued">
          <span aria-hidden className="size-1.5 rounded-full bg-faint" />
          Queued
        </span>
      </span>
      <span className="truncate text-ui text-muted">It waits in the queue and starts by itself.</span>
    </div>
  );
}

/**
 * The job card's answer, at its foot (beside the card's button, never in it): Allow and Not now for a plain
 * permission, Answer for the rest, which opens the thread at its card. It wraps in a narrow card.
 */
function JobCardAnswer({ job, ask, onAnswer }: { job: string; ask: NonNullable<ReturnType<typeof useJobAsk>>; onAnswer(): void }) {
  const answer = useAnswerJobAsk(job);
  const [busy, setBusy] = useState(false);
  const decide = async (allow: boolean) => {
    if (busy) return;
    setBusy(true);
    // Taken, the card goes with the request; refused, the buttons come back.
    if (!(await answer(ask, allow))) setBusy(false);
  };
  return (
    <div className="-mt-1 flex min-w-0 flex-wrap items-center justify-end gap-1.5 pr-2 pb-2 pl-4" data-job-card-answer>
      {answersOnCard(ask) ? (
        <>
          <Button size="sm" disabled={busy} onClick={() => void decide(false)} data-job-card-not-now>
            Not now
          </Button>
          <Button size="sm" variant="primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void decide(true)} data-job-card-allow>
            Allow
          </Button>
        </>
      ) : (
        <Button size="sm" variant="primary" onClick={onAnswer} data-job-card-answer-open>
          Answer
        </Button>
      )}
    </div>
  );
}

/** A one-line echo at the bottom of the overview (board 15): "<Job> is <state> · <first line>", its age and Open thread. */
export function JobEcho({ row }: { row: JobEchoRow }) {
  const overview = useContext(CompanionOverviewContext);
  const job = overview?.jobs.get(row.job);
  const project = useProjects((s) => (job ? s.projects.get(job.root) : undefined));
  if (!overview || !job) return null;
  return (
    <div className="group/job relative" data-job-echo-frame={row.job}>
    <button
      type="button"
      onClick={() => overview.open(row.job)}
      onKeyDown={jobReplyKey(overview.reply, row.job)}
      style={laneVars(job.lane)}
      aria-keyshortcuts={jobReplyKeys()}
      className="relative flex w-full min-w-0 items-center gap-2 rounded-xl bg-text/6 py-1.5 pr-3 pl-4 text-left text-ui hover:bg-text/10"
      data-lane={job.lane}
      data-companion-job-echo={row.job}
    >
      <Stripe />
      <ProjectIcon project={project} root={job.root} size={14} />
      <span className="min-w-0 flex-1 truncate text-muted">
        <span className="font-semibold text-text">{job.title}</span>
        {/* A finished job says To review (or Follow-up) as the card does; the others what it is doing. */}
        {job.state === 'review' ? (
          <>
            {' · '}
            <span className={STATE_TEXT.review} data-job-echo-state="review">
              {jobStatusWord(job)}
            </span>
          </>
        ) : (
          ` is ${jobStatusWord(job).toLowerCase()}`
        )}
        {row.line && ` · ${row.line}`}
      </span>
      <span className="shrink-0 text-meta text-muted tabular-nums">{shortAge(row.at, overview.now)}</span>
      <span className="shrink-0 text-meta text-link">Open thread</span>
    </button>
    <JobReplyButton job={row.job} title={job.title} onReply={overview.reply} />
    </div>
  );
}

/**
 * "Since you looked" (board 14): a slim row above the message box while something changed, one chip per job (its lane
 * square, title and state in the state colour), Needs you first, then the newest. A click opens its thread. Wraps, never
 * scrolls sideways.
 */
export function SinceYouLooked({ jobs, onOpen }: { jobs: readonly ChatJob[]; onOpen(job: string): void }) {
  if (!jobs.length) return null;
  return (
    // In the composer's column (TranscriptView), as the job filter row: its edges are the message box's and the notes'.
    <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5" role="group" aria-label="Since you looked" data-since-you-looked>
      <span className="text-meta text-muted">Since you looked</span>
      {jobs.map((job) => (
        <button
          key={job.id}
          type="button"
          onClick={() => onOpen(job.id)}
          style={laneVars(job.lane)}
          data-lane={job.lane}
          className="flex h-6 max-w-[14rem] min-w-0 items-center gap-1.5 rounded-md bg-text/6 px-2 text-ui hover:bg-text/10"
          data-tooltip={`${job.title} · ${jobStatusWord(job)}`}
          data-since-chip={job.id}
        >
          <span aria-hidden className="lane-fill size-2 shrink-0 rounded-[2px]" />
          <span className="min-w-0 truncate text-text">{job.title}</span>
          <span className={`shrink-0 text-meta ${job.state === 'needs-you' ? 'text-warn' : job.state === 'review' ? STATE_TEXT.review : job.state === 'running' ? 'text-accent-ink' : 'text-muted'}`}>{jobStatusWord(job)}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * A thread's header: the lane bar, the project's icon, the title, a line with its state and count, ↗ and ×. A job to
 * review has its pending step, Review later and Done under it.
 */
function ThreadHeader({ job, count, onOpenSession, onClose, back }: { job: ChatJob; count: number; onOpenSession(): void; onClose(): void; back: boolean }) {
  const project = useProjects((s) => s.projects.get(job.root));
  const review = useContext(CompanionOverviewContext)?.review;
  return (
    <div className="shrink-0" data-companion-thread-head>
    <header className="relative flex shrink-0 items-start gap-2 py-2.5 pr-2 pl-4" style={laneVars(job.lane)} data-lane={job.lane} data-companion-thread-header>
      <span aria-hidden className="lane-fill absolute top-2.5 bottom-2.5 left-1.5 w-[3px] rounded-full" data-lane-bar />
      {back && <Button variant="quiet" size="sm" iconOnly icon={<ArrowLeft size={14} aria-hidden />} aria-label="Back to the overview" onClick={onClose} data-companion-thread-back />}
      <span className="mt-0.5 shrink-0">
        <ProjectIcon project={project} root={job.root} size={18} />
      </span>
      <span className="grid min-w-0 flex-1">
        <h2 className="truncate text-ui font-semibold text-text" data-companion-thread-title>
          {job.title}
        </h2>
        <span className="flex min-w-0 items-center gap-1.5 truncate text-meta text-muted">
          <JobState job={job} />· {job.project} · {count} {count === 1 ? 'message' : 'messages'}
        </span>
      </span>
      <Button variant="quiet" size="sm" iconOnly icon={<ArrowUpRight size={14} aria-hidden />} aria-label="Open the session" data-tooltip="Open the session" onClick={onOpenSession} data-companion-thread-open />
      {!back && <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} aria-label="Close the thread" kbd="escape" onClick={onClose} data-companion-thread-close />}
    </header>
    {review && <JobReviewBar job={job} actions={review} className="pr-2 pb-2 pl-4" />}
    </div>
  );
}

/** Under the thread's message box: "Also post in the overview". */
function AlsoPost({ on, onChange }: { on: boolean; onChange(on: boolean): void }) {
  return (
    <Checkbox checked={on} onChange={onChange} className="mt-1.5 px-1 text-meta text-muted" dataAttrs={{ 'data-companion-thread-also-post': on ? 'on' : 'off' }}>
      Also post in the overview
    </Checkbox>
  );
}

/**
 * A job's thread (board 14): beside the overview, about 420px wide and resizable, or in place of it in a narrow main
 * area (`back`). The header, the job's items in order (`children`), and its message box (`composer`).
 */
export function ThreadPane({
  job,
  count,
  width,
  onWidth,
  back,
  alsoPost,
  onAlsoPost,
  composer,
  question,
  onOpenSession,
  onClose,
  children,
}: {
  job: ChatJob;
  count: number;
  width: number;
  onWidth(width: number): void;
  back: boolean;
  alsoPost: boolean;
  onAlsoPost(on: boolean): void;
  /** Its message box: the chat's own composer, about this job, without the session's option chips. */
  composer: ReactNode;
  /** What the job's session asks you (`JobQuestionCard`), above the message box; null when nothing. */
  question?: ReactNode;
  onOpenSession(): void;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label={`Thread: ${job.title}`}
      className={back ? 'relative flex min-w-0 flex-1 flex-col bg-bg' : sidePanelClass(false)}
      style={back ? undefined : { width }}
      data-companion-thread={job.id}
      data-companion-thread-mode={back ? 'replace' : 'beside'}
    >
      {!back && <PanelResizeEdge width={width} onWidth={onWidth} label="Resize the thread" />}
      <ThreadHeader job={job} count={count} onOpenSession={onOpenSession} onClose={onClose} back={back} />
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2" data-companion-thread-body>
        {children}
      </div>
      {question && (
        // The foot of the thread, always in sight: a long plan scrolls in its own box.
        <div className="-mb-1 max-h-[55%] shrink-0 overflow-y-auto px-3 pt-2 pb-1" data-companion-thread-question>
          {question}
        </div>
      )}
      <div className="shrink-0 px-3 pt-1 pb-3" data-companion-thread-composer>
        {composer}
        <AlsoPost on={alsoPost} onChange={onAlsoPost} />
      </div>
    </aside>
  );
}
