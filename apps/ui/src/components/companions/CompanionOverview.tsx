import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Maximize2, Undo2, X } from 'lucide-react';
import { type CatchUp, type NamedCompanion } from '@seshboard/protocol/client';
import { JobReplyButton, jobReplyKey, jobReplyKeys, laneVars } from './JobReply.tsx';
import { shortAge } from '../../lib/format.ts';
import { useReducedMotion } from '../../lib/useMedia.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { keysFor } from '../../lib/shortcuts.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { companionColorVars } from './companionAsk.ts';
import { SmallHead } from './CompanionReplyParts.tsx';
import { jobCardLine, jobCardWord, startedLine, type StartedFrom } from './jobThread.ts';
import { liveLine } from '@seshboard/protocol/client';
import { useHosts } from '../../state/hostsStore.ts';
import { PanelResizeEdge, sidePanelClass } from '../transcript/PanelSize.tsx';
import { headerChips, type JobCardRow, type JobEchoRow, type MessageHeader } from './companionChatLayout.ts';
import { Popover } from '../ui/Popover.tsx';
export { threadBeside, THREAD_SIDE_BY_SIDE } from './companionChatLayout.ts';
import { CHIP_DOT, PR_TONE, type ChatJob } from './companionReplyState.ts';
import { Pill } from '../ui/Pill.tsx';
import { openWebLink } from '../../state/browserActions.ts';
import { jobPrLabel } from '@seshboard/protocol/client';
import type { FollowUpAction } from '../../state/jobReview.ts';
import { answersOnCard, jobAskLine } from './jobAsk.ts';
import { useAnswerJobAsk, useJobAsk } from './JobQuestionCard.tsx';
import { useQueuedCount } from './ThreadUpNext.tsx';
import { opensFromFrame } from './TrayCardFrame.tsx';
import { useRemoteJob } from './useRemoteJob.ts';
import { useSteadyValue } from '../../lib/useSteadyValue.ts';

/*
 * A companion's overview and a job's thread (#424, boards 14, 15 and 17): each job as one card where it started, a
 * one-line echo at the bottom when something new came in, the job in the header of the companion's messages about it,
 * and the job's thread in a pane beside the overview. The lane colour shows only in the card's and echo's stripe, the thread's bar and the chip's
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
  /** What a job was asked, or its note: its card's line before its session has a summary. */
  nowLine(job: string): string | null;
  /** A job's session's own end-of-turn summary (its catch-up card), or null: its card's line once a turn ends. */
  cardOf(job: string): CatchUp | null;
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

/** The review state's dot and words, as the sessions view draws a finished session you haven't read (To review). */
export const REVIEW_DOT = 'bg-unread';
export const REVIEW_TEXT = 'text-unread';

/** Whether a job waits for a look from you once finished: in review, or to follow up (read, with work pending). */
export const awaitsYou = (job: Pick<ChatJob, 'state'>): boolean => job.state === 'review' || job.state === 'follow-up';

/** A job's state dot: the sessions view's review colour while it is in review or to follow up, else its row status's. */
export const jobDot = (job: Pick<ChatJob, 'state' | 'status'>): string => (awaitsYou(job) ? REVIEW_DOT : CHIP_DOT[job.status ?? 'none']);

/** The job's state: the dot in the state colour and its word (In review, Working, Needs you…). */
function JobState({ job }: { job: ChatJob }) {
  return (
    <span className={`flex shrink-0 items-center gap-1.5 text-meta ${awaitsYou(job) ? REVIEW_TEXT : 'text-muted'}`} data-job-state={job.state} data-job-follow-up={job.followUp || undefined}>
      <span aria-hidden className={`size-1.5 rounded-full ${jobDot(job)}`} />
      {jobCardWord(job)}
    </span>
  );
}

/**
 * A job's line on its card and echo (board 16), from its session: what it does now while it runs (`liveLine`, the words
 * of its thread's "now" row), else its own end-of-turn summary.
 */
export function useJobLine(job: ChatJob | undefined, overview: CompanionOverviewValue | null): string {
  const localStep = useHosts((s) => (job ? s.hosts.get(job.id)?.step : undefined));
  // A job on a paired computer: its step and note as that computer lists it, and the catch-up it wrote there.
  const remote = useRemoteJob(job?.id);
  const step = remote.session ? remote.session.step : localStep;
  // What it does now, once it holds: a step of a few ms never flickers through the line.
  const live = useSteadyValue(job?.state === 'running' ? liveLine({ step }) : null);
  if (!job || !overview) return '';
  const card = remote.session ? remote.card : overview.cardOf(job.id);
  const fallback = overview.nowLine(job.id) ?? firstLine(remote.session?.note);
  return jobCardLine({ state: job.state, status: job.status, live, card, fallback });
}

