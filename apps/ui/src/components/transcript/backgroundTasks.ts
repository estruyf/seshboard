/** What a background task is, in words, from Claude Code's task type. */
export type BackgroundKind = 'shell' | 'agent' | 'workflow' | 'monitor' | 'tool' | 'other';

const KINDS: Record<string, BackgroundKind> = {
  local_bash: 'shell',
  local_agent: 'agent',
  remote_agent: 'agent',
  local_workflow: 'workflow',
  monitor: 'monitor',
  mcp_task: 'tool',
};

export const KIND_LABEL: Record<BackgroundKind, string> = {
  shell: 'Shell command',
  agent: 'Agent',
  workflow: 'Workflow',
  monitor: 'Monitor',
  tool: 'MCP tool',
  other: 'Task',
};

/** Unknown types (Claude Code adds new ones) read as a plain task rather than a raw id. */
export function backgroundKind(type: string): BackgroundKind {
  return KINDS[type] ?? 'other';
}

/** The pill's label: how many tasks run, and what they are when they're all the same kind. */
export function backgroundSummary(types: string[]): string {
  const n = types.length;
  const kinds = new Set(types.map(backgroundKind));
  if (kinds.size === 1) {
    const kind = [...kinds][0]!;
    if (kind === 'shell') return n === 1 ? '1 background command' : `${n} background commands`;
    if (kind === 'agent') return n === 1 ? '1 background agent' : `${n} background agents`;
  }
  return n === 1 ? '1 background task' : `${n} background tasks`;
}

/**
 * The tasks in the order the list shows them, each with how deep it sits: a task an agent started (a command it runs)
 * comes right under that agent, one step in. A task whose agent is not in the list stays where it is, at the top level.
 */
export function nestedTasks<T extends { taskId: string; parentTaskId?: string }>(tasks: readonly T[]): Array<{ task: T; depth: number }> {
  const ids = new Set(tasks.map((t) => t.taskId));
  const parentOf = (task: T) => (task.parentTaskId && task.parentTaskId !== task.taskId && ids.has(task.parentTaskId) ? task.parentTaskId : null);
  const out: Array<{ task: T; depth: number }> = [];
  const placed = new Set<string>();
  const place = (task: T, depth: number) => {
    // A loop in the parents (not expected) places each task once.
    if (placed.has(task.taskId)) return;
    placed.add(task.taskId);
    out.push({ task, depth });
    for (const child of tasks) if (parentOf(child) === task.taskId) place(child, depth + 1);
  };
  for (const task of tasks) if (!parentOf(task)) place(task, 0);
  for (const task of tasks) place(task, 0);
  return out;
}
