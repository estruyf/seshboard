import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { fitChips, jobChips, jobGroups, jobStateWord, liveJobs, type JobGroupId, type JobItem } from '@seshboard/protocol/remote-client';
import { age } from '../lib/groups.ts';
import { Sheet } from './Sheet.tsx';

/*
 * The job filter over a companion's chat on the phone (#424, board 13), as on the computer: All, chips for the live
 * jobs that fit, and Jobs ▾, a sheet with every job searched and grouped by state. The row never scrolls sideways. A
 * done job picked there joins the row as a selected chip with ×.
 */

const DOT: Record<string, string> = { 'needs-you': 'bg-warn', running: 'bg-accent-ink', background: 'bg-ok', unread: 'bg-unread', error: 'bg-error' };
const dot = (job: JobItem) => DOT[job.status ?? ''] ?? 'bg-faint';

/** The gap between the row's chips (`gap-1.5`). */
const GAP = 6;
const CHIP = 'flex min-h-8 min-w-0 items-center gap-1.5 rounded-full px-3 text-ui';

function ChipFace({ job }: { job: JobItem }) {
  return (
    <>
      <span className="min-w-0 truncate">{job.title}</span>
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot(job)}`} />
    </>
  );
}

/** The row: a tablist labelled "Show messages about" (All, the live chips, a picked chip with ×), then Jobs ▾. */
export function PhoneJobRow({ jobs, picked, onPick, onJobs }: { jobs: readonly JobItem[]; picked: string | null; onPick: (job: string | null) => void; onJobs: () => void }) {
  const live = useMemo(() => liveJobs(jobs), [jobs]);
  const [fits, setFits] = useState(live.length + 1);
  const rowRef = useRef<HTMLDivElement>(null);
  const allRef = useRef<HTMLButtonElement | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;
    const count = () => setFits(fitChips([...measure.children].map((el) => (el as HTMLElement).getBoundingClientRect().width), row.clientWidth - (allRef.current?.getBoundingClientRect().width ?? 0) - GAP, GAP));
    count();
    const observer = new ResizeObserver(count);
    observer.observe(row);
    return () => observer.disconnect();
  }, [live]);
  if (!jobs.length) return null;
  const row = jobChips(jobs, picked, fits);
  const all = [null, ...row.chips, ...(row.picked ? [row.picked] : [])];
  const move = (from: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = (from + step + all.length) % all.length;
    onPick(all[to]?.id ?? null);
    tabs.current[to]?.focus();
  };
  const tab = (job: JobItem | null, i: number) => {
    const on = (job?.id ?? null) === picked;
    return {
      ref: (el: HTMLButtonElement | null) => {
        tabs.current[i] = el;
        if (!job) allRef.current = el;
      },
      type: 'button' as const,
      role: 'tab',
      'aria-selected': on,
      tabIndex: on ? 0 : -1,
      onClick: () => onPick(job?.id ?? null),
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => move(i, e),
      'data-job-chip': job?.id ?? 'all',
      'data-job-chip-status': job?.status ?? undefined,
    };
  };
  const look = (on: boolean) => (on ? 'bg-selected font-medium text-text' : 'bg-text/6 text-muted');
  return (
    <div className="border-b border-border bg-sidebar" data-job-filter>
      <div className="relative mx-auto flex w-full max-w-3xl items-center gap-2 px-3 py-2 sm:px-6">
        <div ref={rowRef} role="tablist" aria-label="Show messages about" className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden" data-job-chips>
          <button {...tab(null, 0)} className={`${CHIP} shrink-0 ${look(picked === null)}`}>
            All
          </button>
          {row.chips.map((job, i) => (
            <button key={job.id} {...tab(job, i + 1)} className={`${CHIP} max-w-[14rem] shrink ${look(job.id === picked)}`}>
              <ChipFace job={job} />
            </button>
          ))}
          {row.picked && (
            <span role="presentation" className="flex min-h-8 max-w-[16rem] min-w-0 shrink items-center rounded-full bg-selected" data-job-chip-picked={row.picked.id}>
              <button {...tab(row.picked, all.length - 1)} className={`${CHIP} pr-1 font-medium text-text`}>
                <ChipFace job={row.picked} />
              </button>
              <button type="button" aria-label="Clear the filter" onClick={() => onPick(null)} className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted active:bg-border/60" data-job-chip-clear>
                <X className="size-3.5" aria-hidden />
              </button>
            </span>
          )}
        </div>
        <button type="button" aria-haspopup="listbox" onClick={onJobs} className="flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-ui text-muted active:bg-selected" data-job-picker-open>
          Jobs <span className="text-faint tabular-nums">{row.total}</span>
          <ChevronDown className="size-3.5" aria-hidden />
        </button>
        {/* Out of sight: the live chips at their own width, to count how many fit. */}
        <div aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
          <div ref={measureRef} className="flex w-max gap-1.5">
            {live.map((job) => (
              <span key={job.id} className={`${CHIP} max-w-[14rem]`}>
                <ChipFace job={job} />
              </span>
            ))}
          </div>
        </div>
      </div>
      {row.picked && (
        <p className="mx-auto w-full max-w-3xl px-3 pb-2 text-meta text-muted sm:px-6" data-reply-filter-line>
          Showing {row.picked.title} ·{' '}
          <button type="button" onClick={() => onPick(null)} className="text-link underline-offset-2 hover:underline" data-reply-show-all>
            Show all
          </button>
        </p>
      )}
    </div>
  );
}

/** Jobs ▾ on the phone: a sheet with "Find a job", then the jobs by state, each with its state and age. A tap filters. */
export function PhoneJobsSheet({ name, jobs, picked, onPick, onClose }: { name: string; jobs: readonly JobItem[]; picked: string | null; onPick: (job: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<ReadonlySet<JobGroupId>>(new Set());
  const now = Date.now();
  const groups = useMemo(() => jobGroups(jobs, query, now), [jobs, query]);
  return (
    <Sheet title={`${name}'s jobs`} subtitle="Pick one to see only its messages" onClose={onClose} tall hook="companion-jobs">
      <div className="flex flex-col gap-2 pt-1">
        <label className="field flex min-h-11 items-center gap-2 px-3 text-body">
          <Search className="size-4 shrink-0 text-faint" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a job" aria-label="Find a job" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" data-job-picker-search />
        </label>
        <div role="listbox" aria-label="Jobs">
          {!groups.length && <p className="px-1.5 py-2 text-body text-muted">{query ? 'No job matches.' : `No jobs yet. The sessions ${name} starts show here.`}</p>}
          {groups.map((group) => {
            const whole = opened.has(group.id);
            return (
              <div key={group.id} role="group" aria-label={group.label} data-job-picker-group={group.id}>
                <p className="px-1.5 pt-3 pb-1 text-meta font-semibold tracking-wide text-faint uppercase" aria-hidden>
                  {group.label} <span className="font-normal tabular-nums">{group.jobs.length}</span>
                </p>
                {(whole ? group.jobs : group.jobs.slice(0, group.first)).map((job) => (
                  <div key={job.id} role="option" aria-selected={job.id === picked} tabIndex={0} onClick={() => onPick(job.id)} onKeyDown={(e) => e.key === 'Enter' && onPick(job.id)} className={`flex min-h-11 items-center gap-2.5 rounded-lg px-1.5 active:bg-selected ${job.id === picked ? 'bg-selected' : ''}`} data-job-picker-option={job.id}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-semibold">{job.title}</span>
                      {job.project && <span className="block truncate text-meta text-muted">{job.project}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-meta text-muted tabular-nums">
                      <span aria-hidden className={`size-1.5 rounded-full ${dot(job)}`} />
                      {jobStateWord(job.status)} · {age(job.at, now)}
                    </span>
                  </div>
                ))}
                {group.more && !whole && (
                  <button type="button" onClick={() => setOpened((o) => new Set(o).add(group.id))} className="min-h-10 w-full rounded-lg px-1.5 text-left text-ui text-muted active:bg-selected" data-job-picker-more={group.id}>
                    {group.more}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}