const firstLine = (text: string | undefined): string | null => text?.split('\n').find((l) => l.trim())?.trim() ?? null;

/**
 * Under a job to review or to follow up (its card, its thread's header): the step still pending ("Not pushed") with the
 * app's action for it, Review later once read, and Done, which moves it to Done today at once.
 */
export function JobReviewBar({ job, actions, className = '' }: { job: ChatJob; actions: JobReviewActions; className?: string }) {
  if (!awaitsYou(job)) return null;
  const read = job.status !== 'unread';
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-1.5 ${className}`} data-job-review={job.id}>
      {job.pending && (
        <>
          <span className={`min-w-0 truncate text-meta font-semibold ${REVIEW_TEXT}`} data-job-pending={job.pending.kind}>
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
  const sessionLine = useJobLine(job, overview);
  // What waits in its session's Up next, from its thread, the session view or the phone.
  const queued = useQueuedCount(row.job);
  if (row.queued !== undefined) return <QueuedCard title={row.queued} />;
  if (!overview || !job) return null;
  // Its session's own line, never the companion's write-up: a later message from the companion doesn't change it.
  const line = ask ? jobAskLine(ask) : sessionLine;
  const inReview = job.state === 'review' && job.status === 'unread';
  const open = overview.openJob === row.job;
  return (
    // One frame for the card: the tint, the card's button, its Reply (on hover or focus, over the top edge) and, at its
    // foot, its answer while it asks you, else To review's buttons (a button can't hold buttons).
    <div
      style={laneVars(job.lane)}
      data-lane={job.lane}
      className={`group/job relative my-0.5 flex min-w-0 cursor-pointer flex-col rounded-xl ${open ? 'bg-selected' : 'bg-text/6 hover:bg-text/10'}`}
      // A click anywhere on the card opens its thread, the foot around its buttons too; its buttons do their own thing.
      // The keyboard reaches the thread through the card's button.
      onClick={(event) => opensFromFrame(event.target) && overview.open(row.job)}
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
            {row.lastAt !== null && ` · last ${shortAge(row.lastAt, overview.now)}`} · <span className="text-link">{inReview ? 'Open thread to review' : 'Open thread'}</span>
            {job.state === 'running' && <span data-job-card-live> · live</span>}
            {queued > 0 && <span data-job-card-queued={queued}> · {queued} queued</span>}
          </span>
          {row.fresh && (
            <span className="ml-auto shrink-0 rounded bg-warn/15 px-1.5 text-meta font-semibold text-warn" data-job-card-new-tag>
              NEW
            </span>
          )}
        </span>
      </button>
      <JobReplyButton job={row.job} title={job.title} onReply={overview.reply} />
      {/* Its session's pull request, under its line: opens it, as the session's header does. */}
      {job.pr && <JobPrChip job={row.job} pr={job.pr} />}
      {/* A job that asks you shows its answer; To review's and To follow up's actions are on its card in the job tray. */}
      {ask && <JobCardAnswer job={row.job} ask={ask} onAnswer={() => overview.openAtQuestion(row.job)} />}
    </div>
  );
}

/** The chip of a job's pull request on its card (board 16): "PR #212 · open", in its state's tone. */
function JobPrChip({ job, pr }: { job: string; pr: NonNullable<ChatJob['pr']> }) {
  return (
    <div className="-mt-1.5 flex min-w-0 pr-2 pb-2 pl-4" data-job-card-pr={pr.state}>
      <Pill tone={PR_TONE[pr.state]} onClick={() => openWebLink(pr.url, job)} data-tooltip="Open on GitHub" data-job-pr={pr.number}>
        {jobPrLabel(pr)}
      </Pill>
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
  const line = useJobLine(job, overview);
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
        {/* A finished job is ready for review (or to follow up); the others say what they are doing. */}
        {job.state === 'follow-up' ? (
          <>
            {' · '}
            <span className={REVIEW_TEXT} data-job-echo-state="follow-up">
              {jobCardWord(job)}
            </span>
          </>
        ) : job.state === 'review' ? (
          <span className={REVIEW_TEXT} data-job-echo-state="review">
            {' is ready for review'}
          </span>
        ) : (
          ` is ${jobCardWord(job).toLowerCase()}`
        )}
        {line && ` · ${line}`}
      </span>
      <span className="shrink-0 text-meta text-muted tabular-nums">{shortAge(row.at, overview.now)}</span>
      <span className="shrink-0 text-meta text-link">Open thread</span>
    </button>
    <JobReplyButton job={row.job} title={job.title} onReply={overview.reply} />
    </div>
  );
}

/** A clock time for a message's header ("9:44"). */
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** One job's chip in a message's header (board 17): a light lane tint and edge, the project icon, the title cut short. */
export function HeaderJobChip({ job, maxWidth, onOpen }: { job: ChatJob; maxWidth: number; onOpen(job: string): void }) {
  const project = useProjects((s) => s.projects.get(job.root));
  return (
    <button
      type="button"
      onClick={() => onOpen(job.id)}
      style={{ ...laneVars(job.lane), maxWidth }}
      data-lane={job.lane}
      aria-label={`About ${job.title}`}
      data-tooltip={job.title}
      className="flex h-6 min-w-0 items-center gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--lane)_45%,transparent)] bg-[color-mix(in_srgb,var(--lane)_12%,transparent)] px-1.5 text-ui font-normal hover:bg-[color-mix(in_srgb,var(--lane)_22%,transparent)]"
      data-header-job={job.id}
    >
      <ProjectIcon project={project} root={job.root} size={16} />
      <span className="min-w-0 truncate text-text">{job.title}</span>
    </button>
  );
}

/** "+n" in a header about three jobs or more: a small list of the others, each opening its thread. */
function HeaderMoreJobs({ jobs, onOpen }: { jobs: readonly ChatJob[]; onOpen(job: string): void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const rect = open ? ref.current?.getBoundingClientRect() : undefined;
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${jobs.length} more ${jobs.length === 1 ? 'job' : 'jobs'}`}
        className="flex h-6 shrink-0 items-center rounded-md bg-text/6 px-1.5 text-ui text-muted hover:bg-text/10 hover:text-text"
        data-header-more={jobs.length}
      >
        +{jobs.length}
      </button>
      {open && rect && (
        <Popover x={rect.left} y={rect.bottom + 4} width={280} anchor={ref} onClose={() => setOpen(false)} role="dialog" aria-label="More jobs" data-header-more-list>
          <ul className="p-1">
            {jobs.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  onClick={() => (setOpen(false), onOpen(job.id))}
                  style={laneVars(job.lane)}
                  data-lane={job.lane}
                  aria-label={`About ${job.title}`}
                  className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-ui hover:bg-border/45"
                  data-header-more-job={job.id}
                >
                  <span aria-hidden className="lane-fill size-2 shrink-0 rounded-[2px]" />
                  <span className="min-w-0 truncate">{job.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </>
  );
}

/**
 * The header of a companion's message about jobs (board 17): "Nova on [job] 9:44", one chip per job (two, then "+n"),
 * each opening its thread. A later message in the same run about the same jobs shows only its time, on hover.
 */
export function MessageJobHeader({ header, name, at }: { header: MessageHeader; name: string; at: number | null }) {
  const overview = useContext(CompanionOverviewContext);
  const known = header.jobs.flatMap((id) => {
    const job = overview?.jobs.get(id);
    return job ? [job] : [];
  });
  if (!overview || !known.length) return null;
  if (!header.first) {
    return at === null ? null : (
      <span className="pointer-events-none absolute top-0.5 right-full mr-2 text-meta whitespace-nowrap text-faint tabular-nums opacity-0 group-hover/reply-frame:opacity-100" data-message-time>
        {clock(at)}
      </span>
    );
  }
  const { shown, more, maxWidth } = headerChips(known.map((j) => j.id));
  const byId = new Map(known.map((j) => [j.id, j]));
  return (
    <p className="mb-1 flex min-w-0 items-center gap-1.5 text-meta" data-message-job-header={known.length}>
      <span className="shrink-0 font-semibold text-text">{name}</span>
      <span className="shrink-0 text-muted">on</span>
      {shown.map((id) => (
        <HeaderJobChip key={id} job={byId.get(id)!} maxWidth={maxWidth} onOpen={overview.open} />
      ))}
      {more.length > 0 && <HeaderMoreJobs jobs={more.map((id) => byId.get(id)!)} onOpen={overview.open} />}
      {at !== null && <span className="shrink-0 text-faint tabular-nums">{clock(at)}</span>}
    </p>
  );
}

/**
 * A thread's header (board 16): the lane bar, the project's icon, the title, a line with its state and project, ⤢ Open
 * full (the whole session inside the companion's view) and ×. A job to review has its pending step, Review later and
 * Done under it.
 */
function ThreadHeader({ job, onOpenSession, onClose, back }: { job: ChatJob; onOpenSession(): void; onClose(): void; back: boolean }) {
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
          <JobState job={job} />· {job.project}
        </span>
      </span>
      <Button variant="quiet" size="sm" icon={<Maximize2 size={13} aria-hidden />} data-tooltip="Open the whole session here" onClick={onOpenSession} data-companion-thread-open>
        Open full
      </Button>
      {!back && <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} aria-label="Close the thread" kbd="escape" onClick={onClose} data-companion-thread-close />}
    </header>
    {review && <JobReviewBar job={job} actions={review} className="pr-2 pb-2 pl-4" />}
    </div>
  );
}

