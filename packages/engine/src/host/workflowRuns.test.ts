import { describe, expect, it } from 'vitest';
import type { WorkflowRun } from '@seshboard/protocol';
import { applyTaskMessage, endWorkflows, MAX_FINISHED_WORKFLOWS, parseWorkflowProgress } from './workflowRuns.ts';

// Shaped like what Claude Code 2.1.330 sent for a two-phase workflow of Haiku agents.
const started = { type: 'system', subtype: 'task_started', task_id: 'w1', tool_use_id: 'toolu_1', description: 'Probe: two phases', task_type: 'local_workflow', workflow_name: 'probe' };
const phases = [
  { type: 'workflow_phase', index: 1, title: 'Write' },
  { type: 'workflow_phase', index: 2, title: 'Check' },
];
const tides = { type: 'workflow_agent', index: 1, label: 'write:tides', phaseIndex: 1, phaseTitle: 'Write', agentId: 'a325', model: 'claude-haiku-5-5', state: 'start', startedAt: 1000, queuedAt: 990, attempt: 1, promptPreview: 'Write about tides.', promptFramed: true };
const bees = { type: 'workflow_agent', index: 2, label: 'write:bees', phaseIndex: 1, phaseTitle: 'Write', model: 'haiku', state: 'start', queuedAt: 990 };
const progress = (rows: unknown[]) => ({ type: 'system', subtype: 'task_progress', task_id: 'w1', description: 'Write: write:tides', last_tool_name: 'write:tides', workflow_progress: rows });

function begin(): WorkflowRun[] {
  return applyTaskMessage([], started, 500)!;
}

describe('applyTaskMessage', () => {
  it('starts a run for a workflow task', () => {
    const runs = begin();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ taskId: 'w1', toolUseId: 'toolu_1', name: 'probe', description: 'Probe: two phases', status: 'running', startedAt: 500, agents: [], phases: [] });
  });

  it('leaves other tasks alone: a shell command an agent ran, or an agent', () => {
    expect(applyTaskMessage([], { subtype: 'task_started', task_id: 'b1', task_type: 'local_bash', description: 'Sleep' }, 1)).toBeNull();
    expect(applyTaskMessage(begin(), { subtype: 'task_notification', task_id: 'b1', status: 'completed' }, 1)).toBeNull();
  });

  it('takes the phases and agents from progress rows', () => {
    const runs = applyTaskMessage(begin(), progress([...phases, tides, bees]), 600)!;
    expect(runs[0]!.phases).toEqual([
      { index: 1, title: 'Write' },
      { index: 2, title: 'Check' },
    ]);
    expect(runs[0]!.agents.map((a) => [a.label, a.agentId, a.model, a.state])).toEqual([
      ['write:tides', 'a325', 'claude-haiku-5-5', 'start'],
      ['write:bees', null, 'haiku', 'start'],
    ]);
    expect(runs[0]!.agents[0]).toMatchObject({ phaseIndex: 1, startedAt: 1000, queuedAt: 990, attempt: 1, promptPreview: 'Write about tides.' });
  });

  it('ignores progress without rows, which comes with every tool call', () => {
    const runs = applyTaskMessage(begin(), progress([...phases, tides]), 600)!;
    expect(applyTaskMessage(runs, { subtype: 'task_progress', task_id: 'w1', description: 'Write: write:tides', usage: { tool_uses: 3 } }, 700)).toBeNull();
  });

  it('keeps the phases when a batch of rows leaves them out', () => {
    let runs = applyTaskMessage(begin(), progress([...phases, tides]), 600)!;
    runs = applyTaskMessage(runs, progress([{ ...tides, state: 'done', durationMs: 2857, tokens: 25625, toolCalls: 0 }]), 700)!;
    expect(runs[0]!.phases).toHaveLength(2);
    expect(runs[0]!.agents[0]).toMatchObject({ state: 'done', durationMs: 2857, tokens: 25625, toolCalls: 0 });
  });

  it('skips rows it does not know and rows without a label', () => {
    expect(parseWorkflowProgress([{ type: 'workflow_log', text: 'hi' }, { type: 'workflow_agent', index: 3 }, null, 'x', tides])!.agents).toHaveLength(1);
    expect(parseWorkflowProgress(undefined)).toBeNull();
  });

  it('ends the run with the notification, with its last rows', () => {
    let runs = applyTaskMessage(begin(), progress([...phases, tides]), 600)!;
    runs = applyTaskMessage(runs, { subtype: 'task_updated', task_id: 'w1', patch: { status: 'completed', end_time: 900 } }, 950)!;
    expect(runs[0]).toMatchObject({ status: 'completed', endedAt: 900 });
    runs = applyTaskMessage(runs, { subtype: 'task_notification', task_id: 'w1', status: 'completed', workflow_progress: [...phases, { ...tides, state: 'done' }], workflow_progress_omitted: 0 }, 960)!;
    expect(runs[0]).toMatchObject({ status: 'completed', endedAt: 900, omitted: 0 });
    expect(runs[0]!.agents[0]!.state).toBe('done');
  });

  it('calls a killed run stopped, and keeps the error of a failed one', () => {
    expect(applyTaskMessage(begin(), { subtype: 'task_updated', task_id: 'w1', patch: { status: 'killed' } }, 900)![0]).toMatchObject({ status: 'stopped', endedAt: 900 });
    expect(applyTaskMessage(begin(), { subtype: 'task_updated', task_id: 'w1', patch: { status: 'failed', error: 'Script threw' } }, 900)![0]).toMatchObject({ status: 'failed', error: 'Script threw' });
    expect(applyTaskMessage(begin(), { subtype: 'task_notification', task_id: 'w1', status: 'stopped' }, 900)![0]).toMatchObject({ status: 'stopped' });
  });

  it('keeps the running runs and only the newest finished ones', () => {
    let runs: WorkflowRun[] = [];
    for (let i = 0; i < MAX_FINISHED_WORKFLOWS + 3; i++) {
      runs = applyTaskMessage(runs, { ...started, task_id: `w${i}` }, i)!;
      if (i > 0) runs = applyTaskMessage(runs, { subtype: 'task_notification', task_id: `w${i}`, status: 'completed' }, i)!;
    }
    expect(runs.filter((r) => r.status === 'completed')).toHaveLength(MAX_FINISHED_WORKFLOWS);
    expect(runs[0]!.taskId).toBe('w0');
    expect(runs[runs.length - 1]!.taskId).toBe(`w${MAX_FINISHED_WORKFLOWS + 2}`);
  });
});

describe('endWorkflows', () => {
  it('stops the runs still going when the session ends', () => {
    const runs = endWorkflows(begin(), 800);
    expect(runs[0]).toMatchObject({ status: 'stopped', endedAt: 800 });
  });
});
