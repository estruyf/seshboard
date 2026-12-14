/** Background tasks as the desktop's and the phone's lists show them. Plain TypeScript, so both clients share it. */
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