/**
 * The pinned line under the header, in the companion's tint: its head, "Started by Nova from your message: “…”", and
 * See, which closes the thread and scrolls the overview to that message.
 */
function StartedByLine({ companion, from, onSee }: { companion: NamedCompanion; from: StartedFrom | null; onSee(key: string): void }) {
  return (
    <div className="mx-3 mb-1 flex min-w-0 shrink-0 items-center gap-1.5 rounded-lg bg-[color-mix(in_srgb,var(--companion)_12%,transparent)] py-1 pr-1 pl-2 text-meta" style={companionColorVars(companion.color)} data-companion-tint data-job-thread-started={from?.key ?? ''}>
      <span className="relative size-4 shrink-0" aria-hidden>
        <CompanionAvatar companion={companion} state="default" size={16} labelled={false} />
      </span>
      <span className="min-w-0 flex-1 truncate text-muted">
        <span className="text-text">{startedLine(companion.name, from)}</span>
        {from?.yours && from.excerpt && ` “${from.excerpt}”`}
      </span>
      {from && (
        <Button variant="quiet" size="sm" onClick={() => onSee(from.key)} data-tooltip="Show it in the overview" data-job-thread-see>
          See
        </Button>
      )}
    </div>
  );
}

/** Where the thread's message box sends: the session (by default), or the companion, about this job. */
export type ThreadTarget = 'session' | 'companion';

