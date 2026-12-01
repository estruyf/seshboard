import { describe, expect, it } from 'vitest';
import type { Trigger, TriggerRepoInfo } from '@seshboard/protocol/client';
import {
  applyPicks,
  buildDuplicate,
  buildSync,
  checkAgainstTarget,
  copiesOf,
  copyParts,
  copyStamp,
  copyToProject,
  defaultTicked,
  diffFields,
  fitSelection,
  fieldsOf,
  initialPicks,
  isBehind,
  isUnresolved,
  originOf,
  overlayProposal,
  proposalKeys,
  repoProblem,
  syncPicks,
  syncPlan,
  tokensLine,
  type DescribeContext,
} from './triggersDuplicate.ts';

const trigger = (over: Partial<Trigger> = {}): Trigger => ({
  id: 't1',
  projectRoot: '/dev/seshboard',
  name: 'Issues for you',
  source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: true },
  prompt: 'Work on {{event.title}}',
  start: { kind: 'session' },
  draft: { profileId: null, model: null, effort: null, permissionMode: 'default', workspace: 'worktree', baseRef: 'fresh' },
  maxAtOnce: 3,
  waiting: 'none',
  maxWaiting: 10,
  priority: 'normal',
  intervalMinutes: 5,
  stateLabels: { on: false, working: 'working', needsInput: 'needs input', prOpen: 'pr open', reviewed: 'reviewed', failed: 'failed' },
  assignOnPickUp: false,
  doneWhenFinished: false,
  copiedFrom: null,
  paused: false,
  pausedReason: null,
  failures: 0,
  lastError: null,
  blockedUntil: null,
  lastCheckedAt: null,
  seededAt: null,
  createdAt: 1000,
  updatedAt: 2000,
  ...over,
});

const info = (over: Partial<TriggerRepoInfo> = {}): TriggerRepoInfo => ({ repo: 'me/hunkdory', login: 'me', defaultBranch: 'main', workflows: ['Build'], labels: ['bug', 'agent'], collaborators: 1, problem: null, ...over });
const ctx: DescribeContext = { profileName: (id) => id ?? 'Default account', pipelineName: (id) => (id === 'fix-ci' ? 'Fix CI' : null), modelName: (m) => m, login: 'me' };
const noPipelines = { target: [], nameOf: () => null };

describe('a trigger in another project', () => {
  it('keeps every field, takes the new folder and remembers where it came from', () => {
    const t = trigger({ priority: 'high', paused: true });
    const copy = copyToProject(t, '/dev/hunkdory', 5000);
    expect(copy).toMatchObject({ projectRoot: '/dev/hunkdory', name: t.name, prompt: t.prompt, source: t.source, priority: 'high', paused: true, copiedFrom: { triggerId: 't1', at: 5000 } });
    expect(copy.id).toBeUndefined();
    expect(copy).not.toHaveProperty('seededAt');
  });
});

