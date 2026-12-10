import { effectiveMaxAtOnce, PROVIDER_NAMES, quietUntil, triggerOrder, untilClock, type SessionProvider, type Trigger, type TriggerEvent, type TriggerOutcome } from '@seshboard/protocol/client';
import { checkedLine, PRIORITIES, PRIORITY_NAME, priorityOf, priorityRank, waitReason } from './triggers.ts';
import { heldBy, needsYouReason, pausedBySeshboard, runState, whyNotRunning, type SwitchState } from './triggerSwitches.ts';

// The Triggers view's list: what a row says, and how rows are filtered, grouped and sorted. Without React or the stores.

/** `paused` is both kinds of pause; `paused-you` counts an import's pause too, since it waits for you. */
export type StatusFilter = 'all' | 'on' | 'paused' | 'paused-you' | 'paused-seshboard' | 'off' | 'needs-you';
/** The Status chip's choices, in its order. */
export const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'on', 'paused', 'paused-you', 'paused-seshboard', 'off', 'needs-you'];
/** What a trigger can be told apart by, for a chip (several values: any of them) and for grouping. */
export type Facet = 'priority' | 'source' | 'account' | 'provider' | 'model' | 'starts' | 'repository';
export type GroupBy = 'project' | 'repository' | 'source' | 'account' | 'provider' | 'model' | 'starts' | 'priority' | 'status' | 'none';
export type SortBy = 'priority' | 'name' | 'last-started' | 'last-checked' | 'most-events';

export const FACETS: readonly Facet[] = ['priority', 'source', 'account', 'provider', 'model', 'starts', 'repository'];
export const FACET_NAME: Record<Facet, string> = { priority: 'Priority', source: 'Source', account: 'Account', provider: 'Provider', model: 'Model', starts: 'Starts', repository: 'Repository' };
export const GROUPS: ReadonlyArray<{ value: GroupBy; label: string }> = [
  { value: 'project', label: 'Project' },
  { value: 'repository', label: 'Repository' },
  { value: 'source', label: 'Source' },
  { value: 'account', label: 'Account' },
  { value: 'provider', label: 'Provider' },
  { value: 'model', label: 'Model' },
  { value: 'starts', label: 'Starts' },
  { value: 'priority', label: 'Priority' },
  { value: 'status', label: 'Status' },
  { value: 'none', label: 'None' },
];
export const SORTS: ReadonlyArray<{ value: SortBy; label: string }> = [
  { value: 'priority', label: 'Priority' },
  { value: 'name', label: 'Name' },
  { value: 'last-started', label: 'Last started' },
  { value: 'last-checked', label: 'Last checked' },
  { value: 'most-events', label: 'Most events' },
];
export const STATUS_NAME: Record<StatusFilter, string> = { all: 'All', on: 'On', paused: 'Paused', 'paused-you': 'Paused by you', 'paused-seshboard': 'Paused by Seshboard', off: 'Off', 'needs-you': 'Needs you' };

/** What the list is narrowed to. */
export interface TriggersFilter {
  search: string;
  status: StatusFilter;
  /** A project's folder, from the sidebar. */
  project: string | null;
  facets: Partial<Record<Facet, string[]>>;
}

/** What the view remembers for the person looking: the filter, the grouping and the sort. */
export interface ViewPrefs {
  filter: TriggersFilter;
  groupBy: GroupBy;
  sortBy: SortBy;
}

export const DEFAULT_FILTER: TriggersFilter = { search: '', status: 'all', project: null, facets: {} };
export const DEFAULT_VIEW: ViewPrefs = { filter: DEFAULT_FILTER, groupBy: 'project', sortBy: 'priority' };

/** Whether anything narrows the list (the search counts too). */
export const isFiltered = (filter: TriggersFilter): boolean => filter.search.trim() !== '' || filter.status !== 'all' || filter.project !== null || Object.values(filter.facets).some((v) => v && v.length > 0);

/**
 * The version the view is stored with. Version 2 made Sort by priority the default: a view stored before it (no version)
 * is read with that sort once, and everything else it remembers stays.
 */
export const VIEW_VERSION = 2;

/** Whether a stored view is from before the current version, and so is read again once. */
export const isOldView = (raw: unknown): boolean => !!raw && typeof raw === 'object' && (raw as Record<string, unknown>).version !== VIEW_VERSION;

