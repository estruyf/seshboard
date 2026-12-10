import { Check, ChevronLeft, CornerUpLeft } from 'lucide-react';
import { jobStatusWord, laneColor } from '@seshboard/protocol/remote-client';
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
export function PhoneJobCard({ job, count, line, lastAt, fresh, onOpen, onReply }: { job: PhoneJob; count: number; line: string | null; lastAt: number | null; fresh: boolean; onOpen: () => void; onReply?: () => void }) {
  const dark = useDark();
  return (
    <div className="relative" data-job-card-frame={job.id}>
    <button type="button" onClick={onOpen} className="relative flex w-full min-w-0 flex-col gap-0.5 rounded-xl bg-text/6 py-2.5 pr-3 pl-4 text-left active:bg-selected" data-companion-job-card={job.id} data-lane={job.lane} data-job-card-new={fresh || undefined}>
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
          <span className={`shrink-0 text-meta ${job.state === 'needs-you' ? 'text-warn' : job.state === 'review' ? 'text-unread' : job.state === 'running' ? 'text-accent-ink' : 'text-muted'}`}>{jobStatusWord(job)}</span>
        </button>
      ))}
    </div>
  );
}

/** Under the box in a job's thread: "Also post in the overview", a checkbox the whole row toggles. */
export function PhoneAlsoPost({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-10 items-center gap-2 px-4 pb-1 text-meta text-muted pointer-fine:min-h-8" data-companion-thread-also-post={on ? 'on' : 'off'}>
      <span aria-hidden className={`flex size-4 shrink-0 items-center justify-center rounded border ${on ? 'border-accent-ink bg-accent text-on-accent' : 'border-border'}`}>
        {on && <Check className="size-3" />}
      </span>
      Also post in the overview
    </button>
  );
}
