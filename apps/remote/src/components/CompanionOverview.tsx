import { ChevronLeft, CornerUpLeft } from 'lucide-react';
import { jobPrLabel, jobStatusWord, laneColor } from '@seshboard/protocol/remote-client';
import { PHONE_CHIP_DOT, type PhoneJob } from '../lib/companionReplies.ts';
import { age } from '../lib/groups.ts';
import { useDark } from './CompanionParts.tsx';

/*
 * A companion's overview on the phone (#424, board 14), as on the computer: each job as one card where it started, a
 * one-line echo at the bottom for what you haven't seen, a thread full screen with a back button, and "Since you
 * looked" over the message box. The lane colour shows only in the stripes and the chips' squares.
 */

const dot = (job: PhoneJob) => PHONE_CHIP_DOT[job.status] ?? 'bg-faint';

/** A job's card: the lane stripe, its title and project, its state, one line, and "n messages · last 2m · Open thread". */
/** The PR chip's colours by its state: an open pull request is a link, a merged one done, a closed one quiet. */
const PR_CHIP = { open: 'border-link/40 text-link', merged: 'border-ok/40 text-ok', closed: 'border-border text-muted' } as const;

export function PhoneJobCard({ job, count, line, lastAt, fresh, onOpen, onReply }: { job: PhoneJob; count: number; line: string | null; lastAt: number | null; fresh: boolean; onOpen: () => void; onReply?: () => void }) {
  const dark = useDark();
  return (
    <div className="relative" data-job-card-frame={job.id}>
    <button type="button" onClick={onOpen} className={`relative flex w-full min-w-0 flex-col gap-0.5 rounded-xl bg-text/6 pt-2.5 pr-3 pl-4 text-left active:bg-selected ${job.pr ? 'pb-10' : 'pb-2.5'}`} data-companion-job-card={job.id} data-lane={job.lane} data-job-card-new={fresh || undefined}>
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 rounded-l-xl" style={{ background: laneColor(job.lane, dark) }} data-lane-stripe />
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-body font-semibold text-text">{job.title}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-meta text-muted">
          <span aria-hidden className={`size-1.5 rounded-full ${dot(job)}`} />
          {jobStatusWord(job)}
        </span>
      </span>
      <span className="truncate text-ui text-muted">{line ?? job.project}</span>
      <span className={`flex min-w-0 items-center gap-1.5 text-meta text-muted ${onReply ? 'pr-16' : ''}`}>
        <span className="truncate">
          {count} {count === 1 ? 'message' : 'messages'}
          {lastAt !== null && ` · last ${age(lastAt, Date.now())}`} · <span className="text-link">Open thread</span>
        </span>
        {fresh && <span className="ml-auto shrink-0 rounded bg-warn/15 px-1.5 font-semibold text-warn">NEW</span>}
      </span>
    </button>
    {/* Its session's pull request: opens it (board 16). */}
    {job.pr && (
      <a href={job.pr.url} target="_blank" rel="noreferrer" className={`absolute bottom-1.5 left-4 inline-flex min-h-7 items-center rounded-full border px-2.5 text-meta ${PR_CHIP[job.pr.state]}`} data-job-card-pr={job.pr.state} data-job-pr={job.pr.number}>
        {jobPrLabel(job.pr)}
      </a>
    )}
    {/* Reply about this job in the overview's message box: a tap, since a phone has no hover. */}
    {onReply && (
      <button type="button" onClick={onReply} aria-label={`Reply about ${job.title}`} className="absolute right-1.5 bottom-1 flex min-h-8 items-center gap-1 rounded-md px-2 text-meta text-muted active:bg-selected" data-job-reply={job.id}>
        <CornerUpLeft className="size-3.5" aria-hidden />
        Reply
      </button>
    )}
    </div>
  );
}

/** An echo: "<Job> is <state> · <first line>", its age. */
export function PhoneJobEcho({ job, line, at, onOpen }: { job: PhoneJob; line: string | null; at: number; onOpen: () => void }) {
  const dark = useDark();
  return (
    <button type="button" onClick={onOpen} className="relative flex min-h-10 w-full min-w-0 items-center gap-2 rounded-xl bg-text/6 py-1.5 pr-3 pl-4 text-left text-ui active:bg-selected" data-companion-job-echo={job.id} data-lane={job.lane}>
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 rounded-l-xl" style={{ background: laneColor(job.lane, dark) }} />
      <span className="min-w-0 flex-1 truncate text-muted">
        <span className="font-semibold text-text">{job.title}</span> is {jobStatusWord(job).toLowerCase()}
        {line && ` · ${line}`}
      </span>
      <span className="shrink-0 text-meta text-muted tabular-nums">{age(at, Date.now())}</span>
    </button>
  );
}