describe('what the target does not have', () => {
  it('marks a label that is not there, with the labels that are', () => {
    const [check, ...rest] = checkAgainstTarget(trigger(), info(), 'hunkdory', noPipelines);
    expect(rest).toEqual([]);
    expect(check).toMatchObject({ id: 'label', message: "The label seshboard doesn't exist in hunkdory.", choices: [{ value: 'bug' }, { value: 'agent' }], initial: 'seshboard' });
  });

  it('finds a label whatever its case', () => {
    expect(checkAgainstTarget(trigger(), info({ labels: ['Seshboard'] }), 'hunkdory', noPipelines)).toEqual([]);
  });

  it('marks each workflow that is missing, and a branch that is not the default one', () => {
    const t = trigger({ source: { kind: 'ci', branch: 'develop', workflows: ['CI', 'Build'] } });
    const checks = checkAgainstTarget(t, info(), 'hunkdory', noPipelines);
    expect(checks.map((c) => c.id)).toEqual(['workflow:CI', 'branch']);
    expect(checks[0]).toMatchObject({ message: 'No workflow called CI in hunkdory.', choices: [{ value: 'Build', label: 'Build' }] });
    expect(checks[1]!.choices).toEqual([{ value: 'main', label: 'main (default branch)' }]);
    expect(checkAgainstTarget(trigger({ source: { kind: 'ci', branch: null, workflows: [] } }), info(), 'hunkdory', noPipelines)).toEqual([]);
  });

  it('marks a pipeline the target cannot run, and picks the one with the same name', () => {
    const t = trigger({ start: { kind: 'pipeline', pipelineId: 'fix-ci', unattended: true, autoPush: false } });
    const none = checkAgainstTarget(t, info({ labels: ['seshboard'] }), 'hunkdory', noPipelines);
    expect(none[0]).toMatchObject({ id: 'pipeline', initial: '', choices: [{ value: '', label: 'Start a session instead' }] });
    const same = checkAgainstTarget(t, info({ labels: ['seshboard'] }), 'hunkdory', { target: [{ id: 'p9', name: 'fix ci' }], nameOf: ctx.pipelineName });
    expect(same[0]).toMatchObject({ initial: 'p9', message: 'hunkdory has its own Fix CI. It runs that one.' });
    expect(checkAgainstTarget(t, info({ labels: ['seshboard'] }), 'hunkdory', { target: [{ id: 'fix-ci', name: 'Fix CI' }], nameOf: ctx.pipelineName })).toEqual([]);
  });

  it('says nothing about GitHub when the repository cannot be read', () => {
    expect(checkAgainstTarget(trigger(), info({ problem: 'gh is signed out', labels: [] }), 'hunkdory', noPipelines)).toEqual([]);
    expect(repoProblem(info({ problem: 'gh is signed out' }))).toBe('gh is signed out');
    expect(repoProblem(info({ repo: null }))).toBe('The project has no GitHub remote.');
    expect(repoProblem(null)).toMatch(/could not read/);
    expect(repoProblem(info())).toBeNull();
  });

  it('applies the picks: a label, workflows without doubles, a branch, a session instead of a pipeline', () => {
    const issues = trigger();
    const [label] = checkAgainstTarget(issues, info(), 'hunkdory', noPipelines);
    expect(applyPicks(fieldsOf(issues), [label!], { label: 'agent' }).source).toMatchObject({ label: 'agent' });
    expect(isUnresolved(label!, initialPicks([label!]))).toBe(true);
    expect(isUnresolved(label!, { label: 'agent' })).toBe(false);

    const ci = trigger({ source: { kind: 'ci', branch: 'develop', workflows: ['CI', 'Lint', 'Build'] } });
    const checks = checkAgainstTarget(ci, info({ workflows: ['Build'] }), 'hunkdory', noPipelines);
    const fixed = applyPicks(fieldsOf(ci), checks, { 'workflow:CI': 'Build', 'workflow:Lint': 'Build', branch: 'main' });
    expect(fixed.source).toEqual({ kind: 'ci', branch: 'main', workflows: ['Build'] });

    const piped = trigger({ start: { kind: 'pipeline', pipelineId: 'x', unattended: false, autoPush: true } });
    const pc = checkAgainstTarget(piped, info({ labels: ['seshboard'] }), 'hunkdory', { target: [{ id: 'y', name: 'Other' }], nameOf: () => null });
    expect(applyPicks(fieldsOf(piped), pc, initialPicks(pc)).start).toEqual({ kind: 'session' });
    expect(applyPicks(fieldsOf(piped), pc, { pipeline: 'y' }).start).toEqual({ kind: 'pipeline', pipelineId: 'y', unattended: false, autoPush: true });
  });
});

