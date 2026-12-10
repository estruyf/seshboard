import { describe, expect, it } from 'vitest';
import { triggerOrder, type Trigger, type TriggerEvent } from '@seshboard/protocol/client';
import {
  bulkTargets,
  outcomeLine,
  cardNews,
  compareProjects,
  DEFAULT_FILTER,
  DEFAULT_VIEW,
  facetOptions,
  facetValue,
  groupLine,
  groupTriggers,
  isFiltered,
  lastStartedWord,
  matches,
  modelOf,
  orderedProjects,
  placeShown,
  projectRows,
  readView,
  STATUS_FILTERS,
  rowStats,
  sortTriggers,
  startsLine,
  VIEW_VERSION,
  isOldView,
  statusKey,
  statusParts,
  watchLine,
  type ListContext,
  type RowStats,
} from './triggersList.ts';
import { SWITCH_ON, type SwitchState } from './triggerSwitches.ts';

const NOW = new Date(2026, 11, 1, 11, 0, 0).getTime();
const ACME = '/dev/acme';
const DOCS = '/dev/docs';
const switches: SwitchState = { global: SWITCH_ON, projects: [{ root: DOCS, switch: { on: false, offSince: 1, offUntil: null } }] };
const ctx = (over: Partial<ListContext> = {}): ListContext => ({
  switches,
  now: NOW,
  projectName: (root) => root.split('/').at(-1)!,
  repoOf: (root) => (root === ACME ? 'me/acme' : null),
  profile: (id) =>
    id === 'work'
      ? { id: 'work', name: 'Work', provider: 'claude', defaultModel: 'opus' }
      : id === 'cx'
        ? { id: 'cx', name: 'Codex', provider: 'codex', defaultModel: null }
        : { id: 'default', name: 'Personal', provider: 'claude', defaultModel: null },
  modelName: (m) => ({ opus: 'Opus', sonnet: 'Sonnet' })[m] ?? m,
  pipelineName: (id) => (id === 'fix-ci' ? 'Fix CI' : null),
  login: () => 'mara-k',
  projectOrder: [],
  ...over,
});
const trigger = (over: Record<string, unknown> = {}): Trigger =>
  ({
    id: 't1',
    projectRoot: ACME,
    name: 'CI fails on main',
    source: { kind: 'ci', branch: 'main', workflows: [] },
    start: { kind: 'session' },
    draft: { profileId: 'work', model: null },
    maxAtOnce: 3,
    paused: false,
    pausedReason: null,
    failures: 0,
    lastError: null,
    blockedUntil: null,
    lastCheckedAt: NOW - 2 * 60_000,
    ...over,
  }) as unknown as Trigger;
const event = (over: Partial<TriggerEvent>): TriggerEvent => ({ id: 'e', triggerId: 't1', status: 'started', createdAt: NOW - 1000, startedAt: NOW - 500, ...over }) as TriggerEvent;
const stats = (over: Partial<RowStats> = {}): RowStats => ({ lastStartedAt: null, events7d: 0, busy: 0, max: 3, waiting: 0, queued: 0, waitReason: null, failed: 0, ...over });