/** The thread's header, full screen: back, the lane bar, the title and a line with its state and project. */
export function PhoneThreadHeader({ job, count, onBack }: { job: PhoneJob; count: number; onBack: () => void }) {
  const dark = useDark();
  return (
    <div className="flex min-w-0 items-center gap-2" data-companion-thread={job.id}>
      <button type="button" onClick={onBack} aria-label="Back to the overview" className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted active:bg-selected" data-companion-thread-back>
        <ChevronLeft className="size-5" aria-hidden />
      </button>
      <span aria-hidden className="w-[3px] shrink-0 self-stretch rounded-full" style={{ background: laneColor(job.lane, dark) }} data-lane-bar />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-ui font-semibold text-text">{job.title}</span>
        <span className="truncate text-meta text-muted">
          {jobStatusWord(job)} · {job.project} · {count} {count === 1 ? 'message' : 'messages'}
        </span>
      </span>
    </div>
  );
}

/** "Since you looked" over the message box: one row of chips that scrolls sideways (it is short-lived). */
export function PhoneSinceYouLooked({ jobs, onOpen }: { jobs: readonly PhoneJob[]; onOpen: (job: string) => void }) {
  const dark = useDark();
  if (!jobs.length) return null;
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto px-4 pb-1.5 [scrollbar-width:none]" role="group" aria-label="Since you looked" data-since-you-looked>
      <span className="shrink-0 text-meta text-muted">Since you looked</span>
      {jobs.map((job) => (
        <button key={job.id} type="button" onClick={() => onOpen(job.id)} className="flex min-h-8 max-w-[14rem] shrink-0 items-center gap-1.5 rounded-full bg-text/6 px-3 text-ui active:bg-selected" data-since-chip={job.id}>
          <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ background: laneColor(job.lane, dark) }} />
          <span className="min-w-0 truncate text-text">{job.title}</span>
          <span className={`shrink-0 text-meta ${job.state === 'needs-you' ? 'text-warn' : job.state === 'review' || job.state === 'follow-up' ? 'text-unread' : job.state === 'running' ? 'text-accent-ink' : 'text-muted'}`}>{jobStatusWord(job)}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Above the box in a job's own chat (board 16): where it sends, the session or its companion, as a segmented control.
 */
export function PhoneSendTo({ name, value, onChange }: { name: string; value: 'session' | 'companion'; onChange: (value: 'session' | 'companion') => void }) {
  return (
    <div role="radiogroup" aria-label="Send to" className="mx-4 mt-3 mb-1.5 inline-flex self-start rounded-lg bg-text/6 p-0.5" data-job-thread-send-to={value}>
      {(['session', 'companion'] as const).map((target) => (
        <button
          key={target}
          type="button"
          role="radio"
          aria-checked={value === target}
          onClick={() => onChange(target)}
          className={`min-h-9 rounded-md px-3 text-ui pointer-fine:min-h-7 ${value === target ? 'bg-card font-medium text-text shadow-sm' : 'text-muted'}`}
          data-job-thread-target={target}
        >
          {target === 'session' ? 'The session' : `Ask ${name} instead`}
        </button>
      ))}
    </div>
  );
}

/** Under a companion's message about jobs (board 16): "About" and a chip per job, its lane square and title, opening its chat. */
export function PhoneAboutChips({ jobs, onOpen }: { jobs: readonly PhoneJob[]; onOpen: (job: string) => void }) {
  const dark = useDark();
  if (!jobs.length) return null;
  return (
    <div className="-mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="About" data-about-chips={jobs.length}>
      <span className="text-meta text-muted">About</span>
      {jobs.map((job) => (
        <button key={job.id} type="button" onClick={() => onOpen(job.id)} className="flex min-h-8 max-w-[14rem] min-w-0 items-center gap-1.5 rounded-full bg-text/6 px-3 text-ui active:bg-selected" data-about-chip={job.id}>
          <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ background: laneColor(job.lane, dark) }} />
          <span className="min-w-0 truncate text-text">{job.title}</span>
        </button>
      ))}
    </div>
  );
}
