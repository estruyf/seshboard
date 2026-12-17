/*
 * What a session does right now, in a few words (#424, board 16): the line on a companion's job card and in its
 * thread's "now" row, on the computer and on the phone. The engine keeps the call the session is in (`liveStepOf`) on
 * its host; `liveLine` says it. Plain TypeScript, no zod: the renderer and the phone load it (`LiveStepSchema` in host.ts
 * is the contract's).
 */

/** The call a session is in now, reduced to what the line says: the tool and its target. */
export interface LiveStep {
  tool: string;
  file?: string;
  command?: string;
  query?: string;
  agent?: string;
}

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/** The tool's own name, without an MCP server's prefix (`mcp__seshboard__start_session`). */
const toolName = (name: string) => {
  const at = name.lastIndexOf('__');
  return at < 0 ? name : name.slice(at + 2);
};

/** The call `name` with `input` as the line needs it: only its target, cut to size. */
export function liveStepOf(name: string, input: unknown): LiveStep {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const step: LiveStep = { tool: name.slice(0, 200) };
  const file = str(i.file_path) ?? str(i.notebook_path) ?? str(i.path);
  const command = str(i.command);
  const query = str(i.pattern) ?? str(i.query);
  const agent = str(i.subagent_type) ?? str(i.description);
  if (file) step.file = file.slice(-1000);
  if (command) step.command = command.slice(0, 400);
  if (query) step.query = query.slice(0, 400);
  if (agent) step.agent = agent.slice(0, 200);
  return step;
}

/** A path as the line says it: the file and its folder ("sso/redirect.ts"), on either platform's separators. */
export function shortPath(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.slice(-2).join('/') || path;
}

/** The longest command the line shows, before "…". */
export const LIVE_COMMAND_MAX = 40;

const firstLine = (text: string) => text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';

/**
 * What a session does now, phrased as an action: "Editing sso/redirect.ts", "Running `npm test`", "Asking Explore".
 * Waiting for you, its question's first line. Anything else, "Working". The thread's "now" row adds how long; the
 * card adds nothing.
 */
export function liveLine(session: { step?: LiveStep | null; question?: string | null }): string {
  const question = session.question ? firstLine(session.question) : '';
  if (question) return question;
  const step = session.step;
  if (!step) return 'Working';
  const tool = toolName(step.tool);
  const file = step.file ? shortPath(step.file) : null;
  switch (tool) {
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return file ? `Editing ${file}` : 'Editing';
    case 'Write':
      return file ? `Writing ${file}` : 'Writing';
    case 'Read':
      return file ? `Reading ${file}` : 'Reading';
    case 'LS':
      return file ? `Listing ${file}` : 'Listing';
    case 'Bash':
    case 'PowerShell': {
      const command = step.command ? firstLine(step.command) : '';
      if (!command) return 'Running a command';
      return `Running \`${command.length > LIVE_COMMAND_MAX ? `${command.slice(0, LIVE_COMMAND_MAX).trimEnd()}…` : command}\``;
    }
    case 'Grep':
    case 'Glob':
    case 'WebSearch':
      return step.query ? `Searching for ${step.query}` : 'Searching';
    case 'Task':
    case 'Agent':
      return `Asking ${step.agent ?? 'an agent'}`;
    default:
      return 'Working';
  }
}