describe('what a row says', () => {
  it('says what it watches', () => {
    expect(watchLine(trigger(), null)).toBe('Any workflow on main');
    expect(watchLine(trigger({ source: { kind: 'ci', branch: null, workflows: ['CI', 'Lint'] } }), null)).toBe('CI, Lint on the default branch');
    expect(watchLine(trigger({ source: { kind: 'issues', label: 'seshboard', assignee: '@me' } }), 'mara-k')).toBe('Issues labelled seshboard, assigned to @mara-k');
    expect(watchLine(trigger({ source: { kind: 'issues', label: null, assignee: '@me' } }), null)).toBe('Issues assigned to you');
    expect(watchLine(trigger({ source: { kind: 'reviews', label: null, reviewer: '@me' } }), null)).toBe('Pull requests asking for your review');
    expect(watchLine(trigger({ source: { kind: 'reviews', label: 'ready', reviewer: 'bob' } }), null)).toBe('Pull requests labelled ready, asking @bob for a review');
  });

  it('says what it starts with, and the model it falls back to', () => {
    expect(startsLine(trigger({ draft: { profileId: 'work', model: 'sonnet' } }), ctx())).toBe('Work · Sonnet · Claude Code');
    expect(startsLine(trigger(), ctx())).toBe('Work · Opus (default) · Claude Code');
    expect(startsLine(trigger({ draft: { profileId: null, model: null } }), ctx())).toBe('Personal · Default model · Claude Code');
    expect(startsLine(trigger({ draft: { profileId: 'cx', model: null } }), ctx())).toBe('Codex · Default model · OpenAI Codex');
    expect(startsLine(trigger({ start: { kind: 'pipeline', pipelineId: 'fix-ci' } }), ctx())).toBe('Pipeline: Fix CI');
    expect(startsLine(trigger({ start: { kind: 'pipeline', pipelineId: 'gone' } }), ctx())).toBe('Pipeline: a deleted pipeline');
    expect(modelOf(trigger({ start: { kind: 'pipeline', pipelineId: 'fix-ci' } }), ctx()).label).toBe('per step');
  });

  it('counts events, busy sessions and what waits', () => {
    const events = [
      event({ id: 'a' }),
      event({ id: 'b', status: 'waiting', startedAt: null }),
      event({ id: 'c', status: 'queued', startedAt: null }),
      event({ id: 'd', createdAt: NOW - 8 * 86_400_000, startedAt: NOW - 8 * 86_400_000 }),
      event({ id: 'f', status: 'failed', createdAt: NOW - 8 * 86_400_000, startedAt: null }),
    ];
    expect(rowStats(trigger(), events, (e) => e.id === 'a', NOW)).toEqual({ lastStartedAt: NOW - 500, events7d: 3, busy: 1, max: 3, waiting: 1, queued: 1, waitReason: null, failed: 1 });
    expect(rowStats(trigger(), [], () => false, NOW).lastStartedAt).toBeNull();
  });

  it('keeps the reason the oldest waiting event waits for when a limit over all triggers holds it', () => {
    const events = [
      event({ id: 'new', status: 'waiting', createdAt: 20, startedAt: null, reason: 'waits: day limit reached' }),
      event({ id: 'old', status: 'waiting', createdAt: 10, startedAt: null, reason: 'waits: 6 at once across all triggers' }),
      event({ id: 'own', status: 'waiting', createdAt: 5, startedAt: null, reason: null }),
      event({ id: 'skip', status: 'skipped', createdAt: 1, startedAt: null, reason: 'waits: nothing' }),
    ];
    const held = rowStats(trigger(), events, () => false, NOW);
    expect(held.waitReason).toBe('waits: 6 at once across all triggers');
    // The row says it after "3 waiting", so without the "waits: " the event's own line has.
    expect(statusParts(trigger(), { ...stats(), waiting: 3, waitReason: held.waitReason }, switches, NOW).map((p) => p.text)).toEqual(['checked 2m ago', 'idle', '3 waiting', '6 at once across all triggers']);
    expect(rowStats(trigger(), [events[2]!], () => false, NOW).waitReason).toBeNull();
  });

  it('writes the status: checked, busy, waiting', () => {
    expect(statusParts(trigger(), stats({ busy: 1, waiting: 2 }), switches, NOW)).toEqual([{ text: 'checked 2m ago' }, { text: '1 of 3 busy' }, { text: '2 waiting', link: 'waiting' }]);
    expect(statusParts(trigger(), stats(), switches, NOW).map((p) => p.text)).toEqual(['checked 2m ago', 'idle']);
    expect(statusParts(trigger(), stats({ failed: 2 }), switches, NOW)).toEqual([{ text: 'checked 2m ago' }, { text: 'idle' }, { text: '2 failed to start', tone: 'warn' }]);
    expect(statusParts(trigger(), stats({ queued: 1 }), switches, NOW).at(-1)).toEqual({ text: '1 in the queue', link: 'queue' });
  });

  it('says when a trigger outside its active hours checks again, its own hours before Triggers settings\'', () => {
    // NOW is Tuesday 1 December, 11:00 local.
    const evenings = { days: [2], from: '18:00', to: '23:00' };
    expect(statusParts(trigger({ activeHours: evenings }), stats(), switches, NOW).map((p) => p.text)).toEqual(['Quiet until 18:00', 'idle']);
    expect(statusParts(trigger(), stats(), { ...switches, hours: evenings }, NOW).map((p) => p.text)).toEqual(['Quiet until 18:00', 'idle']);
    expect(statusParts(trigger({ activeHours: { days: [2], from: '09:00', to: '12:00' } }), stats(), { ...switches, hours: evenings }, NOW).map((p) => p.text)).toEqual(['checked 2m ago', 'idle']);
  });

  it('says why a trigger does not run instead, keeping what waits', () => {
    expect(statusParts(trigger({ projectRoot: DOCS }), stats({ waiting: 2 }), switches, NOW)).toEqual([{ text: 'Off: triggers of this project are off' }, { text: '2 waiting', link: 'waiting' }]);
    expect(statusParts(trigger({ paused: true }), stats(), switches, NOW)).toEqual([{ text: 'Paused' }]);
    expect(statusParts(trigger({ paused: true, pausedReason: 'gh is signed out' }), stats(), switches, NOW)[0]).toEqual({ text: 'Paused by Seshboard: gh is signed out', tone: 'warn' });
    expect(statusParts(trigger({ failures: 2, lastError: 'boom' }), stats(), switches, NOW)).toEqual([{ text: 'The last 2 checks failed: boom', tone: 'warn' }]);
  });

  it('words the last start', () => {
    expect(lastStartedWord(null, NOW)).toBe('–');
    expect(lastStartedWord(new Date(2026, 11, 1, 9, 5).getTime(), NOW)).toBe('09:05');
    expect(lastStartedWord(new Date(2026, 10, 30, 9, 5).getTime(), NOW)).toBe('yesterday');
  });
});

