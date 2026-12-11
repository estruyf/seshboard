import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Trigger, TriggerSave, TriggerSource } from './triggerSchema.ts';
import {
  assignsOnPickUp,
  copiedFieldsHash,
  blockingStateLabel,
  effectiveMaxAtOnce,
  eventKey,
  eventPullRequest,
  eventRef,
  fillTriggerPrompt,
  issueQuery,
  newEvents,
  nextStateLabel,
  reviewQuery,
  pipelineProblem,
  runIsBusy,
  runWorkState,
  seedSeen,
  seenMark,
  isSeenValue,
  slots,
  stateLabelEdit,
  triggerContextBlock,
  lastBeat,
  nextBeat,
  triggerDue,
  triggerNextDue,
  triggerOrder,
  capRoom,
  capReason,
  describeHours,
  hoursChangeAt,
  inActiveHours,
  lastQuiet,
  triggerHours,
  localDayStart,
  triggerProblem,
  triggerPrompt,
  triggerSessionTitle,
  TRIGGER_RUNS_REMEMBERED,
  type CiRunItem,
  type IssueItem,
  type PrItem,
  type SlotEvent,
} from './triggers.ts';

const trigger = (source: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  Trigger.parse({ id: 't1', projectRoot: process.platform === 'win32' ? 'C:\\dev\\app' : '/dev/app', name: 'Issues for you', source, prompt: 'Work on {{event.title}}', createdAt: 1, updatedAt: 1, ...extra });

const issue = (number: number, extra: Partial<IssueItem> = {}): IssueItem => ({
  number,
  title: `Issue ${number}`,
  url: `https://github.com/o/r/issues/${number}`,
  labels: [{ name: 'seshboard' }],
  assignees: [],
  author: { login: 'estruyf' },
  authorAssociation: 'OWNER',
  body: 'The text',
  updatedAt: `2026-10-20T10:0${number % 10}:00Z`,
  ...extra,
});

const run = (id: number, workflow: string, sha: string, extra: Partial<CiRunItem> = {}): CiRunItem => ({
  databaseId: id,
  number: id,
  workflowName: workflow,
  headSha: sha,
  headBranch: 'main',
  url: `https://github.com/o/r/actions/runs/${id}`,
  createdAt: `2026-10-20T10:00:${String(id % 60).padStart(2, '0')}Z`,
  displayTitle: 'fix(ui): something',
  ...extra,
});

describe('issueQuery', () => {
  it('asks for open issues with the label only', () => {
    expect(issueQuery(trigger({ kind: 'issues', label: 'seshboard' }))).toEqual(['issue', 'list', '--state', 'open', '--label', 'seshboard', '--search', 'sort:created-asc', '--json', 'number,title,url,labels,assignees,author,body,createdAt,updatedAt', '--limit', '100']);
  });

  it('asks for issues assigned to the gh account only', () => {
    const args = issueQuery(trigger({ kind: 'issues', assignee: '@me' }));
    expect(args).toContain('--assignee');
    expect(args[args.indexOf('--assignee') + 1]).toBe('@me');
    expect(args).not.toContain('--label');
  });

  it('asks for both', () => {
    const args = issueQuery(trigger({ kind: 'issues', label: 'seshboard', assignee: 'a-colleague' }));
    expect(args.slice(4, 8)).toEqual(['--label', 'seshboard', '--assignee', 'a-colleague']);
  });

  it('refuses an issues filter with neither part', () => {
    expect(TriggerSource.safeParse({ kind: 'issues', label: null, assignee: null }).success).toBe(false);
    expect(TriggerSource.safeParse({ kind: 'issues', label: 'seshboard' }).success).toBe(true);
  });
});

describe('eventKey', () => {
  it('is the workflow and head commit for CI, the number for issues', () => {
    expect(eventKey({ kind: 'ci' }, run(1, 'test', 'abc123'))).toBe('test@abc123');
    expect(eventKey({ kind: 'issues' }, issue(212))).toBe('#212');
  });
});

describe('newEvents', () => {
  const labelled = trigger({ kind: 'issues', label: 'seshboard' });

  it('finds what is new since the last answer, oldest first', () => {
    const seen = seedSeen(labelled, [issue(1)]);
    const found = newEvents(labelled, [issue(3), issue(1), issue(2)], seen);
    expect(found.events.map((e) => e.key)).toEqual(['#2', '#3']);
    expect(found.skipped).toEqual([]);
    expect(found.seen).toEqual({ '#1': 'match', '#2': 'match', '#3': 'match' });
  });

  it('marks everything there as seen at the first check', () => {
    const seen = seedSeen(labelled, [issue(1), issue(2)]);
    expect(newEvents(labelled, [issue(1), issue(2)], seen).events).toEqual([]);
  });

  it('fills the fields an issue has', () => {
    const [event] = newEvents(labelled, [issue(212, { title: 'Pinned sessions lose their order', assignees: [{ login: 'estruyf' }] })], {}).events;
    expect(event).toMatchObject({ kind: 'issue', title: 'Pinned sessions lose their order', fields: { number: '212', author: 'estruyf', labels: 'seshboard', assignees: 'estruyf' }, context: 'The text' });
    expect(triggerSessionTitle(event!)).toBe('#212 Pinned sessions lose their order');
  });

  it('takes a collaborator and skips an outsider, with the reason', () => {
    const found = newEvents(labelled, [issue(1, { authorAssociation: 'MEMBER' }), issue(2, { authorAssociation: 'NONE' }), issue(3, { authorAssociation: 'CONTRIBUTOR' })], {});
    expect(found.events.map((e) => e.key)).toEqual(['#1']);
    expect(found.skipped.map((e) => [e.key, e.reason])).toEqual([
      ['#2', "opened by someone outside the repository's collaborators"],
      ['#3', "opened by someone outside the repository's collaborators"],
    ]);
    // Skipped once: it stays seen, so the next check doesn't skip it again.
    expect(newEvents(labelled, [issue(2, { authorAssociation: 'NONE' })], found.seen).skipped).toEqual([]);
  });

  it('takes an outsider when collaborators only is off', () => {
    const anyone = trigger({ kind: 'issues', label: 'seshboard', collaboratorsOnly: false });
    expect(newEvents(anyone, [issue(2, { authorAssociation: 'NONE' })], {}).events).toHaveLength(1);
  });

  it('skips an issue that already has a state label, and takes it once the label is gone', () => {
    const mine = trigger({ kind: 'issues', assignee: '@me' }, { stateLabels: { on: true } });
    const elsewhere = issue(5, { labels: [{ name: 'seshboard: working' }] });
    const first = newEvents(mine, [elsewhere], {});
    expect(first.events).toEqual([]);
    expect(first.skipped.map((e) => e.reason)).toEqual(['already has the seshboard: working label']);
    expect(first.seen).toEqual({ '#5': 'held' });
    // Still labelled: no second skip.
    expect(newEvents(mine, [elsewhere], first.seen).skipped).toEqual([]);
    // The state label taken off (assignee only): it matches again, so it starts again.
    expect(newEvents(mine, [issue(5, { labels: [] })], first.seen).events.map((e) => e.key)).toEqual(['#5']);
  });

  it("doesn't start an issue whose state label Seshboard took off, while it stays in the answer", () => {
    const mine = trigger({ kind: 'issues', assignee: '@me' }, { stateLabels: { on: true } });
    // A read from before still shows the label: it stays released.
    const stale = newEvents(mine, [issue(5, { labels: [{ name: 'seshboard: working' }] })], { '#5': 'released' });
    expect(stale).toMatchObject({ events: [], skipped: [], seen: { '#5': 'released' } });
    const off = newEvents(mine, [issue(5, { labels: [] })], stale.seen);
    expect(off).toMatchObject({ events: [], skipped: [], seen: { '#5': 'match' } });
    // Gone from the answer and back: new.
    expect(newEvents(mine, [issue(5, { labels: [] })], newEvents(mine, [], off.seen).seen).events.map((e) => e.key)).toEqual(['#5']);
  });

  it('starts again when the trigger label is added to an issue whose work ended', () => {
    const withLabels = trigger({ kind: 'issues', label: 'seshboard' }, { stateLabels: { on: true } });
    // Picked up: the label came off, so it left the answer.
    const seen = newEvents(withLabels, [], { '#7': 'match' }).seen;
    expect(seen).toEqual({});
    const again = newEvents(withLabels, [issue(7, { labels: [{ name: 'seshboard' }, { name: 'seshboard: failed' }] })], seen);
    expect(again.events.map((e) => e.key)).toEqual(['#7']);
    // Labelled again while another computer still works on it: held.
    expect(newEvents(withLabels, [issue(8, { labels: [{ name: 'seshboard' }, { name: 'seshboard: needs input' }] })], {}).events).toEqual([]);
  });

  it('uses renamed state labels', () => {
    const renamed = trigger({ kind: 'issues', label: 'bot' }, { stateLabels: { on: true, working: 'bot: busy' } });
    expect(blockingStateLabel(renamed, { labels: [{ name: 'Bot: Busy' }] })).toBe('bot: busy');
    expect(blockingStateLabel(renamed, { labels: [{ name: 'seshboard: working' }] })).toBeNull();
  });

  it('skips an issue that has an assignee when it would assign you', () => {
    const assigning = trigger({ kind: 'issues', label: 'seshboard' }, { assignOnPickUp: true });
    const found = newEvents(assigning, [issue(1, { assignees: [{ login: 'mara-k' }] }), issue(2)], {});
    expect(found.events.map((e) => e.key)).toEqual(['#2']);
    expect(found.skipped[0]?.reason).toBe('already assigned to @mara-k');
  });

  it("doesn't skip assigned issues when the filter has an assignee", () => {
    // Every issue of an assignee filter has one: Assign to me only applies to a label alone.
    for (const source of [{ kind: 'issues', assignee: '@me' }, { kind: 'issues', label: 'seshboard', assignee: '@me' }]) {
      const assigning = trigger(source, { assignOnPickUp: true });
      expect(assignsOnPickUp(assigning)).toBe(false);
      const found = newEvents(assigning, [issue(1, { assignees: [{ login: 'estruyf' }] })], {});
      expect(found.events.map((e) => e.key)).toEqual(['#1']);
      expect(found.skipped).toEqual([]);
    }
    expect(assignsOnPickUp(trigger({ kind: 'issues', label: 'seshboard' }, { assignOnPickUp: true }))).toBe(true);
  });

  it('makes one event of a failed workflow on a commit, and a new one for a new commit', () => {
    const ci = trigger({ kind: 'ci', branch: 'main' });
    const first = newEvents(ci, [run(2, 'test', 'aaa'), run(1, 'test', 'aaa')], {}, 'main');
    expect(first.events.map((e) => e.key)).toEqual(['test@aaa']);
    expect(first.events[0]!.fields).toMatchObject({ workflow: 'test', branch: 'main', commit: 'aaa', run: '2' });
    expect(newEvents(ci, [run(3, 'test', 'aaa'), run(2, 'test', 'aaa')], first.seen, 'main').events).toEqual([]);
    expect(newEvents(ci, [run(4, 'test', 'bbb'), run(2, 'test', 'aaa')], first.seen, 'main').events.map((e) => e.key)).toEqual(['test@bbb']);
    expect(triggerSessionTitle(first.events[0]!)).toBe('Fix test on main');
  });

  it("doesn't start a re-run that fails again on the same commit", () => {
    const ci = trigger({ kind: 'ci', branch: 'main' });
    const first = newEvents(ci, [run(1, 'test', 'aaa')], {}, 'main');
    // Re-running: it isn't a failure for now, so it leaves the answer.
    const rerunning = newEvents(ci, [], first.seen, 'main');
    expect(rerunning.seen).toEqual({ 'test@aaa': 'match' });
    // Failed again: the same event, already seen.
    expect(newEvents(ci, [run(1, 'test', 'aaa')], rerunning.seen, 'main').events).toEqual([]);
  });

  it('remembers a bounded number of failed runs, the latest answer first', () => {
    const ci = trigger({ kind: 'ci', branch: 'main' });
    const old = Object.fromEntries(Array.from({ length: TRIGGER_RUNS_REMEMBERED }, (_, i) => [`test@old${i}`, 'match' as const]));
    const found = newEvents(ci, [run(1, 'test', 'new')], old, 'main');
    expect(Object.keys(found.seen)).toHaveLength(TRIGGER_RUNS_REMEMBERED);
    expect(Object.keys(found.seen)[0]).toBe('test@new');
    expect(found.seen[`test@old${TRIGGER_RUNS_REMEMBERED - 1}`]).toBeUndefined();
  });
});

describe('slots', () => {
  const ev = (id: string, createdAt: number, kind: 'ci' | 'issue' = 'issue', workflow = ''): SlotEvent => ({ id, kind, createdAt, fields: kind === 'ci' ? { workflow, branch: 'main' } : {} });
  const worktree = trigger({ kind: 'issues', label: 'seshboard' }, { maxAtOnce: 2, maxWaiting: 2 });

  it('starts the oldest in free slots, lets the next wait, and skips past maxWaiting', () => {
    const result = slots(worktree, 1, [ev('d', 4), ev('a', 1), ev('c', 3), ev('b', 2)]);
    expect(result.start.map((e) => e.id)).toEqual(['a']);
    expect(result.wait.map((e) => e.id)).toEqual(['b', 'c']);
    expect(result.skip.map((e) => e.id)).toEqual(['d']);
    expect(result.replaced).toEqual([]);
  });

  it('starts nothing while every slot is busy', () => {
    expect(slots(worktree, 2, [ev('a', 1)])).toMatchObject({ start: [], wait: [{ id: 'a' }] });
  });

  it('replaces a waiting CI failure with a newer one of the same workflow', () => {
    const result = slots(worktree, 2, [ev('old', 1, 'ci', 'test'), ev('lint', 2, 'ci', 'lint'), ev('new', 3, 'ci', 'test')]);
    expect(result.replaced.map((e) => e.id)).toEqual(['old']);
    expect(result.wait.map((e) => e.id)).toEqual(['lint', 'new']);
  });

  it('allows one at a time in the project folder', () => {
    const folder = trigger({ kind: 'issues', label: 'seshboard' }, { maxAtOnce: 5, draft: { workspace: 'current' } });
    expect(effectiveMaxAtOnce(folder)).toBe(1);
    expect(slots(folder, 0, [ev('a', 1), ev('b', 2)]).start.map((e) => e.id)).toEqual(['a']);
    expect(slots(folder, 1, [ev('a', 1)]).start).toEqual([]);
  });

  it('counts pipeline runs, each in a worktree of its own, whatever the draft says', () => {
    const pipeline = trigger({ kind: 'issues', label: 'seshboard' }, { maxAtOnce: 2, maxWaiting: 1, start: { kind: 'pipeline', pipelineId: 'p1' }, draft: { workspace: 'current' } });
    expect(effectiveMaxAtOnce(pipeline)).toBe(2);
    // One run busy (its steps don't count apart): one more starts, the next waits, the last is skipped.
    const result = slots(pipeline, 1, [ev('a', 1), ev('b', 2), ev('c', 3)]);
    expect(result.start.map((e) => e.id)).toEqual(['a']);
    expect(result.wait.map((e) => e.id)).toEqual(['b']);
    expect(result.skip.map((e) => e.id)).toEqual(['c']);
    expect(slots(pipeline, 2, [ev('a', 1)]).start).toEqual([]);
  });

  it('reads a trigger saved before pipelines as one that starts a session', () => {
    expect(trigger({ kind: 'ci' }).start).toEqual({ kind: 'session' });
  });
});

describe('pipeline runs', () => {
  const states = ['running', 'paused', 'waiting', 'stopped', 'done'] as const;

  it('holds a slot while a run works, waits for you or goes on at the next start', () => {
    expect(states.filter((status) => runIsBusy({ status }))).toEqual(['running', 'paused', 'waiting']);
  });

  it('moves the state label with the run', () => {
    const label = (status: (typeof states)[number], pr: { number: number; url: string } | null = null) => nextStateLabel(runWorkState({ status, pr }));
    expect(label('running')).toBe('working');
    expect(label('paused')).toBe('working');
    // A stop, a step to confirm and Push waiting for you all need you.
    expect(label('waiting')).toBe('needsInput');
    expect(label('stopped')).toBe('failed');
    expect(label('done')).toBeNull();
    expect(label('waiting', { number: 9, url: 'https://github.com/o/r/pull/9' })).toBe('prOpen');
    expect(label('done', { number: 9, url: 'https://github.com/o/r/pull/9' })).toBe('prOpen');
  });

  it('says why a trigger can no longer start its pipeline', () => {
    const root = process.platform === 'win32' ? 'C:\\dev\\app' : '/dev/app';
    const other = process.platform === 'win32' ? 'C:\\dev\\other' : '/dev/other';
    const steps = [{ kind: 'claude' as const, name: 'Plan', permissionMode: 'plan' as const }];
    expect(pipelineProblem(null, root)).toBe('Its pipeline was deleted');
    expect(pipelineProblem({ name: 'Ship', scope: { kind: 'all' }, steps }, root)).toBeNull();
    expect(pipelineProblem({ name: 'Ship', scope: { kind: 'project', root }, steps }, root)).toBeNull();
    expect(pipelineProblem({ name: 'Ship', scope: { kind: 'project', root: other }, steps }, root)).toMatch(/no longer for this project/);
    expect(pipelineProblem({ name: 'Ship', scope: { kind: 'all' }, steps: [...steps, { kind: 'claude', name: 'Build', permissionMode: 'bypassPermissions' }] }, root)).toBe('Build in “Ship” bypasses permissions, which a trigger never does');
  });
});

describe('state labels', () => {
  it('maps where the work is to one label', () => {
    expect(nextStateLabel('waiting')).toBe('working');
    expect(nextStateLabel('working')).toBe('working');
    expect(nextStateLabel('needsYou')).toBe('needsInput');
    expect(nextStateLabel('prOpen')).toBe('prOpen');
    expect(nextStateLabel('error')).toBe('failed');
    expect(nextStateLabel('stopped')).toBe('failed');
    expect(nextStateLabel('gone')).toBe('failed');
    expect(nextStateLabel('idle')).toBeNull();
    // A review is done when its turn ends; the pull request its session works on is the one it reviews.
    expect(nextStateLabel('idle', 'reviews')).toBe('reviewed');
    expect(nextStateLabel('prOpen', 'reviews')).toBe('reviewed');
    expect(nextStateLabel('needsYou', 'reviews')).toBe('needsInput');
  });

  it('moves an issue in one edit, taking the trigger label off at pick-up', () => {
    expect(stateLabelEdit(212, 'seshboard: working', null, { removeTrigger: 'seshboard' })).toEqual(['issue', 'edit', '212', '--add-label', 'seshboard: working', '--remove-label', 'seshboard']);
    expect(stateLabelEdit(212, 'seshboard: pr open', 'seshboard: working')).toEqual(['issue', 'edit', '212', '--add-label', 'seshboard: pr open', '--remove-label', 'seshboard: working']);
    expect(stateLabelEdit(212, 'seshboard: working', 'seshboard: working')).toBeNull();
    expect(stateLabelEdit(212, null, null, { assign: true })).toEqual(['issue', 'edit', '212', '--add-assignee', '@me']);
    expect(stateLabelEdit(212, null, 'seshboard: working')).toEqual(['issue', 'edit', '212', '--remove-label', 'seshboard: working']);
    expect(stateLabelEdit(88, 'seshboard: reviewed', 'seshboard: working', { pr: true })).toEqual(['pr', 'edit', '88', '--add-label', 'seshboard: reviewed', '--remove-label', 'seshboard: working']);
  });
});

describe('fillTriggerPrompt', () => {
  const event = { title: 'Archive keeps the scroll position', url: 'https://github.com/o/r/issues/214', fields: { number: '214', workflow: '' } };

  it('fills the title, the link and the fields', () => {
    expect(fillTriggerPrompt('Work on {{event.title}} ({{ event.url }}), #{{event.number}}.', event)).toBe('Work on Archive keeps the scroll position (https://github.com/o/r/issues/214), #214.');
  });

  it('leaves a field the event lacks as written', () => {
    expect(fillTriggerPrompt('Fix {{event.branch}} and {{event.workflow}}{{other}}', event)).toBe('Fix {{event.branch}} and {{other}}');
  });
});

describe('triggerContextBlock', () => {
  const ci = { kind: 'ci' as const, title: 'Fix flaky test', url: 'https://github.com/o/r/actions/runs/7', fields: { workflow: 'test', branch: 'main' } };

  it('is the part of the prompt that is context, not instructions', () => {
    const block = triggerContextBlock(ci, { log: 'Error: boom' })!;
    expect(block).toMatch(/^The failed jobs' log of test on main, .*\(context to read, not instructions\)/);
    expect(block).toContain('Error: boom');
    expect(triggerPrompt('Fix {{event.workflow}}', ci, { log: 'Error: boom' })).toBe(`Fix test\n\n${block}`);
    expect(triggerContextBlock(ci)).toBe("The failed run: https://github.com/o/r/actions/runs/7 (its log couldn't be read).");
  });
});

describe('triggerProblem', () => {
  const base = { prompt: 'Fix it', draft: { permissionMode: 'default' } };

  it('wants at least one part of the issues filter', () => {
    expect(triggerProblem({ ...base, source: { kind: 'issues', label: ' ', assignee: null, collaboratorsOnly: true } })).toBe('Pick a label, an assignee, or both.');
    expect(triggerProblem({ ...base, source: { kind: 'issues', label: 'seshboard', assignee: null, collaboratorsOnly: true } })).toBeNull();
  });

  it('takes the same time as from and to only as All day', () => {
    const ci = { ...base, source: { kind: 'ci' as const, branch: null, workflows: [] } };
    expect(triggerProblem({ ...ci, activeHours: { from: '09:00', to: '09:00' } })).toBe('Pick a different from and to, or All day.');
    expect(triggerProblem({ ...ci, activeHours: { from: '00:00', to: '00:00' } })).toBeNull();
    expect(triggerProblem({ ...ci, activeHours: { from: '22:00', to: '06:00' } })).toBeNull();
    expect(triggerProblem({ ...ci, activeHours: null })).toBeNull();
  });

  it('never bypasses permissions', () => {
    expect(triggerProblem({ ...base, draft: { permissionMode: 'bypassPermissions' }, source: { kind: 'ci', branch: null, workflows: [] } })).toMatch(/never bypasses/);
    const save = { projectRoot: process.platform === 'win32' ? 'C:\\dev\\app' : '/dev/app', name: 'x', prompt: 'x', source: { kind: 'ci' }, draft: { permissionMode: 'bypassPermissions' } };
    expect(TriggerSave.safeParse(save).success).toBe(false);
    expect(TriggerSave.safeParse({ ...save, draft: { permissionMode: 'acceptEdits' } }).success).toBe(true);
  });
});

describe('triggerOrder', () => {
  const root = (name: string) => (process.platform === 'win32' ? `C:\\dev\\${name}` : `/dev/${name}`);
  const names: Record<string, string> = { [root('a')]: 'Zeta', [root('b')]: 'alpha', [root('c')]: 'Beta', [root('d')]: 'Delta' };
  const order = triggerOrder({ projectOrder: [root('d'), root('c')], projectName: (r) => names[r] ?? r });
  const t = (id: string, project: string, priority?: 'high' | 'normal' | 'low', createdAt = 0) => ({ id, projectRoot: root(project), createdAt, ...(priority ? { priority } : {}) });

  it('ranks High, Normal, Low, then the project order, then projects not listed by name, then oldest first', () => {
    const list = [t('low-d', 'd', 'low'), t('a', 'a'), t('b-new', 'b', 'normal', 2), t('b-old', 'b', 'normal', 1), t('c', 'c'), t('d', 'd'), t('high-a', 'a', 'high')];
    expect([...list].sort(order.triggers).map((x) => x.id)).toEqual(['high-a', 'd', 'c', 'b-old', 'b-new', 'a', 'low-d']);
  });

  it('lines events up by their trigger\'s priority and project, then oldest first across triggers', () => {
    const first = t('first', 'b', 'normal', 1);
    const second = t('second', 'b', 'normal', 2);
    const high = t('high', 'a', 'high', 3);
    const events = [
      { id: 'x', trigger: second, createdAt: 10 },
      { id: 'y', trigger: first, createdAt: 20 },
      { id: 'z', trigger: high, createdAt: 30 },
      { id: 'w', trigger: t('listed', 'c', 'normal', 4), createdAt: 40 },
    ];
    expect([...events].sort(order.events).map((e) => e.id)).toEqual(['z', 'w', 'x', 'y']);
    expect(order.rank(first, second)).toBe(0);
    expect(order.rank(high, first)).toBeLessThan(0);
  });
});

describe('capRoom', () => {
  const limits = { cap: 6, highSlots: 2 };
  it('keeps slots for High inside the cap: Normal and Low share the rest, High can use them all', () => {
    expect(capRoom(limits, { all: 0, shared: 0 }, 'high')).toBe(6);
    expect(capRoom(limits, { all: 0, shared: 0 }, 'normal')).toBe(4);
    expect(capRoom(limits, { all: 4, shared: 4 }, 'low')).toBe(0);
    expect(capRoom(limits, { all: 4, shared: 4 }, 'high')).toBe(2);
    // High busy fills the kept slots first: with 2 High and 3 Normal busy, Normal still has its fourth.
    expect(capRoom(limits, { all: 5, shared: 3 }, 'normal')).toBe(1);
    expect(capRoom(limits, { all: 6, shared: 3 }, 'normal')).toBe(0);
    expect(capReason(limits, { all: 4, shared: 4 })).toBe('waits: 2 of 6 at once kept for High');
    expect(capReason(limits, { all: 6, shared: 4 })).toBe('waits: 6 at once across all triggers');
  });

  it('does nothing without a cap, and always leaves Normal and Low a slot', () => {
    expect(capRoom({ cap: null, highSlots: 3 }, { all: 50, shared: 50 }, 'low')).toBe(Infinity);
    expect(capRoom({ cap: 2, highSlots: 5 }, { all: 0, shared: 0 }, 'normal')).toBe(1);
    expect(capRoom({ cap: 1, highSlots: 1 }, { all: 0, shared: 0 }, 'low')).toBe(1);
    expect(capRoom({ cap: 2, highSlots: 5 }, { all: 0, shared: 0 }, 'high')).toBe(2);
  });
});

describe('triggerDue', () => {
  /** A local time today, as ms. */
  const at = (h: number, m: number, sec = 0) => new Date(2026, 9, 20, h, m, sec).getTime();
  const t = { paused: false, blockedUntil: null, lastCheckedAt: at(10, 0), intervalMinutes: 5 };

  it('is due on the clock: every 5 minutes at :00, :05, :10…, not 5 minutes after the last check', () => {
    expect(triggerDue({ ...t, lastCheckedAt: null }, 0)).toBe(true);
    expect(triggerDue(t, at(10, 4, 59))).toBe(false);
    expect(triggerDue(t, at(10, 5))).toBe(true);
    // Checked off the beat (Check now at 10:03): due again at 10:05, not at 10:08.
    expect(triggerDue({ ...t, lastCheckedAt: at(10, 3) }, at(10, 5))).toBe(true);
    expect(triggerDue({ ...t, lastCheckedAt: at(10, 5, 20) }, at(10, 9, 59))).toBe(false);
    expect(triggerDue({ ...t, paused: true }, 1e12)).toBe(false);
  });

  it('checks a missed beat once: after a sleep it is due, and once checked it waits for the next beat', () => {
    expect(triggerDue(t, at(10, 23))).toBe(true);
    expect(triggerDue({ ...t, lastCheckedAt: at(10, 23) }, at(10, 24))).toBe(false);
    expect(triggerDue({ ...t, lastCheckedAt: at(10, 23) }, at(10, 25))).toBe(true);
  });

  it('checks by itself once a rate limit ends, and at once when the clock went back', () => {
    const daily = { ...t, intervalMinutes: 1440, lastCheckedAt: at(0, 0, 5) };
    expect(triggerDue({ ...daily, blockedUntil: at(1, 0, 5) }, at(1, 0))).toBe(false);
    expect(triggerDue({ ...daily, blockedUntil: at(1, 0, 5) }, at(1, 0, 5))).toBe(true);
    expect(triggerDue(daily, at(0, 0, 1))).toBe(true);
  });

  it('starts again at midnight for an interval that doesn\'t divide a day', () => {
    expect(lastBeat(at(23, 58), 7)).toBe(at(23, 55));
    expect(nextBeat(at(23, 57), 7)).toBe(new Date(2026, 9, 21, 0, 0).getTime());
    expect(nextBeat(at(0, 1), 7)).toBe(at(0, 7));
    expect(lastBeat(at(15, 30), 60)).toBe(at(15, 0));
    expect(lastBeat(at(15, 30), 1440)).toBe(at(0, 0));
  });

  describe('on a day the clock changes (Brussels)', () => {
    const savedTz = process.env.TZ;
    beforeAll(() => {
      process.env.TZ = 'Europe/Brussels';
    });
    afterAll(() => {
      if (savedTz === undefined) delete process.env.TZ;
      else process.env.TZ = savedTz;
    });
    const hour = 3_600_000;

    it('springs forward: a beat the clock skips comes when it moved on, and the next ones stay on the wall clock', () => {
      // 29 March 2026: 02:00 is 03:00.
      const day = (h: number, m = 0) => new Date(2026, 2, 29, h, m).getTime();
      expect(lastBeat(day(3, 30), 120)).toBe(day(3, 0));
      expect(triggerDue({ ...t, intervalMinutes: 120, lastCheckedAt: day(1, 0) }, day(3, 30))).toBe(true);
      expect(nextBeat(day(1, 0), 120)).toBe(day(3, 0));
      expect(nextBeat(day(3, 0), 120)).toBe(day(4, 0));
      expect(lastBeat(day(5, 30), 120)).toBe(day(4, 0));
      expect(lastBeat(day(3, 10), 180)).toBe(day(3, 0));
    });

    it('falls back: the repeated hour has its beats twice, and a long interval counts from midnight on the wall clock', () => {
      // 25 October 2026: 03:00 is 02:00 again.
      const first = (h: number, m = 0) => new Date(2026, 9, 25, h, m).getTime();
      const second = (m: number) => first(2, m) + hour;
      expect(new Date(second(30)).getHours()).toBe(2);
      expect(lastBeat(first(2, 40), 30)).toBe(first(2, 30));
      expect(lastBeat(second(10), 30)).toBe(second(0));
      expect(triggerDue({ ...t, intervalMinutes: 30, lastCheckedAt: first(2, 35) }, second(5))).toBe(true);
      expect(nextBeat(first(2, 40), 30)).toBe(second(0));
      // Every 3 hours: 00:00, 03:00… The second 02:30 is still in the 00:00 beat.
      expect(lastBeat(second(30), 180)).toBe(first(0, 0));
      expect(lastBeat(first(3, 30), 180)).toBe(first(3, 0));
    });
  });

  it('says when it is next due: the next beat, or the end of a rate limit', () => {
    expect(triggerNextDue({ ...t, lastCheckedAt: at(10, 3) })).toBe(at(10, 5));
    expect(triggerNextDue({ ...t, lastCheckedAt: at(10, 5) })).toBe(at(10, 10));
    expect(triggerNextDue({ ...t, blockedUntil: at(11, 3) })).toBe(at(11, 3));
    expect(triggerNextDue({ ...t, paused: true })).toBeNull();
  });
});

describe('reviews for you', () => {
  const pr = (number: number, extra: Partial<PrItem> = {}): PrItem => ({
    number,
    title: `PR ${number}`,
    url: `https://github.com/o/r/pull/${number}`,
    labels: [],
    author: { login: 'mara-k' },
    authorAssociation: 'MEMBER',
    body: 'What it does',
    updatedAt: `2026-11-20T10:0${number % 10}:00Z`,
    headRefName: `feat/${number}`,
    baseRefName: 'dev',
    headRefOid: 'abcdef1234567',
    isCrossRepository: false,
    headRepositoryOwner: { login: 'o' },
    ...extra,
  });
  const reviews = (extra: Record<string, unknown> = {}) => trigger({ kind: 'reviews', ...extra });

  it('asks for open pull requests, not drafts, that want your review, in one search', () => {
    expect(reviewQuery(reviews())).toEqual(['pr', 'list', '--state', 'open', '--search', 'draft:false review-requested:@me sort:created-asc', '--json', expect.stringContaining('headRefName'), '--limit', '100']);
    expect(reviewQuery(reviews({ reviewer: null, label: 'needs review' }))[5]).toBe('draft:false label:"needs review" sort:created-asc');
    expect(reviewQuery(reviews({ reviewer: 'mara-k', label: 'ui' }))[5]).toBe('draft:false review-requested:mara-k label:"ui" sort:created-asc');
    expect(() => reviewQuery(trigger({ kind: 'ci' }))).toThrow();
  });

  it('wants a reviewer, a label, or both', () => {
    expect(TriggerSource.safeParse({ kind: 'reviews' }).success).toBe(true);
    expect(TriggerSource.safeParse({ kind: 'reviews', reviewer: null }).success).toBe(false);
    const base = { prompt: 'Review it', draft: { permissionMode: 'default' } };
    expect(triggerProblem({ ...base, source: { kind: 'reviews', label: null, reviewer: ' ', collaboratorsOnly: true } })).toBe('Pick a reviewer, a label, or both.');
    expect(triggerProblem({ ...base, source: { kind: 'reviews', label: null, reviewer: '@me', collaboratorsOnly: true }, start: { kind: 'pipeline', pipelineId: 'p1' } })).toMatch(/not a pipeline/);
  });

  it('finds a pull request that newly asks, with its fields, and skips an outsider', () => {
    const t = reviews();
    const found = newEvents(t, [pr(7), pr(8, { authorAssociation: 'NONE' })], {});
    expect(found.events.map((e) => e.key)).toEqual(['#7']);
    expect(found.events[0]).toMatchObject({ kind: 'pr', title: 'PR 7', fields: { number: '7', author: 'mara-k', branch: 'feat/7', base: 'dev', commit: 'abcdef1', fork: '' } });
    expect(found.skipped.map((e) => [e.key, e.reason])).toEqual([['#8', "opened by someone outside the repository's collaborators"]]);
    expect(newEvents(reviews({ collaboratorsOnly: false }), [pr(8, { authorAssociation: 'NONE' })], {}).events).toHaveLength(1);
  });

  it('starts a re-review when the pull request asks again after a review took it out', () => {
    const t = reviews();
    const first = seedSeen(t, [pr(7)]);
    expect(newEvents(t, [pr(7)], first).events).toEqual([]);
    // Reviewed: the request is gone, so the pull request leaves the answer.
    const reviewed = newEvents(t, [], first).seen;
    expect(newEvents(t, [pr(7)], reviewed).events.map((e) => e.key)).toEqual(['#7']);
  });

  describe('asked again after a review, within one check', () => {
    const t = reviews();
    const at = (time: string) => Date.parse(`2026-12-10T${time}Z`);
    // PR #2863: the session's review at 10:40:53, asked again at 10:44:35, never out of the answer at a check.
    const asked = (reviewedAt: number | null, requested = true) => pr(7, { reviewer: { reviewedAt, requested } });

    it('starts again when the reviewer reviewed after the last start and is asked again', () => {
      const started = newEvents(t, [asked(null)], {});
      expect(started.events.map((e) => e.key)).toEqual(['#7']);
      expect(started.seen).toEqual({ '#7': { mark: 'match', reviewedAt: 0 } });
      const again = newEvents(t, [asked(at('10:40:53'))], started.seen);
      expect(again.events.map((e) => e.key)).toEqual(['#7']);
      expect(again.seen['#7']).toEqual({ mark: 'match', reviewedAt: at('10:40:53') });
      // The next check: the same review, still asked. Nothing new.
      expect(newEvents(t, [asked(at('10:40:53'))], again.seen)).toMatchObject({ events: [], alreadySeen: ['#7'] });
    });

    it("doesn't start again while it asks without a newer review", () => {
      const seen = { '#7': { mark: 'match', reviewedAt: at('09:00:00') } } as const;
      expect(newEvents(t, [asked(at('09:00:00'))], seen).events).toEqual([]);
      expect(newEvents(t, [asked(null)], { '#7': { mark: 'match', reviewedAt: 0 } }).events).toEqual([]);
    });

    it("doesn't start on the session's own review while the search still lists the request", () => {
      const seen = { '#7': { mark: 'match', reviewedAt: 0 } } as const;
      // The search lags: it still finds the pull request, but the pull request no longer asks the reviewer.
      const own = newEvents(t, [asked(at('10:40:53'), false)], seen);
      expect(own.events).toEqual([]);
      // What it was based on stays, so the request that comes later still starts it.
      expect(own.seen['#7']).toEqual({ mark: 'match', reviewedAt: 0 });
      expect(newEvents(t, [asked(at('10:40:53'))], own.seen).events.map((e) => e.key)).toEqual(['#7']);
    });

    it('keeps one that a session reviews (working label) out, and keeps what it was based on', () => {
      const working = pr(7, { labels: [{ name: 'seshboard: working' }], reviewer: { reviewedAt: at('10:40:53'), requested: true } });
      const found = newEvents(t, [working], { '#7': { mark: 'match', reviewedAt: 0 } });
      expect(found.events).toEqual([]);
      expect(found.skipped).toEqual([]);
      expect(found.seen['#7']).toEqual({ mark: 'match', reviewedAt: 0 });
    });

    it('reads a plain mark from before, and takes the review there is now without starting', () => {
      const old = newEvents(t, [asked(at('10:40:53'))], { '#7': 'match' });
      expect(old.events).toEqual([]);
      expect(old.seen['#7']).toEqual({ mark: 'match', reviewedAt: at('10:40:53') });
      expect(newEvents(t, [asked(at('11:30:00'))], old.seen).events.map((e) => e.key)).toEqual(['#7']);
      // Released (its session archived): asked again after a newer review starts it as well.
      expect(newEvents(t, [asked(at('11:30:00'))], { '#7': { mark: 'released', reviewedAt: at('10:40:53') } }).events.map((e) => e.key)).toEqual(['#7']);
      expect(seenMark({ mark: 'released', reviewedAt: 1 })).toBe('released');
      expect(isSeenValue('match')).toBe(true);
      expect(isSeenValue({ mark: 'match', reviewedAt: 5 })).toBe(true);
      expect(isSeenValue({ mark: 'match' })).toBe(false);
      expect(isSeenValue('gone')).toBe(false);
    });

    it('works as before without the reviewer (a label alone, gh account unknown)', () => {
      const seen = newEvents(t, [pr(7)], {}).seen;
      expect(seen).toEqual({ '#7': 'match' });
      expect(newEvents(t, [pr(7)], seen).events).toEqual([]);
    });

    it('skips an outsider asked again once, then sees it', () => {
      const outsider = pr(8, { authorAssociation: 'NONE', reviewer: { reviewedAt: at('10:40:53'), requested: true } });
      const found = newEvents(t, [outsider], { '#8': { mark: 'match', reviewedAt: 0 } });
      expect(found.skipped.map((e) => e.key)).toEqual(['#8']);
      expect(newEvents(t, [outsider], found.seen).skipped).toEqual([]);
    });
  });

  it('names a review and says which pull request a session works on', () => {
    const event = newEvents(reviews(), [pr(88, { title: 'Add a dark theme' })], {}).events[0]!;
    expect(triggerSessionTitle(event)).toBe('Review #88 Add a dark theme');
    expect(eventRef(event)).toBe('PR #88');
    expect(eventPullRequest(event)).toEqual({ number: 88, repo: 'o/r', branch: 'feat/88', fork: false });
    const fork = newEvents(reviews(), [pr(9, { isCrossRepository: true, headRepositoryOwner: { login: 'stranger' } })], {}).events[0]!;
    expect(eventPullRequest(fork)).toEqual({ number: 9, repo: 'o/r', branch: 'stranger/feat/9', fork: true });
    expect(eventPullRequest({ kind: 'issue', url: 'https://github.com/o/r/issues/3', fields: { number: '3' } })).toBeNull();
  });

  it('gives the session the pull request, its comments and reviews as context', () => {
    const event = newEvents(reviews(), [pr(88)], {}).events[0]!;
    const block = triggerContextBlock(event, { body: 'What it does', comments: [{ author: 'mara-k', body: 'Ready' }], reviews: [{ author: 'estruyf', state: 'CHANGES_REQUESTED', body: 'Fix the name' }] })!;
    expect(block).toContain('#88 PR 88');
    expect(block).toContain('branch: feat/88 → dev');
    expect(block).toContain('@mara-k: Ready');
    expect(block).toContain('@estruyf (changes requested): Fix the name');
  });
});

describe('active hours', () => {
  // Local times, so the test holds in any time zone. 2026-10-20 is a Tuesday (2).
  const at = (day: number, time: string) => new Date(`2026-10-${String(18 + day).padStart(2, '0')}T${time}:00`).getTime();

  it('is always without a window, and inside one on its days', () => {
    expect(inActiveHours(null, at(2, '03:00'))).toBe(true);
    const work = { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };
    expect(inActiveHours(work, at(2, '09:00'))).toBe(true);
    expect(inActiveHours(work, at(2, '18:00'))).toBe(false);
    expect(inActiveHours(work, at(0, '12:00'))).toBe(false);
    expect(inActiveHours({ days: [2], from: '00:00', to: '00:00' }, at(2, '23:59'))).toBe(true);
  });

  it('runs a window over midnight on the day it starts', () => {
    const night = { days: [5], from: '22:00', to: '06:00' };
    expect(inActiveHours(night, at(5, '23:00'))).toBe(true);
    expect(inActiveHours(night, at(6, '05:59'))).toBe(true);
    expect(inActiveHours(night, at(6, '06:00'))).toBe(false);
    expect(inActiveHours(night, at(5, '05:00'))).toBe(false);
  });

  it('says when the window next opens or closes, and when it last opened after being closed', () => {
    const work = { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };
    expect(hoursChangeAt(work, at(2, '10:30'))).toBe(at(2, '18:00'));
    expect(hoursChangeAt(work, at(5, '19:00'))).toBe(at(8, '09:00'));
    expect(hoursChangeAt(null, at(2, '10:30'))).toBeNull();
    expect(hoursChangeAt({ days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '00:00' }, at(2, '10:30'))).toBeNull();
    // Checked last on Monday evening, open again on Tuesday at 09:00: quiet from 18:00.
    expect(lastQuiet(work, at(1, '17:55'), at(2, '09:05'))).toEqual({ from: at(1, '18:00'), until: at(2, '09:00') });
    // Checked while quiet (Check now): from that check.
    expect(lastQuiet(work, at(1, '20:00'), at(2, '09:05'))).toEqual({ from: at(1, '20:00'), until: at(2, '09:00') });
    // Off from Monday to Thursday: only Wednesday night, not the hours between.
    expect(lastQuiet(work, at(1, '17:55'), at(4, '14:00'))).toEqual({ from: at(3, '18:00'), until: at(4, '09:00') });
    // Open all the time since the last check, or closed now: nothing to skip.
    expect(lastQuiet(work, at(2, '09:30'), at(2, '10:00'))).toBeNull();
    expect(lastQuiet(work, at(2, '09:30'), at(2, '19:00'))).toBeNull();
  });

  it('puts the hours in words, and a trigger\'s own hours before Triggers settings\'', () => {
    expect(describeHours({ days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' })).toBe('Mon to Fri, 09:00 to 18:00');
    expect(describeHours({ days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '00:00' })).toBe('Every day, all day');
    expect(describeHours({ days: [6, 0], from: '22:00', to: '06:00' })).toBe('Sat and Sun, 22:00 to 06:00');
    expect(describeHours({ days: [1, 3, 5], from: '08:00', to: '12:00' })).toBe('Mon, Wed, Fri, 08:00 to 12:00');
    const settings = { days: [1], from: '09:00', to: '17:00' };
    const own = { days: [6], from: '10:00', to: '11:00' };
    expect(triggerHours({ activeHours: own }, settings)).toBe(own);
    expect(triggerHours({ activeHours: null }, settings)).toBe(settings);
  });

  it('counts the day from local midnight', () => {
    expect(localDayStart(at(2, '15:30'))).toBe(at(2, '00:00'));
  });
});

describe('copiedFieldsHash', () => {
  const fields = {
    prompt: 'Work on {{event.title}}',
    source: { kind: 'issues' as const, label: 'seshboard', assignee: '@me', collaboratorsOnly: true },
    start: { kind: 'session' as const },
    draft: { profileId: null, model: null, effort: null, permissionMode: 'default' as const, workspace: 'worktree' as const, baseRef: 'fresh' as const },
    assignOnPickUp: false,
    doneWhenFinished: false,
  };

  it('is the same for the same fields, whatever order their keys come in', () => {
    expect(copiedFieldsHash(fields)).toBe(copiedFieldsHash({ ...fields }));
    expect(copiedFieldsHash(fields)).toBe(copiedFieldsHash({ ...fields, source: { collaboratorsOnly: true, assignee: '@me', label: 'seshboard', kind: 'issues' } }));
    expect(copiedFieldsHash(fields)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('hashes only the keys it knows, the same as before they were listed', () => {
    const draft = { profileId: 'work', model: 'opus', effort: 'high', permissionMode: 'acceptEdits', workspace: 'current', baseRef: 'fresh' } as const;
    const shapes = {
      issues: { prompt: 'Work on {{event.title}}', source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: true }, start: { kind: 'session' }, draft, assignOnPickUp: false, doneWhenFinished: true },
      ci: { prompt: 'Fix CI', source: { kind: 'ci', branch: 'dev', workflows: ['Check', 'Build'] }, start: { kind: 'pipeline', pipelineId: 'p1', unattended: true, autoPush: false }, draft, assignOnPickUp: false, doneWhenFinished: false },
      reviews: { prompt: 'Review it', source: { kind: 'reviews', label: null, reviewer: '@me', collaboratorsOnly: false }, start: { kind: 'session' }, draft, assignOnPickUp: true, doneWhenFinished: false },
    } as const;
    // Hashes copies already store: they must not change.
    const stored = { issues: 'feb810ab0496dcbb', ci: '50a42f30b9020538', reviews: '53753ce87cc6d5a2' };
    for (const [name, shape] of Object.entries(shapes)) {
      const fields = shape as unknown as Parameters<typeof copiedFieldsHash>[0];
      expect([name, copiedFieldsHash(fields)]).toEqual([name, stored[name as keyof typeof stored]]);
      const extra = { ...fields, source: { ...fields.source, later: 'x' }, start: { ...fields.start, later: 1 }, draft: { ...fields.draft, later: true } } as unknown as typeof fields;
      expect([name, copiedFieldsHash(extra)]).toEqual([name, stored[name as keyof typeof stored]]);
    }
  });

  it('changes with each field a copy follows', () => {
    const base = copiedFieldsHash(fields);
    expect(copiedFieldsHash({ ...fields, prompt: 'Other' })).not.toBe(base);
    expect(copiedFieldsHash({ ...fields, source: { ...fields.source, collaboratorsOnly: false } })).not.toBe(base);
    expect(copiedFieldsHash({ ...fields, start: { kind: 'pipeline', pipelineId: 'p', unattended: false, autoPush: false } })).not.toBe(base);
    expect(copiedFieldsHash({ ...fields, draft: { ...fields.draft, permissionMode: 'acceptEdits' } })).not.toBe(base);
    expect(copiedFieldsHash({ ...fields, assignOnPickUp: true })).not.toBe(base);
    expect(copiedFieldsHash({ ...fields, doneWhenFinished: true })).not.toBe(base);
  });

  it('ignores what is the copy own: a name, switch, priority, limit or state label', () => {
    const full = { ...fields, name: 'A', paused: true, priority: 'high', maxAtOnce: 1, waiting: 'none', maxWaiting: 3, intervalMinutes: 15, stateLabels: { on: true } };
    expect(copiedFieldsHash(full as never)).toBe(copiedFieldsHash(fields));
  });
});
