import { describe, expect, it } from 'vitest';
import type { Trigger, TriggerEvent } from '@seshboard/protocol/client';
import {
  cardEvents,
  checkedLine,
  checkedNowLine,
  DEFAULT_PROMPTS,
  DEFAULT_TASKS,
  eventDetail,
  foldable,
  hoursLine,
  hoursStatus,
  formPipeline,
  formProblem,
  formSource,
  formToSave,
  initialFolds,
  keptFolds,
  limitsLine,
  newTriggerForm,
  pausedLine,
  problemSection,
  runEventState,
  sectionNumber,
  sharedRepoWarning,
  speakEvent,
  statusPill,
  triggerCounts,
  triggerForm,
  triggerSections,
  waitReason,
  triggerSummary,
  updateForm,
  formFromDraft,
  waitingChoice,
  waitingFields,
  NEW_TRIGGER_DEFAULTS,
  type SummaryPart,
  type TriggerSection,
} from './triggers.ts';

const ROOT = '/dev/seshboard';
const form = (over = {}) => ({ ...newTriggerForm(ROOT, null), ...over });

describe('the trigger editor', () => {
  it('starts on issues for you, with the project defaults and a worktree', () => {
    const f = newTriggerForm(ROOT, { model: 'sonnet', effort: null, permissionMode: 'acceptEdits', workspace: null, baseRef: null, branch: null, defaultBranch: null });
    expect(f).toMatchObject({ kind: 'issues', which: 'both', label: 'seshboard', assignee: '@me', collaboratorsOnly: true, model: 'sonnet', permissionMode: 'acceptEdits', workspace: 'worktree', maxAtOnce: 3, waiting: 'none', maxWaiting: 10, name: 'Issues for you', prompt: DEFAULT_PROMPTS.issues, stateLabels: { on: false } });
    expect(newTriggerForm(ROOT, null, { prompt: 'Fix it' }).prompt).toBe('Fix it');
  });

  it('never takes bypass permissions from the project or New session', () => {
    expect(newTriggerForm(ROOT, { model: null, effort: null, permissionMode: 'bypassPermissions', workspace: null, baseRef: null, branch: null, defaultBranch: null }).permissionMode).toBe('default');
    expect(newTriggerForm(ROOT, null, { permissionMode: 'bypassPermissions' }).permissionMode).toBe('default');
    expect(formProblem(form({ permissionMode: 'bypassPermissions' }))).toMatch(/never bypasses/);
    expect(formToSave(form({ permissionMode: 'bypassPermissions' })).draft?.permissionMode).toBe('default');
  });

  it('wants at least one part of the issues filter', () => {
    expect(formProblem(form({ which: 'label', label: ' ' }))).toBe('Type the label to look for.');
    expect(formProblem(form({ which: 'assignee', assignee: '' }))).toBe('Pick who the issues are assigned to.');
    expect(formProblem(form({ which: 'assignee', label: '' }))).toBeNull();
    expect(formSource(form({ which: 'assignee' }))).toEqual({ kind: 'issues', label: null, assignee: '@me', collaboratorsOnly: true });
    expect(formSource(form({ which: 'label' }))).toEqual({ kind: 'issues', label: 'seshboard', assignee: null, collaboratorsOnly: true });
  });

  it('assigns you only with a label alone, since an assignee filter has one on every issue', () => {
    expect(formToSave(form({ which: 'label', assignOnPickUp: true })).assignOnPickUp).toBe(true);
    expect(formToSave(form({ which: 'assignee', assignOnPickUp: true })).assignOnPickUp).toBe(false);
    expect(formToSave(form({ which: 'both', assignOnPickUp: true })).assignOnPickUp).toBe(false);
  });

  it('holds one session at a time in the project folder', () => {
    const inFolder = updateForm(form({ maxAtOnce: 5 }), { workspace: 'current' });
    expect(inFolder.maxAtOnce).toBe(1);
    expect(formToSave({ ...inFolder, maxAtOnce: 4 }).maxAtOnce).toBe(1);
    expect(updateForm(inFolder, { workspace: 'worktree' }).maxAtOnce).toBe(3);
  });

  it('names the trigger after its source until you type a name, and swaps the untouched prompt', () => {
    const ci = updateForm(form(), { kind: 'ci' }, 'main');
    expect(ci).toMatchObject({ name: 'CI fails on main', prompt: DEFAULT_PROMPTS.ci });
    expect(updateForm(ci, { branch: 'release' }).name).toBe('CI fails on release');
    const named = updateForm(ci, { name: 'Mine', nameTouched: true });
    expect(updateForm(named, { branch: 'dev' }).name).toBe('Mine');
    expect(updateForm(form({ prompt: 'My own' }), { kind: 'ci' }).prompt).toBe('My own');
  });

  it('saves CI triggers without state labels or assigning', () => {
    const save = formToSave(updateForm(form({ assignOnPickUp: true }), { kind: 'ci' }));
    expect(save).toMatchObject({ source: { kind: 'ci', branch: null, workflows: [] }, assignOnPickUp: false, stateLabels: { on: false } });
  });

  it('warns about a label alone on a shared repository', () => {
    expect(sharedRepoWarning({ kind: 'issues', which: 'label', label: 'seshboard' }, 'estruyf/seshboard', 6)).toBe("estruyf/seshboard has 6 collaborators. Everyone's seshboard issues will start here. Pick Both, or turn on state labels in 3.");
    expect(sharedRepoWarning({ kind: 'issues', which: 'both', label: 'seshboard' }, 'estruyf/seshboard', 6)).toBeNull();
    expect(sharedRepoWarning({ kind: 'issues', which: 'label', label: 'seshboard' }, 'me/solo', 1)).toBeNull();
    expect(sharedRepoWarning({ kind: 'issues', which: 'label', label: 'seshboard' }, 'o/r', null)).toBeNull();
  });

  it('reads a stored trigger back as the form it came from', () => {
    const trigger = { id: 't1', projectRoot: ROOT, name: 'Mine', source: { kind: 'issues', label: null, assignee: 'mara-k', collaboratorsOnly: false }, prompt: 'Do it', draft: { profileId: null, model: null, effort: null, permissionMode: 'plan', workspace: 'current', baseRef: 'fresh' }, maxAtOnce: 1, maxWaiting: 4, intervalMinutes: 5, stateLabels: { on: false, working: 'a', needsInput: 'b', prOpen: 'c', failed: 'd' }, assignOnPickUp: false, paused: true } as unknown as Trigger;
    expect(triggerForm(trigger)).toMatchObject({ which: 'assignee', assignee: 'mara-k', collaboratorsOnly: false, workspace: 'current', paused: true, nameTouched: true });
  });
});