describe('filtering', () => {
  const list = [
    trigger({ id: 'a', name: 'CI fails on main' }),
    trigger({ id: 'b', name: 'Issues for you', source: { kind: 'issues', label: 'seshboard', assignee: '@me' }, draft: { profileId: null, model: 'sonnet' } }),
    trigger({ id: 'c', name: 'Paused one', paused: true }),
    trigger({ id: 'd', name: 'Needs fixing', paused: true, pausedReason: 'gh is signed out', projectRoot: ACME }),
    trigger({ id: 'e', name: 'Docs issues', projectRoot: DOCS, source: { kind: 'issues', label: 'docs', assignee: null } }),
  ];
  const ids = (filter: Partial<typeof DEFAULT_FILTER>) => list.filter((t) => matches(t, { ...DEFAULT_FILTER, ...filter }, ctx())).map((t) => t.id);

  it('shows everything by default', () => {
    expect(ids({})).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(isFiltered(DEFAULT_FILTER)).toBe(false);
  });

  it('filters by status', () => {
    expect(ids({ status: 'needs-you' })).toEqual(['d']);
    expect(ids({ status: 'paused' })).toEqual(['c', 'd']);
    expect(ids({ status: 'off' })).toEqual(['e']);
    expect(ids({ status: 'on' })).toEqual(['a', 'b']);
    expect(ids({ status: 'paused-you' })).toEqual(['c']);
    expect(ids({ status: 'paused-seshboard' })).toEqual(['d']);
  });

  it('counts an import\'s pause as paused by you, not by Seshboard', () => {
    const imported = trigger({ id: 'i', paused: true, pausedReason: 'Imported. Check it, then resume.' });
    expect(matches(imported, { ...DEFAULT_FILTER, status: 'paused-you' }, ctx())).toBe(true);
    expect(matches(imported, { ...DEFAULT_FILTER, status: 'paused-seshboard' }, ctx())).toBe(false);
  });

  it('filters by project, and by chips: any value of a chip, all chips', () => {
    expect(ids({ project: DOCS })).toEqual(['e']);
    expect(ids({ facets: { source: ['issues'] } })).toEqual(['b', 'e']);
    expect(ids({ facets: { source: ['issues', 'ci'] } })).toHaveLength(5);
    expect(ids({ facets: { source: ['issues'], account: ['default'] } })).toEqual(['b']);
    expect(ids({ facets: { model: ['sonnet'] } })).toEqual(['b']);
    expect(ids({ facets: { repository: ['me/acme'] } })).toEqual(['a', 'b', 'c', 'd']);
    expect(isFiltered({ ...DEFAULT_FILTER, facets: { source: ['ci'] } })).toBe(true);
    expect(isFiltered({ ...DEFAULT_FILTER, facets: { source: [] } })).toBe(false);
  });

  it('searches the name, the project, what it watches and what it starts with', () => {
    expect(ids({ search: 'docs' })).toEqual(['e']);
    expect(ids({ search: 'seshboard issues' })).toEqual(['b']);
    expect(ids({ search: 'SONNET' })).toEqual(['b']);
    expect(ids({ search: 'nothing like it' })).toEqual([]);
  });

  it('lists a chip menu from what the triggers have', () => {
    expect(facetOptions(list, 'source', ctx())).toEqual([
      { key: 'ci', label: 'CI failures', count: 3 },
      { key: 'issues', label: 'Issues', count: 2 },
    ]);
  });

  it('tells a trigger its facets', () => {
    expect(facetValue(trigger(), 'provider', ctx())).toEqual({ key: 'claude', label: 'Claude Code' });
    expect(facetValue(trigger({ draft: { profileId: 'cx' } }), 'provider', ctx())).toEqual({ key: 'codex', label: 'OpenAI Codex' });
    expect(facetValue(trigger({ start: { kind: 'pipeline', pipelineId: 'x' } }), 'starts', ctx())).toEqual({ key: 'pipeline', label: 'Pipelines' });
    expect(facetValue(trigger({ projectRoot: DOCS }), 'repository', ctx())).toEqual({ key: `folder:${DOCS}`, label: 'docs' });
  });
});

