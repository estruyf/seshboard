import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { fitFilterChips, jobFilterRow, jobListKey, jobListSections, jobStatusWord, liveFilterJobs } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { matches } from '../../lib/shortcuts.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Kbd } from '../ui/Kbd.tsx';
import { Popover } from '../ui/Popover.tsx';
import type { ChatJob } from './companionReplyState.ts';
import { jobDot } from './CompanionOverview.tsx';

/*
 * The job filter over a companion's chat (#424), just above its message box, in the box's column. It never scrolls sideways: All, chips for the
 * live jobs (waiting for you, then working) wrapping onto at most two lines, "+N" for the live jobs that don't fit, and
 * Jobs ▾ (⌥⌘J), a searchable list of every job. A job picked there without a chip (a done one) joins the row as a
 * selected chip with ×. Which chips show is `jobFilterRow` (protocol, shared with the phone).
 */

/** The gap between the chips (`gap-1`). */
const GAP = 4;
const CHIP = 'flex h-6 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-ui';
/** A chip's longest title before it is cut short (its tooltip has the whole title). */
const CHIP_MAX = 'max-w-[14rem]';
const chipLook = (selected: boolean) => (selected ? 'bg-selected font-medium text-text' : 'text-muted hover:bg-border/45 hover:text-text');
const tooltipOf = (job: ChatJob) => `${job.title} · ${jobStatusWord(job)}`;

