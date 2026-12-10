import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, X } from 'lucide-react';
import { JOB_LANES, jobStatusWord } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { useReducedMotion } from '../../lib/useMedia.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { PanelResizeEdge, sidePanelClass } from '../transcript/PanelSize.tsx';
import type { JobCardRow, JobEchoRow } from './companionChatLayout.ts';
export { threadBeside, THREAD_SIDE_BY_SIDE } from './companionChatLayout.ts';
import { CHIP_DOT, type ChatJob } from './companionReplyState.ts';

/*
 * A companion's overview and a job's thread (#424, boards 14 and 15): each job as one card where it started, a one-line
 * echo at the bottom when something new came in, "Since you looked" above the message box, and the job's thread in a
 * pane beside the overview. The lane colour shows only in the card's and echo's stripe, the thread's bar and the chip's
 * square.
 */

/** A lane's light and dark values as CSS variables (styles.css picks one by the mode, under `data-lane`). */
export function laneVars(lane: number): CSSProperties {
  const { light, dark } = JOB_LANES[((lane % JOB_LANES.length) + JOB_LANES.length) % JOB_LANES.length]!;
  return { '--lane-light': light, '--lane-dark': dark } as CSSProperties;
}

/** What the overview's rows need from the session view. */
export interface CompanionOverviewValue {
  /** Every job the companion started, by its session id. */
  jobs: ReadonlyMap<string, ChatJob>;
  /** Opens a job's thread. */
  open(job: string): void;
  /** The job whose thread is open, or null. */
  openJob: string | null;
  /** What a job does now, for a card without a report yet (its row's last line). */
  nowLine(job: string): string | null;
  now: number;
}

export const CompanionOverviewContext = createContext<CompanionOverviewValue | null>(null);

/** The job's state: the dot in the state colour and its word. */
function JobState({ job }: { job: ChatJob }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-meta text-muted" data-job-state={job.state}>
      <span aria-hidden className={`size-1.5 rounded-full ${CHIP_DOT[job.status ?? 'none']}`} />
      {jobStatusWord(job)}
    </span>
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
  if (!overview || !job) return null;
  const line = row.latest ?? overview.nowLine(row.job) ?? 'Started';
  const open = overview.openJob === row.job;
  return (
    <button
      type="button"
      onClick={() => overview.open(row.job)}
      style={laneVars(job.lane)}
      aria-current={open || undefined}
      className={`relative my-0.5 flex w-full min-w-0 flex-col gap-0.5 rounded-xl py-2.5 pr-3 pl-4 text-left ${open ? 'bg-selected' : 'bg-text/6 hover:bg-text/10'} ${glow ? 'job-glow' : ''}`}
      data-lane={job.lane}
      data-companion-job-card={row.job}
      data-job-card-count={row.count}
      data-job-card-new={row.fresh || undefined}
      data-job-card-glow={glow ? (reduced ? 'still' : 'on') : undefined}
    >
      <Stripe />
      <span className="flex min-w-0 items-center gap-2">
        <ProjectIcon project={project} root={job.root} size={16} />
        <span className="min-w-0 flex-1 truncate text-body font-semibold text-text" data-job-card-title>
          {job.title}
        </span>
        <JobState job={job} />
      </span>
      <span className="truncate text-ui text-muted" data-job-card-line>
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
  );
}

/** A one-line echo at the bottom of the overview (board 15): "<Job> is <state> · <first line>", its age and Open thread. */
export function JobEcho({ row }: { row: JobEchoRow }) {
  const overview = useContext(CompanionOverviewContext);
  const job = overview?.jobs.get(row.job);
  const project = useProjects((s) => (job ? s.projects.get(job.root) : undefined));
  if (!overview || !job) return null;
  return (
    <button
      type="button"
      onClick={() => overview.open(row.job)}
      style={laneVars(job.lane)}
      className="relative flex w-full min-w-0 items-center gap-2 rounded-xl bg-text/6 py-1.5 pr-3 pl-4 text-left text-ui hover:bg-text/10"
      data-lane={job.lane}
      data-companion-job-echo={row.job}
    >
      <Stripe />
      <ProjectIcon project={project} root={job.root} size={14} />
      <span className="min-w-0 flex-1 truncate text-muted">
        <span className="font-semibold text-text">{job.title}</span> is {jobStatusWord(job).toLowerCase()}
        {row.line && ` · ${row.line}`}
      </span>
      <span className="shrink-0 text-meta text-muted tabular-nums">{shortAge(row.at, overview.now)}</span>
      <span className="shrink-0 text-meta text-link">Open thread</span>
    </button>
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
    <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-1.5 px-6 pb-1.5" role="group" aria-label="Since you looked" data-since-you-looked>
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
          <span className={`shrink-0 text-meta ${job.state === 'needs-you' ? 'text-warn' : job.state === 'running' ? 'text-accent-ink' : 'text-muted'}`}>{jobStatusWord(job)}</span>
        </button>
      ))}
    </div>
  );
}

/** A thread's header: the lane bar, the project's icon, the title, a line with its state and count, ↗ and ×. */
function ThreadHeader({ job, count, onOpenSession, onClose, back }: { job: ChatJob; count: number; onOpenSession(): void; onClose(): void; back: boolean }) {
  const project = useProjects((s) => s.projects.get(job.root));
  return (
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
  );
}

/** The thread's message box: "Reply about <job>", Enter sends, with "Also post in the overview" under it. */
function ThreadComposer({ job, top, alsoPost, onAlsoPost, onSend }: { job: ChatJob; top: ReactNode; alsoPost: boolean; onAlsoPost(on: boolean): void; onSend(text: string): Promise<boolean> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      if (await onSend(text)) setText('');
    } finally {
      setBusy(false);
    }
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };
  return (
    <div className="shrink-0 px-3 pt-1 pb-3" data-companion-thread-composer>
      {top}
      <div className="flex items-end gap-2">
        <label className="sr-only" htmlFor={`thread-box-${job.id}`}>
          Reply about {job.title}
        </label>
        <textarea
          id={`thread-box-${job.id}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          rows={2}
          placeholder={`Reply about ${job.title}`}
          className={`${FIELD} max-h-40 min-h-14 flex-1 resize-none px-2.5 py-1.5 text-body select-text`}
          data-companion-thread-box
        />
        <Button variant="primary" onClick={() => void submit()} disabled={!text.trim() || busy} aria-busy={busy} data-companion-thread-send>
          {busy ? 'Sending…' : 'Send'}
        </Button>
      </div>
      <Checkbox checked={alsoPost} onChange={onAlsoPost} className="mt-1.5 text-meta text-muted" dataAttrs={{ 'data-companion-thread-also-post': alsoPost ? 'on' : 'off' }}>
        Also post in the overview
      </Checkbox>
    </div>
  );
}

/**
 * A job's thread (board 14): beside the overview, about 420px wide and resizable, or in place of it in a narrow main
 * area (`back`). The header, the job's items in order (`children`), and its message box.
 */
export function ThreadPane({
  job,
  count,
  width,
  onWidth,
  back,
  alsoPost,
  onAlsoPost,
  composerTop,
  onSend,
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
  composerTop: ReactNode;
  onSend(text: string): Promise<boolean>;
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
      <ThreadComposer job={job} top={composerTop} alsoPost={alsoPost} onAlsoPost={onAlsoPost} onSend={onSend} />
    </aside>
  );
}
