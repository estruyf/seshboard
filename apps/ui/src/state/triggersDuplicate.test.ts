import { describe, expect, it } from 'vitest';
import { copiedFieldsHash, type Trigger, type TriggerRepoInfo } from '@seshboard/protocol/client';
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
  needsLook,
  promptDiffRows,
  aiTakenLine,
  baseWords,
  fittedFields,
  isTicked,
  sameRepoWarning,
  stillListed,
  takenFromAi,
  targetWarning,
  willDo,
  copyPausedLine,
  duplicatedLine,
  describeSource,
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
  afterPause: 'default',
  watchOnly: false,
  activeHours: null,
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
    const hours = { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };
    const t = trigger({ priority: 'high', paused: true, afterPause: 'skip', activeHours: hours });
    const copy = copyToProject(t, '/dev/hunkdory', 5000);
    expect(copy).toMatchObject({ projectRoot: '/dev/hunkdory', name: t.name, prompt: t.prompt, source: t.source, priority: 'high', afterPause: 'skip', activeHours: hours, paused: true, copiedFrom: { triggerId: 't1', at: 5000 } });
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
    const none = checkAgainstTarget(t, info({ labels: ['seshboard'] }), 'hunkdory', { target: [], nameOf: ctx.pipelineName });
    expect(none[0]).toMatchObject({ id: 'pipeline', initial: '', autoPicked: true, message: "hunkdory can't run the pipeline Fix CI.", choices: [{ value: '', label: 'Start a session instead' }] });
    const same = checkAgainstTarget(t, info({ labels: ['seshboard'] }), 'hunkdory', { target: [{ id: 'p9', name: 'fix ci' }], nameOf: ctx.pipelineName });
    expect(same[0]).toMatchObject({ initial: 'p9', autoPicked: true });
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
    const b = trigger({ prompt: 'Other', priority: 'high', afterPause: 'skip', activeHours: { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' }, start: { kind: 'pipeline', pipelineId: 'fix-ci', unattended: true, autoPush: false }, draft: { ...a.draft, model: 'opus' } });
    const changes = diffFields(a, b, ctx);
    expect(changes.map((c) => c.key)).toEqual(['prompt', 'start', 'model', 'priority', 'afterPause', 'activeHours']);
    expect(changes.find((c) => c.key === 'activeHours')).toMatchObject({ current: 'Any time', incoming: 'Mon to Fri, 09:00 to 18:00' });
    expect(changes.find((c) => c.key === 'afterPause')).toMatchObject({ current: 'Use the default', incoming: 'Skip it' });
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
    expect(source).toMatchObject({ current: 'Issues labelled seshboard, assigned to @me, only from collaborators', incoming: 'Any workflow on the default branch' });
    expect(labels!.incoming).toMatch(/^On: /);
  });
});

describe('what Sync from… ticks by default', () => {
  it('leaves the copy its own name, switch, priority, limits and state labels', () => {
    for (const key of ['name', 'paused', 'priority', 'afterPause', 'activeHours', 'maxAtOnce', 'waiting', 'maxWaiting', 'intervalMinutes', 'stateLabels'] as const) expect(defaultTicked(key)).toBe(false);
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
    expect(syncPicks(issues, fitted, trigger())).toEqual({ label: 'agent' });
    expect(syncPicks(issues, trigger({ source: { kind: 'issues', label: 'other', assignee: null, collaboratorsOnly: true } }), trigger())).toEqual({ label: 'seshboard' });

    const ci = checkAgainstTarget(trigger({ source: { kind: 'ci', branch: 'develop', workflows: [] } }), info(), 'hunkdory', noPipelines);
    expect(syncPicks(ci, trigger({ source: { kind: 'ci', branch: 'main', workflows: [] } }), trigger())).toEqual({ branch: 'main' });

    const piped = trigger({ start: { kind: 'pipeline', pipelineId: 'x', unattended: false, autoPush: false } });
    const pc = checkAgainstTarget(piped, info({ labels: ['seshboard'] }), 'hunkdory', { target: [{ id: 'y', name: 'Mine' }], nameOf: () => null });
    expect(syncPicks(pc, trigger({ start: { kind: 'pipeline', pipelineId: 'y', unattended: false, autoPush: false } }), trigger())).toEqual({ pipeline: 'y' });
    expect(syncPicks(pc, trigger(), trigger())).toEqual({ pipeline: '' });
  });
});