/** A chip's face: the project's icon, the title (cut short) and the state dot. */
function ChipFace({ job }: { job: ChatJob }) {
  const project = useProjects((s) => s.projects.get(job.root));
  return (
    <>
      <ProjectIcon project={project} root={job.root} size={12} />
      <span className="min-w-0 truncate">{job.title}</span>
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${jobDot(job)}`} />
    </>
  );
}

/**
 * The row: a tablist labelled "Show messages about" (All, the live chips, a picked chip with ×, and "+N"), then Jobs ▾
 * with the count of every job. `active`: its pane is the active one, so ⌥⌘J opens Jobs ▾.
 */
export function JobFilterRow({ jobs, picked, onPick, active }: { jobs: readonly ChatJob[]; picked: string | null; onPick(job: string | null): void; active: boolean }) {
  const live = useMemo(() => liveFilterJobs(jobs), [jobs]);
  const [fits, setFits] = useState(live.length);
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const jobsRef = useRef<HTMLButtonElement>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const pickedJob = picked ? (jobs.find((j) => j.id === picked) ?? null) : null;
  // A done job picked always has a chip of its own, so the room for it is kept while counting the live ones.
  const pickedDone = pickedJob?.state === 'done' ? pickedJob : null;

  // How many live chips fit in two lines, from their own widths: a copy of the row, out of sight, measures them.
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

  // ⌥⌘J opens Jobs ▾ with its search, while this chat's pane is the active one.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!matches(event, 'companion.find-job') || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  if (!jobs.length) return null;
  const row = jobFilterRow(jobs, picked, fits);
  const tabJobs: Array<ChatJob | null> = [null, ...row.chips, ...(row.picked ? [row.picked] : [])];
  const move = (from: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -from : e.key === 'End' ? tabJobs.length - 1 - from : 0;
    if (!step) return;
    e.preventDefault();
    const to = (from + step + tabJobs.length) % tabJobs.length;
    onPick(tabJobs[to]?.id ?? null);
    tabs.current[to]?.focus();
  };
  const tab = (job: ChatJob | null, i: number) => {
    const selected = (job?.id ?? null) === picked;
    return {
      ref: (el: HTMLButtonElement | null) => {
        tabs.current[i] = el;
      },
      type: 'button' as const,
      role: 'tab',
      'aria-selected': selected,
      tabIndex: selected ? 0 : -1,
      onClick: () => onPick(job?.id ?? null),
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => move(i, e),
      'data-tooltip': job ? tooltipOf(job) : undefined,
      'data-job-chip': job?.id ?? 'all',
      'data-job-chip-status': job?.status ?? undefined,
      'data-job-chip-state': job?.state ?? undefined,
    };
  };
  const closeList = () => {
    setOpen(false);
    jobsRef.current?.focus();
  };

  return (
    // In the composer's column (TranscriptView), so its edges are the message box's and the Activity card's.
    <div className="min-w-0 shrink-0" data-job-filter>
      <div className="relative flex min-w-0 items-start gap-2">
        <div ref={rowRef} role="tablist" aria-label="Show messages about" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 overflow-hidden" data-job-chips>
          <button {...tab(null, 0)} className={`${CHIP} shrink-0 ${chipLook(picked === null)}`}>
            All
          </button>
          {row.chips.map((job, i) => (
            <button key={job.id} {...tab(job, i + 1)} className={`${CHIP} ${CHIP_MAX} ${chipLook(job.id === picked)}`}>
              <ChipFace job={job} />
            </button>
          ))}
          {row.picked && (
            // A job picked from Jobs ▾ without a chip of its own: selected, with × to go back to All.
            <span role="presentation" className="flex h-6 max-w-[16rem] min-w-0 items-center rounded-full bg-selected pr-0.5" data-job-chip-picked={row.picked.id}>
              <button {...tab(row.picked, tabJobs.length - 1)} className={`${CHIP} pr-1 font-medium text-text`}>
                <ChipFace job={row.picked} />
              </button>
              <button type="button" aria-label="Clear the filter" data-tooltip="Clear the filter" onClick={() => onPick(null)} className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border/60 hover:text-text" data-job-chip-clear>
                <X size={12} aria-hidden />
              </button>
            </span>
          )}
          {row.more > 0 && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`${row.more} more live ${row.more === 1 ? 'job' : 'jobs'}`}
              data-tooltip={`${row.more} more live ${row.more === 1 ? 'job' : 'jobs'}`}
              onClick={() => setOpen(true)}
              className={`${CHIP} shrink-0 text-muted tabular-nums hover:bg-border/45 hover:text-text`}
              data-job-chip-more={row.more}
            >
              +{row.more}
            </button>
          )}
        </div>
        <Button ref={jobsRef} variant="quiet" size="sm" selected={open} aria-haspopup="listbox" aria-expanded={open} shortcut="companion.find-job" data-tooltip="Find a job" onClick={() => setOpen((o) => !o)} className="shrink-0" data-job-picker-open>
          Jobs <span className="text-faint tabular-nums">{row.total}</span>
          <ChevronDown size={12} aria-hidden />
        </Button>
        {/* Out of sight: All, the live chips, "+N" and a picked done job at their own widths, to count how many fit. */}
        <div aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
          <div ref={measureRef} className="flex w-max gap-1">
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
              <span className={`${CHIP} max-w-[16rem] pr-7 font-medium`} data-measure-picked>
                <ChipFace job={pickedDone} />
              </span>
            )}
          </div>
        </div>
      </div>
      {open && <JobsPopover jobs={jobs} picked={picked} anchor={jobsRef} onPick={(job) => (onPick(job), closeList())} onClose={closeList} />}
    </div>
  );
}

/**
 * Jobs ▾: "Find a job" at the top, then every job, Live (waiting for you, then working) and Done, newest first in each,
 * with its project, title, state and age. ↑ and ↓ move through the rows, Enter picks one, Esc closes and gives focus
 * back to the button.
 */
export function JobsPopover({ jobs, picked, anchor, onPick, onClose }: { jobs: readonly ChatJob[]; picked: string | null; anchor: RefObject<HTMLElement | null>; onPick(job: string): void; onClose(): void }) {
  const [query, setQuery] = useState('');
  const sections = useMemo(() => jobListSections(jobs, query), [jobs, query]);
  const ids = useMemo(() => sections.flatMap((s) => s.jobs.map((j) => j.id)), [sections]);
  const [highlighted, setHighlighted] = useState<string | null>(picked);
  const current = highlighted && ids.includes(highlighted) ? highlighted : (ids[0] ?? null);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const rect = anchor.current?.getBoundingClientRect();
  const width = 400;

  useEffect(() => {
    listRef.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const now = Date.now();
  return (
    // Above its button: the row sits just over the message box, at the bottom of the window.
    <Popover x={(rect?.right ?? width) - width} y={(rect?.top ?? 0) - 4} above width={width} anchor={anchor} onClose={onClose} role="dialog" aria-label="Jobs" data-job-picker>
      <div className="px-2 pt-1 pb-1.5">
        <label className={`${FIELD} flex h-8 items-center gap-2 px-2.5 text-ui`}>
          <Search size={13} className="shrink-0 text-faint" aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current ? `${listId}-${current}` : undefined}
            aria-label="Find a job"
            placeholder="Find a job"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const out = jobListKey(e.key, ids, current);
              if (!out) return;
              e.preventDefault();
              if ('pick' in out) onPick(out.pick);
              else setHighlighted(out.highlight);
            }}
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
            data-job-picker-search
          />
          <Kbd shortcut="companion.find-job" />
        </label>
      </div>
      <div ref={listRef} role="listbox" id={listId} aria-label="Jobs" className="max-h-96 overflow-y-auto px-1 pb-1">
        {!sections.length && <p className="px-2.5 py-1.5 text-ui text-muted">{query ? 'No job matches.' : 'No jobs yet.'}</p>}
        {sections.map((section) => (
          <div key={section.id} role="group" aria-label={section.label} data-job-picker-group={section.id}>
            <p className="px-2.5 pt-2.5 pb-1 text-meta font-semibold tracking-wide text-muted uppercase" aria-hidden>
              {section.label} <span className="font-normal tabular-nums">{section.jobs.length}</span>
            </p>
            {section.jobs.map((job) => (
              <JobOption key={job.id} job={job} id={`${listId}-${job.id}`} highlighted={job.id === current} current={job.id === picked} now={now} onHover={() => setHighlighted(job.id)} onPick={() => onPick(job.id)} />
            ))}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/** A row of Jobs ▾: the project's icon, the title over the project, and on the right the state dot, word and age. */
function JobOption({ job, id, highlighted, current, now, onHover, onPick }: { job: ChatJob; id: string; highlighted: boolean; current: boolean; now: number; onHover(): void; onPick(): void }) {
  const project = useProjects((s) => s.projects.get(job.root));
  return (
    <div
      id={id}
      role="option"
      aria-selected={highlighted}
      aria-current={current || undefined}
      onMouseMove={() => !highlighted && onHover()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
      data-tooltip={job.title}
      className={`flex min-h-10 cursor-default items-center gap-2.5 rounded-md px-2.5 py-1 text-ui ${highlighted ? 'bg-accent/15' : current ? 'bg-selected' : ''}`}
      data-job-picker-option={job.id}
      data-highlighted={highlighted || undefined}
    >
      <ProjectIcon project={project} root={job.root} size={18} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`truncate ${current ? 'font-semibold' : ''}`}>{job.title}</span>
        <span className="truncate text-meta text-muted">{job.project}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-meta text-muted tabular-nums">
        <span aria-hidden className={`size-1.5 rounded-full ${jobDot(job)}`} />
        {jobStatusWord(job)} · {shortAge(job.at, now)}
      </span>
    </div>
  );
}
