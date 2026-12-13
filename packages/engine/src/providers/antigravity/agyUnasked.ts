import type { AcpToolCall } from '../acp/acpTypes.ts';
import { mergeCall } from './agyEvents.ts';

/** What only looks, answers or shows: kinds of ACP, and Antigravity's own `update_steps` (its task list) and `browser_open`. */
const HARMLESS_KINDS: ReadonlySet<string> = new Set(['read', 'search', 'think', 'fetch', 'switch_mode']);
const HARMLESS_TOOLS: ReadonlySet<string> = new Set(['update_steps', 'browser_open']);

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
 * request seen, that can change something and that `judge` doesn't allow, is `ran`. The first `tool_call` is left out when it
 * is `in_progress`: agy sends it before its request. An update for a call never seen counts as run unasked.
 */
export function unaskedGuard(judge: (call: AcpToolCall) => { toolName: string; allowed: boolean }, ran: (toolName: string) => void) {
  const calls = new Map<string, AcpToolCall>();
  const asked = new Set<string>();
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
      // The update's own status: one without a status says nothing new about whether the tool runs.
      const status = raw.status;
      if (status !== 'completed' && status !== 'failed' && !(status === 'in_progress' && kind === 'tool_call_update')) return;
      if (asked.has(id) || !canChange(call)) return;
      const { toolName, allowed } = judge(call);
      if (allowed) return;
      asked.add(id);
      ran(toolName);
    },
  };
}
