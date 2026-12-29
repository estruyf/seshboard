import type { AcpToolCall } from '../acp/acpTypes.ts';
import { mergeCall } from './agyEvents.ts';

/**
 * What only looks or answers: kinds of ACP, and Antigravity's own `update_steps` (its task list). Not `fetch` or `browser_open`:
 * a URL can carry the repository's content out, and Ask's own gate declines them too.
 */
const HARMLESS_KINDS: ReadonlySet<string> = new Set(['read', 'search', 'think', 'switch_mode']);
const HARMLESS_TOOLS: ReadonlySet<string> = new Set(['update_steps']);
/** The kinds that write, run or remove, for a call that ended: seen running those unasked is firm evidence. */
const FIRM_KINDS: ReadonlySet<string> = new Set(['execute', 'edit', 'delete', 'move']);

/** Whether a tool can change something: execute, edit, write, delete, move, `call_mcp_tool` and any kind it doesn't know. */
export function canChange(call: AcpToolCall): boolean {
  const name = (call as { name?: unknown }).name;
  if (typeof name === 'string' && HARMLESS_TOOLS.has(name)) return false;
  return !(typeof call.kind === 'string' && HARMLESS_KINDS.has(call.kind));
}

/**
 * Antigravity's own permission settings (Tool Permission always-proceed, `permissions.allow`, `--dangerously-skip-permissions`)
 * let a tool run with no `session/request_permission` (checked live, 1.5.30), so a guard that sits in the permission handler
 * never sees it. This watches the updates too: a tool that runs (`in_progress` in an update, `completed`, `failed`) with no
 * request seen, that can change something and that `judge` doesn't allow, is `ran`. An update for a call never seen counts as run unasked.
 */
export function unaskedGuard(judge: (call: AcpToolCall) => Promise<{ toolName: string; allowed: boolean }>, ran: (toolName: string, firm: boolean) => void) {
  const calls = new Map<string, AcpToolCall>();
  const asked = new Set<string>();
  let judged: Promise<unknown> = Promise.resolve();
  return {
    /** A permission request came for this call. */
    asked: (toolCallId: string) => void asked.add(toolCallId),
    /** A `session/update`. */
    update(raw: Record<string, unknown>): void {
      const kind = raw.sessionUpdate;
      const id = typeof raw.toolCallId === 'string' ? raw.toolCallId : null;
      if ((kind !== 'tool_call' && kind !== 'tool_call_update') || !id) return;
      const call = mergeCall(calls.get(id), raw as unknown as AcpToolCall);
      calls.set(id, call);
      // The update's own status: one without a status says nothing new. A `tool_call` is only a run when it is `completed`: `in_progress`
      // comes before agy's request, and one born `failed` never ran (seen live, a call after a denied one).
      const status = raw.status;
      const born = kind === 'tool_call';
      if (!(status === 'completed' || (!born && (status === 'failed' || status === 'in_progress')))) return;
      if (asked.has(id) || !canChange(call)) return;
      const verdict = judge(call).then(({ toolName, allowed }) => {
        if (allowed) return;
        // Only a call that ended, of a kind that changes things, is sure enough to turn Ask off: an `in_progress` update is not,
        // and the call stays watched, so its `completed` or `failed` can still say so.
        const firm = status !== 'in_progress' && FIRM_KINDS.has(call.kind ?? '');
        if (firm) asked.add(id);
        ran(toolName, firm);
      });
      judged = Promise.all([judged, verdict]);
    },
    /** Resolves once every tool seen so far is judged: a turn's end waits for it. */
    settled: () => judged,
  };
}
