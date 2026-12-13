/** The calls Claude Code can send to the background (Ctrl+B): a command and an agent. */
const BACKGROUNDABLE = new Set(['Bash', 'Task', 'Agent']);

/** Whether the call a session is in now can go to the background: only Claude Code's own, never another agent's. */
export function canBackground(host: { state: string; provider?: string; step?: { tool: string } } | null | undefined): boolean {
  return !!host && !host.provider && host.state === 'running' && !!host.step && BACKGROUNDABLE.has(host.step.tool);
}