describe('priority', () => {
  const stored = { id: 't1', projectRoot: ROOT, name: 'Mine', source: { kind: 'issues', label: 'x', assignee: null, collaboratorsOnly: true }, prompt: 'Do it', start: { kind: 'session' }, draft: { profileId: null, model: null, effort: null, permissionMode: 'plan', workspace: 'worktree', baseRef: 'fresh' }, maxAtOnce: 3, waiting: 'none', maxWaiting: 4, intervalMinutes: 5, stateLabels: { on: false, working: 'a', needsInput: 'b', prOpen: 'c', failed: 'd' }, assignOnPickUp: false, doneWhenFinished: false, paused: false, pausedReason: 'old', failures: 2, lastError: 'x', blockedUntil: null, lastCheckedAt: 5, seededAt: 6, createdAt: 1, updatedAt: 2 } as unknown as Trigger;

  it('is Normal for a trigger that has none, and travels with the form', () => {
    expect(triggerForm(stored).priority).toBe('normal');
    expect(triggerForm({ ...stored, priority: 'high' }).priority).toBe('high');
    expect(formToSave(form({ priority: 'low' })).priority).toBe('low');
  });
});

describe('the summary sentence', () => {
  const say = (parts: SummaryPart[]) => parts.map((p) => (p.bold ? `**${p.text}**` : p.text)).join('');
  const ci = updateForm(form(), { kind: 'ci' });

  it('says which runs fail on which branch', () => {
    expect(say(triggerSummary(ci, { defaultBranch: 'main' }))).toBe('When a workflow fails on **main**, start a **session** in a new worktree. Up to **3** at once.');
    expect(say(triggerSummary({ ...ci, workflows: ['CI', 'Lint'] }, { defaultBranch: 'main' }))).toBe('When **CI** or **Lint** fails on **main**, start a **session** in a new worktree. Up to **3** at once.');
    expect(say(triggerSummary({ ...ci, workflows: ['A', 'B', 'C'], branch: 'release' }))).toMatch(/^When \*\*A\*\*, \*\*B\*\* or \*\*C\*\* fails on \*\*release\*\*,/);
    expect(say(triggerSummary(ci))).toMatch(/^When a workflow fails on the default branch, /);
  });

  it('says which issues, for each choice', () => {
    expect(say(triggerSummary(form({ which: 'label' })))).toMatch(/^When an issue gets the \*\*seshboard\*\* label, /);
    expect(say(triggerSummary(form({ which: 'assignee' }), { login: 'estruyf' }))).toMatch(/^When an issue is assigned to \*\*@estruyf\*\*, /);
    expect(say(triggerSummary(form({ which: 'assignee', assignee: 'mara-k' })))).toMatch(/^When an issue is assigned to \*\*@mara-k\*\*, /);
    expect(say(triggerSummary(form(), { login: 'estruyf' }))).toBe('When an issue with the **seshboard** label is assigned to **@estruyf**, start a **session** in a new worktree. Up to **3** at once.');
  });

  it('says what it starts, and where', () => {
    expect(say(triggerSummary(form({ workspace: 'current', maxAtOnce: 3 })))).toMatch(/, start a \*\*session\*\* in the project's folder\. One at a time\.$/);
    expect(say(triggerSummary(form({ start: 'pipeline', workspace: 'current', maxAtOnce: 2 }), { pipelineName: 'Plan, execute, validate, push' }))).toMatch(/, run \*\*Plan, execute, validate, push\*\*\. Up to \*\*2\*\* at once\.$/);
    expect(say(triggerSummary(form({ maxAtOnce: 1 })))).toMatch(/ in a new worktree\. One at a time\.$/);
  });

  it('asks for what is missing', () => {
    expect(say(triggerSummary({ ...form(), kind: null }))).toBe('Pick what starts it.');
    expect(say(triggerSummary(form({ which: 'label', label: ' ' })))).toBe('Add a label, or pick Assigned to me.');
    expect(say(triggerSummary(form({ which: 'both', assignee: '' })))).toBe('Add a label, or pick Assigned to me.');
  });
});

describe('the editor’s sections', () => {
  it('numbers them by their place', () => {
    expect(triggerSections('issues')).toEqual(['when', 'which', 'github', 'start', 'hours', 'limits']);
    expect(['when', 'which', 'start', 'hours', 'limits'].map((s) => sectionNumber('ci', s as TriggerSection))).toEqual([1, 2, 3, 4, 5]);
    expect(sectionNumber('issues', 'start')).toBe(4);
  });

  it('folds GitHub with nothing to do, and Limits at their defaults', () => {
    expect([...initialFolds(form())]).toEqual(['github', 'hours', 'limits']);
    expect(foldable(form({ stateLabels: { ...form().stateLabels, on: true } }), 'github')).toBe(false);
    expect(foldable(form({ which: 'label', assignOnPickUp: true }), 'github')).toBe(false);
    // Assign to me only counts with a label alone.
    expect(foldable(form({ which: 'both', assignOnPickUp: true }), 'github')).toBe(true);
    expect(foldable(form({ waiting: 'list', maxWaiting: 4 }), 'limits')).toBe(false);
    expect(foldable(updateForm(form(), { workspace: 'current' }), 'limits')).toBe(false);
    expect(limitsLine(form())).toBe('3 sessions at once, no waiting list');
    expect(limitsLine(form({ waiting: 'list' }))).toBe('3 sessions at once, up to 10 events waiting');
    expect(limitsLine(form({ start: 'pipeline', waiting: 'list', maxWaiting: 1 }))).toBe('3 runs at once, up to 1 event waiting');
    expect(limitsLine(form({ waiting: 'list', maxWaiting: 0 }))).toBe("3 sessions at once, skips what doesn't fit");
    expect([...initialFolds(updateForm(form(), { kind: 'ci' }))]).toEqual(['hours', 'limits']);
  });

  it('opens Limits for a priority that is not Normal, and says it in the folded line', () => {
    expect(form().priority).toBe('normal');
    expect(foldable(form({ priority: 'high' }), 'limits')).toBe(false);
    expect(limitsLine(form({ priority: 'high' }))).toBe('3 sessions at once, no waiting list, high priority');
    expect(limitsLine(form({ priority: 'low' }))).toBe('3 sessions at once, no waiting list, low priority');
  });

  it('starts a new trigger on Use the default after a pause, and opens Limits for its own choice', () => {
    expect(form().afterPause).toBe('default');
    expect(formToSave(form()).afterPause).toBe('default');
    expect(formToSave(form({ afterPause: 'skip' })).afterPause).toBe('skip');
    expect(triggerForm({ ...(formToSave(form()) as unknown as Trigger), id: 't1', afterPause: 'start' }).afterPause).toBe('start');
    // One stored before the choice existed is on the default.
    expect(triggerForm({ ...(formToSave(form()) as unknown as Trigger), id: 't1', afterPause: undefined } as unknown as Trigger).afterPause).toBe('default');
    expect(foldable(form({ afterPause: 'skip' }), 'limits')).toBe(false);
    expect([...initialFolds(form({ afterPause: 'start' }))]).toEqual(['github', 'hours']);
    expect([...keptFolds(initialFolds(form()), form({ afterPause: 'skip' }), null)]).toEqual(['github', 'hours']);
    expect(limitsLine(form({ afterPause: 'skip' }))).toBe('3 sessions at once, no waiting list, skips what came in after a pause');
    expect(limitsLine(form({ afterPause: 'start' }))).toBe('3 sessions at once, no waiting list, starts what came in after a pause');
  });

  it('opens a section for good once it holds more, or has the problem', () => {
    const folds = initialFolds(form());
    expect(keptFolds(folds, form(), null)).toBe(folds);
    expect([...keptFolds(folds, form({ maxAtOnce: 5 }), null)]).toEqual(['github', 'hours']);
    expect([...keptFolds(folds, form(), 'github')]).toEqual(['hours', 'limits']);
    // Own hours open When may it run? for good.
    expect([...keptFolds(folds, form({ activeHours: { days: [1], from: '09:00', to: '18:00' } }), null)]).toEqual(['github', 'limits']);
    // GitHub keeps its fold while a CI trigger doesn't show it.
    expect(keptFolds(folds, updateForm(form(), { kind: 'ci' }), null)).toBe(folds);
  });

  it('saves a trigger\'s own hours, reads them back, and says when they change', () => {
    const work = { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };
    expect(formToSave(form()).activeHours).toBeNull();
    expect(formToSave(form({ activeHours: work })).activeHours).toEqual(work);
    expect(triggerForm({ ...(formToSave(form()) as unknown as Trigger), id: 't1', activeHours: work }).activeHours).toEqual(work);
    // Local times: 2026-10-20 is a Tuesday.
    const at = (text: string) => new Date(`2026-10-${text}:00`).getTime();
    expect(hoursStatus(work, at('20T10:30'))).toBe('Active now, quiet from today 18:00.');
    expect(hoursStatus(work, at('23T19:00'))).toBe('Quiet now, active from Mon 09:00.');
    expect(hoursStatus({ days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '00:00' }, at('20T10:30'))).toBe('Active now, all the time.');
    expect(hoursLine(null)).toBe('Any time');
    expect(hoursLine(work)).toBe('Same as Triggers settings: Mon to Fri, 09:00 to 18:00');
  });

  it('says which section has the problem', () => {
    expect(problemSection(form())).toBeNull();
    expect(problemSection(form({ which: 'label', label: '' }))).toBe('which');
    expect(problemSection(form({ stateLabels: { ...form().stateLabels, on: true, failed: '' } }))).toBe('github');
    expect(problemSection(form({ prompt: ' ' }))).toBe('start');
    expect(problemSection(form({ start: 'pipeline', pipelineId: null, name: '' }))).toBe('start');
    expect(problemSection(form({ name: '' }))).toBe('name');
  });

  it('asks for a different from and to, unless it is All day', () => {
    expect(formProblem(form({ activeHours: { days: [1], from: '09:00', to: '09:00' } }))).toBe('Pick a different from and to, or All day.');
    expect(problemSection(form({ activeHours: { days: [1], from: '09:00', to: '09:00' } }))).toBe('hours');
    expect(formProblem(form({ activeHours: { days: [1], from: '00:00', to: '00:00' } }))).toBeNull();
    // A problem earlier in the form comes first.
    expect(problemSection(form({ name: '', activeHours: { days: [1], from: '09:00', to: '09:00' } }))).toBe('name');
  });
});

describe('a trigger that starts a pipeline', () => {
  it('starts a session unless a pipeline is picked, and saves which', () => {
    expect(form()).toMatchObject({ start: 'session', pipelineId: null });
    expect(formToSave(form()).start).toEqual({ kind: 'session' });
    const picked = newTriggerForm(ROOT, null, { start: 'pipeline', pipelineId: 'p1', prompt: 'Add dark mode' });
    expect(picked).toMatchObject({ start: 'pipeline', pipelineId: 'p1', prompt: 'Add dark mode' });
    expect(formToSave(picked).start).toEqual({ kind: 'pipeline', pipelineId: 'p1', unattended: false, autoPush: false });
    // Without stopping, and the pull request without you: both off until you turn them on.
    expect(formToSave({ ...picked, unattended: true, autoPush: true }).start).toEqual({ kind: 'pipeline', pipelineId: 'p1', unattended: true, autoPush: true });
    expect(formProblem(form({ start: 'pipeline', pipelineId: null }))).toBe('Pick a pipeline.');
  });

  it('runs more than one at a time whatever the draft workspace, since each run has its own worktree', () => {
    const inFolder = updateForm(form(), { workspace: 'current' });
    expect(inFolder.maxAtOnce).toBe(1);
    const pipeline = updateForm(inFolder, { start: 'pipeline', pipelineId: 'p1' });
    expect(pipeline.maxAtOnce).toBe(3);
    expect(formToSave({ ...pipeline, maxAtOnce: 4 }).maxAtOnce).toBe(4);
    expect(triggerCounts({ maxAtOnce: 4, draft: { workspace: 'current' }, start: { kind: 'pipeline', pipelineId: 'p1' } } as Trigger, [], () => false).max).toBe(4);
  });

  it('swaps the untouched prompt for a task, and back', () => {
    const pipeline = updateForm(form(), { start: 'pipeline', pipelineId: 'p1' });
    expect(pipeline.prompt).toBe(DEFAULT_TASKS.issues);
    expect(updateForm(pipeline, { kind: 'ci' }).prompt).toBe(DEFAULT_TASKS.ci);
    expect(updateForm(pipeline, { start: 'session' }).prompt).toBe(DEFAULT_PROMPTS.issues);
    expect(updateForm(form({ prompt: 'Mine' }), { start: 'pipeline' }).prompt).toBe('Mine');
  });

  it('finds the pipeline picked among the project’s', () => {
    const pipelines = [{ id: 'p1' }, { id: 'p2' }];
    expect(formPipeline({ start: 'pipeline', pipelineId: 'p2' }, pipelines)).toEqual({ id: 'p2' });
    expect(formPipeline({ start: 'pipeline', pipelineId: 'gone' }, pipelines)).toBeNull();
    expect(formPipeline({ start: 'session', pipelineId: 'p1' }, pipelines)).toBeNull();
  });

  it('reads a stored trigger’s pipeline back', () => {
    const trigger = { ...formToSave(form({ start: 'pipeline', pipelineId: 'p1', unattended: true })), id: 't1', createdAt: 1, updatedAt: 1 } as unknown as Trigger;
    expect(triggerForm(trigger)).toMatchObject({ start: 'pipeline', pipelineId: 'p1', unattended: true, autoPush: false });
  });

  it('says where a run is as its event’s state', () => {
    expect(runEventState('running')).toBe('working');
    expect(runEventState('paused')).toBe('working');
    expect(runEventState('waiting')).toBe('needs-you');
    expect(runEventState('done')).toBe('finished');
    expect(runEventState('stopped')).toBe('finished');
    expect(runEventState(null)).toBe('finished');
  });
});

describe('the Triggers tab', () => {
  const event = (over: Partial<TriggerEvent>): TriggerEvent => ({ id: 'e', triggerId: 't', key: '#214', kind: 'issue', title: 'Archive keeps the scroll position', url: '', fields: { number: '214' }, status: 'waiting', reason: null, sessionId: null, runId: null, itemId: null, label: null, reassignedTo: null, doneAt: null, createdAt: 1, startedAt: null, startTries: 0, ...over });

  it('says how busy a trigger is', () => {
    expect(statusPill({ paused: false }, { busy: 2, max: 3, waiting: 0 })).toEqual({ text: '2 of 3 busy', tone: 'working' });
    expect(statusPill({ paused: false }, { busy: 0, max: 3, waiting: 1 })).toEqual({ text: '1 waiting', tone: 'muted' });
    expect(statusPill({ paused: true }, { busy: 0, max: 3, waiting: 1 })).toEqual({ text: 'Paused', tone: 'caution' });
    // A start that failed shows on the card, not only on its event's row.
    expect(statusPill({ paused: false }, { busy: 0, max: 3, waiting: 1, failed: 1 })).toEqual({ text: '1 failed to start', tone: 'caution' });
    expect(statusPill({ paused: false }, { busy: 0, max: 3, waiting: 0 })).toBeNull();
  });

  it('says why a trigger is paused', () => {
    expect(pausedLine({ paused: true, pausedReason: 'gh is signed out', failures: 5 })).toBe('Paused after 5 failed checks: gh is signed out.');
    expect(pausedLine({ paused: true, pausedReason: 'Folder not found', failures: 0 })).toBe('Paused: Folder not found.');
    expect(pausedLine({ paused: true, pausedReason: 'Imported. Check it, then resume.', failures: 0 })).toBe('Imported. Check it, then resume.');
    expect(pausedLine({ paused: true, pausedReason: null, failures: 0 })).toBe('Paused by you.');
    expect(pausedLine({ paused: false, pausedReason: null, failures: 0 })).toBeNull();
  });

  it('says what Check now found, or why it did not work', () => {
    const issues = { name: 'Issues for you', source: { kind: 'issues' as const, label: 'seshboard', assignee: '@me', collaboratorsOnly: true }, paused: false, pausedReason: null, failures: 0, lastError: null, blockedUntil: null };
    const ci = { ...issues, name: 'CI fails on main', source: { kind: 'ci' as const, branch: 'main', workflows: [] } };
    expect(checkedNowLine(issues, 0, 0)).toEqual({ text: 'Checked Issues for you. Nothing new.', ok: true });
    expect(checkedNowLine(issues, null, 0)).toEqual({ text: 'Checked Issues for you.', ok: true });
    expect(checkedNowLine(issues, 1, 0).text).toBe('Checked Issues for you. 1 new issue.');
    expect(checkedNowLine(issues, 3, 0).text).toBe('Checked Issues for you. 3 new issues.');
    expect(checkedNowLine(ci, 2, 0).text).toBe('Checked CI fails on main. 2 new failed runs.');
    expect(checkedNowLine({ ...issues, failures: 1, lastError: 'gh is signed out' }, 0, 0)).toEqual({ text: "Couldn't check Issues for you: gh is signed out.", ok: false });
    expect(checkedNowLine({ ...issues, lastError: 'rate limited', blockedUntil: 60_000 }, 0, 0).text).toMatch(/^GitHub asked to slow down\. Issues for you checks again after /);
    expect(checkedNowLine({ ...issues, paused: true, pausedReason: 'Folder not found' }, 0, 0).text).toBe('Issues for you: Paused: Folder not found.');
  });

  it('says when it last looked', () => {
    expect(checkedLine(null, 0)).toBe('not checked yet');
    expect(checkedLine(0, 30_000)).toBe('checked now');
    expect(checkedLine(0, 2 * 60_000)).toBe('checked 2m ago');
  });

  it('reads an event out as one line', () => {
    expect(speakEvent(event({}), null, { position: 1, of: 10 })).toBe('Issue 214, Archive keeps the scroll position, waiting for a slot, 1 of 10');
    expect(eventDetail(event({}), 1, { position: 1, of: 10 })).toBe('issue · waiting for a slot · 1 of 10');
    const held = event({ reason: 'waits: usage above 80%' });
    expect(waitReason(held)).toBe('waits: usage above 80%');
    expect(waitReason(event({ reason: 'waits: day limit reached', status: 'queued' }))).toBeNull();
    expect(eventDetail(held, 1, { position: 2, of: 10 })).toBe('issue · waits: usage above 80% · 2 of 10');
    expect(eventDetail(held, 1)).toBe('issue · waits: usage above 80%');
    expect(speakEvent(held, null, { position: 2, of: 10 })).toBe('Issue 214, Archive keeps the scroll position, waiting, usage above 80%, 2 of 10');
    expect(eventDetail(event({ status: 'skipped', reason: "opened by someone outside the repository's collaborators" }), 1)).toBe("skipped: opened by someone outside the repository's collaborators");
    const failed = event({ status: 'failed', startTries: 3, reason: "couldn't start after 3 tries: Could not make the worktree: git worktree add took longer than 120s and was stopped." });
    expect(eventDetail(failed, 1)).toBe("couldn't start after 3 tries: Could not make the worktree: git worktree add took longer than 120s and was stopped.");
    expect(speakEvent(failed, null)).toBe("Issue 214, Archive keeps the scroll position, failed, couldn't start after 3 tries: Could not make the worktree: git worktree add took longer than 120s and was stopped.");
    expect(eventDetail(event({ status: 'failed' }), 1)).toBe("couldn't start");
  });

  it('shows sessions first, then what waits, then the rest', () => {
    const list = cardEvents([event({ id: 's', status: 'skipped', createdAt: 9 }), event({ id: 'f', status: 'failed', createdAt: 8 }), event({ id: 'w2', createdAt: 5 }), event({ id: 'w1', createdAt: 2 }), event({ id: 'a', status: 'started', createdAt: 1 })]);
    expect(list.map((e) => e.id)).toEqual(['a', 'w1', 'w2', 's', 'f']);
  });
});

describe('a reviews trigger in the editor', () => {
  const text = (parts: SummaryPart[]) => parts.map((p) => p.text).join('');

  it('asks for your review when you pick it, with its own prompt and name', () => {
    const f = updateForm(form(), { kind: 'reviews' });
    expect(f.which).toBe('assignee');
    expect(f.prompt).toBe(DEFAULT_PROMPTS.reviews);
    expect(f.name).toBe('Reviews for you');
    expect(formSource(f)).toEqual({ kind: 'reviews', label: null, reviewer: '@me', collaboratorsOnly: true });
    expect(text(triggerSummary(f, { login: 'estruyf' }))).toBe('When a pull request asks @estruyf for a review, start a session in a new worktree. Up to 3 at once.');
  });

  it('takes a label, or both, and wants each part it shows', () => {
    const both = updateForm(form(), { kind: 'reviews', which: 'both', label: 'ui' });
    expect(formSource(both)).toMatchObject({ label: 'ui', reviewer: '@me' });
    expect(text(triggerSummary(both, {}))).toMatch(/^When a pull request with the ui label asks you for a review/);
    expect(formProblem(updateForm(both, { label: ' ' }))).toBe('Type the label to look for.');
    expect(formProblem(updateForm(both, { assignee: '' }))).toBe('Pick whose review the pull requests ask for.');
    expect(problemSection(updateForm(both, { assignee: '' }))).toBe('which');
  });

  it('keeps state labels, with reviewed in place of pull request open, and never assigns', () => {
    const f = updateForm(form({ stateLabels: { ...form().stateLabels, on: true }, assignOnPickUp: true }), { kind: 'reviews', which: 'label' });
    expect(triggerSections('reviews')).toEqual(['when', 'which', 'github', 'start', 'hours', 'limits']);
    expect(formToSave(f)).toMatchObject({ source: { kind: 'reviews', label: 'seshboard', reviewer: null }, stateLabels: { on: true, reviewed: 'seshboard: reviewed' }, assignOnPickUp: false });
    // Only the labels a pull request gets need a name.
    expect(formProblem(updateForm(f, { stateLabels: { ...f.stateLabels, prOpen: '' } }))).toBeNull();
    const unnamed = updateForm(f, { stateLabels: { ...f.stateLabels, reviewed: ' ' } });
    expect(formProblem(unnamed)).toBe('Give every state label a name.');
    expect(problemSection(unnamed)).toBe('github');
    expect(foldable(updateForm(f, { stateLabels: { ...f.stateLabels, on: false } }), 'github')).toBe(true);
  });

  it('reads a saved reviews trigger back', () => {
    const saved = { ...formToSave(updateForm(form(), { kind: 'reviews', which: 'both', label: 'ui', assignee: 'mara-k' })), id: 't9', createdAt: 1, updatedAt: 1 } as unknown as Trigger;
    expect(triggerForm(saved)).toMatchObject({ kind: 'reviews', which: 'both', label: 'ui', assignee: 'mara-k' });
  });
});

describe('the waiting list', () => {
  it('reads the three choices from the two fields, and sets the fields from a choice', () => {
    expect(waitingChoice('none', 10)).toBe('none');
    expect(waitingChoice('none', 0)).toBe('none');
    expect(waitingChoice('list', 4)).toBe('list');
    expect(waitingChoice('list', 0)).toBe('skip');
    expect(waitingFields('none', 4)).toEqual({ waiting: 'none', maxWaiting: 4 });
    expect(waitingFields('skip', 4)).toEqual({ waiting: 'list', maxWaiting: 0 });
    expect(waitingFields('list', 4)).toEqual({ waiting: 'list', maxWaiting: 4 });
    // A list of 0 is the skip choice, so keeping a list starts from the default size.
    expect(waitingFields('list', 0)).toEqual({ waiting: 'list', maxWaiting: 10 });
  });

  it('saves the choice with the trigger', () => {
    expect(formToSave(form({ waiting: 'list', maxWaiting: 0 }))).toMatchObject({ waiting: 'list', maxWaiting: 0 });
    expect(formToSave(form())).toMatchObject({ waiting: 'none' });
  });

  it('reads a trigger saved before the choice as a waiting list', () => {
    const old = { id: 't1', projectRoot: ROOT, name: 'Old', source: { kind: 'ci', branch: null, workflows: [] }, prompt: 'Fix', draft: { profileId: null, model: null, effort: null, permissionMode: 'default', workspace: 'worktree', baseRef: 'fresh' }, maxAtOnce: 3, maxWaiting: 7, intervalMinutes: 5, stateLabels: { on: false }, assignOnPickUp: false, paused: false } as unknown as Trigger;
    expect(triggerForm(old)).toMatchObject({ waiting: 'list', maxWaiting: 7 });
  });
});

describe('what a new trigger starts with', () => {
  it('takes the defaults of Triggers settings', () => {
    const fresh = { ...NEW_TRIGGER_DEFAULTS, waiting: 'list' as const, maxWaiting: 4, intervalMinutes: 15, profileId: 'work', model: 'haiku', workspace: 'current' as const, stateLabels: true, doneWhenFinished: true };
    const f = newTriggerForm(ROOT, { model: 'sonnet', effort: null, permissionMode: null, workspace: 'worktree', baseRef: null, branch: null, defaultBranch: null }, {}, fresh);
    expect(f).toMatchObject({ waiting: 'list', maxWaiting: 4, intervalMinutes: 15, profileId: 'work', model: 'haiku', workspace: 'current', stateLabels: { on: true }, doneWhenFinished: true });
  });

  it('lets New session and the project win where the settings say nothing', () => {
    expect(newTriggerForm(ROOT, { model: 'sonnet', effort: null, permissionMode: null, workspace: 'current', baseRef: null, branch: null, defaultBranch: null }).workspace).toBe('current');
    expect(newTriggerForm(ROOT, null, { model: 'opus' }, { ...NEW_TRIGGER_DEFAULTS, model: 'haiku' }).model).toBe('opus');
  });
});

describe('a trigger an agent drafted', () => {
  const draft = { id: 'd1', projectRoot: ROOT, name: 'Drafted', source: { kind: 'ci', branch: null, workflows: [] }, prompt: 'Fix', draft: { profileId: null, model: null, effort: null, permissionMode: 'default', workspace: 'worktree', baseRef: 'fresh' }, maxAtOnce: 3, waiting: 'list', maxWaiting: 7, intervalMinutes: 5, stateLabels: { on: false }, assignOnPickUp: false, paused: false } as unknown as Trigger;

  it('starts a new trigger with the default waiting list of Triggers settings, whatever the draft says', () => {
    expect(formFromDraft(draft, null, { ...NEW_TRIGGER_DEFAULTS, waiting: 'none', maxWaiting: 4 })).toMatchObject({ id: null, waiting: 'none', maxWaiting: 4, name: 'Drafted' });
  });

  it('keeps its own waiting list for a trigger that is changed', () => {
    expect(formFromDraft(draft, 't9', { ...NEW_TRIGGER_DEFAULTS, waiting: 'none', maxWaiting: 4 })).toMatchObject({ id: 't9', waiting: 'list', maxWaiting: 7 });
  });
});