describe('syncing a copy fitted to the default branch for its worktrees', () => {
  it('keeps the base the copy has, so the sync does not put the original\'s branch back', () => {
    const draft = trigger().draft;
    const original = trigger({ id: 'o', draft: { ...draft, workspace: 'worktree', baseRef: 'refs/heads/dev' } });
    const copy = trigger({ id: 'c', projectRoot: '/dev/hunkdory', draft: { ...draft, workspace: 'worktree', baseRef: 'fresh' }, copiedFrom: { triggerId: 'o', at: 1 } });
    const checks = checkAgainstTarget(original, info({ defaultBranch: 'main', labels: ['seshboard'] }), 'hunkdory', noPipelines);
    expect(checks.map((c) => c.kind)).toEqual(['base']);
    expect(syncPicks(checks, copy, original)).toEqual({ base: 'fresh' });
    const plan = syncPlan(copy, original, { checks, picks: syncPicks(checks, copy, original), proposal: null, ticks: {} }, ctx);
    expect(plan.changes.map((c) => c.key)).not.toContain('baseRef');
    // A copy still on the original's branch keeps that to look at.
    expect(syncPicks(checks, { ...copy, draft: { ...draft, baseRef: 'refs/heads/dev' } }, original)).toEqual({ base: 'refs/heads/dev' });
  });
});