/** Prefs read back from storage: anything unknown falls back to the default (a stored status from before keeps its meaning). */
export function readView(raw: unknown): ViewPrefs {
  if (!raw || typeof raw !== 'object') return DEFAULT_VIEW;
  const r = raw as Record<string, unknown>;
  const f = r.filter && typeof r.filter === 'object' ? (r.filter as Record<string, unknown>) : {};
  const facets: Partial<Record<Facet, string[]>> = {};
  const given = f.facets && typeof f.facets === 'object' ? (f.facets as Record<string, unknown>) : {};
  for (const facet of FACETS) {
    const values = given[facet];
    if (Array.isArray(values)) {
      const kept = values.filter((v): v is string => typeof v === 'string').slice(0, 50);
      if (kept.length) facets[facet] = kept;
    }
  }
  return {
    filter: {
      search: typeof f.search === 'string' ? f.search.slice(0, 200) : '',
      status: STATUS_FILTERS.find((s) => s === f.status) ?? 'all',
      project: typeof f.project === 'string' ? f.project : null,
      facets,
    },
    groupBy: GROUPS.find((g) => g.value === r.groupBy)?.value ?? DEFAULT_VIEW.groupBy,
    sortBy: isOldView(raw) ? DEFAULT_VIEW.sortBy : (SORTS.find((s) => s.value === r.sortBy)?.value ?? DEFAULT_VIEW.sortBy),
  };
}

/** What a row looks things up in. The stores fill it in; a test fills it with plain maps. */
export interface ListContext {
  switches: SwitchState;
  now: number;
  projectName(root: string): string;
  /** `owner/name` once gh has said; null before. */
  repoOf(root: string): string | null;
  /** The profile a trigger runs with (null: the default one); undefined for one that is gone. */
  profile(id: string | null): { id: string; name: string; provider: SessionProvider; defaultModel: string | null } | undefined;
  /** A model's name ("Opus"). */
  modelName(model: string): string;
  /** A pipeline's name; null for a deleted one. */
  pipelineName(id: string): string | null;
  /** Who gh is signed in as, for `@me`. */
  login(root: string): string | null;
  /** The projects in priority order (Triggers settings); the ones not listed come after, by name. */
  projectOrder: readonly string[];
}

const SOURCE_NAME = { ci: 'CI failures', issues: 'Issues', reviews: 'Reviews' } as const;

/** The model a trigger starts with, as its row says it: "Opus", or "Opus (default)" when it falls back, "Per step" for a pipeline. */
export function modelOf(trigger: Trigger, ctx: ListContext): { key: string; label: string } {
  if (trigger.start.kind === 'pipeline') return { key: 'per-step', label: 'per step' };
  if (trigger.draft.model) return { key: trigger.draft.model, label: ctx.modelName(trigger.draft.model) };
  const fallback = ctx.profile(trigger.draft.profileId)?.defaultModel ?? null;
  return fallback ? { key: `default:${fallback}`, label: `${ctx.modelName(fallback)} (default)` } : { key: 'default', label: 'Default model' };
}

/** One value of a facet for a trigger: its key (what a chip stores) and its label. */
export function facetValue(trigger: Trigger, facet: Facet, ctx: ListContext): { key: string; label: string } {
  switch (facet) {
    case 'priority': {
      const priority = priorityOf(trigger);
      return { key: priority, label: PRIORITY_NAME[priority] };
    }
    case 'source':
      return { key: trigger.source.kind, label: SOURCE_NAME[trigger.source.kind] };
    case 'account': {
      const profile = ctx.profile(trigger.draft.profileId);
      return { key: profile?.id ?? trigger.draft.profileId ?? 'default', label: profile?.name ?? 'Unknown account' };
    }
    case 'provider': {
      const provider = ctx.profile(trigger.draft.profileId)?.provider ?? 'claude';
      return { key: provider, label: PROVIDER_NAMES[provider] };
    }
    case 'model':
      return modelOf(trigger, ctx);
    case 'starts':
      return trigger.start.kind === 'pipeline' ? { key: 'pipeline', label: 'Pipelines' } : { key: 'session', label: 'Sessions' };
    case 'repository': {
      const repo = ctx.repoOf(trigger.projectRoot);
      return repo ? { key: repo, label: repo } : { key: `folder:${trigger.projectRoot}`, label: ctx.projectName(trigger.projectRoot) };
    }
  }
}

