import type { WorkflowAgent, WorkflowRun } from '@seshboard/protocol';

/** Finished runs a session keeps, besides the running ones: the oldest go first. */
export const MAX_FINISHED_WORKFLOWS = 10;

/** Claude Code's task type for a workflow that runs on this computer (a cloud run is `remote_agent`, with nothing local to show). */
const WORKFLOW_TASK = 'local_workflow';

type Loose = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const int = (value: unknown): number | null => {
  const n = num(value);
  return n === null ? null : Math.trunc(n);
};

/** One `workflow_agent` row; null when it lacks what a row needs (an index and a label). */
function agentOf(row: Loose): WorkflowAgent | null {
  const index = int(row.index);
  const label = str(row.label);
  if (index === null || label === null) return null;
  return {
    index,
    label,
    phaseIndex: int(row.phaseIndex),
    agentId: str(row.agentId),
    model: str(row.model),
    state: str(row.state) ?? 'start',
    queuedAt: num(row.queuedAt),
    startedAt: num(row.startedAt),
    attempt: int(row.attempt),
    lastToolName: str(row.lastToolName),
    lastToolSummary: str(row.lastToolSummary),
    tokens: num(row.tokens),
    toolCalls: int(row.toolCalls),
    durationMs: num(row.durationMs),
    promptPreview: str(row.promptPreview),
    resultPreview: str(row.resultPreview),
    error: str(row.error),
  };
}

/**
 * The phases and agents in Claude Code's `workflow_progress` rows (not in the SDK's types, only on the wire). Rows of
 * a kind it doesn't know are skipped, so a new kind of row doesn't break the view. Null: no rows at all.
 */
export function parseWorkflowProgress(rows: unknown): Pick<WorkflowRun, 'phases' | 'agents'> | null {
  if (!Array.isArray(rows)) return null;
  const phases: WorkflowRun['phases'] = [];
  const agents: WorkflowAgent[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Loose;
    if (r.type === 'workflow_phase') {
      const index = int(r.index);
      const title = str(r.title);
      if (index !== null && title !== null) phases.push({ index, title });
    } else if (r.type === 'workflow_agent') {
      const agent = agentOf(r);
      if (agent) agents.push(agent);
    }
  }
  return { phases, agents };
}

/** Claude Code's task status, in the words a run uses (`killed` is a stop). Null: still going, or a word we don't know. */
function endStatus(status: unknown): WorkflowRun['status'] | null {
  if (status === 'completed') return 'completed';
  if (status === 'failed') return 'failed';
  if (status === 'stopped' || status === 'killed') return 'stopped';
  return null;
}

/** Keeps the running runs and the newest finished ones. */
function trim(runs: WorkflowRun[]): WorkflowRun[] {
  const finished = runs.filter((run) => run.status !== 'running');
  const drop = new Set(finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_WORKFLOWS)));
  return drop.size ? runs.filter((run) => !drop.has(run)) : runs;
}

/**
 * A session's workflow runs after one of Claude Code's task messages (`task_started`, `task_progress`, `task_updated`,
 * `task_notification`). Returns null when the message changes nothing: another kind of task (a shell command or an
 * agent's tool call), or progress without rows (Claude Code sends one with every tool call an agent makes).
 */
export function applyTaskMessage(runs: readonly WorkflowRun[], message: Loose, now: number): WorkflowRun[] | null {
  const taskId = str(message.task_id);
  if (!taskId) return null;
  const at = runs.findIndex((run) => run.taskId === taskId);
  const replace = (next: WorkflowRun) => runs.map((run, i) => (i === at ? next : run));

  if (message.subtype === 'task_started') {
    if (message.task_type !== WORKFLOW_TASK || at !== -1) return null;
    const run: WorkflowRun = {
      taskId,
      toolUseId: str(message.tool_use_id),
      name: str(message.workflow_name),
      description: str(message.description) ?? '',
      status: 'running',
      startedAt: now,
      endedAt: null,
      phases: [],
      agents: [],
      omitted: 0,
      error: null,
    };
    return trim([...runs, run]);
  }
  if (at === -1) return null;
  const run = runs[at]!;

  if (message.subtype === 'task_progress') {
    const progress = parseWorkflowProgress(message.workflow_progress);
    if (!progress) return null;
    // A phase list that came once stays: a later batch of rows may leave the phases out.
    return replace({ ...run, phases: progress.phases.length ? progress.phases : run.phases, agents: progress.agents });
  }
  if (message.subtype === 'task_updated') {
    const patch = (message.patch ?? {}) as Loose;
    const status = endStatus(patch.status);
    const error = str(patch.error);
    if (!status && !error) return null;
    return trim(replace({ ...run, ...(status ? { status, endedAt: num(patch.end_time) ?? now } : {}), ...(error ? { error } : {}) }));
  }
  if (message.subtype === 'task_notification') {
    const progress = parseWorkflowProgress(message.workflow_progress);
    const status = endStatus(message.status) ?? 'completed';
    return trim(
      replace({
        ...run,
        status,
        endedAt: run.endedAt ?? now,
        ...(progress ? { phases: progress.phases.length ? progress.phases : run.phases, agents: progress.agents } : {}),
        omitted: int(message.workflow_progress_omitted) ?? run.omitted,
      }),
    );
  }
  return null;
}

/** Runs that were still going when the session ended: nothing runs them any more. */
export function endWorkflows(runs: readonly WorkflowRun[], now: number): WorkflowRun[] {
  return runs.map((run) => (run.status === 'running' ? { ...run, status: 'stopped', endedAt: now } : run));
}