describe('syncing a copy fitted to other workflows', () => {
  it('keeps the workflow the copy has at that place, so the sync does not undo the fitting', () => {
    const original = trigger({ source: { kind: 'ci', branch: null, workflows: ['CI', 'Lint', 'Build'] } });
    const checks = checkAgainstTarget(original, info({ workflows: ['Build', 'Test'] }), 'hunkdory', noPipelines);
    expect(checks.map((c) => c.id)).toEqual(['workflow:CI', 'workflow:Lint']);
    const copy = trigger({ source: { kind: 'ci', branch: null, workflows: ['Test', 'Build'] } });
    const picks = syncPicks(checks, copy, original);
    expect(picks).toEqual({ 'workflow:CI': 'Test', 'workflow:Lint': 'Build' });
    // Nothing differs from the copy any more.
    const plan = syncPlan(copy, original, { checks, picks, proposal: null, ticks: {} }, ctx);
    expect(plan.changes.map((c) => c.key)).toEqual([]);
    // A copy with none of its own that exist there keeps the original's, marked as missing.
    expect(syncPicks(checks, trigger({ source: { kind: 'ci', branch: null, workflows: ['Other'] } }), original)).toEqual({ 'workflow:CI': 'CI', 'workflow:Lint': 'Lint' });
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

  it('never picks a profile listed as unavailable', () => {
    const agy = { profileId: 'agy', name: 'Antigravity', provider: 'antigravity', defaultModel: null, models: [], unavailable: "Antigravity can't answer with its tools off" };
    expect(fitSelection([agy, ...profiles], { profileId: 'agy', model: null }, {}, 'agy').profile).toBe(profiles[0]);
    expect(fitSelection([agy], none, {}, 'agy').profile).toBeNull();
  });

  it('keeps the saved model while the profile is the default one, and shows the profile\'s own model with nothing saved', () => {
    expect(fitSelection(profiles, { profileId: null, model: 'sonnet' }, {}, 'default')).toMatchObject({ profile: profiles[0], model: 'sonnet', explicit: { profileId: 'default', model: 'sonnet' } });
    expect(fitSelection(profiles, { profileId: 'gone', model: 'x' }, {}, 'default')).toMatchObject({ model: 'haiku' });
    expect(fitSelection(profiles, none, {}, 'default').model).toBe('haiku');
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
    expect(save).toMatchObject({ projectRoot: '/dev/hunkdory', source: { label: 'agent' }, paused: true, copiedFrom: { triggerId: 't1', at: 7000, fieldsHash: copiedFieldsHash(original) } });
    expect(pausedBecause).toBeNull();
  });

  it('takes only the AI changes that are ticked', () => {
    const { save } = buildDuplicate(original, '/dev/hunkdory', 7000, { checks, picks: initialPicks(checks), proposal, accepted: new Set(['prompt']), info: info() });
    expect(save).toMatchObject({ prompt: 'Fitted', name: original.name });
  });

  it('is always saved paused, even from an original that runs, and says what it will do', () => {
    const running = trigger({ paused: false, start: { kind: 'pipeline', pipelineId: 'fix-ci', unattended: true, autoPush: true }, draft: { ...trigger().draft, permissionMode: 'acceptEdits' } });
    const { save, fields, pausedBecause } = buildDuplicate(running, '/dev/hunkdory', 7000, { checks: [], picks: {}, proposal: null, accepted: new Set(), info: info() });
    expect(save.paused).toBe(true);
    expect(pausedBecause).toBeNull();
    expect(willDo(fields, ctx.pipelineName)).toEqual([
      { key: 'switch', label: 'Switch', value: 'Paused. Check it, then resume.' },
      { key: 'starts', label: 'Starts', value: 'Runs Fix CI without stopping, opens the pull request' },
      { key: 'mode', label: 'Mode', value: 'Accept edits' },
    ]);
  });

  it('says a never resumed copy waits for you, and says nothing of other triggers', () => {
    const copy = trigger({ paused: true, copiedFrom: { triggerId: 'o', at: 1 } });
    expect(copyPausedLine(copy)).toBe('Paused. Check it, then resume.');
    expect(copyPausedLine({ ...copy, pausedReason: 'gh is signed out' })).toBeNull();
    expect(copyPausedLine({ ...copy, lastCheckedAt: 5 })).toBeNull();
    expect(copyPausedLine({ ...copy, paused: false })).toBeNull();
    expect(copyPausedLine(trigger({ paused: true }))).toBeNull();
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
    expect(buildSync(trigger({ id: 'c' }), ahead, fieldsOf(ahead), [], 5000).copiedFrom).toMatchObject({ triggerId: 'o', at: 9000 });
  });
});

describe('lists GitHub could not read, or not in full', () => {
  const labelled = trigger({ source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: true } });
  const ci = trigger({ source: { kind: 'ci', branch: 'main', workflows: ['Deploy', 'Build'] } });

  it('says it could not check a list it could not read, with nothing to pick and nothing changed', () => {
    const [label] = checkAgainstTarget(labelled, info({ labels: [], labelsRead: false }), 'hunkdory', noPipelines);
    expect(label).toMatchObject({ kind: 'label', message: "Couldn't check the labels in hunkdory. Check that seshboard exists there.", choices: [], unread: true });
    const [workflows, ...rest] = checkAgainstTarget(ci, info({ workflows: [], workflowsRead: false }), 'hunkdory', noPipelines);
    expect(workflows).toMatchObject({ kind: 'workflow', message: "Couldn't check the workflows in hunkdory. Check that Deploy, Build exist there.", choices: [], unread: true });
    expect(rest).toEqual([]);
    // Nothing is applied from them.
    expect(applyPicks(fieldsOf(labelled), [label!], initialPicks([label!])).source).toEqual(labelled.source);
    expect(applyPicks(fieldsOf(ci), [workflows!], { workflows: 'x' }, new Set(['workflows'])).source).toEqual(ci.source);
  });

  it('never says a name does not exist when the list was cut, and offers the names it has', () => {
    const [label] = checkAgainstTarget(labelled, info({ labels: ['bug'], labelsComplete: false }), 'hunkdory', noPipelines);
    expect(label).toMatchObject({ message: "Couldn't check the label seshboard in hunkdory: it has more labels than Seshboard reads.", choices: [{ value: 'bug', label: 'bug' }] });
    expect(label!.unread).toBeUndefined();
    const checks = checkAgainstTarget(ci, info({ workflows: ['Build'], workflowsComplete: false }), 'hunkdory', noPipelines).filter((c) => c.kind === 'workflow');
    expect(checks.map((c) => c.message)).toEqual(["Couldn't check the workflow Deploy in hunkdory: it has more workflows than Seshboard reads."]);
    expect(checks[0]!.choices).toEqual([{ value: 'Build', label: 'Build' }]);
  });

  it('behaves as before for an answer without the fields (an older engine)', () => {
    const [label] = checkAgainstTarget(labelled, info({ labels: ['bug'] }), 'hunkdory', noPipelines);
    expect(label!.message).toBe("The label seshboard doesn't exist in hunkdory.");
    expect(checkAgainstTarget(ci, info({ workflows: ['Build'] }), 'hunkdory', noPipelines).filter((c) => c.kind === 'workflow').map((c) => c.message)).toEqual(['No workflow called Deploy in hunkdory.']);
    // Read and complete says the same.
    expect(checkAgainstTarget(labelled, info({ labels: ['bug'], labelsRead: true, labelsComplete: true }), 'hunkdory', noPipelines)[0]!.message).toBe("The label seshboard doesn't exist in hunkdory.");
  });
});

describe('what Fit with AI wrote', () => {
  const original = trigger({ id: 'o', prompt: 'New' });
  const copy = trigger({ id: 'c', projectRoot: '/dev/hunkdory', paused: false, copiedFrom: { triggerId: 'o', at: 1 } });
  const none = { checks: [], picks: {}, ticks: {} };

  it('starts unticked in both dialogs; what you tick, and Sync\'s own defaults, stand', () => {
    expect(isTicked('prompt', true, {})).toBe(false);
    expect(isTicked('source', true, {})).toBe(false);
    expect(isTicked('start', true, {})).toBe(false);
    expect(isTicked('prompt', false, {})).toBe(true);
    expect(isTicked('name', false, {})).toBe(false);
    expect(isTicked('source', true, { source: true })).toBe(true);
    const ai = syncPlan(copy, original, { ...none, proposal: { prompt: 'Fitted', source: { kind: 'issues', label: 'agent', assignee: '@me', collaboratorsOnly: true } } }, ctx);
    expect(ai.changes.map((c) => [c.key, c.fromAi, c.ticked])).toEqual([
      ['prompt', true, false],
      ['source', true, false],
    ]);
  });

  it('pauses the copy when a sync takes any of it, and says which fields', () => {
    const proposal = { prompt: 'Fitted', start: { kind: 'session' as const }, source: { kind: 'issues' as const, label: 'agent', assignee: '@me', collaboratorsOnly: true } };
    const ai = syncPlan(copy, original, { ...none, proposal, ticks: { source: true } }, ctx);
    expect(takenFromAi(ai.changes)).toEqual(['source']);
    expect(aiTakenLine(takenFromAi(ai.changes))).toBe('Fit with AI wrote what it watches. The copy is paused. Check it, then resume.');
    expect(buildSync(copy, original, ai.incoming, ai.changes.filter((c) => c.ticked).map((c) => c.key), 9000, { pause: takenFromAi(ai.changes).length > 0 }).paused).toBe(true);
    expect(aiTakenLine(['prompt', 'source'])).toBe('Fit with AI wrote the prompt and what it watches. The copy is paused. Check it, then resume.');
    // Your own prompt, or none of the AI's, leaves the copy as it is.
    const plain = syncPlan(copy, original, { ...none, proposal: null }, ctx);
    expect(takenFromAi(plain.changes)).toEqual([]);
    expect(aiTakenLine([])).toBeNull();
    expect(buildSync(copy, original, plain.incoming, ['prompt'], 9000).paused).toBe(false);
  });

  it('never offers the switch: Sync leaves a paused copy paused', () => {
    const paused = trigger({ ...copy, paused: true });
    expect(syncPlan(paused, original, { ...none, proposal: null, ticks: { paused: true } }, ctx).changes.map((c) => c.key)).not.toContain('paused');
  });
});

describe('a pick made after Fit with AI', () => {
  const original = trigger({ source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: true } });
  const checks = checkAgainstTarget(original, info({ labels: ['bug', 'agent'] }), 'hunkdory', noPipelines);
  const proposal = { source: { kind: 'issues' as const, label: 'agent', assignee: null, collaboratorsOnly: true } };

  it('wins over the AI\'s whole source, and the diff row shows it', () => {
    const picks = { ...initialPicks(checks), label: 'bug' };
    const { base, incoming, aiKeys } = fittedFields(original, checks, picks, { label: 'bug' }, proposal);
    expect(base.source).toMatchObject({ label: 'bug', assignee: '@me' });
    // The AI's other change (no assignee) stays; the label is yours.
    expect(incoming.source).toMatchObject({ label: 'bug', assignee: null });
    expect(aiKeys).toEqual(['source']);
    const { save } = buildDuplicate(original, '/dev/hunkdory', 7000, { checks, picks, afterFit: { label: 'bug' }, proposal, accepted: new Set(['source']), info: info() });
    expect(save.source).toMatchObject({ label: 'bug', assignee: null });
    // Without a pick of yours, the AI's label stands.
    expect(fittedFields(original, checks, initialPicks(checks), {}, proposal).incoming.source).toMatchObject({ label: 'agent' });
  });

  it('wins over the AI\'s start too: a session instead of its pipeline', () => {
    const piped = trigger({ start: { kind: 'pipeline', pipelineId: 'fix-ci', unattended: false, autoPush: false } });
    const pipes = { target: [{ id: 'other', name: 'Other' }], nameOf: (id: string) => (id === 'fix-ci' ? 'Fix CI' : null) };
    const pipeChecks = checkAgainstTarget(piped, info(), 'hunkdory', pipes);
    const ai = { start: { kind: 'pipeline' as const, pipelineId: 'other', unattended: true, autoPush: false } };
    expect(fittedFields(piped, pipeChecks, { pipeline: '' }, { pipeline: '' }, ai).incoming.start).toEqual({ kind: 'session' });
    expect(fittedFields(piped, pipeChecks, initialPicks(pipeChecks), {}, ai).incoming.start).toMatchObject({ pipelineId: 'other', unattended: true });
  });
});

