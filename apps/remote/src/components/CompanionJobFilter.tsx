import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { fitFilterChips, jobFilterRow, jobListSections, jobStatusWord, liveFilterJobs } from '@seshboard/protocol/remote-client';
import { PHONE_CHIP_DOT, type PhoneJob } from '../lib/companionReplies.ts';
import { age } from '../lib/groups.ts';
import { Sheet } from './Sheet.tsx';

/*
 * The job filter over a companion's chat on the phone (#424), as on the computer: just above the message box, in its
 * column. All, chips for the live jobs that fit
 * in two lines, "+N" for the rest, and Jobs ▾, a sheet with every job and a search. It never scrolls sideways. A job
 * picked there without a chip (a done one) joins the row as a selected chip with ×.
 */

/** The gap between the chips (`gap-1.5`). */
const GAP = 6;
const CHIP = 'flex min-h-8 min-w-0 items-center gap-1.5 rounded-full px-3 text-ui';
const CHIP_MAX = 'max-w-[14rem]';
const dot = (job: PhoneJob) => PHONE_CHIP_DOT[job.status] ?? 'bg-faint';
const look = (on: boolean) => (on ? 'bg-selected font-medium text-text' : 'bg-text/6 text-muted');

function ChipFace({ job }: { job: PhoneJob }) {
  return (
    <>
      <span className="min-w-0 truncate">{job.title}</span>
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot(job)}`} />
    </>
  );
}

/**
 * The row: a tablist labelled "Show messages about" (All, the live chips, "+N", a picked chip with ×), then Jobs ▾.
 * `wide`: the message box's wide layout, with its gutters and width, so the row keeps the box's edges.
 */
export function PhoneJobRow({ jobs, picked, onPick, onJobs, wide = false }: { jobs: readonly PhoneJob[]; picked: string | null; onPick: (job: string | null) => void; onJobs: () => void; wide?: boolean }) {
  const live = useMemo(() => liveFilterJobs(jobs), [jobs]);
  const [fits, setFits] = useState(live.length);
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const pickedJob = picked ? (jobs.find((j) => j.id === picked) ?? null) : null;
  const pickedDone = pickedJob?.state === 'done' ? pickedJob : null;
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;
    const count = () => {
      const width = (selector: string) => (measure.querySelector(selector) as HTMLElement | null)?.getBoundingClientRect().width ?? 0;
      const widths = [...measure.querySelectorAll('[data-measure-live]')].map((el) => el.getBoundingClientRect().width);
      setFits(fitFilterChips(widths, { width: row.clientWidth, gap: GAP, all: width('[data-measure-all]'), more: width('[data-measure-more]'), picked: pickedDone ? width('[data-measure-picked]') : undefined }));
    };
    count();
    const observer = new ResizeObserver(count);
    observer.observe(row);
    return () => observer.disconnect();
  }, [live, pickedDone]);
  if (!jobs.length) return null;
  const row = jobFilterRow(jobs, picked, fits);
  const all: Array<PhoneJob | null> = [null, ...row.chips, ...(row.picked ? [row.picked] : [])];
  const move = (from: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = (from + step + all.length) % all.length;
    onPick(all[to]?.id ?? null);
    tabs.current[to]?.focus();
  };
  const tab = (job: PhoneJob | null, i: number) => {
    const on = (job?.id ?? null) === picked;
    return {
      ref: (el: HTMLButtonElement | null) => {
        tabs.current[i] = el;
      },
      type: 'button' as const,
      role: 'tab',
      'aria-selected': on,
      tabIndex: on ? 0 : -1,
      title: job ? `${job.title} · ${jobStatusWord(job)}` : undefined,
      onClick: () => onPick(job?.id ?? null),
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => move(i, e),
      'data-job-chip': job?.id ?? 'all',
      'data-job-chip-status': job?.status ?? undefined,
    };
  };
  const moreLabel = `${row.more} more live ${row.more === 1 ? 'job' : 'jobs'}`;
  return (
    <div className={`pt-2 ${wide ? 'px-3 sm:px-6' : 'px-3'}`} data-job-filter>
      <div className={`relative flex w-full items-start gap-2 ${wide ? 'mx-auto max-w-3xl' : ''}`} data-job-filter-column>
        <div ref={rowRef} role="tablist" aria-label="Show messages about" className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-hidden" data-job-chips>
          <button {...tab(null, 0)} className={`${CHIP} shrink-0 ${look(picked === null)}`}>
            All
          </button>
          {row.chips.map((job, i) => (
            <button key={job.id} {...tab(job, i + 1)} className={`${CHIP} ${CHIP_MAX} ${look(job.id === picked)}`}>
              <ChipFace job={job} />
            </button>
          ))}
          {row.picked && (
            <span role="presentation" className="flex min-h-8 max-w-[16rem] min-w-0 items-center rounded-full bg-selected" data-job-chip-picked={row.picked.id}>
              <button {...tab(row.picked, all.length - 1)} className={`${CHIP} pr-1 font-medium text-text`}>
                <ChipFace job={row.picked} />
              </button>
              <button type="button" aria-label="Clear the filter" onClick={() => onPick(null)} className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted active:bg-border/60" data-job-chip-clear>
                <X className="size-3.5" aria-hidden />
              </button>
            </span>
          )}
          {row.more > 0 && (
            <button type="button" tabIndex={-1} aria-label={moreLabel} title={moreLabel} onClick={onJobs} className={`${CHIP} shrink-0 bg-text/6 text-muted tabular-nums active:bg-selected`} data-job-chip-more={row.more}>
              +{row.more}
            </button>
          )}
        </div>
        <button type="button" aria-haspopup="listbox" onClick={onJobs} className="flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-ui text-muted active:bg-selected" data-job-picker-open>
          Jobs <span className="text-faint tabular-nums">{row.total}</span>
          <ChevronDown className="size-3.5" aria-hidden />
        </button>
        {/* Out of sight: All, the live chips, "+N" and a picked done job at their own widths, to count how many fit. */}
        <div aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
          <div ref={measureRef} className="flex w-max gap-1.5">
            <span className={CHIP} data-measure-all>
              All
            </span>
            {live.map((job) => (
              <span key={job.id} className={`${CHIP} ${CHIP_MAX}`} data-measure-live>
                <ChipFace job={job} />
              </span>
            ))}
            <span className={`${CHIP} tabular-nums`} data-measure-more>
              +{live.length}
            </span>
            {pickedDone && (
              <span className={`${CHIP} max-w-[16rem] pr-9 font-medium`} data-measure-picked>
                <ChipFace job={pickedDone} />
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Jobs ▾ on the phone: a sheet with "Find a job", then every job, Live and Done, newest first. A tap filters. */
export function PhoneJobsSheet({ name, jobs, picked, onPick, onClose }: { name: string; jobs: readonly PhoneJob[]; picked: string | null; onPick: (job: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const sections = useMemo(() => jobListSections(jobs, query), [jobs, query]);
  const now = Date.now();
  return (
    <Sheet title={`${name}'s jobs`} subtitle="Pick one to see only its messages" onClose={onClose} tall hook="companion-jobs">
      <div className="flex flex-col gap-2 pt-1">
        <label className="field flex min-h-11 items-center gap-2 px-3 text-body">
          <Search className="size-4 shrink-0 text-faint" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a job" aria-label="Find a job" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" data-job-picker-search />
        </label>
        <div role="listbox" aria-label="Jobs">
          {!sections.length && <p className="px-1.5 py-2 text-body text-muted">{query ? 'No job matches.' : `No jobs yet. The sessions ${name} starts show here.`}</p>}
          {sections.map((section) => (
            <div key={section.id} role="group" aria-label={section.label} data-job-picker-group={section.id}>
              <p className="px-1.5 pt-3 pb-1 text-meta font-semibold tracking-wide text-faint uppercase" aria-hidden>
                {section.label} <span className="font-normal tabular-nums">{section.jobs.length}</span>
              </p>
              {section.jobs.map((job) => (
                <div key={job.id} role="option" aria-selected={job.id === picked} tabIndex={0} onClick={() => onPick(job.id)} onKeyDown={(e) => e.key === 'Enter' && onPick(job.id)} className={`flex min-h-11 items-center gap-2.5 rounded-lg px-1.5 active:bg-selected ${job.id === picked ? 'bg-selected' : ''}`} data-job-picker-option={job.id}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-semibold">{job.title}</span>
                    {job.project && <span className="block truncate text-meta text-muted">{job.project}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-meta text-muted tabular-nums">
                    <span aria-hidden className={`size-1.5 rounded-full ${dot(job)}`} />
                    {jobStatusWord(job)} · {age(job.at, now)}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
