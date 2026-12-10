import { ChevronDown, Loader2, Pause, Play, Plus, RefreshCw, Settings, Trash2, X, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Trigger, TriggerEvent } from '@seshboard/protocol/client';
import { useProjects } from '../../state/projectsStore.ts';
import { usePanelView } from '../../state/panelSlotStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { bulkTargets, groupLine, groupTriggers, isFiltered, matches, projectRows, rowStats, sortTriggers, type RowStats, type TriggerGroup } from '../../state/triggersList.ts';
import { backOnLine, countTriggers, OFF_CHOICES, projectSwitch, summaryParts, untilClock } from '../../state/triggerSwitches.ts';
import { checkTriggersNow, deleteTriggers, pauseTriggers, resumeTriggers, turnTriggersOff, turnTriggersOn } from '../../state/triggersActions.ts';
import { loadRepoInfo, openTriggerEditor, useTriggers } from '../../state/triggersStore.ts';
import { useTriggersView } from '../../state/triggersViewStore.ts';
import { useTriggersListContext } from '../../state/useTriggersListContext.ts';
import { Menu } from '../Menu.tsx';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Notice } from '../ui/Notice.tsx';
import { ViewHeader } from '../ViewHeader.tsx';
import { GhHealthLine, GhProblemBanner, useGhHealth } from './GhHealth.tsx';
import { OffSwitch } from './OffSwitch.tsx';
import { TriggerCard } from './TriggerCard.tsx';
import { TriggersActivity } from './TriggersActivity.tsx';
import { ROW_COLUMNS, TriggerRow } from './TriggerRow.tsx';
import { TriggersPanel } from './TriggersPanel.tsx';
import { TriggersToolbar } from './TriggersToolbar.tsx';
import { useTriggerSessions } from './useTriggerSessions.ts';

/** The time it is, again every 30 seconds: "checked 2m ago" moves on. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * The Triggers view: every trigger across projects with the switches over them. A header with the global switch (off for
 * a while), a sidebar in the panel (status and projects), a toolbar (search, chips, Group by, Sort), and the triggers as
 * rows grouped by project (the real project switch in each header) or by anything else (Pause all and Resume all there).
 * A row click opens its card; checkboxes add bulk Pause, Resume, Check now and Delete.
 */