/** The switch above the thread's message box: "The session" or "Ask Nova instead", remembered per companion. */
function SendToSwitch({ companion, value, onChange }: { companion: NamedCompanion; value: ThreadTarget; onChange(value: ThreadTarget): void }) {
  return (
    <SegmentedControl<ThreadTarget>
      mode="radio"
      size="sm"
      label="Send to"
      className="mb-1.5"
      value={value}
      onChange={onChange}
      data-job-thread-send-to={value}
      segments={[
        { value: 'session', label: 'The session', data: { 'data-job-thread-target': 'session' } },
        { value: 'companion', label: `Ask ${companion.name} instead`, icon: <SmallHead companion={companion} />, kbd: keysFor('companion.thread-send-other'), data: { 'data-job-thread-target': 'companion' } },
      ]}
    />
  );
}

/**
 * A job's thread (board 16): beside the overview, about 420px wide and resizable, or in place of it in a narrow main
 * area (`back`). The header, the pinned line where it started, the session itself (`children`, `JobSessionThread`),
 * and its message box (`composer`) with the switch of where it sends.
 */
export function ThreadPane({
  job,
  companion,
  from,
  width,
  onWidth,
  back,
  target,
  onTarget,
  composer,
  question,
  upNext,
  onOpenSession,
  onSee,
  onClose,
  children,
}: {
  job: ChatJob;
  companion: NamedCompanion;
  /** The message it started from (`startedFrom`). */
  from: StartedFrom | null;
  width: number;
  onWidth(width: number): void;
  back: boolean;
  target: ThreadTarget;
  onTarget(target: ThreadTarget): void;
  /** Its message box: the chat's own composer, about this job, without the session's option chips. */
  composer: ReactNode;
  /** What the job's session asks you (`JobQuestionCard`), above the message box; null when nothing. */
  question?: ReactNode;
  /** The session's Up next (`ThreadUpNext`), just above the message box. */
  upNext?: ReactNode;
  onOpenSession(): void;
  /** See: closes the thread and scrolls the overview to the message with this key. */
  onSee(key: string): void;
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
      <ThreadHeader job={job} onOpenSession={onOpenSession} onClose={onClose} back={back} />
      <StartedByLine companion={companion} from={from} onSee={onSee} />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {question && (
        // The foot of the thread, always in sight: a long plan scrolls in its own box.
        <div className="-mb-1 max-h-[55%] shrink-0 overflow-y-auto px-3 pt-2 pb-1" data-companion-thread-question>
          {question}
        </div>
      )}
      {upNext && <div className="shrink-0 px-3 pt-1">{upNext}</div>}
      <div className="shrink-0 px-3 pt-1 pb-3" data-companion-thread-composer>
        <SendToSwitch companion={companion} value={target} onChange={onTarget} />
        {composer}
        <p className="mt-1.5 px-1 text-meta text-muted" data-job-thread-sees>
          {companion.name} sees what you send here
        </p>
      </div>
    </aside>
  );
}