describe('the diff between two triggers', () => {
  it('lists only the fields that differ, in words', () => {
    const a = trigger();
    const b = trigger({ prompt: 'Other', priority: 'high', start: { kind: 'pipeline', pipelineId: 'fix-ci', unattended: true, autoPush: false }, draft: { ...a.draft, model: 'opus' } });
    const changes = diffFields(a, b, ctx);
    expect(changes.map((c) => c.key)).toEqual(['prompt', 'start', 'model', 'priority']);
    expect(changes.find((c) => c.key === 'start')).toMatchObject({ current: 'A session', incoming: 'Runs Fix CI without stopping' });
    expect(changes.find((c) => c.key === 'prompt')!.long).toBe(true);
    expect(changes.find((c) => c.key === 'priority')).toMatchObject({ current: 'Normal', incoming: 'High' });
    expect(diffFields(a, trigger(), ctx)).toEqual([]);
  });

  it('does not mind the order of keys', () => {
    const a = trigger();
    const b = trigger({ source: { collaboratorsOnly: true, assignee: '@me', label: 'seshboard', kind: 'issues' } });
    expect(diffFields(a, b, ctx)).toEqual([]);
  });

  it('describes sources and state labels', () => {
    const a = trigger();
    const b = trigger({ source: { kind: 'ci', branch: null, workflows: [] }, stateLabels: { ...a.stateLabels, on: true } });
    const [source, labels] = diffFields(a, b, ctx).filter((c) => c.key === 'source' || c.key === 'stateLabels');
    expect(source).toMatchObject({ current: 'Issues labelled seshboard, assigned to @me', incoming: 'Any workflow on the default branch' });
    expect(labels!.incoming).toMatch(/^On: /);
  });
});

describe('what Sync from… ticks by default', () => {
  it('leaves the copy its own name, switch, priority, limits and state labels', () => {
    for (const key of ['name', 'paused', 'priority', 'maxAtOnce', 'waiting', 'maxWaiting', 'intervalMinutes', 'stateLabels'] as const) expect(defaultTicked(key)).toBe(false);
    for (const key of ['prompt', 'source', 'start', 'account', 'model', 'effort', 'mode', 'workspace', 'baseRef', 'assignOnPickUp', 'doneWhenFinished'] as const) expect(defaultTicked(key)).toBe(true);
  });

  it('plans a sync: what differs, ticked by default, changed by what you tick', () => {
    const original = trigger({ id: 'o', prompt: 'New prompt', name: 'Renamed', priority: 'high', updatedAt: 9000 });
    const copy = trigger({ id: 'c', projectRoot: '/dev/hunkdory', copiedFrom: { triggerId: 'o', at: 3000 }, source: { kind: 'issues', label: 'agent', assignee: '@me', collaboratorsOnly: true } });
    const none = { checks: [], picks: {}, proposal: null, ticks: {} };
    const plan = syncPlan(copy, original, none, ctx);
    expect(plan.changes.map((c) => [c.key, c.ticked])).toEqual([
      ['name', false],
      ['prompt', true],
      ['source', true],
      ['priority', false],
    ]);
    const ticked = syncPlan(copy, original, { ...none, ticks: { name: true, source: false } }, ctx);
    expect(ticked.changes.map((c) => [c.key, c.ticked])).toEqual([
      ['name', true],
      ['prompt', true],
      ['source', false],
      ['priority', false],
    ]);
  });

  it('saves the ticked fields on the copy, keeps its other fields, and says it was synced now', () => {
    const original = trigger({ id: 'o', prompt: 'New prompt', name: 'Renamed', updatedAt: 9000 });
    const copy = trigger({ id: 'c', projectRoot: '/dev/hunkdory', name: 'Mine', copiedFrom: { triggerId: 'o', at: 3000 } });
    const save = buildSync(copy, original, fieldsOf(original), ['prompt'], 12_000);
    expect(save).toMatchObject({ id: 'c', projectRoot: '/dev/hunkdory', name: 'Mine', prompt: 'New prompt', copiedFrom: { triggerId: 'o', at: 12_000 } });
    expect(buildSync(copy, original, fieldsOf(original), [], 12_000)).toMatchObject({ name: 'Mine', prompt: copy.prompt, copiedFrom: { at: 12_000 } });
  });
});