describe('sorting', () => {
  const a = trigger({ id: 'a', name: 'Alpha', lastCheckedAt: 100 });
  const b = trigger({ id: 'b', name: 'Beta', lastCheckedAt: 300 });
  const c = trigger({ id: 'c', name: 'Gamma', lastCheckedAt: null });
  const by: Record<string, RowStats> = { a: stats({ lastStartedAt: 5, events7d: 1 }), b: stats({ lastStartedAt: 9, events7d: 7 }), c: stats() };
  const get = (t: Trigger) => by[t.id]!;
  const order = (sortBy: Parameters<typeof sortTriggers>[1], over: Partial<ListContext> = {}) => sortTriggers([c, a, b], sortBy, get, ctx(over)).map((t) => t.id);

  it('sorts by name, last started, last checked or most events, never-started last', () => {
    expect(order('name')).toEqual(['a', 'b', 'c']);
    expect(order('last-started')).toEqual(['b', 'a', 'c']);
    expect(order('last-checked')).toEqual(['b', 'a', 'c']);
    expect(order('most-events')).toEqual(['b', 'a', 'c']);
  });

  it('sorts by priority, then the project order, then the name', () => {
    const list = [
      trigger({ id: 'n-acme', name: 'Zed', projectRoot: ACME }),
      trigger({ id: 'l-acme', name: 'Alpha', projectRoot: ACME, priority: 'low' }),
      trigger({ id: 'h-docs', name: 'Beta', projectRoot: DOCS, priority: 'high' }),
      trigger({ id: 'h-acme-b', name: 'Mid', projectRoot: ACME, priority: 'high' }),
      trigger({ id: 'h-acme-a', name: 'Early', projectRoot: ACME, priority: 'high' }),
      trigger({ id: 'n-docs', name: 'Aaa', projectRoot: DOCS }),
    ];
    const ids = (over: Partial<ListContext> = {}) => sortTriggers(list, 'priority', () => stats(), ctx(over)).map((t) => t.id);
    // Without a project order the projects go by name: acme, docs.
    expect(ids()).toEqual(['h-acme-a', 'h-acme-b', 'h-docs', 'n-acme', 'n-docs', 'l-acme']);
    // Docs first once the project order says so; the priority still comes before it.
    expect(ids({ projectOrder: [DOCS] })).toEqual(['h-docs', 'h-acme-a', 'h-acme-b', 'n-docs', 'n-acme', 'l-acme']);
  });

  it("lists two Normal triggers of one project in the engine's order: the oldest first, whatever their names", () => {
    const older = trigger({ id: 'z', name: 'Zed', createdAt: 100 });
    const newer = trigger({ id: 'a', name: 'Alpha', createdAt: 200 });
    expect(sortTriggers([newer, older], 'priority', () => stats(), ctx()).map((t) => t.id)).toEqual(['z', 'a']);
    const engine = triggerOrder({ projectOrder: [], projectName: (root) => root });
    expect([newer, older].sort(engine.triggers).map((t) => t.id)).toEqual(['z', 'a']);
    // The same age: the name breaks the tie.
    expect(sortTriggers([trigger({ id: 'b', name: 'B', createdAt: 5 }), trigger({ id: 'c', name: 'A', createdAt: 5 })], 'priority', () => stats(), ctx()).map((t) => t.id)).toEqual(['c', 'b']);
  });

  it('takes a trigger without a priority as Normal', () => {
    const plain = trigger({ id: 'p', name: 'Plain' });
    const low = trigger({ id: 'l', name: 'A low one', priority: 'low' });
    expect(sortTriggers([low, plain], 'priority', () => stats(), ctx()).map((t) => t.id)).toEqual(['p', 'l']);
  });

  it('puts the projects of the order first, and the rest by name', () => {
    const by = compareProjects(ctx({ projectOrder: ['/dev/zeta', '/dev/beta'] }));
    expect(['/dev/acme', '/dev/beta', '/dev/zeta', '/dev/alpha'].sort(by)).toEqual(['/dev/zeta', '/dev/beta', '/dev/acme', '/dev/alpha']);
  });

  it('lists the projects of Settings in order, leaving out what is gone and not repeating one', () => {
    const name = (root: string) => root.split('/').at(-1)!;
    expect(orderedProjects(['/dev/acme', '/dev/docs', '/dev/acme', '/dev/api'], ['/dev/gone', '/dev/docs'], name)).toEqual(['/dev/docs', '/dev/acme', '/dev/api']);
    expect(orderedProjects(['/dev/docs', '/dev/acme'], [], name)).toEqual(['/dev/acme', '/dev/docs']);
    expect(orderedProjects([], ['/dev/docs'], name)).toEqual([]);
  });
});