/** The values a facet has across `triggers`, for its chip's menu: sorted by label, each once with how many triggers have it. */
export function facetOptions(triggers: readonly Trigger[], facet: Facet, ctx: ListContext): Array<{ key: string; label: string; count: number }> {
  const seen = new Map<string, { key: string; label: string; count: number }>();
  // All three priorities are always there, High first, so a chip can pick one nothing has yet.
  if (facet === 'priority') for (const p of PRIORITIES) seen.set(p.value, { key: p.value, label: p.label, count: 0 });
  for (const trigger of triggers) {
    const { key, label } = facetValue(trigger, facet, ctx);
    const known = seen.get(key);
    if (known) known.count++;
    else seen.set(key, { key, label, count: 1 });
  }
  return [...seen.values()].sort((a, b) => (facet === 'priority' ? priorityRank(a.key) - priorityRank(b.key) : a.label.localeCompare(b.label)));
}

/** A trigger's place among the statuses, for the Status filter and Group by status: needing you comes first. */
export type StatusKey = 'needs-you' | 'on' | 'paused' | 'off';
export function statusKey(trigger: Trigger, ctx: ListContext): StatusKey {
  if (needsYouReason(trigger, ctx.now)) return 'needs-you';
  const run = runState(trigger, ctx.switches);
  return run === 'running' ? 'on' : run === 'paused' ? 'paused' : 'off';
}

/** What "Off" in the sidebar means: not paused, but held by a switch above. */
const isOff = (trigger: Trigger, ctx: ListContext) => !trigger.paused && heldBy(ctx.switches, trigger.projectRoot) !== null;

/** What a trigger watches, as its row's second line: "Any workflow on main", "Issues labelled seshboard, assigned to @mara-k". */
export function watchLine(trigger: Trigger, login: string | null): string {
  const source = trigger.source;
  const who = (name: string | null) => (name === '@me' ? (login ? `@${login}` : 'you') : name ? `@${name}` : null);
  if (source.kind === 'ci') {
    const workflows = source.workflows.length ? source.workflows.join(', ') : 'Any workflow';
    return `${workflows} on ${source.branch ?? 'the default branch'}`;
  }
  if (source.kind === 'issues') {
    const parts = [source.label ? `labelled ${source.label}` : null, source.assignee ? `assigned to ${who(source.assignee)}` : null].filter(Boolean);
    return `Issues ${parts.join(', ')}`;
  }
  const label = source.label ? `labelled ${source.label}` : null;
  const reviewer = source.reviewer ? (source.reviewer === '@me' ? 'asking for your review' : `asking ${who(source.reviewer)} for a review`) : null;
  return `Pull requests ${[label, reviewer].filter(Boolean).join(', ')}`;
}

/** What a trigger starts with: "Pipeline: Fix CI", or "Work · Opus · Claude Code" (account, model, provider). */
export function startsLine(trigger: Trigger, ctx: ListContext): string {
  if (trigger.start.kind === 'pipeline') return `Pipeline: ${ctx.pipelineName(trigger.start.pipelineId) ?? 'a deleted pipeline'}`;
  return [facetValue(trigger, 'account', ctx).label, modelOf(trigger, ctx).label, facetValue(trigger, 'provider', ctx).label].join(' · ');
}

/** What the row's numbers are made of. */
export interface RowStats {
  /** When it last started something; null before it did. */
  lastStartedAt: number | null;
  /** Events it found in the last 7 days. */
  events7d: number;
  busy: number;
  max: number;
  /** Events that wait for a slot under its own limit. */
  waiting: number;
  /** Events held in Upcoming's queue by the focus or usage limit. */
  queued: number;
  /** Why the oldest waiting event waits when a limit over all triggers holds it ("waits: day limit reached"). */
  waitReason: string | null;
  /** Events whose session couldn't start (`failed`), retried or given up. */
  failed: number;
}

const WEEK = 7 * 86_400_000;