describe('a pick made before Fit with AI ran', () => {
  const original = trigger({ source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: true } });
  const checks = checkAgainstTarget(original, info({ labels: ['bug', 'agent'] }), 'hunkdory', noPipelines);
  const proposal = { source: { kind: 'issues' as const, label: 'agent', assignee: '@me', collaboratorsOnly: true } };
  const picks = { ...initialPicks(checks), label: 'bug' };

  it('is what Fit\'s change is compared against: the change shows as a row, unticked', () => {
    const { base, incoming, aiKeys } = fittedFields(original, checks, picks, {}, proposal);
    expect(base.source).toMatchObject({ label: 'bug' });
    expect(incoming.source).toMatchObject({ label: 'agent' });
    expect(aiKeys).toEqual(['source']);
    const rows = diffFields(base, incoming, ctx).filter((c) => aiKeys.includes(c.key));
    expect(rows.map((r) => [r.key, r.current, r.incoming, isTicked(r.key, true, {})])).toEqual([['source', 'Issues labelled bug, assigned to @me, only from collaborators', 'Issues labelled agent, assigned to @me, only from collaborators', false]]);
  });

  it('stays unless you tick Fit\'s change, which then takes its value', () => {
    const left = buildDuplicate(original, '/dev/hunkdory', 7000, { checks, picks, afterFit: {}, proposal, accepted: new Set(), info: info() });
    expect(left.save.source).toMatchObject({ label: 'bug' });
    const taken = buildDuplicate(original, '/dev/hunkdory', 7000, { checks, picks, afterFit: {}, proposal, accepted: new Set(['source']), info: info() });
    expect(taken.save.source).toMatchObject({ label: 'agent' });
  });

  it('in Sync too', () => {
    const copy = trigger({ id: 'c', projectRoot: '/dev/hunkdory', copiedFrom: { triggerId: 't1', at: 1 } });
    const plan = syncPlan(copy, original, { checks, picks, afterFit: {}, proposal, ticks: {} }, ctx);
    expect(plan.changes.filter((c) => c.key === 'source').map((c) => [c.fromAi, c.ticked])).toEqual([[true, false]]);
  });
});

