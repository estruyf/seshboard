import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { jobStateWord, type JobGroupId } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { matches } from '../../lib/shortcuts.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Kbd } from '../ui/Kbd.tsx';
import { Popover } from '../ui/Popover.tsx';
import { fitChips, jobChips, jobGroups, liveJobs, pickerKey, shownJobs, type JobItem } from './companionJobs.ts';
import { CHIP_DOT } from './companionReplyState.ts';

/*
 * The job filter over a companion's chat where no panel lists its jobs (#424, board 13): All, chips for the live jobs
 * that fit, and Jobs ▾ for every job. The row never scrolls sideways: live chips that don't fit fold into Jobs ▾. A job
 * picked from Jobs ▾ that has no chip joins the row as a selected chip with ×, with "Showing … · Show all" under it.
 */

/** The gap between the row's chips (`gap-1`). */
const GAP = 4;

const dot = (job: JobItem) => CHIP_DOT[job.status ?? 'none'];

/** A chip's face: the project's icon, the title (cut short) and the state dot. */
function ChipFace({ job }: { job: JobItem }) {
  const project = useProjects((s) => s.projects.get(job.project));
  return (
    <>
      <ProjectIcon project={project} root={job.project} size={12} />
      <span className="min-w-0 truncate">{job.title}</span>
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot(job)}`} />
    </>
  );
}

const CHIP = 'flex h-6 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-ui';
const chipLook = (selected: boolean) => (selected ? 'bg-selected font-medium text-text' : 'text-muted hover:bg-border/45 hover:text-text');

/**
 * The row: a tablist labelled "Show messages about" (All, the live chips, a picked chip with ×), then Jobs ▾ with the
 * count of every job. `active`: its pane is the active one, so ⌥⌘J opens Jobs ▾.
 */
export function JobFilterRow({ jobs, picked, onPick, active }: { jobs: readonly JobItem[]; picked: string | null; onPick(job: string | null): void; active: boolean }) {
  const live = useMemo(() => liveJobs(jobs), [jobs]);
  const [fits, setFits] = useState(live.length + 1);
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const allRef = useRef<HTMLButtonElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const jobsRef = useRef<HTMLButtonElement>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  // How many live chips fit beside All, from their own widths (a copy of them, out of sight, measures them).
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;
    const count = () => {
      const widths = [...measure.children].map((el) => (el as HTMLElement).getBoundingClientRect().width);
      const available = row.clientWidth - (allRef.current?.getBoundingClientRect().width ?? 0) - GAP;
      setFits(fitChips(widths, available, GAP));
    };
    count();
    const observer = new ResizeObserver(count);
    observer.observe(row);
    return () => observer.disconnect();
  }, [live]);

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

  const row = jobChips(jobs, picked, fits);
  const chips = [null, ...row.chips, ...(row.picked ? [row.picked] : [])];
  const move = (from: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -from : e.key === 'End' ? chips.length - 1 - from : 0;
    if (!step) return;
    e.preventDefault();
    const to = (from + step + chips.length) % chips.length;
    onPick(chips[to]?.id ?? null);
    tabs.current[to]?.focus();
  };
  const tab = (job: JobItem | null, i: number) => {
    const selected = (job?.id ?? null) === picked;
    return {
      ref: (el: HTMLButtonElement | null) => {
        tabs.current[i] = el;
        if (!job) allRef.current = el;
      },
      type: 'button' as const,
      role: 'tab',
      'aria-selected': selected,
      tabIndex: selected ? 0 : -1,
      onClick: () => onPick(job?.id ?? null),
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => move(i, e),
      'data-job-chip': job?.id ?? 'all',
      'data-job-chip-status': job?.status ?? undefined,
    };
  };
  const closePicker = () => {
    setOpen(false);
    jobsRef.current?.focus();
  };

  if (!jobs.length) return null;
  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pt-1 pb-1.5" data-job-filter>
      <div className="relative flex min-w-0 items-center gap-2">
        <div ref={rowRef} role="tablist" aria-label="Show messages about" className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden" data-job-chips>
          <button {...tab(null, 0)} className={`${CHIP} shrink-0 ${chipLook(picked === null)}`}>
            All
          </button>
          {row.chips.map((job, i) => (
            <button key={job.id} {...tab(job, i + 1)} className={`${CHIP} max-w-[14rem] shrink ${chipLook(job.id === picked)}`}>
              <ChipFace job={job} />
            </button>
          ))}
          {row.picked && (
            // A job picked from Jobs ▾ without a chip of its own: selected, with × to go back to All.
            <span role="presentation" className="flex h-6 max-w-[16rem] min-w-0 shrink items-center rounded-full bg-selected pr-0.5" data-job-chip-picked={row.picked.id}>
              <button {...tab(row.picked, chips.length - 1)} className={`${CHIP} pr-1 font-medium text-text`}>
                <ChipFace job={row.picked} />
              </button>
              <button type="button" aria-label="Clear the filter" data-tooltip="Clear the filter" onClick={() => onPick(null)} className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border/60 hover:text-text" data-job-chip-clear>
                <X size={12} aria-hidden />
              </button>
            </span>
          )}
        </div>
        <Button ref={jobsRef} variant="quiet" size="sm" selected={open} aria-haspopup="listbox" aria-expanded={open} shortcut="companion.find-job" data-tooltip="Find a job" onClick={() => setOpen((o) => !o)} className="shrink-0" data-job-picker-open>
          Jobs <span className="text-faint tabular-nums">{row.total}</span>
          <ChevronDown size={12} aria-hidden />
        </Button>
        {/* Out of sight: the live chips at their own width, to count how many fit. */}
        <div aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
          <div ref={measureRef} className="flex w-max gap-1">
            {live.map((job) => (
              <span key={job.id} className={`${CHIP} max-w-[14rem]`}>
                <ChipFace job={job} />
              </span>
            ))}
          </div>
        </div>
      </div>
      {row.picked && (
        <p className="pt-1 text-meta text-muted" data-reply-filter-line>
          Showing {row.picked.title} ·{' '}
          <button type="button" onClick={() => onPick(null)} className="text-link hover:underline" data-reply-show-all>
            Show all
          </button>
        </p>
      )}
      {open && <JobsPopover jobs={jobs} picked={picked} anchor={jobsRef} onPick={(job) => (onPick(job), closePicker())} onClose={closePicker} />}
    </div>
  );
}

/**
 * Jobs ▾ (board 13): "Find a job" at the top, then the jobs by state (Needs you, Running, Done today with Show n more,
 * Earlier folded to "This week · n"), each with its project, title, state and age. ↑ and ↓ move through the rows,
 * Enter picks one, Esc closes and gives focus back to the button.
 */
export function JobsPopover({ jobs, picked, anchor, onPick, onClose }: { jobs: readonly JobItem[]; picked: string | null; anchor: RefObject<HTMLElement | null>; onPick(job: string): void; onClose(): void }) {
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<ReadonlySet<JobGroupId>>(new Set());
  const groups = useMemo(() => jobGroups(jobs, query), [jobs, query]);
  const shown = useMemo(() => shownJobs(groups, opened), [groups, opened]);
  const [highlighted, setHighlighted] = useState<string | null>(picked);
  const current = highlighted && shown.some((j) => j.id === highlighted) ? highlighted : (shown[0]?.id ?? null);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const rect = anchor.current?.getBoundingClientRect();
  const width = 400;

  useEffect(() => {
    listRef.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const now = Date.now();
  return (
    <Popover x={(rect?.right ?? width) - width} y={(rect?.bottom ?? 0) + 4} width={width} anchor={anchor} onClose={onClose} role="dialog" aria-label="Jobs" data-job-picker>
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
              const out = pickerKey(e.key, shown.map((j) => j.id), current);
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
        {!groups.length && <p className="px-2.5 py-1.5 text-ui text-muted">{query ? 'No job matches.' : 'No jobs yet.'}</p>}
        {groups.map((group) => {
          const whole = opened.has(group.id);
          const rows = whole ? group.jobs : group.jobs.slice(0, group.first);
          return (
            <div key={group.id} role="group" aria-label={group.label} data-job-picker-group={group.id}>
              <p className="px-2.5 pt-2.5 pb-1 text-meta font-semibold tracking-wide text-muted uppercase" aria-hidden>
                {group.label} <span className="font-normal tabular-nums">{group.jobs.length}</span>
              </p>
              {rows.map((job) => (
                <JobOption key={job.id} job={job} id={`${listId}-${job.id}`} highlighted={job.id === current} current={job.id === picked} now={now} onHover={() => setHighlighted(job.id)} onPick={() => onPick(job.id)} />
              ))}
              {group.more && !whole && (
                <button type="button" onClick={() => setOpened((o) => new Set(o).add(group.id))} className="w-full rounded-md px-2.5 py-1 text-left text-ui text-muted hover:bg-border/45 hover:text-text" data-job-picker-more={group.id}>
                  {group.more}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </Popover>
  );
}

/** A row of Jobs ▾: the project's icon, the title, and on the right the state dot, word and age ("Done · 20m"). */
function JobOption({ job, id, highlighted, current, now, onHover, onPick }: { job: JobItem; id: string; highlighted: boolean; current: boolean; now: number; onHover(): void; onPick(): void }) {
  const project = useProjects((s) => s.projects.get(job.project));
  return (
    <div
      id={id}
      role="option"
      aria-selected={highlighted}
      aria-current={current || undefined}
      onMouseMove={() => !highlighted && onHover()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
      className={`flex h-8 cursor-default items-center gap-2.5 rounded-md px-2.5 text-ui ${highlighted ? 'bg-accent/15' : current ? 'bg-selected' : ''}`}
      data-job-picker-option={job.id}
      data-highlighted={highlighted || undefined}
    >
      <ProjectIcon project={project} root={job.project} size={18} />
      <span className={`min-w-0 flex-1 truncate ${current ? 'font-semibold' : ''}`}>{job.title}</span>
      <span className="flex shrink-0 items-center gap-1.5 text-meta text-muted tabular-nums">
        <span aria-hidden className={`size-1.5 rounded-full ${dot(job)}`} />
        {jobStateWord(job.status)} · {shortAge(job.at, now)}
      </span>
    </div>
  );
}