export function rowStats(trigger: Pick<Trigger, 'maxAtOnce' | 'draft'>, events: readonly TriggerEvent[], busy: (event: TriggerEvent) => boolean, now: number): RowStats {
  let lastStartedAt: number | null = null;
  let events7d = 0;
  let waiting = 0;
  let queued = 0;
  let failed = 0;
  let held: { at: number; text: string } | null = null;
  for (const event of events) {
    if (event.status === 'started') {
      const at = event.startedAt ?? event.createdAt;
      if (lastStartedAt === null || at > lastStartedAt) lastStartedAt = at;
    }
    if (event.createdAt >= now - WEEK) events7d++;
    if (event.status === 'waiting') {
      waiting++;
      const reason = waitReason(event);
      if (reason && (held === null || event.createdAt < held.at)) held = { at: event.createdAt, text: reason };
    }
    if (event.status === 'queued') queued++;
    if (event.status === 'failed') failed++;
  }
  return { lastStartedAt, events7d, busy: events.filter(busy).length, max: effectiveMaxAtOnce(trigger), waiting, queued, waitReason: held?.text ?? null, failed };
}

/** A part of a row's status: text, in the needs-you colour, or a link to where the events wait. */
export interface StatusPart {
  text: string;
  tone?: 'warn';
  link?: 'waiting' | 'queue';
}

/**
 * The row's status: why it doesn't run (with what waits), or "checked 2m ago · 1 of 3 busy · 2 waiting". A trigger that
 * needs you says what is wrong.
 */
export function statusParts(trigger: Trigger, stats: RowStats, state: SwitchState, now: number): StatusPart[] {
  const waiting: StatusPart[] = [...(stats.waiting ? [{ text: `${stats.waiting} waiting`, link: 'waiting' as const }] : []), ...(stats.waiting && stats.waitReason ? [{ text: stats.waitReason.replace(/^waits: /, '') }] : []), ...(stats.queued ? [{ text: `${stats.queued} in the queue`, link: 'queue' as const }] : []), ...(stats.failed ? [{ text: `${stats.failed} failed to start`, tone: 'warn' as const }] : [])];
  // Next to the rest, never instead of it: what is busy, waits or failed from before still shows.
  const watch: StatusPart[] = trigger.watchOnly ? [{ text: 'Watch only' }] : [];
  const why = whyNotRunning(trigger, state);
  const needs = needsYouReason(trigger, now);
  if (why) return [{ text: why, tone: needs && trigger.paused ? ('warn' as const) : undefined }, ...watch, ...waiting];
  // Outside its active hours it checks nothing: when it does again says more than when it last did.
  const quiet = needs ? null : quietUntil(trigger, state.hours ?? null, now);
  return [{ text: needs ?? (quiet !== null ? `Quiet until ${untilClock(quiet, now)}` : checkedLine(trigger.lastCheckedAt, now)), tone: needs ? ('warn' as const) : undefined }, ...watch, ...(needs ? [] : [{ text: stats.busy > 0 ? `${stats.busy} of ${stats.max} busy` : 'idle' }]), ...waiting];
}