describe('the branch a new worktree starts from', () => {
  const draft = trigger().draft;

  it('is checked like the source branch, with the default branch to fall back to', () => {
    const onDev = trigger({ draft: { ...draft, workspace: 'worktree', baseRef: 'refs/remotes/origin/dev' } });
    const [check] = checkAgainstTarget(onDev, info({ defaultBranch: 'main' }), 'hunkdory', noPipelines).filter((c) => c.kind === 'base');
    expect(check).toMatchObject({ id: 'base', value: 'refs/remotes/origin/dev', initial: 'refs/remotes/origin/dev', choices: [{ value: 'fresh', label: 'main (default branch)' }] });
    expect(check!.message).toBe("New worktrees start from dev. hunkdory's default branch is main: check that dev exists there.");
    expect(applyPicks(fieldsOf(onDev), [check!], { base: 'fresh' }).draft.baseRef).toBe('fresh');
    // The default branch itself, fresh, head, the project folder or a pipeline: nothing to check.
    expect(checkAgainstTarget(trigger({ draft: { ...draft, baseRef: 'refs/heads/main' } }), info(), 'hunkdory', noPipelines).some((c) => c.kind === 'base')).toBe(false);
    expect(checkAgainstTarget(trigger({ draft: { ...draft, baseRef: 'head' } }), info(), 'hunkdory', noPipelines).some((c) => c.kind === 'base')).toBe(false);
    expect(checkAgainstTarget(trigger({ draft: { ...draft, workspace: 'current', baseRef: 'refs/heads/dev' } }), info(), 'hunkdory', noPipelines).some((c) => c.kind === 'base')).toBe(false);
  });

  it('shows in what the copy will do, for a session', () => {
    expect(willDo({ paused: true, start: { kind: 'session' }, draft: { ...draft, baseRef: 'refs/heads/dev' } }, ctx.pipelineName).find((r) => r.key === 'workspace')?.value).toBe('A new worktree from dev');
    expect(willDo({ paused: true, start: { kind: 'session' }, draft: { ...draft, baseRef: 'fresh' } }, ctx.pipelineName).find((r) => r.key === 'workspace')?.value).toBe('A new worktree from the default branch');
    expect(willDo({ paused: true, start: { kind: 'session' }, draft: { ...draft, workspace: 'current' } }, ctx.pipelineName).find((r) => r.key === 'workspace')?.value).toBe('The project folder');
    expect(baseWords('head')).toBe("the project's current branch");
  });
});

