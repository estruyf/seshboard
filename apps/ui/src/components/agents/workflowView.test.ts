import { describe, expect, it } from 'vitest';
import type { WorkflowAgent, WorkflowRun } from '@seshboard/protocol/client';
import { currentPhase, orderedAgents, parseWorkflowKey, phaseChip, splitWorkflows, workflowAgentKey, workflowAgentState, workflowKey, workflowPhases, workflowProgress, workflowTaskLine } from './workflowView.ts';

const agent = (index: number, phaseIndex: number | null, change: Partial<WorkflowAgent> = {}): WorkflowAgent => ({
  index,
  label: `agent-${index}`,
  phaseIndex,
  agentId: `a${index}`,
  model: 'claude-opus-5-5',
  state: 'progress',
  queuedAt: 0,
  startedAt: 100,
  attempt: 1,
  lastToolName: null,
  lastToolSummary: null,
  tokens: null,
  toolCalls: null,
  durationMs: null,
  promptPreview: null,
  resultPreview: null,
  error: null,
  ...change,
});

const run = (agents: WorkflowAgent[], change: Partial<WorkflowRun> = {}): WorkflowRun => ({
  taskId: 'w1',
  toolUseId: 'toolu_1',
  name: 'review',
  description: 'Review a PR',
  status: 'running',
  startedAt: 0,
  endedAt: null,
  phases: [
    { index: 1, title: 'Review' },
    { index: 2, title: 'Verify' },
    { index: 3, title: 'Fix' },
  ],
  agents,
  omitted: 0,
  error: null,
  ...change,
});

const done = (index: number, phaseIndex: number) => agent(index, phaseIndex, { state: 'done', startedAt: 100 * index, durationMs: 50 });

describe('workflowAgentState', () => {
  it('reads waiting, running, done and failed from the row', () => {
    const r = run([]);
    expect(workflowAgentState(agent(1, 1, { state: 'start', agentId: null, startedAt: null }), r)).toBe('waiting');
    expect(workflowAgentState(agent(1, 1, { state: 'start' }), r)).toBe('running');
    expect(workflowAgentState(agent(1, 1), r)).toBe('running');
    expect(workflowAgentState(agent(1, 1, { state: 'done' }), r)).toBe('done');
    expect(workflowAgentState(agent(1, 1, { error: 'API error' }), r)).toBe('failed');
  });

  it('calls an unfinished agent of an ended run stopped', () => {
    expect(workflowAgentState(agent(1, 1), run([], { status: 'stopped' }))).toBe('stopped');
    expect(workflowAgentState(agent(1, 1, { state: 'done' }), run([], { status: 'stopped' }))).toBe('done');
  });
});

describe('workflowPhases', () => {
  it('groups agents by phase, with each phase state and counts', () => {
    const phases = workflowPhases(run([done(1, 1), done(2, 1), agent(3, 2), done(4, 2)]));
    expect(phases.map((p) => [p.title, p.state, p.agents.length])).toEqual([
      ['Review', 'done', 2],
      ['Verify', 'running', 2],
      ['Fix', 'empty', 0],
    ]);
    expect(phases[1]!.counts).toMatchObject({ running: 1, done: 1 });
    expect(phases[0]!.durationMs).toBe(150);
    expect(phases[1]!.durationMs).toBeNull();
  });

  it('puts agents without a known phase first, under Agents', () => {
    const phases = workflowPhases(run([agent(1, null), agent(2, 9)], { phases: [] }));
    expect(phases).toHaveLength(1);
    expect(phases[0]).toMatchObject({ index: 0, title: 'Agents' });
    expect(phases[0]!.agents).toHaveLength(2);
  });

  it('marks a phase failed once nothing in it runs and one failed', () => {
    expect(workflowPhases(run([done(1, 1), agent(2, 1, { error: 'x' })]))[0]!.state).toBe('failed');
  });
});

describe('currentPhase and the lines', () => {
  it('is the first running phase', () => {
    const r = run([done(1, 1), agent(2, 2)]);
    expect(currentPhase(workflowPhases(r))).toMatchObject({ position: 2, phase: { title: 'Verify' } });
    expect(phaseChip(r)).toBe('Verify 2/3');
    expect(workflowTaskLine(r)).toBe('Verify · 1 of 2 agents');
  });

  it('is the last phase with agents when nothing runs', () => {
    const r = run([done(1, 1), done(2, 2)], { status: 'completed' });
    expect(currentPhase(workflowPhases(r))?.phase.title).toBe('Verify');
  });

  it('says nothing before the first agent', () => {
    expect(phaseChip(run([]))).toBeNull();
    expect(workflowTaskLine(run([]))).toBeNull();
  });

  it('counts left-out agents in the total', () => {
    expect(workflowProgress(run([done(1, 1), agent(2, 1)], { omitted: 5 }))).toEqual({ done: 1, total: 7, running: 1, failed: 0 });
  });
});

describe('keys', () => {
  it('reads back what it writes', () => {
    expect(parseWorkflowKey(workflowKey('w1'))).toEqual({ taskId: 'w1', index: null });
    expect(parseWorkflowKey(workflowAgentKey('w1', 3))).toEqual({ taskId: 'w1', index: 3 });
    expect(parseWorkflowKey('toolu_123')).toBeNull();
    expect(parseWorkflowKey(null)).toBeNull();
  });
});

describe('ordering', () => {
  it('lists running runs first, newest first', () => {
    const runs = [run([], { taskId: 'a', status: 'completed' }), run([], { taskId: 'b' }), run([], { taskId: 'c', status: 'completed' })];
    const { active, finished } = splitWorkflows(runs);
    expect(active.map((r) => r.taskId)).toEqual(['b']);
    expect(finished.map((r) => r.taskId)).toEqual(['c', 'a']);
  });

  it('lists running agents first, then waiting, then done', () => {
    const r = run([]);
    const agents = [done(1, 1), agent(2, 1, { agentId: null, startedAt: null, state: 'start' }), agent(3, 1)];
    expect(orderedAgents(agents, r).map((a) => a.index)).toEqual([3, 2, 1]);
  });
});
