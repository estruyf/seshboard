import { Check, ChevronRight, GitBranch, Loader2, Play, ScanSearch } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CLEANUP_DAYS, DAY_NAMES, formatNext, WEEK_ORDER, type WorktreeCleanupItem, type WorktreeCleanupProjectSkip, type WorktreeCleanupRun } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { askToCleanUp, lookAtCleanup, saveCleanup, skipCleanup, useWorktreeCleanup } from '../../state/worktreeCleanupStore.ts';
import { useWorktrees } from '../../state/worktreesStore.ts';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { byProject, previewLine, runLine, runWhen } from './cleanupText.ts';
import { formatBytes } from './worktreeGroups.ts';

const SELECT = `${FIELD} h-7 px-2 text-ui`;
const spinner = <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden />;
/** Runs shown before "Show all". */
const RUNS_SHOWN = 5;

function Row({ label, detail, children }: { label: string; detail: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border py-3 first:border-t-0 first:pt-0" data-setting-row>
      <span className="min-w-0 flex-1 basis-64">
        <span className="block text-ui text-text">{label}</span>
        <span className="block text-meta text-muted">{detail}</span>
      </span>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** A list that opens on its line ("12 stay"): closed until you ask, so a long one doesn't push the rest away. */
function Fold({ label, children, hook }: { label: ReactNode; children: ReactNode; hook: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid min-w-0 gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-1 py-1 text-left text-ui text-muted hover:bg-border/45 hover:text-text" {...{ [`data-${hook}`]: true }}>
        <ChevronRight size={13} className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden />
        {label}
      </button>
      {open && children}
    </div>
  );
}

/** The worktrees of one list, by project: the name, why it stays (or its branch), and its size. */
function Items({ items, sizeOf }: { items: readonly WorktreeCleanupItem[]; sizeOf?(item: WorktreeCleanupItem): number | null }) {
  return (
    <div className="grid min-w-0 gap-2">
      {byProject(items).map((group) => (
        <div key={group.root} className="grid min-w-0 gap-0.5">
          <SectionHeader level={4} count={group.items.length} className="px-1" data-tooltip={group.root}>
            {group.project}
          </SectionHeader>
          <ul className="grid min-w-0">
            {group.items.map((item) => {
              const bytes = sizeOf?.(item) ?? null;
              return (
                <li key={item.path} className="flex min-w-0 items-baseline gap-3 rounded-md px-1 py-1 hover:bg-border/45" data-cleanup-worktree={item.path} data-cleanup-result={item.result} data-cleanup-code={item.code ?? undefined}>
                  <span className="max-w-[45%] shrink-0 truncate text-ui text-text" data-tooltip={item.path}>
                    {item.name}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-meta text-muted" data-tooltip={item.reason ?? undefined}>
                    {item.result === 'skipped' ? (
                      item.reason
                    ) : (
                      <span className="inline-flex max-w-full items-center gap-1">
                        {item.branch && <GitBranch size={11} className="shrink-0" aria-hidden />}
                        <span className="truncate font-mono">{item.branch ?? 'no branch'}</span>
                        {item.branchDeleted && <span className="shrink-0">deleted{item.recoveryRef ? ', kept in a recovery ref' : ''}</span>}
                        {item.result === 'removed' && item.reason && <span className="shrink-0">{item.reason}</span>}
                      </span>
                    )}
                  </span>
                  {sizeOf && item.result !== 'skipped' && <span className="shrink-0 text-meta text-muted tabular-nums">{bytes === null ? '…' : formatBytes(bytes)}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

const Projects = ({ projects }: { projects: readonly WorktreeCleanupProjectSkip[] }) => (
  <ul className="grid min-w-0">
    {projects.map((p) => (
      <li key={p.root} className="flex min-w-0 items-baseline gap-3 px-1 py-1" data-cleanup-project-skip={p.root}>
        <span className="shrink-0 text-ui text-text">{p.project}</span>
        <span className="min-w-0 flex-1 truncate text-meta text-muted" data-tooltip={p.reason}>
          {p.reason}
        </span>
      </li>
    ))}
  </ul>
);

const projectsLabel = (n: number) => `${n} ${n === 1 ? 'project' : 'projects'} not looked at`;

/** See what would go now: what goes with its size, and what stays with why. */
function Preview() {
  const preview = useWorktreeCleanup((s) => s.preview);
  const sizes = useWorktrees((s) => s.sizes);
  if (!preview) return null;
  const go = preview.items.filter((i) => i.result === 'would');
  const stay = preview.items.filter((i) => i.result === 'skipped');
  return (
    <div className="grid min-w-0 gap-2 rounded-lg bg-text/6 px-3 py-2.5" data-cleanup-preview={go.length}>
      <p className="px-1 text-ui text-text" role="status" data-cleanup-preview-line>
        {previewLine(preview, sizes)}
      </p>
      {go.length > 0 && (
        <div className="max-h-72 overflow-y-auto" data-cleanup-would>
          <Items items={go} sizeOf={(item) => sizes.get(item.path)?.bytes ?? null} />
        </div>
      )}
      {stay.length > 0 && (
        <Fold label={`Why ${stay.length === 1 ? '1 stays' : `${stay.length} stay`}`} hook="cleanup-stay">
          <div className="max-h-72 overflow-y-auto">
            <Items items={stay} />
          </div>
        </Fold>
      )}
      {preview.projects.length > 0 && (
        <Fold label={projectsLabel(preview.projects.length)} hook="cleanup-projects">
          <Projects projects={preview.projects} />
        </Fold>
      )}
    </div>
  );
}

function Run({ run, now }: { run: WorktreeCleanupRun; now: number }) {
  const removed = run.items.filter((i) => i.result === 'removed');
  const stayed = run.items.filter((i) => i.result === 'skipped');
  return (
    <li data-cleanup-run={run.id}>
      <Fold
        hook="cleanup-run-open"
        label={
          <>
            <span className="min-w-0 truncate text-text">{run.finishedAt === null ? 'Running…' : runLine(run)}</span>
            {run.removed > 0 && <Check size={12} className="shrink-0 text-ok" aria-hidden />}
            <span className="ml-auto min-w-0 shrink truncate pl-3 text-meta text-faint">{runWhen(run, now)}</span>
          </>
        }
      >
        <div className="grid min-w-0 gap-2 pb-2 pl-5">
          {removed.length > 0 && <Items items={removed} sizeOf={(item) => item.bytes} />}
          {stayed.length > 0 && (
            <Fold label={`Why ${stayed.length === 1 ? '1 stayed' : `${stayed.length} stayed`}`} hook="cleanup-stayed">
              <Items items={stayed} />
            </Fold>
          )}
          {run.projects.length > 0 && <Projects projects={run.projects} />}
          {run.items.length === 0 && run.projects.length === 0 && <p className="px-1 text-meta text-muted">There were no worktrees.</p>}
        </div>
      </Fold>
    </li>
  );
}

/** The last runs, read when shown and again after each one. */
function Runs() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [runs, setRuns] = useState<WorktreeCleanupRun[]>([]);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    const read = () => void client.call('worktreeCleanup.history', {}).then(({ runs: list }) => !cancelled && setRuns(list), () => {});
    read();
    const off = client.on('worktreeCleanup.finished', read);
    return () => {
      cancelled = true;
      off();
    };
  }, [client]);
  // Read again with the list: "Mon 09:00" only changes by the day.
  const now = useMemo(() => Date.now(), [runs]);
  return (
    <div className="grid min-w-0 gap-1 border-t border-border pt-3" data-cleanup-history={runs.length}>
      <SectionHeader as="h3" className="px-1">
        Past runs
      </SectionHeader>
      {runs.length === 0 ? (
        <p className="px-1 text-meta text-muted">None yet. Each run lists what went, how much space it freed, and why the rest stayed.</p>
      ) : (
        <ul className="grid min-w-0">
          {(all ? runs : runs.slice(0, RUNS_SHOWN)).map((run) => (
            <Run key={run.id} run={run} now={now} />
          ))}
        </ul>
      )}
      {!all && runs.length > RUNS_SHOWN && (
        <Button variant="quiet" size="sm" className="justify-self-start" onClick={() => setAll(true)}>
          Show all {runs.length}
        </Button>
      )}
    </div>
  );
}

/**
 * Settings › Projects and sessions › Clean up worktrees (#545): whether finished worktrees go by themselves, when, after
 * how many quiet days, and whether their merged branches go too. See what would go now lists them first, with what stays
 * and why. The history is below.
 */
export function WorktreeCleanupSettings() {
  const { settings, next, running, loaded, looking, previewError } = useWorktreeCleanup();
  const now = Date.now();
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-3 pb-6" aria-label="Clean up worktrees" data-worktree-cleanup-settings>
      <div>
        <h2 className="text-body font-semibold" data-settings-heading="Clean up worktrees">
          Clean up worktrees
        </h2>
        <p className="mt-0.5 text-ui text-muted">
          Removes worktrees whose work is merged, in all your projects. One with changes, commits of its own, ignored files you would lose, or anything open, pinned or planned in it stays. The sessions keep their conversation.
        </p>
      </div>
      <div className="grid gap-3 rounded-xl border border-border bg-card px-4 py-3.5">
        <div>
          <Row
            label="Clean up worktrees by themselves"
            detail={!settings.enabled ? 'Off. Worktrees stay until you remove them.' : next ? `Next run: ${formatNext(next.at, now)}${next.skipped ? ', skipped by you' : ''}. It also shows in Upcoming.` : 'On.'}
          >
            {next?.skipped && (
              <Button size="sm" onClick={() => void skipCleanup(next.at, false)} data-cleanup-unskip>
                Don’t skip it
              </Button>
            )}
            <Switch checked={settings.enabled} disabled={!loaded} onChange={(enabled) => void saveCleanup({ enabled })} label="Clean up worktrees by themselves" dataAttrs={{ 'data-cleanup-enabled': true, 'data-on': settings.enabled }} />
          </Row>
          <Row label="When" detail="If Seshboard is closed or the computer asleep at that time, it runs once, a few minutes after it is back.">
            <Select
              label="How often"
              value={settings.repeat}
              options={[
                { value: 'daily', label: 'Every day' },
                { value: 'weekly', label: 'Every week' },
              ]}
              onChange={(repeat) => void saveCleanup({ repeat })}
              className={SELECT}
              dataAttrs={{ 'data-cleanup-repeat': true }}
            />
            {settings.repeat === 'weekly' && (
              <Select label="Day" value={String(settings.day)} options={WEEK_ORDER.map((d) => ({ value: String(d), label: `On ${DAY_NAMES[d]}` }))} onChange={(day) => void saveCleanup({ day: Number(day) })} className={SELECT} dataAttrs={{ 'data-cleanup-day': true }} />
            )}
            <input type="time" aria-label="Time" value={settings.time} onChange={(e) => e.target.value && void saveCleanup({ time: e.target.value })} className={`${FIELD} h-7 px-2 text-ui`} data-cleanup-time />
          </Row>
          <Row label="Only after" detail="Nothing happened in the worktree or its sessions for this long.">
            <Select
              label="Days without activity"
              value={String(settings.afterDays)}
              options={CLEANUP_DAYS.map((d) => ({ value: String(d), label: `${d} days` }))}
              onChange={(days) => void saveCleanup({ afterDays: Number(days) as (typeof CLEANUP_DAYS)[number] })}
              className={SELECT}
              dataAttrs={{ 'data-cleanup-after': true }}
            />
          </Row>
          <Row label="Also delete merged branches" detail="The worktree’s local branch goes with it. A recovery ref keeps its commits, so the worktree can be made again.">
            <Switch checked={settings.deleteBranches} disabled={!loaded} onChange={(deleteBranches) => void saveCleanup({ deleteBranches })} label="Also delete merged branches" dataAttrs={{ 'data-cleanup-branches': true, 'data-on': settings.deleteBranches }} />
          </Row>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={looking ? spinner : <ScanSearch size={13} aria-hidden />} aria-busy={looking || undefined} disabled={running} onClick={() => void lookAtCleanup()} data-cleanup-look>
            {looking ? 'Looking in your projects…' : 'See what would go now'}
          </Button>
          <Button icon={running ? spinner : <Play size={11} fill="currentColor" aria-hidden />} aria-busy={running || undefined} onClick={() => !running && askToCleanUp()} data-cleanup-run-now>
            {running ? 'Cleaning up…' : 'Run now'}
          </Button>
        </div>
        {previewError && (
          <Notice tone="error" data-cleanup-error>
            Couldn’t look: {previewError}
          </Notice>
        )}
        <Preview />
        <Runs />
      </div>
    </section>
  );
}