describe('a target that is a clone of the same repository', () => {
  it('warns that both would pick up the same work', () => {
    expect(sameRepoWarning({ kind: 'issues' }, 'me/seshboard', 'Me/Seshboard', 'seshboard-2')).toBe('seshboard-2 is a clone of me/seshboard too. Both would pick up the same issues.');
    expect(sameRepoWarning({ kind: 'ci' }, 'me/seshboard', 'me/seshboard', 'x')).toMatch(/same failed runs\.$/);
    expect(sameRepoWarning({ kind: 'issues' }, 'me/seshboard', 'me/hunkdory', 'hunkdory')).toBeNull();
    expect(sameRepoWarning({ kind: 'issues' }, null, 'me/seshboard', 'x')).toBeNull();
  });
});

describe('a check that needs a look', () => {
  it('is one with nothing picked from what exists, or with what was picked for you', () => {
    const piped = trigger({ start: { kind: 'pipeline', pipelineId: 'fix-ci', unattended: false, autoPush: false } });
    const [same] = checkAgainstTarget(piped, info({ labels: ['seshboard'] }), 'hunkdory', { target: [{ id: 'p9', name: 'Fix CI' }], nameOf: ctx.pipelineName });
    expect(needsLook(same!, initialPicks([same!]))).toBe(true);
    expect(needsLook(same!, { pipeline: '' })).toBe(false);
    const [label] = checkAgainstTarget(trigger(), info(), 'hunkdory', noPipelines);
    expect(needsLook(label!, initialPicks([label!]))).toBe(true);
    expect(needsLook(label!, { label: 'agent' })).toBe(false);
  });
});

