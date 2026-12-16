import type { BackgroundTask, WorkflowAgent, WorkflowRun } from '@seshboard/protocol/client';

/** What an agent of a workflow is doing, in the panel's words. */
export type WorkflowAgentState = 'waiting' | 'running' | 'done' | 'failed' | 'stopped';

/**
 * An agent's state from Claude Code's row. `start` is used both for an agent that waits for a slot (no subagent id
 * yet) and one that just started; a run that ended leaves its unfinished agents stopped.
 */
export function workflowAgentState(agent: WorkflowAgent, run: Pick<WorkflowRun, 'status'>): WorkflowAgentState {
  if (agent.error || agent.state === 'failed' || agent.state === 'error') return 'failed';
  if (agent.state === 'done' || agent.state === 'completed') return 'done';
  if (run.status !== 'running') return 'stopped';
  if (agent.agentId === null && agent.startedAt === null) return 'waiting';
  return 'running';
}

export interface WorkflowPhaseView {
  index: number;
  title: string;
  agents: WorkflowAgent[];
  counts: Record<WorkflowAgentState, number>;
  /** `empty`: the script started no agent in it (yet, or at all). */
  state: 'empty' | 'running' | 'done' | 'failed' | 'stopped';
  /** From its first agent's start to its last one's end, once all of them are done. */
  durationMs: number | null;
}

const zeroCounts = (): Record<WorkflowAgentState, number> => ({ waiting: 0, running: 0, done: 0, failed: 0, stopped: 0 });

function phaseState(counts: Record<WorkflowAgentState, number>, size: number): WorkflowPhaseView['state'] {
  if (size === 0) return 'empty';
  if (counts.running + counts.waiting > 0) return 'running';
  if (counts.failed > 0) return 'failed';
  if (counts.stopped > 0) return 'stopped';
  return 'done';
}

function phaseDuration(agents: readonly WorkflowAgent[]): number | null {
  if (agents.length === 0 || agents.some((a) => a.state !== 'done' || a.startedAt === null || a.durationMs === null)) return null;
  const start = Math.min(...agents.map((a) => a.startedAt!));
  const end = Math.max(...agents.map((a) => a.startedAt! + a.durationMs!));
  return end - start;
}

/**
 * The run's phases in order, each with its agents. An agent whose phase isn't in the script's list (or a script
 * without phases) goes in a phase of its own, "Agents", first.
 */
export function workflowPhases(run: WorkflowRun): WorkflowPhaseView[] {
  const known = new Set(run.phases.map((p) => p.index));
  const loose = run.agents.filter((a) => a.phaseIndex === null || !known.has(a.phaseIndex));
  const groups = [...(loose.length ? [{ index: 0, title: 'Agents', agents: loose }] : []), ...run.phases.map((p) => ({ ...p, agents: run.agents.filter((a) => a.phaseIndex === p.index) }))];
  return groups.map((group) => {
    const counts = zeroCounts();
    for (const agent of group.agents) counts[workflowAgentState(agent, run)] += 1;
    return { ...group, counts, state: phaseState(counts, group.agents.length), durationMs: phaseDuration(group.agents) };
  });
}

/** The phase the run is in: the first one still running, else the last that has agents. Null: no agents yet. */
export function currentPhase(phases: readonly WorkflowPhaseView[]): { phase: WorkflowPhaseView; position: number } | null {
  const scripted = phases.filter((p) => p.index !== 0);
  const list = scripted.length ? scripted : phases;
  let at = list.findIndex((p) => p.state === 'running');
  if (at === -1) at = list.map((p) => p.state !== 'empty').lastIndexOf(true);
  return at === -1 ? null : { phase: list[at]!, position: at + 1 };
}

/** How many agents are done, of how many the script started so far (Claude Code's left-out ones counted in). */
export function workflowProgress(run: WorkflowRun): { done: number; total: number; running: number; failed: number } {
  let done = 0;
  let running = 0;
  let failed = 0;
  for (const agent of run.agents) {
    const state = workflowAgentState(agent, run);
    if (state === 'done') done += 1;
    else if (state === 'running') running += 1;
    else if (state === 'failed') failed += 1;
  }
  return { done, total: run.agents.length + run.omitted, running, failed };
}

/** The tokens the run's agents used so far. */
export const workflowTokens = (run: WorkflowRun): number => run.agents.reduce((sum, a) => sum + (a.tokens ?? 0), 0);

/** The run's name: the script's, else its description, else a plain word. */
export const workflowTitle = (run: WorkflowRun): string => run.name ?? (run.description || 'Workflow');

/** "Verify 2/4" on the run's row; null before the first agent, or for a script without phases. */
export function phaseChip(run: WorkflowRun): string | null {
  const scripted = run.phases.length;
  const current = currentPhase(workflowPhases(run));
  if (!current || scripted === 0 || current.phase.index === 0) return null;
  return `${current.phase.title} ${current.position}/${scripted}`;
}

/** "Verify · 9 of 11 agents" for the background task row; null before the first agent. */
export function workflowTaskLine(run: WorkflowRun): string | null {
  const { done, total } = workflowProgress(run);
  if (total === 0) return null;
  const current = currentPhase(workflowPhases(run));
  const agents = `${done} of ${total} agents`;
  return current && current.phase.index !== 0 ? `${current.phase.title} · ${agents}` : agents;
}

/** The run a background task row stands for. */
export const workflowForTask = (task: BackgroundTask, runs: readonly WorkflowRun[]): WorkflowRun | undefined => runs.find((run) => run.taskId === task.taskId);

/**
 * What the Agents panel shows, as its `picked` value: an agent is its tool call's id, a workflow `workflow:<task>`, and
 * one of its agents `workflow:<task>:<index>`.
 */
export const workflowKey = (taskId: string): string => `workflow:${taskId}`;
export const workflowAgentKey = (taskId: string, index: number): string => `workflow:${taskId}:${index}`;

export function parseWorkflowKey(picked: string | null): { taskId: string; index: number | null } | null {
  const match = picked ? /^workflow:([^:]+)(?::(\d+))?$/.exec(picked) : null;
  if (!match) return null;
  return { taskId: match[1]!, index: match[2] === undefined ? null : Number(match[2]) };
}

/** Running runs first, newest first in each group. */
export function splitWorkflows(runs: readonly WorkflowRun[]): { active: WorkflowRun[]; finished: WorkflowRun[] } {
  const newest = [...runs].reverse();
  return { active: newest.filter((r) => r.status === 'running'), finished: newest.filter((r) => r.status !== 'running') };
}

/** A run's agents in the order the panel lists them: running first, then waiting, then the rest, as Claude Code numbered them. */
export function orderedAgents(agents: readonly WorkflowAgent[], run: Pick<WorkflowRun, 'status'>): WorkflowAgent[] {
  const rank: Record<WorkflowAgentState, number> = { running: 0, waiting: 1, failed: 2, stopped: 3, done: 4 };
  return [...agents].sort((a, b) => rank[workflowAgentState(a, run)] - rank[workflowAgentState(b, run)] || a.index - b.index);
}
