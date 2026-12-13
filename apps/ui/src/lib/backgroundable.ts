/** Whether the session runs a command or an agent in the foreground that Ctrl+B can send to the background: only Claude Code's own, never another agent's. */
export function canBackground(host: { state: string; provider?: string; canBackground?: boolean } | null | undefined): boolean {
  return !!host && !host.provider && host.state === 'running' && host.canBackground === true;
}
