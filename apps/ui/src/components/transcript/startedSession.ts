/*
 * What a start_session or start_orchestrator call started, read from its result, so the chat can link to the session
 * (`Started "Browser history" ›`). The engine writes the result (companions.ts, orchestrator.ts): "… Started "<title>" …
 * as session <id>", where a session on another computer has a `remote:<computer>:<session>` id. Pure, so tests import it.
 */

/** Where a start call stands. */
export type StartedSession =
  | { kind: 'started'; sessionId: string; title: string }
  | { kind: 'queued'; title: string }
  | { kind: 'denied'; title: string }
  | { kind: 'failed'; title: string };

/** The tool's own name, without the MCP server's prefix (`mcp__seshboard__start_session`). */
const toolName = (name: string) => {
  const at = name.lastIndexOf('__');
  return at < 0 ? name : name.slice(at + 2);
};

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Whether a tool call starts a session through Seshboard. */
export const isStartTool = (name: string): boolean => /^mcp__/.test(name) && ['start_session', 'start_orchestrator'].includes(toolName(name));

/**
 * What a start call started, or null for another tool or one still running. The title is the one the result names,
 * else the call's own (an orchestrator's is its goal).
 */
export function startedSession(name: string, input: unknown, result: { text: string; isError: boolean } | null): StartedSession | null {
  if (!isStartTool(name) || !result) return null;
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const orchestrator = toolName(name) === 'start_orchestrator';
  const text = result.text;
  const named = /"([^"]+)"/.exec(text)?.[1];
  const title = named ?? str(args.title) ?? (orchestrator ? `Orchestrator: ${str(args.goal)?.replace(/\s+/g, ' ').slice(0, 60) ?? 'a goal'}` : 'a session');
  if (result.isError) return { kind: 'failed', title };
  const id = /\bas session ([^\s,]+?)[.,]?(?=\s|$)/.exec(text)?.[1];
  if (id) return { kind: 'started', sessionId: id, title };
  if (/\bwaits in the queue\b/.test(text)) return { kind: 'queued', title };
  if (/\bdid not start\b|\bcan[’']t start\b/.test(text)) return { kind: 'denied', title };
  return null;
}