describe('what the diff shows of a source', () => {
  it('says who an issue may come from, so the diff can show it', () => {
    const open = trigger({ source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: false } });
    const [change] = diffFields(trigger(), open, ctx);
    expect(change).toMatchObject({ key: 'source', current: 'Issues labelled seshboard, assigned to @me, only from collaborators', incoming: 'Issues labelled seshboard, assigned to @me, from anyone' });
    expect(describeSource({ kind: 'reviews', label: null, reviewer: '@me', collaboratorsOnly: true })).toBe('Pull requests asking for your review, only from collaborators');
  });

  it('does not list state label names that are not used', () => {
    const a = trigger();
    expect(diffFields(a, trigger({ stateLabels: { ...a.stateLabels, working: 'other' } }), ctx)).toEqual([]);
    expect(diffFields(a, trigger({ stateLabels: { ...a.stateLabels, on: true } }), ctx).map((c) => c.key)).toEqual(['stateLabels']);
    expect(diffFields(trigger({ stateLabels: { ...a.stateLabels, on: true } }), trigger({ stateLabels: { ...a.stateLabels, on: true, working: 'other' } }), ctx).map((c) => c.key)).toEqual(['stateLabels']);
  });

  it('warns about a target with several collaborators when the copy watches a label alone', () => {
    const label = { kind: 'issues' as const, label: 'seshboard', assignee: null, collaboratorsOnly: true };
    expect(targetWarning(label, info({ collaborators: 4 }))).toMatch(/me\/hunkdory has 4 collaborators/);
    expect(targetWarning({ ...label, assignee: '@me' }, info({ collaborators: 4 }))).toBeNull();
    expect(targetWarning(label, info({ collaborators: 1 }))).toBeNull();
    expect(targetWarning({ kind: 'ci', branch: null, workflows: [] }, info({ collaborators: 4 }))).toBeNull();
    expect(targetWarning(label, null)).toBeNull();
  });
});