export function TriggersView() {
  const now = useNow();
  const triggers = useTriggers((s) => s.triggers);
  const events = useTriggers((s) => s.events);
  const settings = useTriggers((s) => s.settings);
  const projectSwitches = useTriggers((s) => s.projectSwitches);
  const loaded = useTriggers((s) => s.loaded);
  const projects = useProjects((s) => s.projects);
  const listed = useProjects((s) => s.listed);
  const view = useTriggersView();
  const ctx = useTriggersListContext(now);
  const { busy } = useTriggerSessions();
  const gh = useGhHealth(triggers);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<{ kind: 'new' | 'change'; x: number; y: number } | null>(null);

  const byTrigger = useMemo(() => {
    const map = new Map<string, TriggerEvent[]>();
    for (const event of events) map.set(event.triggerId, [...(map.get(event.triggerId) ?? []), event]);
    return map;
  }, [events]);
  const none: TriggerEvent[] = useMemo(() => [], []);
  const statsById = useMemo(() => new Map(triggers.map((t) => [t.id, rowStats(t, byTrigger.get(t.id) ?? none, busy, now)])), [triggers, byTrigger, busy, now, none]);
  const statsOf = (trigger: Trigger): RowStats => statsById.get(trigger.id) ?? rowStats(trigger, [], busy, now);

  const global = settings.switch;
  const counts = useMemo(() => countTriggers(triggers, ctx.switches, now), [triggers, ctx.switches, now]);
  const summary = summaryParts(counts, global);
  const waitingCount = useMemo(() => events.filter((e) => e.status === 'waiting').length, [events]);
  const { filter, groupBy, sortBy } = view;
  const shown = useMemo(() => sortTriggers(triggers.filter((t) => matches(t, filter, ctx)), sortBy, statsOf, ctx), [triggers, filter, ctx, sortBy, statsById]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => groupTriggers(shown, groupBy, ctx), [shown, groupBy, ctx]);
  const filtered = isFiltered(filter);

  // Who gh is signed in as ("assigned to @me") and the repository, once per window and project.
  useEffect(() => {
    const wantRepo = groupBy === 'repository' || (filter.facets.repository?.length ?? 0) > 0;
    for (const root of new Set(triggers.filter((t) => wantRepo || t.source.kind !== 'ci').map((t) => t.projectRoot))) void loadRepoInfo(root).catch(() => {});
  }, [triggers, groupBy, filter.facets.repository]);

  // A selection never holds a trigger that is gone.
  const ids = useMemo(() => new Set(triggers.map((t) => t.id)), [triggers]);
  const picked = useMemo(() => shown.filter((t) => selected.has(t.id) && ids.has(t.id)), [shown, selected, ids]);
  const toggle = (set: ReadonlySet<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  const allPicked = shown.length > 0 && picked.length === shown.length;

  const panelProjects = useMemo(
    () => projectRows(triggers, ctx).map((r) => ({ ...r, info: projects.get(r.root) })),
    [triggers, ctx, projects],
  );
  const slot = usePanelView('triggers');
  const panel = slot
    ? createPortal(
        <TriggersPanel
          counts={counts}
          status={filter.status}
          project={filter.project}
          projects={panelProjects}
          onStatus={(status) => view.setStatus(status)}
          onProject={(root) => view.setProject(root)}
        />,
        slot,
      )
    : null;

  const newTrigger = (root: string) => openTriggerEditor({ root, trigger: null });
  const openNewMenu = (rect: DOMRect) => {
    const choices = listed.filter((p) => p.exists);
    if (choices.length === 1) return newTrigger(choices[0]!.root);
    setMenu({ kind: 'new', x: rect.right - 260, y: rect.bottom + 4 });
  };
  // One bulk action at a time: its button says what it is doing, and a second click (on any of them) waits for it.
  const bulk = useBulkRun();
  const run = (action: BulkAction, work: () => Promise<unknown>) =>
    bulk.run(action, async () => {
      // A Resume whose dialog was closed changed nothing: the selection stays for another try.
      if ((await work().catch(() => undefined)) !== false) setSelected(new Set());
    });

  const header = (
    <ViewHeader title="Triggers">
      <span className={`min-w-0 truncate text-ui text-muted @max-[860px]:hidden`} data-triggers-summary>
        {summary.map((part, i) => (
          <span key={part.text}>
            {i > 0 && ' · '}
            <span className={part.tone === 'warn' ? 'text-caution' : ''}>{part.text}</span>
          </span>
        ))}
      </span>
      <div className="no-drag ml-auto flex shrink-0 items-center gap-2">
        {!global.on && global.offUntil !== null && (
          // In a narrow pane the switch's tooltip says it instead.
          <span className="shrink-0 text-ui text-muted @max-[860px]:hidden" data-triggers-back-on>
            {backOnLine(global.offUntil, now).replace(/^back on/, 'Back on')}
          </span>
        )}
        <OffSwitch label="all triggers" framed on={global.on} offTip={!global.on && global.offUntil !== null ? backOnLine(global.offUntil, now).replace(/^back on/, 'Back on') : undefined} onTurnOn={() => void turnTriggersOn({ kind: 'all' })} onTurnOff={(choice) => void turnTriggersOff({ kind: 'all' }, choice)} hook="triggers-all" />
        <Button variant="quiet" iconOnly icon={<Settings size={15} aria-hidden />} aria-label="Triggers settings" onClick={() => useSessions.getState().openSettings('triggers')} data-triggers-settings />
        <Button variant="primary" icon={<Plus size={13} aria-hidden />} disabled={listed.length === 0} onClick={(e) => openNewMenu(e.currentTarget.getBoundingClientRect())} data-triggers-new>
          New trigger
          <ChevronDown size={13} aria-hidden />
        </Button>
      </div>
    </ViewHeader>
  );

  return (
    <div className="@container flex h-full min-h-0 flex-col" data-triggers-view>
      {panel}
      {header}
      {!global.on && (
        <div className="shrink-0 px-6 pt-4 @max-[860px]:px-4">
          <Notice
            tone="accent"
            icon={<Zap size={15} aria-hidden />}
            actions={
              <>
                <Button size="md" aria-haspopup="menu" onClick={(e) => setMenu({ kind: 'change', x: e.currentTarget.getBoundingClientRect().right - 220, y: e.currentTarget.getBoundingClientRect().bottom + 4 })} data-triggers-change-off>
                  Change…
                </Button>
                <Button variant="primary" size="md" onClick={() => void turnTriggersOn({ kind: 'all' })} data-triggers-turn-on>
                  Turn on now
                </Button>
              </>
            }
            data-triggers-banner
          >
            <span className="grid gap-0.5">
              {/* When they are back on is said once, beside the switch. */}
              <span className="font-medium">All triggers are off</span>
              <span className="text-ui text-muted">
                Nothing is checked or started. Sessions that already run keep going.{waitingCount > 0 ? ` ${waitingCount === 1 ? '1 event is' : `${waitingCount} events are`} still waiting.` : ''}
              </span>
            </span>
          </Notice>
        </div>
      )}
      {triggers.length > 0 && <GhProblemBanner triggers={triggers} health={gh.health} now={now} again={gh.again} />}
      {triggers.length > 0 && (
        <div className="shrink-0 pt-3">
          <GhHealthLine health={gh.health} now={now} />
        </div>
      )}
      {triggers.length > 0 && <TriggersToolbar triggers={triggers} ctx={ctx} />}
      {/* Select all, at every width and outside the columns' aria-hidden row; the bulk actions join it once something is ticked. */}
      {shown.length > 0 && (
        <div className={`mx-6 mb-2 flex shrink-0 flex-wrap items-center gap-2 rounded-lg px-3 py-1.5 text-ui @max-[860px]:mx-4 ${picked.length > 0 ? 'bg-text/6' : ''}`} role="toolbar" aria-label="Select triggers" data-triggers-select-bar data-triggers-bulk={picked.length > 0 || undefined}>
          <Checkbox checked={allPicked ? true : picked.length > 0 ? 'mixed' : false} onChange={(on) => setSelected(on ? new Set(shown.map((t) => t.id)) : new Set())} dataAttrs={{ 'data-triggers-select-all': true }}>
            <span className="text-ui text-muted" data-triggers-bulk-count>
              {picked.length > 0 ? `${picked.length} selected` : `Select all (${shown.length})`}
            </span>
          </Checkbox>
          {picked.length > 0 && (
            <>
              <BulkButton action="pause" busy={bulk.busy} icon={<Pause size={12} aria-hidden />} onRun={() => run('pause', () => pauseTriggers(picked, { announce: true }))} hook="data-triggers-bulk-pause">
                Pause
              </BulkButton>
              <BulkButton action="resume" busy={bulk.busy} icon={<Play size={12} aria-hidden />} onRun={() => run('resume', () => resumeTriggers(picked, { announce: true }))} hook="data-triggers-bulk-resume">
                Resume
              </BulkButton>
              <BulkButton action="check" busy={bulk.busy} icon={<RefreshCw size={12} aria-hidden />} onRun={() => run('check', () => checkTriggersNow(picked))} hook="data-triggers-bulk-check">
                Check now
              </BulkButton>
              <BulkButton action="delete" busy={bulk.busy} variant="danger" icon={<Trash2 size={12} aria-hidden />} onRun={() => run('delete', () => deleteTriggers(picked))} hook="data-triggers-bulk-delete">
                Delete
              </BulkButton>
              <Button size="sm" variant="quiet" icon={<X size={12} aria-hidden />} onClick={() => setSelected(new Set())} className="ml-auto" data-triggers-bulk-clear>
                Clear
              </Button>
            </>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-[1600px] content-start gap-4 px-6 pt-1 pb-8 @max-[860px]:px-4">
          {!loaded ? null : triggers.length === 0 ? (
            <div className="grid justify-items-center gap-1.5 rounded-xl border border-dashed border-edge px-6 py-12 text-center" data-triggers-empty>
              <Zap size={24} className="text-trigger" aria-hidden />
              <h2 className="mt-1 text-title font-semibold">No triggers yet</h2>
              <p className="max-w-md text-ui text-muted">Start a session when CI fails on a branch, or when an issue gets a label or is assigned to you. Set one up for a project.</p>
              <Button icon={<Plus size={13} aria-hidden />} disabled={listed.length === 0} onClick={(e) => openNewMenu(e.currentTarget.getBoundingClientRect())} className="mt-2">
                New trigger
              </Button>
            </div>
          ) : shown.length === 0 ? (
            <div className="grid justify-items-center gap-1.5 px-6 py-12 text-center" data-triggers-no-match>
              <h2 className="text-title font-semibold">No triggers match</h2>
              <p className="text-ui text-muted">Nothing fits the search and filters.</p>
              <Button onClick={() => view.clearFilters()} className="mt-2">
                Clear filters
              </Button>
            </div>
          ) : (
            <>
              {/* The columns of a wide row, named once; a narrow pane puts them under the name. */}
              <div className="flex items-center gap-3 px-3 text-meta font-medium tracking-wide text-faint uppercase @max-[900px]:hidden" aria-hidden data-triggers-columns>
                <span className="w-3.5 shrink-0" />
                <span className="w-9 shrink-0" />
                <span className="w-7 shrink-0" />
                <span className={`grid min-w-0 flex-1 ${ROW_COLUMNS} gap-3`}>
                  <span>Trigger</span>
                  <span>Starts with</span>
                  <span>Priority</span>
                  <span>Status</span>
                </span>
                <span className="w-20 shrink-0">Last started</span>
                <span className="w-10 shrink-0">7 days</span>
                <span className="w-7 shrink-0" />
              </div>
              {groups.map((group) => (
                <Group
                  key={group.key}
                  group={group}
                  filtered={filtered}
                  grouped={groupBy}
                  statsOf={statsOf}
                  ctxNow={now}
                  renderRow={(trigger) => (
                    <div key={trigger.id}>
                      <TriggerRow
                        trigger={trigger}
                        events={byTrigger.get(trigger.id) ?? none}
                        now={now}
                        ctx={ctx}
                        expanded={open.has(trigger.id)}
                        onToggle={() => setOpen((s) => toggle(s, trigger.id, !s.has(trigger.id)))}
                        selected={selected.has(trigger.id)}
                        onSelect={(on) => setSelected((s) => toggle(s, trigger.id, on))}
                        showProject={groupBy !== 'project'}
                      />
                      {open.has(trigger.id) && (
                        <div className="px-3 pt-1 pb-3">
                          <TriggerCard trigger={trigger} events={byTrigger.get(trigger.id) ?? none} now={now} />
                        </div>
                      )}
                    </div>
                  )}
                />
              ))}
              <p className="px-1 text-meta text-muted">Each switch stays as you set it, drawn dimmed while a switch above it is off. Turning triggers back on restores exactly what ran before.</p>
            </>
          )}
          {loaded && <TriggersActivity now={now} onOpenTrigger={(id) => setOpen((s) => toggle(s, id, true))} />}
        </div>
      </div>
      {menu?.kind === 'new' && (
        <Menu
          x={menu.x}
          y={menu.y}
          width={260}
          label="New trigger in"
          entries={[{ heading: 'In which project?' }, ...listed.filter((p) => p.exists).map((p) => ({ label: p.name, icon: <ProjectIcon project={p} root={p.root} size={14} />, data: { 'data-triggers-new-in': p.root }, onSelect: () => newTrigger(p.root) }))]}
          onClose={() => setMenu(null)}
        />
      )}
      {menu?.kind === 'change' && <Menu x={menu.x} y={menu.y} width={220} label="Change how long triggers are off" entries={OFF_CHOICES.map((c) => ({ label: c.label, data: { 'data-triggers-change': c.value }, onSelect: () => void turnTriggersOff({ kind: 'all' }, c.value) }))} onClose={() => setMenu(null)} />}
    </div>
  );
}

/**
 * One group of the list: for a project, its switch (off for a while) and name; for another grouping, its name. Under any
 * filter or other grouping, Pause all and Resume all act on the triggers shown in it, with an Undo.
 */
function Group({ group, filtered, grouped, statsOf, ctxNow, renderRow }: { group: TriggerGroup; filtered: boolean; grouped: string; statsOf(trigger: Trigger): RowStats; ctxNow: number; renderRow(trigger: Trigger): React.ReactNode }) {
  const project = group.root !== undefined;
  const info = useProjects((s) => (group.root ? s.projects.get(group.root) : undefined));
  const sw = useTriggers((s) => (group.root ? projectSwitch({ global: s.settings.switch, projects: s.projectSwitches }, group.root) : null));
  const { pause, resume } = bulkTargets(group.triggers);
  const buttons = !project || filtered;
  const bulk = useBulkRun();
  return (
    <section className="rounded-xl border border-border bg-card" aria-label={group.label} data-triggers-group={group.key} data-triggers-grouped={grouped}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
        {group.root && sw && <OffSwitch label={`${group.label}'s triggers`} on={sw.on} onTurnOn={() => void turnTriggersOn({ kind: 'project', root: group.root! })} onTurnOff={(choice) => void turnTriggersOff({ kind: 'project', root: group.root! }, choice)} hook="triggers-project" />}
        {group.root && <ProjectIcon project={info} root={group.root} size={18} />}
        <h2 className="min-w-0 truncate text-ui font-semibold text-text">{group.label}</h2>
        <span className="min-w-0 truncate text-meta text-muted">
          {groupLine(group.triggers, statsOf)}
          {sw && !sw.on && ` · ${sw.offUntil === null ? 'Off' : `Off until ${untilClock(sw.offUntil, ctxNow)}`}`}
        </span>
        <span className="flex-1" />
        {sw && !sw.on && (
          <Button size="sm" onClick={() => void turnTriggersOn({ kind: 'project', root: group.root! })} data-triggers-project-turn-on>
            Turn on now
          </Button>
        )}
        {buttons && pause.length > 0 && (
          <BulkButton action="pause" busy={bulk.busy} icon={<Pause size={11} aria-hidden />} onRun={() => bulk.run('pause', () => pauseTriggers(pause, { announce: true }))} hook="data-triggers-pause-all">
            Pause all ({pause.length})
          </BulkButton>
        )}
        {buttons && resume.length > 0 && (
          <BulkButton action="resume" busy={bulk.busy} icon={<Play size={11} aria-hidden />} onRun={() => bulk.run('resume', () => resumeTriggers(resume, { announce: true }))} hook="data-triggers-resume-all">
            Resume all ({resume.length})
          </BulkButton>
        )}
      </div>
      <div className="grid gap-0.5 px-1 pb-1.5">{group.triggers.map(renderRow)}</div>
    </section>
  );
}

type BulkAction = 'pause' | 'resume' | 'check' | 'delete';
const DOING: Record<BulkAction, string> = { pause: 'Pausing…', resume: 'Resuming…', check: 'Checking…', delete: 'Deleting…' };

/** Runs one bulk action at a time: `busy` is the one running, and a call while it runs is ignored. */
function useBulkRun(): { busy: BulkAction | null; run(action: BulkAction, work: () => Promise<unknown>): Promise<void> } {
  const [busy, setBusy] = useState<BulkAction | null>(null);
  const running = useRef(false);
  const run = async (action: BulkAction, work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(action);
    try {
      await work().catch(() => {});
    } finally {
      running.current = false;
      setBusy(null);
    }
  };
  return { busy, run };
}

/** A bulk action's button: while it runs, a spinner and what it is doing ("Resuming…"); while any runs, it waits. */
function BulkButton({ action, busy, icon, variant, onRun, hook, children }: { action: BulkAction; busy: BulkAction | null; icon: ReactNode; variant?: 'danger'; onRun(): void; hook: string; children: ReactNode }) {
  const mine = busy === action;
  return (
    <Button size="sm" variant={variant} icon={mine ? <Loader2 size={12} className="animate-spin motion-reduce:animate-none" aria-hidden /> : icon} aria-busy={mine || undefined} aria-disabled={busy !== null || undefined} onClick={() => void onRun()} {...{ [hook]: true }}>
      {mine ? DOING[action] : children}
    </Button>
  );
}
