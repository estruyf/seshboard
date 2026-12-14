import type { Effort, PermissionMode } from '@seshboard/protocol';
import type { SessionSource } from '../claude/sessionSource.ts';
import type { ProviderHosts } from '../providers/providerHosts.ts';

export interface ProviderForkDeps {
  source: Pick<SessionSource, 'messages' | 'fork'>;
  hosts: Pick<ProviderHosts, 'working' | 'close' | 'markStep' | 'send'>;
  /** The fork is made: the engine records it as its own, with the step's model, effort and mode, before the first send. */
  made: (sessionId: string, settings: { model: string | null; effort: Effort | null; permissionMode: PermissionMode }) => Promise<void> | void;
}

export interface ProviderForkParams {
  from: string;
  prompt: string;
  model: string | null;
  effort: Effort | null;
  permissionMode: PermissionMode;
  readOnly: boolean;
}

/**
 * Forks another provider's step for the next one: the whole session (its provider's fork keeps no prompt), then the
 * prompt, with the step's model, effort and mode for the resume.
 */
export async function forkProviderStep(deps: ProviderForkDeps, params: ProviderForkParams): Promise<string> {
  const { source, hosts } = deps;
  if (!source.fork) throw new Error('Forking is not available');
  if (hosts.working(params.from)) throw new Error('The earlier step is still working.');
  // Its turn is over: let go of it first, since Vibe refuses to fork a session that is open (the next send resumes it).
  await hosts.close(params.from);
  // At the agent's own last message: a turn can end on a tool's result (a read-only step whose edit was refused), which Antigravity and Vibe can't fork at.
  const messages = await source.messages(params.from);
  const last = (messages.findLast((m) => m.type === 'assistant') ?? messages.at(-1))?.uuid;
  if (!last) throw new Error('That step has no conversation to fork yet.');
  const forked = await source.fork(params.from, last);
  await deps.made(forked, { model: params.model, effort: params.effort, permissionMode: params.permissionMode });
  // Before the send resumes it: the runner records the step only after the fork returns, so `readOnly` would still be false then.
  hosts.markStep(forked, params.readOnly);
  await hosts.send({ sessionId: forked, text: params.prompt, attachments: [] });
  return forked;
}