describe('saving a new project order', () => {
  it('keeps what is stored but not shown where it is, and puts the shown ones in their new order', () => {
    expect(placeShown(['gone', 'docs', 'acme'], ['api', 'docs', 'acme'])).toEqual(['gone', 'api', 'docs', 'acme']);
    expect(placeShown(['docs', 'gone', 'acme'], ['acme', 'docs'])).toEqual(['acme', 'gone', 'docs']);
    expect(placeShown(['docs', 'acme', 'gone'], ['acme', 'docs'])).toEqual(['acme', 'docs', 'gone']);
  });

  it('is the shown order when nothing else is stored', () => {
    expect(placeShown([], ['b', 'a'])).toEqual(['b', 'a']);
    expect(placeShown(['x'], [])).toEqual(['x']);
  });
});

describe('grouping', () => {
  const list = [
    trigger({ id: 'a', name: 'A', projectRoot: ACME }),
    trigger({ id: 'b', name: 'B', projectRoot: DOCS }),
    trigger({ id: 'c', name: 'C', projectRoot: ACME, paused: true }),
    trigger({ id: 'd', name: 'D', projectRoot: ACME, failures: 1 }),
  ];

  it('groups by project, with the folder, in name order', () => {
    expect(groupTriggers(list, 'project', ctx()).map((g) => [g.label, g.root, g.triggers.map((t) => t.id)])).toEqual([
      ['acme', ACME, ['a', 'c', 'd']],
      ['docs', DOCS, ['b']],
    ]);
  });

  it('groups by status with what needs you first', () => {
    expect(groupTriggers(list, 'status', ctx()).map((g) => [g.label, g.triggers.map((t) => t.id)])).toEqual([
      ['Needs you', ['d']],
      ['On', ['a']],
      ['Paused', ['c']],
      ['Off', ['b']],
    ]);
    expect(statusKey(list[3]!, ctx())).toBe('needs-you');
  });

  it('groups by project in the project order', () => {
    expect(groupTriggers(list, 'project', ctx({ projectOrder: [DOCS] })).map((g) => g.label)).toEqual(['docs', 'acme']);
  });

  it('groups by priority, High first, leaving out an empty group', () => {
    const prioritised = [trigger({ id: 'n', priority: 'normal' }), trigger({ id: 'l', priority: 'low' }), trigger({ id: 'h', priority: 'high' }), trigger({ id: 'h2', priority: 'high' }), trigger({ id: 'plain' })];
    expect(groupTriggers(prioritised, 'priority', ctx()).map((g) => [g.label, g.triggers.map((t) => t.id)])).toEqual([
      ['High', ['h', 'h2']],
      ['Normal', ['n', 'plain']],
      ['Low', ['l']],
    ]);
    expect(groupTriggers([prioritised[1]!], 'priority', ctx()).map((g) => g.label)).toEqual(['Low']);
  });

  it('groups by another facet, or not at all', () => {
    expect(groupTriggers(list, 'repository', ctx()).map((g) => g.label)).toEqual(['docs', 'me/acme']);
    expect(groupTriggers(list, 'none', ctx())).toHaveLength(1);
    expect(groupTriggers([], 'none', ctx())).toEqual([]);
  });

  it('lists the sidebar projects with their counts and switch', () => {
    expect(projectRows(list, ctx())).toEqual([
      { root: ACME, name: 'acme', count: 3, off: false },
      { root: DOCS, name: 'docs', count: 1, off: true },
    ]);
  });

  it('says what Pause all and Resume all act on', () => {
    const { pause, resume } = bulkTargets(list);
    expect(pause.map((t) => t.id)).toEqual(['a', 'b', 'd']);
    expect(resume.map((t) => t.id)).toEqual(['c']);
  });

  it('words a group: how many triggers, how many busy', () => {
    const get = (t: Trigger) => (t.id === 'a' ? stats({ busy: 1 }) : stats());
    expect(groupLine([list[0]!, list[1]!, list[2]!], get)).toBe('3 triggers · 1 of 6 busy');
    expect(groupLine([list[1]!], () => stats())).toBe('1 trigger');
  });
});

