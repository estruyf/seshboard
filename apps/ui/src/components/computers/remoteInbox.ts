import { sessionPanelStatus, type CompanionQuestion, type CompanionRelay, type CompanionStarted, type RemoteCompanion, type RemoteCompanionRelay, type RemoteSessions } from '@seshboard/protocol/client';
import { seenUpTo } from '../../state/companionSeen.ts';
import { companionPhoneJobs, phoneCardLine } from '@seshboard/protocol/client';
import { remoteProjectKey } from '../../state/remoteRows.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import { aboutJobs, jobStarts, jobTags, queuedStarts, QUEUED_JOB, startedSessions } from '../companions/companionJobs.ts';
import { jobStateOf, relayItem, type ChatJob } from '../companions/companionReplyState.ts';
import { companionThreads, GENERAL, threadItems } from '../companions/companionThreads.ts';
import { startedFrom } from '../companions/jobThread.ts';
import { withTimed, type DisplayItem } from '../transcript/displayItems.ts';

/** Attribute messages in the sending computer's namespace, then qualify ids for desktop stores and session controls. */
export function remoteInbox(computerId: string, companion: RemoteCompanion, list: Pick<RemoteSessions, 'sessions' | 'prompts'>, items: readonly DisplayItem[], replies: readonly RemoteCompanionRelay[], seen: Readonly<Record<string, number>>, now: number) {
  const key = (sessionId: string) => remoteRowId({ computerId, sessionId });
  const sessions = new Map(list.sessions.map((session) => [session.id, session]));
  const lines = new Map(companionPhoneJobs(companion, list.sessions).map((job) => [key(job.id), phoneCardLine(job, null)]));
  const details = new Map(companion.startedSessions?.map((s) => [s.id, s]));
  const ids = new Set([...companion.started, ...details.keys()]);
  const jobs: ChatJob[] = [];
  const started: CompanionStarted[] = [];
  const raw = new Map<string, string>([[GENERAL, GENERAL]]);
  const through: Record<string, number> = { [GENERAL]: seen[GENERAL] ?? 0 };
  for (const id of ids) {
    const info = details.get(id);
    const session = sessions.get(id);
    const state = session ?? info?.computer;
    const status = state?.status ? sessionPanelStatus({ status: state.status, unread: state.unread }, info?.computer?.asking ?? list.prompts.some((p) => p.sessionId === id)) ?? undefined : undefined;
    const title = info?.title ?? session?.title ?? id;
    const startedAt = info?.startedAt ?? session?.updatedAt ?? 0;
    const lane = info?.lane ?? jobs.length % 64;
    const projectRoot = remoteProjectKey(computerId, session?.projectId ?? id);
    const job = key(id);
    raw.set(job, id);
    through[job] = seenUpTo({ id, doneAt: info?.doneAt ?? null, readAt: null }, seen);
    started.push({ sessionId: job, title, startedAt, projectRoot, kind: 'worker', lane, summary: info?.summary ?? null, startedFrom: info?.startedFrom ?? null });
    jobs.push({
      id: job, title, startedAt, lane, status, root: projectRoot, project: state?.projectName ?? companion.projects,
      branch: session?.branch ?? null, pr: info?.pr ?? null, at: Math.max(startedAt, state?.updatedAt ?? 0, info?.doneAt ?? 0),
      state: jobStateOf(status, info?.doneAt != null ? 'done' : info?.followUp ? 'follow-up' : null),
      pending: info?.followUp ? { ...info.followUp, action: 'open', actionLabel: 'Open session' } : null,
    });
  }
  const sources = started.map((s) => ({ ...s, sessionId: raw.get(s.sessionId)! }));
  const tags = jobTags(items, sources);
  const starts = jobStarts(items, tags);
  for (const s of sources) if (s.startedFrom) starts.set(s.sessionId, s.startedFrom.key);
  const about = new Map([...aboutJobs(items, tags, sources)].map(([k, jobs]) => [k, jobs.map(key)]));
  const queued = new Map<string, { title: string; at: number }>();
  const waiting = queuedStarts(items, sources);
  const byKey = new Map(items.map((item, i) => {
    const title = waiting.get(item.key);
    if (title !== undefined) queued.set(item.key, { title, at: item.at ?? 0 });
    return [item.key, title !== undefined ? QUEUED_JOB + item.key : tags[i] ? key(tags[i]!) : null];
  }));
  const relays: CompanionRelay[] = replies.map((r) => ({ ...r, sessionId: key(r.sessionId), companionId: companion.id, chatSessionId: key(companion.sessionId!) }));
  const all = withTimed(items, relays.map(relayItem));
  const history = threadItems(all, all.map((item) => item.kind === 'companion-relay' ? item.relay.sessionId : byKey.get(item.key) ?? null), starts, about);
  const hidden = new Set(items.map((item) => item.key));
  for (const item of history.general) hidden.delete(item.key);
  const questions = companion.questions?.map((q): CompanionQuestion => ({
    ...q, companionId: companion.id, job: q.job ? key(q.job) : null, state: q.later ? 'later' : 'open',
  })) ?? [];
  const threads = companionThreads(history, jobs, queued, through, questions, companion.name, sessions.get(companion.sessionId ?? '')?.status === 'working', now);
  const from = (id: string) => {
    const saved = details.get(id)?.startedFrom;
    return startedFrom(items, starts, id) ?? (saved ? { ...saved, yours: true } : null);
  };
  // Simple chat: the call that started each job, by its item's key, and the jobs no call here started, by time.
  const calls = new Map([...startedSessions(items, sources)].map(([index, id]) => [items[index]!.key, key(id)]));
  for (const itemKey of queued.keys()) calls.set(itemKey, QUEUED_JOB + itemKey);
  const called = new Set(calls.values());
  const loose = started.filter((s) => !called.has(s.sessionId)).map((s) => ({ id: s.sessionId, at: s.startedAt }));
  return { calls, loose, queued, questions, threads, jobs: new Map(jobs.map((job) => [job.id, job])), lines, raw, sessions, history, hidden, started, about, relays, through, from };
}
