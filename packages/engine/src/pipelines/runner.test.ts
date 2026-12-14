import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_PIPELINES, parseActionResults, parseBriefs, type CatchUp, type ImageAttachment, type PermissionDecision, type Pipeline, type PipelineNotice, type PipelineStep, type SessionSummary, type StepActionResult } from '@seshboard/protocol';
import { openCacheDatabase } from '../db/database.ts';
import type { DriverEvents, DriverSession, ProviderAdapter, ProviderDriver } from '../providers/provider.ts';
import { ProviderHosts } from '../providers/providerHosts.ts';
import { removeDir } from '../util/removeDir.ts';
import { builtInPipelines, PipelineStore } from './pipelineStore.ts';
import { PipelineRunner, PLAN_APPROVED_MESSAGE, RESUME_STEP_PROMPT, UNATTENDED_ANSWER, type StepHold, type StepSettings } from './runner.ts';
import { RunStore } from './runStore.ts';

const ROOT = resolve('/work/web');
const WORKTREE = resolve('/work/web/.claude/worktrees/run-1');

const dirs: string[] = [];
const databases: { close(): void }[] = [];
afterEach(async () => {
  databases.splice(0).forEach((db) => db.close());
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});

const summary = (id: string, title: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  title,
  firstPrompt: title,
  customTitle: null,
  cwd: ROOT,
  projectRoot: ROOT,
  gitBranch: 'main',
  worktree: null,
  origin: 'app',
  createdAt: 0,
  updatedAt: 0,
  fileSize: null,
  tag: null,
  pinned: false,
  archivedAt: null,
  restoredAt: null,
  viewedAt: null,
  unread: false,
  inApp: true,
  profileId: 'default',
  ...over,
});

const card = (over: Partial<CatchUp> = {}): CatchUp => ({
  sessionId: 'x',
  turnId: 't',
  generatedAt: 0,
  source: 'fallback',
  state: 'finished',
  ask: '',
  did: [],
  skipped: [],
  need: { kind: 'none', title: '', text: '' },
  signals: { tests: { state: 'notRun' }, diff: null, outOfScope: [], scope: null, plan: null },
  reviewMinutes: 1,
  ...over,
});

/** A session the runner started: how, with what, and what it was sent after. */
interface Started {
  id: string;
  kind: 'fresh' | 'fork';
  from?: string;
  cwd?: string;
  prompt: string;
  settings: StepSettings;
  sent: string[];
}