describe('the priority filter', () => {
  const list = [trigger({ id: 'h', priority: 'high' }), trigger({ id: 'n' }), trigger({ id: 'l', priority: 'low' }), trigger({ id: 'h2', priority: 'high' })];
  const ids = (priorities: string[]) => list.filter((t) => matches(t, { ...DEFAULT_FILTER, facets: { priority: priorities } }, ctx())).map((t) => t.id);

  it('keeps the triggers with any of the priorities picked', () => {
    expect(ids(['high'])).toEqual(['h', 'h2']);
    expect(ids(['normal', 'low'])).toEqual(['n', 'l']);
    expect(ids([])).toEqual(['h', 'n', 'l', 'h2']);
  });

  it('lists the three priorities for its chip, High first, with how many have each', () => {
    expect(facetOptions(list, 'priority', ctx())).toEqual([
      { key: 'high', label: 'High', count: 2 },
      { key: 'normal', label: 'Normal', count: 1 },
      { key: 'low', label: 'Low', count: 1 },
    ]);
    expect(facetOptions([], 'priority', ctx()).map((o) => o.count)).toEqual([0, 0, 0]);
  });
});

describe('what the view remembers', () => {
  it('reads a view stored before the version once with the priority sort, and keeps everything else', () => {
    const old = { groupBy: 'status', sortBy: 'name', filter: { search: 'ci', status: 'paused', project: ACME, facets: { source: ['ci'] } } };
    expect(isOldView(old)).toBe(true);
    expect(isOldView({ ...old, version: VIEW_VERSION })).toBe(false);
    expect(isOldView(null)).toBe(false);
    expect(readView(old)).toEqual({ groupBy: 'status', sortBy: 'priority', filter: { search: 'ci', status: 'paused', project: ACME, facets: { source: ['ci'] } } });
    expect(readView({ ...old, version: VIEW_VERSION }).sortBy).toBe('name');
  });

  it('sorts by priority until you choose another sort, and keeps what you chose', () => {
    expect(DEFAULT_VIEW.sortBy).toBe('priority');
    expect(readView({ version: VIEW_VERSION, sortBy: 'name' }).sortBy).toBe('name');
    expect(readView({ version: VIEW_VERSION, sortBy: 'priority', groupBy: 'priority' })).toMatchObject({ sortBy: 'priority', groupBy: 'priority' });
    expect(readView({ version: VIEW_VERSION, filter: { facets: { priority: ['high'] } } }).filter.facets).toEqual({ priority: ['high'] });
  });

  it('reads it back, and falls back to the defaults for anything unknown', () => {
    expect(readView(null)).toEqual(DEFAULT_VIEW);
    expect(readView({ groupBy: 'nope', sortBy: 'nope', filter: { status: 'nope', search: 4 } })).toEqual(DEFAULT_VIEW);
    expect(readView({ version: VIEW_VERSION, groupBy: 'status', sortBy: 'last-started', filter: { search: 'ci', status: 'paused', project: ACME, facets: { source: ['ci', 3], bogus: ['x'], model: [] } } })).toEqual({
      groupBy: 'status',
      sortBy: 'last-started',
      filter: { search: 'ci', status: 'paused', project: ACME, facets: { source: ['ci'] } },
    });
  });

  it('keeps every status choice, the older ones too', () => {
    for (const status of STATUS_FILTERS) expect(readView({ filter: { status } }).filter.status).toBe(status);
    for (const status of ['needs-you', 'paused', 'off']) expect(readView({ filter: { status } }).filter.status).toBe(status);
  });
});

