import type { NamedCompanion, ChatRequest, PermissionRequest, RemotePrompt, WaitingInput, WaitingJob } from '@seshboard/protocol/client';
import type { RowStatus } from '../../state/sidebarRows.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { toolLabel } from '../computers/computerPrompts.ts';
import type { ChatJob } from './companionReplyState.ts';
import { jobAskId, jobAskKind, jobAskLine, type JobAsk } from './jobAsk.ts';

/*
 * What `waitingList` reads, from a companion, its sessions and what they ask: the one list behind Waiting on you, the
 * count on its tab, its badge on the rail and in the sidebar, and the line above its message box. Pure, so tests
 * import it.
 */

/** What a session wants, on the right of its row. */
const WANT = { question: 'Asked you', plan: 'Wants to start', tool: 'Wants to run' } as const;

/** A session's request as Waiting on you lists it: its words, without "Asks:" before them. */
export function waitingAsk(ask: JobAsk | null): WaitingJob['ask'] {
  if (!ask) return null;
  const text = jobAskLine(ask).replace(/^Asks(?: to (run|use))?:? /, (_, verb: string | undefined) => (verb === 'use' ? 'Use ' : ''));
  const at = ask.kind === 'local' ? ask.request.createdAt : ask.kind === 'remote' ? ask.prompt.createdAt : 0;
  const kind = jobAskKind(ask);
  return { id: jobAskId(ask) ?? 'there', text, want: kind ? WANT[kind] : 'Needs you', at };
}

/** A request of the companion's own chat, with what says which thread it belongs to. */
export type OwnAsk = NonNullable<WaitingInput['own']>[number] & { call: ChatRequest };

/** What a request's place in the conversation is read from, here and on a paired computer. */
export const callOf = (request: PermissionRequest | RemotePrompt): ChatRequest => ({ toolUseId: request.toolUseId, subagent: 'agentId' in request ? request.agentId !== null : 'subagent' in request && request.subagent === true, createdAt: request.createdAt });

/** The companion's own requests: a permission or a question of its chat's session. */
export const ownRequests = (requests: Iterable<PermissionRequest>, chat: string | null): OwnAsk[] =>
  [...requests]
    .filter((r) => chat !== null && r.sessionId === chat)
    .map((request) => {
      const ask = waitingAsk({ kind: 'local', request })!;
      return { id: request.requestId, text: ask.text || toolLabel(request.toolName), want: ask.want, at: request.createdAt, call: callOf(request) };
    });

/** A session in the chat's words, for the list. A session on another computer goes by its own id there in what Later keeps. */
export const waitingJob = (job: Pick<ChatJob, 'id' | 'title' | 'state' | 'status' | 'at' | 'since' | 'pending'>, ask: JobAsk | null, key?: string): WaitingJob => ({
  id: job.id,
  ...(key ? { key } : {}),
  title: job.title,
  state: job.state,
  status: job.status,
  at: job.at,
  since: job.since,
  pending: job.pending,
  ask: job.state === 'needs-you' ? waitingAsk(ask) : null,
});

/** The jobs of a companion the count needs: those that wait for you now, by their row's status. The rest don't count. */
export function countedJobs(started: NamedCompanion['started'], statusOf: (id: string) => RowStatus | undefined, askOf: (id: string) => JobAsk | null): WaitingJob[] {
  return started.flatMap((s) => {
    const status = statusOf(s.sessionId);
    if (status !== 'needs-you' && status !== 'error') return [];
    return [waitingJob({ id: s.sessionId, title: s.title, state: 'needs-you', status, at: s.startedAt, pending: null }, askOf(s.sessionId))];
  });
}

/** What Later keeps an item of this companion by, when its computer names the session otherwise. */
export const jobKeyThere = (job: string, computerId: string | null): string | undefined => {
  const remote = computerId === null ? null : parseRemoteRowId(job);
  return remote?.computerId === computerId ? remote.sessionId : undefined;
};