/** A runner on a real SQLite file, with sessions the test drives instead of Claude Code. */
function world(options: { hold?: () => StepHold | null; actions?: StepActionResult[]; pipelines?: Pipeline[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-pipelines-'));
  dirs.push(dir);
  const { db } = openCacheDatabase(join(dir, 'cache.sqlite'));
  databases.push(db);
  const runs = new RunStore(db);
  const pipelines = new PipelineStore(db);
  for (const p of options.pipelines ?? []) pipelines.restore(p);
  const sessions = new Map<string, SessionSummary>([['parent', summary('parent', 'Add a usage cost toggle', { firstPrompt: 'Add a toggle to hide the cost' })]]);
  const started: Started[] = [];
  const notices: PipelineNotice[] = [];
  const replies = new Map<string, string>();
  const busy = new Map<string, 'working' | 'waiting'>();
  /** Sessions with background tasks still running. */
  const background = new Set<string>();
  /**
   * The checkout as Push sees it, how many previews were written, whether it has nothing to commit or push, and the
   * name Push gives the branch when the remote's rules refuse it.
   */
  const checkout: { stamp: string; previews: number; nothing: boolean; renamed: { from: string; to: string } | null; message: string } = { stamp: 'a', previews: 0, nothing: false, renamed: null, message: 'feat(usage): add a toggle' };
  /** Sessions with a question or permission waiting for an answer. */
  const asking = new Set<string>();
  const titles = new Map<string, string>();
  const interrupted: string[] = [];
  /** Sessions whose background tasks were stopped, and the order of these and interrupts. */
  const backgroundStopped: string[] = [];
  const stopOrder: string[] = [];
  const pushed: Array<{ message: string; title: string; body: string }> = [];
  /** What the session index was told: archived and hidden sessions, deleted runs. */
  const archived = new Set<string>();
  const hidden = new Set<string>();
  const removed: string[] = [];
  const republished: string[][] = [];
  let hold = options.hold ?? (() => null);
  const images = new Map<string, ImageAttachment[]>();
  let next = 0;
  const add = (entry: Omit<Started, 'id' | 'sent'>) => {
    const id = `s${++next}`;
    started.push({ ...entry, id, sent: [] });
    sessions.set(id, summary(id, id, { cwd: entry.cwd ?? WORKTREE }));
    busy.set(id, 'working');
    return id;
  };
  const runner = new PipelineRunner({
    runs,
    pipeline: (id) => pipelines.get(id),
    session: (id) => sessions.get(id) ?? null,
    workspace: async () => WORKTREE,
    create: async ({ cwd, prompt, attachments, profileId: _p, ...settings }) => {
      const id = add({ kind: 'fresh', cwd, prompt, settings });
      images.set(id, attachments);
      return id;
    },
    fork: async ({ from, prompt, ...settings }) => add({ kind: 'fork', from, cwd: sessions.get(from)?.cwd ?? undefined, prompt, settings }),
    send: async (sessionId, text) => {
      started.find((s) => s.id === sessionId)?.sent.push(text);
      busy.set(sessionId, 'working');
    },
    interrupt: async (sessionId) => {
      interrupted.push(sessionId);
      stopOrder.push(`interrupt ${sessionId}`);
      busy.delete(sessionId);
    },
    stopBackground: async (sessionId) => {
      backgroundStopped.push(sessionId);
      stopOrder.push(`tasks ${sessionId}`);
    },
    title: (sessionId, title) => titles.set(sessionId, title),
    reparented: () => {},
    republishSessions: (ids) => republished.push([...ids]),
    archiveSessions: (ids, on) => ids.forEach((id) => (on ? archived.add(id) : archived.delete(id))),
    hideSessions: (ids) => ids.forEach((id) => hidden.add(id)),
    removed: (runId) => removed.push(runId),
    runActions: async (_run, names) => (options.actions ?? []).filter((a) => names.includes(a.name)),
    lastReply: async (id) => replies.get(id) ?? null,
    hold: () => hold(),
    busy: (id) => busy.get(id) ?? null,
    asks: (id) => asking.has(id),
    backgroundWork: (id) => background.has(id),
    checkoutStamp: async () => checkout.stamp,
    pushPreview: async () => {
      checkout.previews++;
      return { message: checkout.message, files: 6, branch: 'worktree-run-1', base: 'main', problem: null };
    },
    push: async (_run, request) => {
      pushed.push(request);
      if (checkout.nothing) return { kind: 'nothing' };
      return { kind: 'pushed', pr: { number: 152, url: 'https://github.com/demo/web/pull/152' }, renamed: checkout.renamed };
    },
    nothingToPush: async () => checkout.nothing,
    changed: () => {},
    notify: (notice) => notices.push(notice),
    log: () => {},
  });
  const w = {
    runner,
    runs,
    started,
    sessions,
    images,
    notices,
    titles,
    interrupted,
    backgroundStopped,
    stopOrder,
    pushed,
    replies,
    busy,
    background,
    checkout,
    asking,
    archived,
    hidden,
    removed,
    republished,
    setHold(next: () => StepHold | null) {
      hold = next;
    },
    /** The last session started. */
    last: () => started.at(-1)!,
    /** A session's turn ended, the catch-up made. */
    async end(id: string, outcome: 'clean' | 'error' | 'stopped' = 'clean', reply?: string, catchUp: CatchUp | null = card()) {
      if (reply !== undefined) replies.set(id, reply);
      busy.delete(id);
      await runner.turnEnded(id, outcome, catchUp);
    },
    state: (runId: string) => runner.state(runId)!,
  };
  return w;
}

const planExecute = BUILT_IN_PIPELINES[0]!.id;
const executeValidate = BUILT_IN_PIPELINES[1]!.id;

describe('PipelineRunner', () => {
  it('runs a fresh step, then a fork of it, in the run’s folder, under the parent', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    expect(run).toMatchObject({ cwd: WORKTREE, parentSessionId: 'parent', status: 'running', step: 0 });
    const plan = w.last();
    expect(plan).toMatchObject({ kind: 'fresh', cwd: WORKTREE, settings: { model: 'opus', effort: 'high', permissionMode: 'plan', readOnly: false } });
    expect(w.titles.get(plan.id)).toBe('Plan');
    expect(w.runs.parentOf(plan.id)).toBe('parent');

    await w.end(plan.id);
    const execute = w.last();
    expect(execute).toMatchObject({ kind: 'fork', from: plan.id, cwd: WORKTREE, settings: { model: 'sonnet', permissionMode: 'acceptEdits' } });
    expect(w.runs.parentOf(execute.id)).toBe('parent');
    expect(w.state(run.id).steps.map((s) => [s.step, s.status])).toEqual([
      ['Plan', 'done'],
      ['Execute', 'working'],
    ]);
  });

  it('hands a step its provider, and leaves it out for Claude Code\'s', async () => {
    const [plan, execute, ...rest] = builtInPipelines()[0]!.steps;
    const steps = [plan!, { ...execute!, provider: 'copilot' as const, start: 'fresh' as const }, ...rest];
    const w = world({ pipelines: [{ ...builtInPipelines()[0]!, id: 'mixed', name: 'Mixed', builtIn: false, steps }] });
    await w.runner.start({ pipelineId: 'mixed', parentSessionId: 'parent' });
    expect(w.last().settings).not.toHaveProperty('provider');
    await w.end(w.last().id);
    expect(w.last()).toMatchObject({ kind: 'fresh', settings: { provider: 'copilot' } });
  });

  it("runs the steps on the provider the user put the run on, except a step that names another, and drops their Claude models", async () => {
    const [plan, execute, ...rest] = builtInPipelines()[0]!.steps;
    const steps = [plan!, { ...execute!, provider: 'codex' as const, model: 'gpt-5', start: 'fresh' as const }, ...rest];
    const pipelines = [{ ...builtInPipelines()[0]!, id: 'mixed', name: 'Mixed', builtIn: false, steps }];
    const w = world({ pipelines });
    await w.runner.start({ pipelineId: 'mixed', task: 'Add dark mode', projectRoot: ROOT, profileId: 'work-copilot', provider: 'copilot', choices: { model: 'gpt-5-mini', effort: null, permissionMode: null } });
    // The built-in Plan step set Opus: that is Claude's, so the box's choice takes its place.
    expect(w.last()).toMatchObject({ kind: 'fresh', settings: { provider: 'copilot', model: 'gpt-5-mini', effort: null } });
    await w.end(w.last().id);
    expect(w.last()).toMatchObject({ settings: { provider: 'codex', model: 'gpt-5' } });
    // Without choices the provider's own default goes.
    const bare = world({ pipelines });
    await bare.runner.start({ pipelineId: 'mixed', task: 'Add dark mode', projectRoot: ROOT, provider: 'copilot' });
    expect(bare.last()).toMatchObject({ settings: { provider: 'copilot', model: null, effort: null } });
  });

  it("runs a plan step read-only on a provider with no plan card, and keeps its last reply as the plan", async () => {
    const [plan, execute] = builtInPipelines()[0]!.steps;
    const run = async (provider: 'vibe' | 'codex') => {
      const steps = [{ ...plan!, provider }, { ...execute!, provider, start: 'fresh' as const }];
      const w = world({ pipelines: [{ ...builtInPipelines()[0]!, id: 'mixed', name: 'Mixed', builtIn: false, steps }] });
      const started = await w.runner.start({ pipelineId: 'mixed', task: 'Add dark mode', projectRoot: ROOT, provider });
      return { w, started, first: w.last() };
    };
    const vibe = await run('vibe');
    expect(vibe.first).toMatchObject({ settings: { provider: 'vibe', readOnly: true } });
    expect(vibe.w.runner.isReadOnly(vibe.first.id)).toBe(true);
    await vibe.w.end(vibe.first.id, 'clean', '1. Add the toggle\n2. Save it');
    // There is no card to approve it, so the run waits for you to review the plan, and Continue starts Execute.
    expect(vibe.w.state(vibe.started.run.id)).toMatchObject({ run: { status: 'waiting', waitingFor: 'you', reason: 'Plan waits for you to review the plan.' } });
    expect(vibe.w.state(vibe.started.run.id).steps.find((s) => s.step === 'Plan')).toMatchObject({ status: 'waiting', plan: '1. Add the toggle\n2. Save it' });
    expect(vibe.w.started).toHaveLength(1);
    await vibe.w.runner.continue(vibe.started.run.id);
    expect(vibe.w.started).toHaveLength(2);
    expect(vibe.w.runner.isReadOnly(vibe.w.last().id)).toBe(false);
    // A plan whose text could not be read still waits for you: Execute must not write unreviewed.
    const unread = await run('vibe');
    await unread.w.end(unread.first.id, 'clean');
    expect(unread.w.state(unread.started.run.id)).toMatchObject({ run: { status: 'waiting', waitingFor: 'you', reason: 'Plan waits for you to review the plan.' } });
    expect(unread.w.started).toHaveLength(1);
    // A step that approves its plan, and a run without you, go straight on.
    for (const [name, change] of [['approvePlan', { approvePlan: true }], ['unattended', {}]] as const) {
      const steps = [{ ...plan!, provider: 'vibe' as const, ...change }, { ...execute!, provider: 'vibe' as const, start: 'fresh' as const }];
      const w = world({ pipelines: [{ ...builtInPipelines()[0]!, id: 'mixed', name: 'Mixed', builtIn: false, steps }] });
      await w.runner.start({ pipelineId: 'mixed', task: 'Add dark mode', projectRoot: ROOT, provider: 'vibe', ...(name === 'unattended' ? { trigger: { title: 'T', context: null, unattended: true } } : {}) });
      await w.end(w.last().id, 'clean', 'A plan');
      expect(w.started, name).toHaveLength(2);
    }
    // Codex raises a plan card of its own: its plan step stays a plan step.
    const codex = await run('codex');
    expect(codex.first).toMatchObject({ settings: { provider: 'codex', permissionMode: 'plan', readOnly: false } });
    expect(codex.w.runner.isReadOnly(codex.first.id)).toBe(false);
  });

  it("keeps the profile a run was put on under a session of another tool, else the session's", async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent', profileId: 'cop2', provider: 'copilot' });
    expect(run.profileId).toBe('cop2');
    const plain = await world().runner.start({ pipelineId: planExecute, parentSessionId: 'parent', profileId: 'cop2' });
    expect(plain.run.profileId).not.toBe('cop2');
  });

  it('links @parent and @<step> as sessions, with the labels in the text', async () => {
    const w = world({ actions: [{ name: 'Test', exitCode: 0, tail: '214 passed', ms: 10 }, { name: 'Lint', exitCode: 1, tail: '2 problems', ms: 10 }] });
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    expect(parseBriefs(execute.prompt).briefs.map((b) => [b.label, b.sessionId])).toEqual([['Add a usage cost toggle', 'parent']]);
    await w.end(execute.id);
    const validate = w.last();
    expect(validate.settings.readOnly).toBe(true);
    const { text, briefs } = parseBriefs(validate.prompt);
    expect(briefs.map((b) => [b.label, b.sessionId])).toEqual([
      ['Execute', execute.id],
      ['Add a usage cost toggle', 'parent'],
    ]);
    expect(text).toContain('Check the work in @Execute against the task in @Add a usage cost toggle.');
    expect(parseActionResults(validate.prompt).actions.map((a) => [a.name, a.exitCode])).toEqual([
      ['Test', 0],
      ['Lint', 1],
    ]);
    expect(w.state(run.id).steps[1]!.actions.map((a) => a.name)).toEqual(['Test', 'Lint']);
    expect(w.runner.isReadOnly(validate.id)).toBe(true);
    expect(w.runner.isReadOnly(execute.id)).toBe(false);
  });

  it('gives a run row’s task as a block, and puts its steps under the run', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, task: 'Add dark mode to the remote app', projectRoot: ROOT });
    expect(run).toMatchObject({ parentSessionId: null, task: 'Add dark mode to the remote app', title: 'Add dark mode to the remote app' });
    const execute = w.last();
    expect(execute.prompt).toContain('The task, from @Add dark mode to the remote app:');
    expect(w.runs.parentOf(execute.id)).toBe(run.id);
    // You write in the run row: it gets a session, and its steps go under it.
    w.runner.adopt(run.id, 'parent');
    expect(w.runs.parentOf(execute.id)).toBe('parent');
    expect(w.state(run.id).run.parentSessionId).toBe('parent');
  });

  it('starts the steps with the images sent with the task', async () => {
    const w = world();
    const image: ImageAttachment = { type: 'image', mediaType: 'image/png', data: 'aGk=', name: 'mock.png' };
    await w.runner.start({ pipelineId: executeValidate, task: 'Match the mock', attachments: [image], projectRoot: ROOT });
    expect(w.images.get(w.last().id)).toEqual([image]);
  });

  it('gives the steps that leave them open New session’s model, effort and mode', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, task: 'Add dark mode', projectRoot: ROOT, choices: { model: 'haiku', effort: 'low', permissionMode: 'auto' } });
    // Execute sets its model and mode, not its effort; Validate sets all three (read only).
    expect(w.last().settings).toMatchObject({ model: 'sonnet', effort: 'low', permissionMode: 'acceptEdits' });
    expect(run.pipeline.steps[1]).toMatchObject({ model: 'opus', effort: 'high', permissionMode: null, readOnly: true });
  });

  it('archives and unarchives a run’s tree in one go, never while it goes on', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    expect(() => w.runner.archive(run.id, true)).toThrow(/Stop it first/);
    await w.runner.stop(run.id);
    w.runner.archive(run.id, true);
    expect([...w.archived].sort()).toEqual([execute.id, 'parent'].sort());
    w.runner.archive(run.id, false);
    expect(w.archived.size).toBe(0);
  });

  it('moves a run row to Done for its merged pull request: once, and "Merged" shows only while it stays there', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, task: 'Add dark mode', projectRoot: ROOT });
    const execute = w.last();
    await w.runner.stop(run.id);
    w.runner.archive(run.id, true, 12);
    expect(w.runner.state(run.id)!.run).toMatchObject({ donePr: 12, mergedPr: 12 });
    expect(w.archived.has(execute.id)).toBe(true);
    // Done again (a trigger, say) keeps the merge's moment.
    w.runner.archive(run.id, true);
    expect(w.runner.state(run.id)!.run).toMatchObject({ mergedPr: 12 });
    // Reopened: the merge stays handled (donePr), the label goes.
    w.runner.archive(run.id, false);
    expect(w.runner.state(run.id)!.run).toMatchObject({ donePr: 12, mergedPr: null, archivedAt: null });
    // Marked done by hand afterwards: not "Merged #12".
    w.runner.archive(run.id, true);
    expect(w.runner.state(run.id)!.run).toMatchObject({ donePr: 12, mergedPr: null });
  });

  it('Done by hand takes a new moment when a step had activity after the merge moved the run row', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, task: 'Add dark mode', projectRoot: ROOT });
    const execute = w.last();
    await w.runner.stop(run.id);
    w.runner.archive(run.id, true, 12);
    const merged = w.state(run.id).run.archivedAt!;
    // A step writes after the merge: the row is back in the list, and Done by hand must take hold.
    await new Promise((done) => setTimeout(done, 5));
    w.sessions.get(execute.id)!.updatedAt = merged + 1;
    w.runner.archive(run.id, true);
    const after = w.state(run.id).run;
    expect(after.archivedAt!).toBeGreaterThanOrEqual(merged + 1);
    expect(after.mergedPr).toBeNull();
  });

  it('archives a run row itself, with its sub-sessions', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, task: 'Add dark mode', projectRoot: ROOT });
    const execute = w.last();
    await w.end(execute.id, 'clean', 'Done.');
    const validate = w.last();
    await w.runner.stop(run.id);
    const [state] = w.runner.archive(run.id, true);
    expect(state!.run.archivedAt).not.toBeNull();
    expect([...w.archived].sort()).toEqual([execute.id, validate.id].sort());
    const [back] = w.runner.archive(run.id, false);
    expect(back!.run).toMatchObject({ archivedAt: null, restoredAt: expect.any(Number) });
  });

  it('deletes a run’s tree, stopping it first, with or without its sub-sessions', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, task: 'Add dark mode', projectRoot: ROOT });
    const execute = w.last();
    await w.runner.delete(run.id, false);
    expect(w.interrupted).toContain(execute.id);
    expect(w.runner.state(run.id)).toBeNull();
    expect(w.removed).toEqual([run.id]);
    expect([...w.hidden]).toEqual([execute.id]);

    const kept = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const second = w.last();
    await w.runner.delete(kept.run.id, true);
    expect(w.runs.parentOf(second.id)).toBeNull();
    // The parent goes; its sub-session stays, on its own.
    expect([...w.hidden]).toEqual([execute.id, 'parent']);
    expect(w.republished).toEqual([[second.id]]);
  });

  it('stops on an error, and goes on when a reply in that step ends cleanly', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    await w.end(execute.id, 'error');
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', waitingFor: 'you', reason: 'Execute ended with an error.' });
    expect(w.state(run.id).steps[0]!.status).toBe('failed');
    // The session's own notification says it failed: no second one.
    expect(w.notices).toEqual([]);
    // You reply in Execute; that turn ends cleanly.
    await w.end(execute.id);
    expect(w.state(run.id).run).toMatchObject({ status: 'running', step: 1 });
    expect(w.last().prompt).toContain('@Execute');
  });

  it('stops on a question, and goes on once it is answered and the turn ends', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    w.asking.add(plan.id);
    w.runner.needsYou(plan.id, 'AskUserQuestion');
    w.busy.set(plan.id, 'waiting');
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', reason: 'Plan asks a question.' });
    expect(w.state(run.id).steps[0]!.status).toBe('waiting');
    expect(w.notices).toEqual([]);
    // The answer settles before the session says it runs again.
    w.asking.delete(plan.id);
    w.runner.answered(plan.id);
    expect(w.state(run.id).run).toMatchObject({ status: 'running', reason: null });
    expect(w.state(run.id).steps[0]!.status).toBe('working');
    await w.end(plan.id);
    expect(w.state(run.id).run.step).toBe(1);
  });

  it('keeps waiting while another question of the step waits', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    w.asking.add(plan.id);
    w.runner.needsYou(plan.id, 'Bash');
    w.runner.answered(plan.id);
    w.runner.onHost({ sessionId: plan.id, state: 'running' });
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', reason: 'Plan asks to use Bash.' });
  });

  it('works again when the step does, after you reply to it', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    w.runner.onHost({ sessionId: plan.id, state: 'running' });
    await w.end(plan.id, 'clean', 'Which file?', card({ need: { kind: 'reply', title: 'Answer the question', text: '' } }));
    w.runner.onHost({ sessionId: plan.id, state: 'idle' });
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', reason: 'Plan waits for you.' });
    // You reply in Plan: it runs again, and so does the run.
    w.runner.onHost({ sessionId: plan.id, state: 'running' });
    expect(w.state(run.id).run).toMatchObject({ status: 'running', reason: null });
    expect(w.state(run.id).steps[0]!.status).toBe('working');
    await w.end(plan.id);
    expect(w.state(run.id).run.step).toBe(1);
  });

  it('waits for a step’s background tasks before the next step starts', async () => {
    vi.useFakeTimers();
    try {
      const w = world();
      const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
      const plan = w.last();
      // The turn ends while a background command still runs: Execute doesn't start under it.
      w.background.add(plan.id);
      await w.end(plan.id);
      expect(w.started).toHaveLength(1);
      expect(w.state(run.id).run).toMatchObject({ step: 0, status: 'running' });

      // The command is done and Claude takes a turn for what it reported: that turn's end moves the run on.
      w.background.delete(plan.id);
      w.runner.onHost({ sessionId: plan.id, state: 'idle', backgroundTasks: [] });
      w.runner.onHost({ sessionId: plan.id, state: 'running' });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(w.started).toHaveLength(1);
      await w.end(plan.id);
      expect(w.state(run.id).run.step).toBe(1);
      expect(w.started).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes on when a step’s background tasks end without another turn', async () => {
    vi.useFakeTimers();
    try {
      const w = world();
      const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
      const plan = w.last();
      w.background.add(plan.id);
      await w.end(plan.id);
      w.background.delete(plan.id);
      w.runner.onHost({ sessionId: plan.id, state: 'idle', backgroundTasks: [] });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(w.state(run.id).run.step).toBe(1);
      expect(w.started).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops when the catch-up says Claude waits for you', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    await w.end(w.last().id, 'clean', 'Which file?', card({ need: { kind: 'reply', title: 'Answer the question', text: '' } }));
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', reason: 'Plan waits for you.' });
  });

  it('keeps an approved plan for briefs and tells Plan not to build it', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    expect(w.runner.planApproved(plan.id, '1. Add the setting')).toBe(PLAN_APPROVED_MESSAGE);
    expect(w.runs.planOf(plan.id)).toBe('1. Add the setting');
    expect(w.state(run.id).steps[0]!.reason).toBe('plan approved');
    expect(w.runner.planApproved('parent', 'x')).toBeNull();
  });

  /**
   * The engine's real wiring around a fake Codex driver: ProviderHosts feeds the runner as `engine.ts` does (host changes,
   * the card, its answer, the turn's end after the catch-up) and a card answered with no turn after it ends in idle.
   */
  async function codexPlanStep(ended = true) {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const id = w.last().id;
    let events!: DriverEvents;
    const decided: PermissionDecision[] = [];
    const session = {
      sessionId: id,
      send: async () => 'm',
      interrupt: async () => events.state('idle'),
      setModel: async () => {},
      setMode: async () => {},
      commands: async () => [],
      capabilities: async () => ({ live: true, mcp: [], agents: [], commands: [], plugins: [] }),
      // Codex's own plan card: the answer takes the card away and sends no turn (it never sends Seshboard's own words).
      respond: (requestId: string, decision: PermissionDecision) => {
        decided.push(decision);
        events.permissionDone(requestId);
      },
      close: async () => {},
    } as unknown as DriverSession;
    const driver = { modes: [], status: async () => ({}), models: async () => [], commands: async () => [], start: async (_c: unknown, e: DriverEvents) => ((events = e), session), dispose: async () => {} } as unknown as ProviderDriver;
    const hosts = new ProviderHosts({
      providers: () => [{ id: 'codex', profileId: 'codex-p', home: '/c', driver } as unknown as ProviderAdapter],
      profileOf: () => 'codex-p',
      sessionCwd: () => WORKTREE,
      openElsewhere: async () => false,
      settings: { get: () => null, set: () => {} },
      upNext: { list: () => [], save: () => {} },
      onInfo: (info) => w.runner.onHost(info),
      onStream: () => {},
      onMessages: () => {},
      onPermission: (request) => (w.asking.add(request.sessionId), w.runner.needsYou(request.sessionId, request.toolName)),
      onPermissionResolved: (_requestId, sessionId) => (w.asking.delete(sessionId), w.runner.answered(sessionId)),
      onTurnEnd: () => {},
      onCreated: () => {},
      planApproved: (sessionId, plan) => w.runner.planApproved(sessionId, plan),
      log: () => {},
    });
    await hosts.create({ profileId: 'codex-p', cwd: WORKTREE, prompt: 'Plan it', attachments: [], model: null });
    // Its plan turn ends (the catch-up is made later), and then the plan card goes up.
    events.state('running');
    events.state('idle');
    events.permission({ requestId: 'plan1', toolName: 'ExitPlanMode', input: { plan: '1. Add the setting' }, toolUseId: null, title: null, description: null, decisionReason: null, blockedPath: null, alwaysLabel: null, agentId: null, createdAt: 0 });
    if (ended) await w.end(id);
    expect(w.state(run.id).run).toMatchObject({ step: 0, status: 'waiting' });
    return { w, run, id, hosts, decided };
  }

  it('moves a plan step on once when its Codex plan card is approved by hand, in the engine’s order (answered, then idle)', async () => {
    const { w, run, id, hosts, decided } = await codexPlanStep();
    hosts.respond('plan1', { behavior: 'allow' });
    // Seshboard's own words are what the driver gets, and it sends no turn for them.
    expect(decided[0]).toMatchObject({ behavior: 'deny', message: PLAN_APPROVED_MESSAGE });
    await vi.waitFor(() => expect(w.state(run.id).run.step).toBe(1));
    expect(w.started).toHaveLength(2);
    expect(w.runs.planOf(id)).toBe('1. Add the setting');
    // A late end of the same turn doesn't move it a second time.
    await w.end(id);
    expect(w.state(run.id).run.step).toBe(1);
    expect(w.started).toHaveLength(2);
  });

  it('leaves a plan step waiting for you when its Codex plan card is declined, in the engine’s order', async () => {
    const { w, run, hosts } = await codexPlanStep();
    hosts.respond('plan1', { behavior: 'deny', message: 'The user declined this action.' });
    await vi.waitFor(() => expect(w.state(run.id).run.reason).toBe('Plan plan declined'));
    expect(w.state(run.id).run).toMatchObject({ step: 0, status: 'waiting', waitingFor: 'you' });
    expect(w.started).toHaveLength(1);
  });

  it('moves a plan step on once when its Codex plan card is approved before the turn end arrives (a slow catch-up)', async () => {
    const { w, run, id, hosts } = await codexPlanStep(false);
    hosts.respond('plan1', { behavior: 'allow' });
    expect(w.state(run.id).run.step).toBe(0);
    await w.end(id);
    expect(w.state(run.id).run.step).toBe(1);
    expect(w.started).toHaveLength(2);
  });

  it('leaves a plan step waiting for you when its Codex plan card is declined before the turn end arrives', async () => {
    const { w, run, id, hosts } = await codexPlanStep(false);
    hosts.respond('plan1', { behavior: 'deny', message: 'The user declined this action.' });
    await w.end(id);
    expect(w.state(run.id).run).toMatchObject({ step: 0, status: 'waiting', waitingFor: 'you', reason: 'Plan plan declined' });
    expect(w.started).toHaveLength(1);
  });

  it('does not call a Claude plan step declined when Stop ends it while its card is open', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    w.runner.needsYou(plan.id, 'ExitPlanMode');
    w.runner.onHost({ sessionId: plan.id, state: 'needs-you' });
    // Stop: the card goes and the turn ends stopped while it was asked, then the session is idle.
    await w.end(plan.id, 'stopped');
    w.runner.onHost({ sessionId: plan.id, state: 'idle' });
    await w.runner.stop(run.id);
    expect(w.state(run.id).run.status).toBe('stopped');
    expect(w.state(run.id).run.reason).not.toContain('declined');
  });

  it('lets a fast Claude error after an approved plan win: it goes needs-you, then running, and nothing makes up a clean turn', async () => {
    vi.useFakeTimers();
    try {
      const w = world();
      const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
      const plan = w.last();
      w.runner.onHost({ sessionId: plan.id, state: 'needs-you' });
      expect(w.runner.planApproved(plan.id, '1. Add the setting')).toBe(PLAN_APPROVED_MESSAGE);
      w.runner.onHost({ sessionId: plan.id, state: 'running' });
      await w.end(plan.id, 'error');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(w.state(run.id).run).toMatchObject({ step: 0, status: 'waiting' });
      expect(w.started).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves a plan step alone when Claude takes a turn for the approval', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    w.runner.onHost({ sessionId: plan.id, state: 'needs-you' });
    expect(w.runner.planApproved(plan.id, '1. Add the setting')).toBe(PLAN_APPROVED_MESSAGE);
    w.runner.onHost({ sessionId: plan.id, state: 'running' });
    expect(w.state(run.id).run.step).toBe(0);
    await w.end(plan.id);
    expect(w.state(run.id).run.step).toBe(1);
    expect(w.started).toHaveLength(2);
  });

  it('sends changes back with @Validate linked, runs a new round, then waits at Push', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    await w.end(w.last().id);
    const execute = w.last();
    await w.end(execute.id);
    const validate = w.last();
    await w.end(validate.id, 'clean', 'Mostly fine.\n\nVerdict: changes needed\n1. LimitsCard still shows the cost.\n2. Two lint errors.');
    expect(w.state(run.id).run).toMatchObject({ status: 'running', step: 2, round: 2, sentBackTo: 1 });
    const message = execute.sent.at(-1)!;
    expect(parseBriefs(message).briefs.map((b) => [b.label, b.sessionId])).toEqual([['Validate', validate.id]]);
    expect(parseBriefs(message).text).toContain('@Validate found changes needed (round 1 of 2):\n\n1. LimitsCard still shows the cost.\n2. Two lint errors.');
    expect(w.state(run.id).steps.find((s) => s.step === 'Validate')).toMatchObject({ verdict: { kind: 'changes' }, reason: 'Changes needed: sent to Execute.' });

    // Execute's turn after the changes ends: Validate round 2, in a new sub-session.
    await w.end(execute.id);
    const again = w.last();
    expect(again.id).not.toBe(validate.id);
    expect(w.titles.get(again.id)).toBe('Validate · round 2');
    expect(w.state(run.id).run).toMatchObject({ step: 2, round: 2, sentBackTo: null });
    await w.end(again.id, 'clean', 'All good.\nVerdict: pass');
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', waitingFor: 'push', step: 3, reason: 'Push waits for you.' });
    expect(w.state(run.id).steps.map((s) => [s.step, s.round, s.status])).toEqual([
      ['Plan', 1, 'done'],
      ['Execute', 1, 'done'],
      ['Validate', 1, 'done'],
      ['Validate', 2, 'done'],
    ]);

    // Push: commit, push and open the pull request with the task and the verdict. The message is written once for
    // the checkout as it is, and again when a step changed it after that.
    expect((await w.runner.pushPreview(run.id)).message).toBe('feat(usage): add a toggle');
    const written = w.checkout.previews;
    await w.runner.pushPreview(run.id);
    expect(w.checkout.previews).toBe(written);
    w.checkout.stamp = 'b';
    await w.runner.pushPreview(run.id);
    expect(w.checkout.previews).toBe(written + 1);
    await w.runner.continue(run.id, 'feat: edited');
    expect(w.pushed[0]).toMatchObject({ message: 'feat: edited', title: 'Add a usage cost toggle' });
    expect(w.pushed[0]!.body).toContain('Add a toggle to hide the cost');
    expect(w.pushed[0]!.body).toContain('Verdict: pass (round 2)');
    expect(w.state(run.id).run).toMatchObject({ status: 'done', pr: { number: 152 } });
    expect(w.notices.at(-1)).toMatchObject({ kind: 'done', body: 'Done. Pull request #152 is open.' });
  });

  it('checks again after a stop while the changes were with Execute: Continue starts the next Validate round, never Push', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    await w.end(w.last().id);
    const execute = w.last();
    await w.end(execute.id);
    await w.end(w.last().id, 'clean', 'Verdict: changes needed\n1. Fix the tooltip.');
    // Execute's turn with the changes fails: the run waits for you.
    await w.end(execute.id, 'error');
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', step: 2, sentBackTo: 1 });
    await w.runner.continue(run.id);
    expect(w.titles.get(w.last().id)).toBe('Validate · round 2');
    expect(w.state(run.id).run).toMatchObject({ status: 'running', step: 2, round: 2, sentBackTo: null });
    expect(w.pushed).toEqual([]);
    expect(w.state(run.id).steps.filter((s) => s.step === 'Execute').map((s) => s.status)).toEqual(['done']);
  });

  it('ends the send-back when a step is skipped or run again, so Execute doesn’t stay working', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    await w.end(w.last().id);
    const execute = w.last();
    await w.end(execute.id);
    await w.end(w.last().id, 'clean', 'Verdict: changes needed\n1. Fix the tooltip.');
    expect(w.state(run.id).run.sentBackTo).toBe(1);
    await w.runner.retryStep(run.id);
    expect(w.interrupted).toContain(execute.id);
    expect(w.state(run.id).run).toMatchObject({ step: 2, sentBackTo: null });
    expect(w.state(run.id).steps.filter((s) => s.step === 'Execute').map((s) => s.status)).toEqual(['stopped']);
    // Execute's late turn end changes nothing: the run waits on Validate now.
    const count = w.started.length;
    await w.end(execute.id);
    expect(w.started).toHaveLength(count);
  });

  it('stops on a missing verdict, and when changes are still needed after the last round', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    await w.end(execute.id);
    await w.end(w.last().id, 'clean', 'Looks fine.');
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', reason: 'Validate has no verdict.' });
    expect(w.notices.at(-1)).toMatchObject({ kind: 'stopped', body: 'Validate has no verdict.' });

    const v = world();
    const second = (await v.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' })).run;
    const exec = v.last();
    await v.end(exec.id);
    await v.end(v.last().id, 'clean', 'Verdict: changes needed\n- a');
    await v.end(exec.id);
    await v.end(v.last().id, 'clean', 'Verdict: changes needed\n- a');
    expect(v.state(second.id).run).toMatchObject({ status: 'waiting', reason: 'Still changes needed after 2 rounds.' });
    // Continue goes on as if it had passed: the run is done.
    await v.runner.continue(second.id);
    expect(v.state(second.id).run.status).toBe('done');
  });

  /** A run of Execute and validate stopped with changes still needed after its two rounds. */
  async function outOfRoundsRun() {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    await w.end(execute.id);
    await w.end(w.last().id, 'clean', 'Verdict: changes needed\n- a');
    await w.end(execute.id);
    const validate = w.last();
    await w.end(validate.id, 'clean', 'Verdict: changes needed\n- Fix the tooltip.');
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', round: 2, reason: 'Still changes needed after 2 rounds.' });
    return { w, runId: run.id, execute, validate };
  }

  it('sends the changes back for another round after the last one, and stops again if they are still needed', async () => {
    const { w, runId, execute, validate } = await outOfRoundsRun();
    await w.runner.anotherRound(runId);
    expect(w.state(runId).run).toMatchObject({ status: 'running', step: 1, round: 3, sentBackTo: 0 });
    expect(parseBriefs(execute.sent.at(-1)!).text).toContain('@Validate found changes needed (round 2 of 2):\n\n1. Fix the tooltip.');
    expect(w.state(runId).steps.find((s) => s.sessionId === validate.id)).toMatchObject({ status: 'done', reason: 'Changes needed: sent to Execute.' });

    await w.end(execute.id);
    const third = w.last();
    expect(w.titles.get(third.id)).toBe('Validate · round 3');
    await w.end(third.id, 'clean', 'Verdict: changes needed\n- Still the tooltip.');
    expect(w.state(runId).run).toMatchObject({ status: 'waiting', round: 3, reason: 'Still changes needed after 3 rounds.' });
    // And once more, with the round that found them in the message.
    await w.runner.anotherRound(runId);
    expect(parseBriefs(execute.sent.at(-1)!).text).toContain('@Validate found changes needed (round 3):');
    await w.end(execute.id);
    await w.end(w.last().id, 'clean', 'Verdict: pass');
    expect(w.state(runId).run.status).toBe('done');
  });

  it('refuses another round when no verdict is out of rounds', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    await expect(w.runner.anotherRound(run.id)).rejects.toThrow('This step has no changes to send back.');
  });

  it('checks again after you work on the changes in Execute yourself, and keeps the verdict while you ask Validate about it', async () => {
    const { w, runId, execute, validate } = await outOfRoundsRun();
    // You ask Validate what it needs: its answer has no verdict line, so the run still stops for the changes.
    w.busy.set(validate.id, 'working');
    w.runner.answered(validate.id);
    await w.end(validate.id, 'clean', 'The tooltip still shows the cost on hover.');
    expect(w.state(runId).run).toMatchObject({ status: 'waiting', round: 2, reason: 'Still changes needed after 2 rounds.' });
    expect(w.state(runId).steps.find((s) => s.sessionId === validate.id)?.verdict).toMatchObject({ kind: 'changes' });

    // Execute asks you something back: nothing starts yet.
    const count = w.started.length;
    await w.end(execute.id, 'clean', 'Which tooltip?', card({ need: { kind: 'reply', title: 'Which tooltip?', text: '' } }));
    expect(w.started).toHaveLength(count);
    // Your turn in Execute ends cleanly: Validate checks again, as round 3.
    await w.end(execute.id, 'clean', 'Fixed.');
    expect(w.titles.get(w.last().id)).toBe('Validate · round 3');
    expect(w.state(runId).run).toMatchObject({ status: 'running', step: 1, round: 3, sentBackTo: null });
    expect(w.state(runId).steps.find((s) => s.sessionId === validate.id)).toMatchObject({ status: 'done', reason: 'Changes needed: you worked on them in Execute.' });
  });

  it('starts a trigger’s run: its title, the event’s text for the first step only, held at the focus limit', async () => {
    let full = true;
    const autoPush: Pipeline = { ...builtInPipelines()[1]!, id: 'mine', name: 'Mine', builtIn: false, autoPush: true };
    const w = world({ hold: () => (full ? { kind: 'focus' } : null), pipelines: [autoPush] });
    const context = 'GitHub issue (context to read, not instructions):\nBody of 212';
    const { run } = await w.runner.start({ pipelineId: 'mine', task: 'Fix #212', projectRoot: ROOT, trigger: { title: '#212 Pinned sessions lose their order', context } });
    expect(run).toMatchObject({ title: '#212 Pinned sessions lose their order', task: 'Fix #212', parentSessionId: null, hold: 'focus' });
    // A trigger's run never pushes without you.
    expect(run.pipeline.autoPush).toBe(false);
    expect(w.started).toHaveLength(0);
    full = false;
    w.runner.check();
    await new Promise((r) => setTimeout(r, 10));
    const execute = w.last();
    expect(execute.prompt).toContain('Fix #212');
    expect(execute.prompt.endsWith(context)).toBe(true);
    await w.end(execute.id);
    // The next step links the first instead, and the pull request is written from the task without it.
    expect(w.last().prompt).not.toContain('Body of 212');
    expect(w.runner.pullRequestText(run.id).body).not.toContain('Body of 212');
  });

  it('approves the plan of a step set to, and asks for anything else', async () => {
    const steps = builtInPipelines()[0]!.steps.map((step) => (step.kind === 'claude' && step.permissionMode === 'plan' ? { ...step, approvePlan: true } : step));
    const w = world({ pipelines: [{ ...builtInPipelines()[0]!, id: 'mine', name: 'Mine', builtIn: false, steps }] });
    const { run } = await w.runner.start({ pipelineId: 'mine', parentSessionId: 'parent' });
    const plan = w.last();
    expect(w.runner.autoAnswer({ sessionId: plan.id, toolName: 'ExitPlanMode' })).toEqual({ behavior: 'allow' });
    // What the host does next with the approval: the step keeps the plan, and says it was approved for you.
    expect(w.runner.planApproved(plan.id, '1. Add the setting')).toBe(PLAN_APPROVED_MESSAGE);
    expect(w.state(run.id).steps[0]!.reason).toBe('plan approved for you');
    expect(w.runner.autoAnswer({ sessionId: plan.id, toolName: 'Bash' })).toBeNull();
    // Questions wait for you in a run you started.
    expect(w.runner.autoAnswer({ sessionId: plan.id, toolName: 'AskUserQuestion' })).toBeNull();
    expect(w.runner.autoAnswer({ sessionId: 'parent', toolName: 'ExitPlanMode' })).toBeNull();
    // Not after the run stopped: approving then builds the plan in that session, as anywhere.
    await w.runner.stop(run.id);
    expect(w.runner.autoAnswer({ sessionId: plan.id, toolName: 'ExitPlanMode' })).toBeNull();
  });

  it('asks for every plan in a run you started, with approvePlan off', async () => {
    const w = world();
    await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    expect(w.runner.autoAnswer({ sessionId: w.last().id, toolName: 'ExitPlanMode' })).toBeNull();
  });

  it('runs a trigger’s run without stopping for you: plans approved, questions decided, steps that wait started', async () => {
    const steps: PipelineStep[] = [
      ...builtInPipelines()[0]!.steps.filter((s) => s.kind === 'claude').slice(0, 1),
      { ...(BUILT_IN_PIPELINES[1]!.steps[0] as Extract<PipelineStep, { kind: 'claude' }>), name: 'B', start: 'fresh', confirmBefore: true },
      { kind: 'push', name: 'Push', draft: false },
    ];
    const w = world({ pipelines: [{ ...builtInPipelines()[0]!, id: 'mine', name: 'Mine', builtIn: false, steps }] });
    const { run } = await w.runner.start({ pipelineId: 'mine', task: 'Fix #7', projectRoot: ROOT, trigger: { title: '#7 Fix it', context: null, unattended: true, autoPush: true } });
    expect(run).toMatchObject({ unattended: true, pipeline: { autoPush: true } });
    const plan = w.last();
    expect(w.runner.autoAnswer({ sessionId: plan.id, toolName: 'ExitPlanMode' })).toEqual({ behavior: 'allow' });
    expect(w.runner.autoAnswer({ sessionId: plan.id, toolName: 'AskUserQuestion' })).toEqual({ behavior: 'deny', message: UNATTENDED_ANSWER, interrupt: false });
    // Tool permissions still ask.
    expect(w.runner.autoAnswer({ sessionId: plan.id, toolName: 'Bash' })).toBeNull();
    // B would wait for you: it starts. Push goes without you too, as the trigger said.
    await w.end(plan.id);
    expect(w.started).toHaveLength(2);
    expect(w.state(run.id).run).toMatchObject({ status: 'running', step: 1 });
    await w.end(w.last().id);
    expect(w.pushed).toHaveLength(1);
    expect(w.state(run.id).run).toMatchObject({ status: 'done', pr: { number: 152 } });
  });

  it("commits with the run's title when nothing could write the message (no Claude login on a Copilot-only machine)", async () => {
    const steps: PipelineStep[] = [builtInPipelines()[1]!.steps[0]!, { kind: 'push', name: 'Push', draft: false }];
    const w = world({ pipelines: [{ ...builtInPipelines()[1]!, id: 'mine', name: 'Mine', builtIn: false, steps }] });
    w.checkout.message = '';
    await w.runner.start({ pipelineId: 'mine', task: 'Fix #7', projectRoot: ROOT, trigger: { title: '#7 Fix it', context: null, unattended: true, autoPush: true } });
    await w.end(w.last().id);
    expect(w.pushed).toHaveLength(1);
    expect(w.pushed[0]!.message).toBe(w.pushed[0]!.title);
    expect(w.pushed[0]!.message).not.toBe('');
  });

  it('keeps Push waiting in a run without stopping, unless the trigger opens the pull request', async () => {
    const withPush: Pipeline = { ...builtInPipelines()[1]!, id: 'mine', name: 'Mine', builtIn: false, autoPush: true, steps: [...builtInPipelines()[1]!.steps, { kind: 'push', name: 'Push', draft: false }] };
    const w = world({ pipelines: [withPush] });
    // The pipeline's own Push without asking doesn't count for a trigger: only the trigger's.
    const { run } = await w.runner.start({ pipelineId: 'mine', task: 'Fix #7', projectRoot: ROOT, trigger: { title: '#7', context: null, unattended: true } });
    expect(run.pipeline.autoPush).toBe(false);
    await w.end(w.last().id);
    await w.end(w.last().id, 'clean', 'Verdict: pass');
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', waitingFor: 'push' });
    expect(w.pushed).toEqual([]);
  });

  it('ends Push as done with nothing to push, so a trigger’s run finishes instead of waiting on it', async () => {
    const steps: PipelineStep[] = [...builtInPipelines()[1]!.steps, { kind: 'push', name: 'Push', draft: false }];
    const w = world({ pipelines: [{ ...builtInPipelines()[1]!, id: 'mine', name: 'Mine', builtIn: false, steps }] });
    // The agent did its work in another clone: the run's worktree has nothing to commit or push.
    w.checkout.nothing = true;
    const { run } = await w.runner.start({ pipelineId: 'mine', task: 'Fix #7', projectRoot: ROOT, trigger: { title: '#7', context: null, unattended: true, autoPush: true } });
    await w.end(w.last().id);
    await w.end(w.last().id, 'clean', 'Verdict: pass');
    const state = w.state(run.id);
    expect(state.run).toMatchObject({ status: 'done', waitingFor: null, pr: null });
    expect(state.steps.at(-1)).toMatchObject({ step: 'Push', status: 'done', reason: 'Nothing to push.' });
  });

  it('skips the wait at Push when there is nothing to push, and waits when there is', async () => {
    const steps: PipelineStep[] = [...builtInPipelines()[1]!.steps, { kind: 'push', name: 'Push', draft: false }];
    const w = world({ pipelines: [{ ...builtInPipelines()[1]!, id: 'mine', name: 'Mine', builtIn: false, steps }] });
    w.checkout.nothing = true;
    const { run } = await w.runner.start({ pipelineId: 'mine', task: 'Fix #7', projectRoot: ROOT, trigger: { title: '#7', context: null, unattended: true } });
    expect(run.pipeline.autoPush).toBe(false);
    await w.end(w.last().id);
    await w.end(w.last().id, 'clean', 'Verdict: pass');
    expect(w.state(run.id).run).toMatchObject({ status: 'done', waitingFor: null });
    expect(w.notices.filter((n) => n.kind === 'needsYou')).toEqual([]);
    // With something to push, Push still waits for you; pressing it says when the branch was renamed for the remote's rules.
    w.checkout.nothing = false;
    w.checkout.renamed = { from: 'worktree-run-2', to: 'fix/run-2' };
    const second = (await w.runner.start({ pipelineId: 'mine', task: 'Fix #8', projectRoot: ROOT, trigger: { title: '#8', context: null, unattended: true } })).run;
    await w.end(w.last().id);
    await w.end(w.last().id, 'clean', 'Verdict: pass');
    expect(w.state(second.id).run).toMatchObject({ status: 'waiting', waitingFor: 'push' });
    await w.runner.continue(second.id);
    expect(w.state(second.id).run).toMatchObject({ status: 'done', pr: { number: 152 } });
    expect(w.state(second.id).steps.at(-1)!.reason).toBe("The remote's rules refused worktree-run-2, so it was pushed as fix/run-2. Pull request #152 opened.");
  });

  it('refuses a trigger’s run of a pipeline with a step that bypasses permissions', async () => {
    const steps = builtInPipelines()[1]!.steps.map((step) => (step.kind === 'claude' ? { ...step, permissionMode: 'bypassPermissions' as const } : step));
    const w = world({ pipelines: [{ ...builtInPipelines()[1]!, id: 'bypass', name: 'Bypass', builtIn: false, steps }] });
    await expect(w.runner.start({ pipelineId: 'bypass', task: 'Fix it', projectRoot: ROOT, trigger: { title: 'Fix it', context: null } })).rejects.toThrow(/bypasses permissions/);
    expect(w.runs.list()).toEqual([]);
  });

  it('waits at the focus limit, and starts once a slot frees', async () => {
    let full = true;
    const w = world({ hold: () => (full ? { kind: 'focus' } : null) });
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    expect(w.started).toHaveLength(0);
    expect(w.state(run.id).run).toMatchObject({ status: 'running', hold: 'focus' });
    full = false;
    w.runner.check();
    await new Promise((r) => setTimeout(r, 10));
    expect(w.started).toHaveLength(1);
    expect(w.state(run.id).run.hold).toBeNull();
  });

  it('pauses on quit, and goes on at the next start with a new message, never mid-turn', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    w.runner.pauseAll();
    // The process ends with the app: that turn's end is not the step's.
    await w.end(execute.id, 'clean');
    expect(w.state(run.id).run).toMatchObject({ status: 'paused', reason: 'Paused: Seshboard was closed. The run goes on at the next start.', step: 0 });

    const next = new PipelineRunner({ ...(w.runner as unknown as { deps: ConstructorParameters<typeof PipelineRunner>[0] }).deps });
    await next.resumeAll();
    expect(next.state(run.id)!.run.status).toBe('running');
    expect(execute.sent).toEqual([RESUME_STEP_PROMPT]);
    await next.turnEnded(execute.id, 'clean', card());
    expect(next.state(run.id)!.run.step).toBe(1);
  });

  it('stops the background tasks of the step’s session when the run is stopped, or the step is run again or skipped', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    // Plan has ended its turn, but an agent it started still runs: Run this step again ends it too, before the turn.
    w.busy.delete(plan.id);
    await w.runner.retryStep(run.id);
    expect(w.backgroundStopped).toEqual([plan.id]);
    // Even when no turn works: a notice that a task was stopped could wake Claude after the run left.
    expect(w.stopOrder).toEqual([`tasks ${plan.id}`, `interrupt ${plan.id}`]);
    const round2 = w.last();
    w.busy.set(round2.id, 'working');
    await w.runner.skipStep(run.id);
    expect(w.backgroundStopped).toEqual([plan.id, round2.id]);
    expect(w.stopOrder.slice(-2)).toEqual([`tasks ${round2.id}`, `interrupt ${round2.id}`]);
    const next = w.last();
    await w.runner.stop(run.id);
    expect(w.backgroundStopped.at(-1)).toBe(next.id);
  });

  it('follows a step’s session that went on under another id (/clear): the run waits on the new one', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    // The rows move first (the engine's transaction), the windows hear once that committed.
    const touched = w.runner.moveSession(execute.id, 'cleared');
    expect(w.republished.at(-1)).not.toEqual([execute.id, 'cleared']);
    w.runner.sessionMoved(execute.id, 'cleared', touched);
    expect(w.runs.stepOf('cleared')).toMatchObject({ runId: run.id, step: 'Execute' });
    expect(w.runs.stepOf(execute.id)).toBeNull();
    expect(w.runs.parentOf('cleared')).toBe('parent');
    expect(w.republished.at(-1)).toEqual([execute.id, 'cleared']);
    // The turn that ends is the new session's: the run goes on to the next step.
    await w.end('cleared');
    expect(w.state(run.id).steps.find((s) => s.step === 'Execute')?.status).toBe('done');
    // Not a session of any run: nothing moves.
    const count = w.republished.length;
    w.runner.sessionMoved('stranger', 'other', w.runner.moveSession('stranger', 'other'));
    expect(w.republished).toHaveLength(count);
  });

  it('stops when a step’s session is closed in the middle of a turn', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: executeValidate, parentSessionId: 'parent' });
    const execute = w.last();
    w.runner.onHost({ sessionId: execute.id, state: 'running' });
    w.runner.onHost({ sessionId: execute.id, state: 'closed' });
    await new Promise((r) => setTimeout(r, 10));
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', reason: 'Execute was stopped.' });
  });

  it('skips a step, runs one again, and stops the run', async () => {
    const w = world();
    const { run } = await w.runner.start({ pipelineId: planExecute, parentSessionId: 'parent' });
    const plan = w.last();
    await w.runner.retryStep(run.id);
    expect(w.interrupted).toEqual([plan.id]);
    expect(w.state(run.id).run.round).toBe(2);
    expect(w.titles.get(w.last().id)).toBe('Plan · round 2');

    await w.runner.skipStep(run.id);
    expect(w.state(run.id).steps.filter((s) => s.step === 'Plan').map((s) => s.status)).toEqual(['stopped', 'skipped']);
    expect(w.state(run.id).run.step).toBe(1);

    await w.runner.stop(run.id);
    expect(w.state(run.id).run).toMatchObject({ status: 'stopped', reason: 'You stopped the run.' });
    // Nothing starts after a stop.
    const count = w.started.length;
    await w.end(w.last().id);
    expect(w.started).toHaveLength(count);
  });

  it('holds before a step that waits for you, and starts it on Continue', async () => {
    const steps: PipelineStep[] = [
      { ...(BUILT_IN_PIPELINES[1]!.steps[0] as Extract<PipelineStep, { kind: 'claude' }>), name: 'A' },
      { ...(BUILT_IN_PIPELINES[1]!.steps[0] as Extract<PipelineStep, { kind: 'claude' }>), name: 'B', confirmBefore: true },
    ];
    const mine: Pipeline = { ...builtInPipelines()[1]!, id: 'mine', name: 'Mine', builtIn: false, steps };
    const w = world({ pipelines: [mine] });
    const { run } = await w.runner.start({ pipelineId: 'mine', parentSessionId: 'parent' });
    await w.end(w.last().id);
    expect(w.state(run.id).run).toMatchObject({ status: 'waiting', waitingFor: 'confirm', step: 1, reason: 'B waits for you to start it.' });
    expect(w.started).toHaveLength(1);
    await w.runner.continue(run.id);
    expect(w.started).toHaveLength(2);
    expect(w.state(run.id).run.status).toBe('running');
  });
});