describe('reading a prompt change', () => {
  it('marks the sentence that changed, and keeps the ones around it as context', () => {
    const rows = promptDiffRows('Read the issue. Fix the bug. Open a pull request.', 'Read the issue. Fix the bug and add a test. Open a pull request.');
    expect(rows.filter((r) => r.kind !== 'same').map((r) => [r.kind, r.text])).toEqual([
      ['del', 'Fix the bug.'],
      ['add', 'Fix the bug and add a test.'],
    ]);
    expect(rows.some((r) => r.kind === 'same' && r.text === 'Read the issue.')).toBe(true);
  });

  it('shows a "…" row where sentences are left out between two changes', () => {
    const sentences = (changed: number[]) => Array.from({ length: 12 }, (_, i) => (changed.includes(i) ? `Sentence ${i} changed.` : `Sentence ${i}.`)).join(' ');
    const rows = promptDiffRows(sentences([]), sentences([1, 10]));
    expect(rows.filter((r) => r.kind === 'note').map((r) => r.text)).toEqual(['…']);
    const at = rows.findIndex((r) => r.kind === 'note');
    expect(rows.slice(0, at).some((r) => r.kind === 'add' && r.text === 'Sentence 1 changed.')).toBe(true);
    expect(rows.slice(at).some((r) => r.kind === 'add' && r.text === 'Sentence 10 changed.')).toBe(true);
    // Changes close together are one stretch, without a gap.
    expect(promptDiffRows(sentences([]), sentences([1, 3])).some((r) => r.kind === 'note')).toBe(false);
  });

  it('has no rows when nothing changed', () => {
    expect(promptDiffRows('Same.', 'Same.').filter((r) => r.kind === 'add' || r.kind === 'del')).toEqual([]);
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

  it('compares what the copy follows, not the time, once it keeps a fingerprint', () => {
    const o = trigger({ id: 'o', updatedAt: 9000 });
    const made = trigger({ id: 'c', copiedFrom: { triggerId: 'o', at: 1000, fieldsHash: copiedFieldsHash(o) } });
    // Saved since, but only its pause, name, priority, choice after a pause and limits changed: nothing to follow.
    expect(isBehind(made, trigger({ id: 'o', paused: true, name: 'Renamed', priority: 'high', afterPause: 'skip', maxAtOnce: 1, updatedAt: 99_000 }))).toBe(false);
    // A change the copy follows is behind, even if its date is older than the copy's.
    expect(isBehind({ copiedFrom: { triggerId: 'o', at: 99_000, fieldsHash: copiedFieldsHash(o) } }, { ...o, prompt: 'Changed', updatedAt: 5 })).toBe(true);
    expect(isBehind(made, { ...o, source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: false } })).toBe(true);
    // A copy from before the fingerprint falls back to the time.
    expect(isBehind({ copiedFrom: { triggerId: 'o', at: 4000 } }, o)).toBe(true);
    expect(isBehind({ copiedFrom: { triggerId: 'o', at: 9000 } }, o)).toBe(false);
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

describe('the projects ticked in Duplicate to…', () => {
  it('drops one that left the list, and keeps the same list when none did', () => {
    const ticked = ['/dev/a', '/dev/b', '/dev/c'];
    expect(stillListed(ticked, ['/dev/a', '/dev/c', '/dev/d'])).toEqual(['/dev/a', '/dev/c']);
    expect(stillListed(ticked, ['/dev/c', '/dev/b', '/dev/a'])).toBe(ticked);
    expect(stillListed(ticked, [])).toEqual([]);
  });
});

describe('the toast after a duplicate', () => {
  it('names what was saved, that it is paused, and what failed', () => {
    expect(duplicatedLine('Fix CI', [{ name: 'hunkdory', pausedBecause: null }], [])).toBe('Duplicated Fix CI to hunkdory. It starts paused: check it, then resume.');
    expect(duplicatedLine('Fix CI', [{ name: 'A', pausedBecause: 'gh is signed out.' }, { name: 'B', pausedBecause: null }], [{ name: 'C', reason: 'disk full' }])).toBe(
      'Duplicated Fix CI to A, B. They start paused: check them, then resume. A: gh is signed out. C failed: disk full.',
    );
    expect(duplicatedLine('Fix CI', [], [{ name: 'A', reason: 'no' }, { name: 'B', reason: 'nope' }])).toBe('A, B failed: no; nope.');
  });
});