describe("Upcoming's Triggers card", () => {
  const list = [trigger({ id: 'a' }), trigger({ id: 'b', failures: 1 }), trigger({ id: 'c', projectRoot: DOCS })];
  const waitingEvent = (id: string, triggerId: string, createdAt: number) => event({ id, triggerId, status: 'waiting', createdAt, startedAt: null });

  it('lists what needs you, what waits (oldest first) and each project that is off, and counts all of it', () => {
    const news = cardNews(list, [waitingEvent('w2', 'a', 20), waitingEvent('w1', 'a', 10), waitingEvent('x', 'gone', 5)], switches, NOW);
    expect(news.needing.map((t) => t.id)).toEqual(['b']);
    expect(news.waiting.map((e) => e.id)).toEqual(['w1', 'w2']);
    expect(news.offAll).toBe(false);
    expect(news.offProjects).toEqual([DOCS]);
    expect(news.count).toBe(1 + 2 + 1);
  });

  it('says all triggers are off once, not for each project', () => {
    const news = cardNews(list, [], { global: { on: false, offSince: 1, offUntil: null }, projects: switches.projects }, NOW);
    expect(news.offAll).toBe(true);
    expect(news.offProjects).toEqual([]);
    expect(news.count).toBe(1 + 1);
  });

  it('has nothing to count when all is well', () => {
    expect(cardNews([trigger()], [], { global: SWITCH_ON, projects: [] }, NOW).count).toBe(0);
  });
});

describe('outcomeLine', () => {
  const none = { days: 30, usd: 0, partial: false, merged: 0, done: 0, open: 0, failed: 0 };
  it('lists the cost and the outcomes that are not 0', () => {
    expect(outcomeLine({ ...none, usd: 2.4, merged: 2, failed: 1 }, '≈$2.40')).toBe('Last 30 days: ≈$2.40 · 2 merged · 1 failed');
    expect(outcomeLine({ ...none, done: 1, open: 3 }, null)).toBe('Last 30 days: 1 Done · 3 open');
  });
  it('says when nothing started', () => {
    expect(outcomeLine(none, '≈$0.00')).toBe('Nothing started in the last 30 days');
  });
});