describe('syncing a copy that was fitted before', () => {
  it('keeps the label, branch and pipeline the copy already has in its project', () => {
    const issues = checkAgainstTarget(trigger(), info(), 'hunkdory', noPipelines);
    const fitted = trigger({ source: { kind: 'issues', label: 'agent', assignee: '@me', collaboratorsOnly: true } });
    expect(syncPicks(issues, fitted)).toEqual({ label: 'agent' });
    expect(syncPicks(issues, trigger({ source: { kind: 'issues', label: 'other', assignee: null, collaboratorsOnly: true } }))).toEqual({ label: 'seshboard' });

    const ci = checkAgainstTarget(trigger({ source: { kind: 'ci', branch: 'develop', workflows: [] } }), info(), 'hunkdory', noPipelines);
    expect(syncPicks(ci, trigger({ source: { kind: 'ci', branch: 'main', workflows: [] } }))).toEqual({ branch: 'main' });

    const piped = trigger({ start: { kind: 'pipeline', pipelineId: 'x', unattended: false, autoPush: false } });
    const pc = checkAgainstTarget(piped, info({ labels: ['seshboard'] }), 'hunkdory', { target: [{ id: 'y', name: 'Mine' }], nameOf: () => null });
    expect(syncPicks(pc, trigger({ start: { kind: 'pipeline', pipelineId: 'y', unattended: false, autoPush: false } }))).toEqual({ pipeline: 'y' });
    expect(syncPicks(pc, trigger())).toEqual({ pipeline: '' });
  });
});

describe('Fit with AI', () => {
  const proposal = { prompt: 'Fitted', source: { kind: 'issues' as const, label: 'agent', assignee: '@me', collaboratorsOnly: true } };

  it('overlays only what it rewrote, and says which fields changed', () => {
    const base = fieldsOf(trigger());
    expect(overlayProposal(base, proposal)).toMatchObject({ name: base.name, prompt: 'Fitted', source: { label: 'agent' } });
    expect(overlayProposal(base, null)).toBe(base);
    expect(proposalKeys(base, proposal)).toEqual(['prompt', 'source']);
    expect(proposalKeys(base, { name: base.name })).toEqual([]);
  });

  it('is shown as a diff against the picks, and a sync marks what came from it', () => {
    const original = trigger({ id: 'o' });
    const copy = trigger({ id: 'c', projectRoot: '/dev/hunkdory', copiedFrom: { triggerId: 'o', at: 1 } });
    const plan = syncPlan(copy, original, { checks: [], picks: {}, proposal, ticks: {} }, ctx);
    expect(plan.changes.map((c) => [c.key, c.fromAi])).toEqual([
      ['prompt', true],
      ['source', true],
    ]);
  });

  it('formats tokens', () => {
    expect(tokensLine(840, 120)).toBe('840 tokens in, 120 out');
    expect(tokensLine(1250, 12_400)).toBe('1.3k tokens in, 12k out');
  });
});

describe('the profile and model Fit with AI runs on', () => {
  const profiles = [
    { profileId: 'default', name: 'Claude Code', provider: 'claude', defaultModel: 'haiku', models: ['haiku', 'sonnet'] },
    { profileId: 'codex', name: 'Codex', provider: 'codex', defaultModel: null, models: ['gpt'] },
  ];
  const none = { profileId: null, model: null };

  it('shows the default profile and its model, and sends nothing while nothing is set', () => {
    expect(fitSelection(profiles, none, {}, 'default')).toEqual({ profile: profiles[0], model: 'haiku', explicit: {} });
    expect(fitSelection([], none, {}, 'default')).toEqual({ profile: null, model: null, explicit: {} });
  });

  it('uses the saved choice, and falls back when its profile is gone', () => {
    expect(fitSelection(profiles, { profileId: 'codex', model: 'gpt' }, {}, 'default')).toMatchObject({ profile: profiles[1], model: 'gpt', explicit: { profileId: 'codex', model: 'gpt' } });
    expect(fitSelection(profiles, { profileId: 'gone', model: 'x' }, {}, 'default').profile).toBe(profiles[0]);
  });

  it('lets one run pick another profile, which starts on its own default model', () => {
    expect(fitSelection(profiles, { profileId: null, model: 'sonnet' }, { profileId: 'codex' }, 'default')).toMatchObject({ profile: profiles[1], model: null, explicit: { profileId: 'codex', model: null } });
    expect(fitSelection(profiles, none, { model: 'sonnet' }, 'default')).toMatchObject({ model: 'sonnet', explicit: { profileId: 'default', model: 'sonnet' } });
  });
});