/** "Last started": "14:02" today, "yesterday", a day, or a dash before it started anything. */
export function lastStartedWord(at: number | null, now: number): string {
  if (at === null) return '–';
  const d = new Date(at);
  const days = Math.round((Date.UTC(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000);
  if (days === 0) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (days === 1) return 'yesterday';
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

// --- Filter, sort, group ---------------------------------------------------------------------------------------------

/** What search looks in: the name, the project, what it watches and what it starts with. */
const haystack = (trigger: Trigger, ctx: ListContext) => [trigger.name, ctx.projectName(trigger.projectRoot), watchLine(trigger, ctx.login(trigger.projectRoot)), startsLine(trigger, ctx)].join(' ').toLowerCase();

/** Whether a trigger passes the filter. The sidebar's project and the status are part of it. */
export function matches(trigger: Trigger, filter: TriggersFilter, ctx: ListContext): boolean {
  if (filter.project !== null && trigger.projectRoot !== filter.project) return false;
  if (filter.status === 'needs-you' && !needsYouReason(trigger, ctx.now)) return false;
  if (filter.status === 'on' && runState(trigger, ctx.switches) !== 'running') return false;
  if (filter.status === 'paused' && !trigger.paused) return false;
  if (filter.status === 'paused-you' && (!trigger.paused || pausedBySeshboard(trigger))) return false;
  if (filter.status === 'paused-seshboard' && !pausedBySeshboard(trigger)) return false;
  if (filter.status === 'off' && !isOff(trigger, ctx)) return false;
  for (const facet of FACETS) {
    const wanted = filter.facets[facet];
    if (wanted?.length && !wanted.includes(facetValue(trigger, facet, ctx).key)) return false;
  }
  const words = filter.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = haystack(trigger, ctx);
  return words.every((word) => text.includes(word));
}

/**
 * Two projects in priority order: the ones in Triggers settings' order first, the rest after them by name. The engine's
 * own order (`triggerOrder` in the protocol), so the list never disagrees with what goes first when something is short.
 */
export function compareProjects(ctx: Pick<ListContext, 'projectOrder' | 'projectName'>): (a: string, b: string) => number {
  const { rank } = triggerOrder(ctx);
  // Two triggers of the same priority compare by their projects alone.
  return (a, b) => rank({ id: '', projectRoot: a, createdAt: 0 }, { id: '', projectRoot: b, createdAt: 0 });
}

/**
 * Triggers in the order they go first, as the engine has it (`triggerOrder`): High, Normal, Low, then the project order,
 * then the oldest; the name only breaks what is still a tie.
 */
export function comparePriority(ctx: Pick<ListContext, 'projectOrder' | 'projectName'>): (a: Trigger, b: Trigger) => number {
  const order = triggerOrder(ctx);
  return (a, b) => order.triggers(a, b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * The projects Settings › Triggers lists, in order: the ones in `projectOrder` first (those that have no trigger any more
 * are left out), then the rest by name.
 */
export function orderedProjects(roots: readonly string[], projectOrder: readonly string[], projectName: (root: string) => string): string[] {
  return [...new Set(roots)].sort(compareProjects({ projectOrder, projectName }));
}

/**
 * The order to save after the projects shown were reordered: `shown` is their new order. Entries of the stored order that
 * aren't shown (a project with no trigger now, or one that is gone) keep the place they have, and the shown ones fill
 * the other places in their new order.
 */
export function placeShown(stored: readonly string[], shown: readonly string[]): string[] {
  const showing = new Set(shown);
  const total = stored.filter((root) => !showing.has(root)).length + shown.length;
  const out: Array<string | undefined> = Array.from({ length: total }, () => undefined);
  stored.forEach((root, at) => {
    if (!showing.has(root)) out[at] = root;
  });
  const queue = [...shown];
  return out.map((root) => root ?? queue.shift()!);
}

/** Triggers sorted: by priority, by name, or by a number (largest first) with the name breaking ties and never-started ones last. */
export function sortTriggers(triggers: readonly Trigger[], sortBy: SortBy, stats: (trigger: Trigger) => RowStats, ctx: Pick<ListContext, 'projectOrder' | 'projectName'>): Trigger[] {
  const byName = (a: Trigger, b: Trigger) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  if (sortBy === 'priority') return [...triggers].sort(comparePriority(ctx));
  const number = (trigger: Trigger): number | null => (sortBy === 'last-started' ? stats(trigger).lastStartedAt : sortBy === 'last-checked' ? trigger.lastCheckedAt : sortBy === 'most-events' ? stats(trigger).events7d : null);
  return [...triggers].sort((a, b) => {
    if (sortBy === 'name') return byName(a, b);
    const x = number(a);
    const y = number(b);
    if (x === null && y !== null) return 1;
    if (y === null && x !== null) return -1;
    return (y ?? 0) - (x ?? 0) || byName(a, b);
  });
}

export interface TriggerGroup {
  key: string;
  label: string;
  /** For a project's group: its folder. */
  root?: string;
  triggers: Trigger[];
}

const PRIORITY_ORDER = PRIORITIES.map((p) => p.value as string);
const STATUS_ORDER: StatusKey[] = ['needs-you', 'on', 'paused', 'off'];
const STATUS_GROUP_LABEL: Record<StatusKey, string> = { 'needs-you': 'Needs you', on: 'On', paused: 'Paused', off: 'Off' };

/**
 * Groups already sorted triggers; each group keeps their order. Groups are by name (projects in the project order), Priority
 * from High to Low, Status by importance, None is one.
 */
export function groupTriggers(triggers: readonly Trigger[], groupBy: GroupBy, ctx: ListContext): TriggerGroup[] {
  if (groupBy === 'none') return triggers.length ? [{ key: 'all', label: 'Triggers', triggers: [...triggers] }] : [];
  const groups = new Map<string, TriggerGroup>();
  for (const trigger of triggers) {
    let key: string;
    let label: string;
    let root: string | undefined;
    if (groupBy === 'project') {
      key = trigger.projectRoot;
      label = ctx.projectName(trigger.projectRoot);
      root = trigger.projectRoot;
    } else if (groupBy === 'status') {
      const status = statusKey(trigger, ctx);
      key = status;
      label = STATUS_GROUP_LABEL[status];
    } else {
      ({ key, label } = facetValue(trigger, groupBy, ctx));
    }
    const group = groups.get(key);
    if (group) group.triggers.push(trigger);
    else groups.set(key, { key, label, root, triggers: [trigger] });
  }
  const list = [...groups.values()];
  if (groupBy === 'status') return list.sort((a, b) => STATUS_ORDER.indexOf(a.key as StatusKey) - STATUS_ORDER.indexOf(b.key as StatusKey));
  if (groupBy === 'priority') return list.sort((a, b) => PRIORITY_ORDER.indexOf(a.key) - PRIORITY_ORDER.indexOf(b.key));
  if (groupBy === 'project') {
    const byProject = compareProjects(ctx);
    return list.sort((a, b) => byProject(a.key, b.key));
  }
  return list.sort((a, b) => a.label.localeCompare(b.label));
}

/** The sidebar's projects, with how many triggers each has and whether its switch is off. */
export function projectRows(triggers: readonly Trigger[], ctx: ListContext): Array<{ root: string; name: string; count: number; off: boolean }> {
  const counts = new Map<string, number>();
  for (const trigger of triggers) counts.set(trigger.projectRoot, (counts.get(trigger.projectRoot) ?? 0) + 1);
  return [...counts]
    .map(([root, count]) => ({ root, name: ctx.projectName(root), count, off: !ctx.switches.projects.every((p) => p.root !== root || p.switch.on) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What the Pause all and Resume all buttons of a set of triggers act on: the running ones, and the paused ones. */
export function bulkTargets(triggers: readonly Trigger[]): { pause: Trigger[]; resume: Trigger[] } {
  return { pause: triggers.filter((t) => !t.paused), resume: triggers.filter((t) => t.paused) };
}

/** The group header's line: "3 triggers · 1 of 3 busy". */
export function groupLine(triggers: readonly Trigger[], stats: (trigger: Trigger) => RowStats): string {
  const busy = triggers.reduce((sum, t) => sum + stats(t).busy, 0);
  const max = triggers.reduce((sum, t) => sum + (t.paused ? 0 : stats(t).max), 0);
  return `${triggers.length} ${triggers.length === 1 ? 'trigger' : 'triggers'}${busy > 0 ? ` · ${busy} of ${max} busy` : ''}`;
}

/**
 * What Upcoming's Triggers card shows: the triggers that need you, the events that wait for a slot (oldest first), and a
 * line for each switch that is off (all triggers, or else each project's with a trigger there). `count` is what the card
 * lists, and what the Triggers tab's badge counts.
 */
export function cardNews(triggers: readonly Trigger[], events: readonly TriggerEvent[], state: SwitchState, now: number): { needing: Trigger[]; waiting: TriggerEvent[]; offAll: boolean; offProjects: string[]; count: number } {
  const shown = new Set(triggers.map((t) => t.id));
  const needing = triggers.filter((t) => needsYouReason(t, now) !== null);
  const waiting = events.filter((e) => e.status === 'waiting' && shown.has(e.triggerId)).sort((a, b) => a.createdAt - b.createdAt);
  const offAll = !state.global.on && triggers.length > 0;
  const offProjects = offAll ? [] : [...new Set(triggers.map((t) => t.projectRoot))].filter((root) => heldBy(state, root) !== null);
  return { needing, waiting, offAll, offProjects, count: needing.length + waiting.length + (offAll ? 1 : offProjects.length) };
}

/**
 * A trigger's cost and outcome line (`triggers.outcome`): "Last 30 days: ≈$2.40 · 2 merged · 1 Done · 1 failed".
 * `cost` is the formatted estimate, null while Show estimated cost is off. Outcomes that are 0 are left out.
 */
export function outcomeLine(o: TriggerOutcome, cost: string | null): string {
  const parts = [o.merged && `${o.merged} merged`, o.done && `${o.done} Done`, o.open && `${o.open} open`, o.failed && `${o.failed} failed`].filter(Boolean);
  if (!parts.length) return `Nothing started in the last ${o.days} days`;
  return `Last ${o.days} days: ${[cost, ...parts].filter(Boolean).join(' · ')}`;
}