describe('a duplicate', () => {
  const original = trigger();
  const checks = checkAgainstTarget(original, info(), 'hunkdory', noPipelines);
  const proposal = { prompt: 'Fitted', name: 'Agent issues' };

  it('is the copy with the picks made', () => {
    const { save, pausedBecause } = buildDuplicate(original, '/dev/hunkdory', 7000, { checks, picks: { label: 'agent' }, proposal: null, accepted: new Set(), info: info() });
    expect(save).toMatchObject({ projectRoot: '/dev/hunkdory', source: { label: 'agent' }, paused: false, copiedFrom: { triggerId: 't1', at: 7000 } });
    expect(pausedBecause).toBeNull();
  });

  it('takes only the AI changes that are ticked', () => {
    const { save } = buildDuplicate(original, '/dev/hunkdory', 7000, { checks, picks: initialPicks(checks), proposal, accepted: new Set(['prompt']), info: info() });
    expect(save).toMatchObject({ prompt: 'Fitted', name: original.name });
  });

  it('starts paused when the target has a problem, and says why', () => {
    const { save, pausedBecause } = buildDuplicate(original, '/dev/hunkdory', 7000, { checks: [], picks: {}, proposal: null, accepted: new Set(), info: info({ problem: 'gh is signed out' }) });
    expect(save.paused).toBe(true);
    expect(pausedBecause).toBe('gh is signed out');
  });
});

describe('when a copy counts as made', () => {
  it('is now, but never before the original changed (the engine has its own clock)', () => {
    expect(copyStamp(5000, trigger({ updatedAt: 2000 }))).toBe(5000);
    expect(copyStamp(5000, trigger({ updatedAt: 9000 }))).toBe(9000);
    const ahead = trigger({ id: 'o', updatedAt: 9000 });
    expect(isBehind({ copiedFrom: copyToProject(ahead, '/x', 5000).copiedFrom! }, ahead)).toBe(false);
    expect(buildSync(trigger({ id: 'c' }), ahead, fieldsOf(ahead), [], 5000).copiedFrom).toEqual({ triggerId: 'o', at: 9000 });
  });
});

describe('copies', () => {
  const original = trigger({ id: 'o', updatedAt: 5000 });
  const behind = trigger({ id: 'c1', copiedFrom: { triggerId: 'o', at: 4000 } });
  const current = trigger({ id: 'c2', copiedFrom: { triggerId: 'o', at: 6000 } });
  const other = trigger({ id: 'x', copiedFrom: { triggerId: 'elsewhere', at: 1 } });
  const all = [original, behind, current, other];

  it('finds the copies and the ones that are behind', () => {
    const { copies, behind: late } = copiesOf(original, all);
    expect(copies.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(late.map((c) => c.id)).toEqual(['c1']);
    expect(isBehind(current, original)).toBe(false);
    expect(isBehind(trigger(), original)).toBe(false);
  });

  it('knows where a copy came from, or that its original is gone', () => {
    expect(originOf(original, all)).toEqual({ state: 'none' });
    expect(originOf(behind, all)).toMatchObject({ state: 'live', behind: true });
    expect(originOf(current, all)).toMatchObject({ state: 'live', behind: false });
    expect(originOf(other, all)).toEqual({ state: 'gone' });
  });

  it('says it in words', () => {
    const name = () => 'seshboard';
    expect(copyParts(original, all, name).map((p) => p.text)).toEqual(['2 copies', '1 is behind']);
    const o2 = trigger({ id: 'o2', updatedAt: 5000 });
    const three = [o2, ...['a', 'b', 'c'].map((id) => trigger({ id, copiedFrom: { triggerId: 'o2', at: 1 } }))];
    expect(copyParts(o2, three, name).map((p) => p.text)).toEqual(['3 copies', '3 are behind']);
    expect(copyParts(behind, all, name).map((p) => p.text)).toEqual(['Copy of Issues for you in seshboard', 'Original changed']);
    expect(copyParts(current, all, name).map((p) => p.hook)).toEqual(['copy-of']);
    expect(copyParts(other, all, name).map((p) => p.text)).toEqual(['Its original was deleted']);
    expect(copyParts(trigger({ id: 'solo' }), all, name)).toEqual([]);
  });
});
