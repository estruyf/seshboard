import { canvasChangeCall, companionPhoneJobs, phoneJobState, REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE, sameCanvasName, startOfDay, waitingList, type CanvasChangeCall, type PhoneJob, type RemoteCompanion, type RemoteCompanionCard, type RemotePrompt, type RemoteSessions, type WaitingList } from '@seshboard/protocol/remote-client';
import type { Results } from './chatItems.ts';
import { promptKind, promptLine, promptText } from './prompts.ts';
import type { TranscriptItem } from './steps.ts';

/*
 * What a companion's sessions do, and what of them waits on you, on the phone: Waiting on you, Overview and the count on
 * Home read this, so they say the same. Pure, with tests.
 */

/** A session the companion started, as Detailed draws it. */
export interface CompanionJob extends PhoneJob {
  /** What it still has pending ("Uncommitted changes"). */
  pending: string | null;
  /** This phone's list has it, so it can be opened here. */
  listed: boolean;
  /** The other computer it runs on. */
  where: string | null;
  /** Why its computer says it can't take a message now (`startedSessions`' `cantSend`). */
  cantSend: NonNullable<RemoteCompanion['startedSessions']>[number]['cantSend'] | null;
}

/** Every session it started: those in the list, those in Done, and those on another computer as its own computer last heard. */
export function companionJobs(companion: Pick<RemoteCompanion, 'started' | 'startedSessions'>, sessions: RemoteSessions['sessions']): CompanionJob[] {
  const known = new Map((companion.startedSessions ?? []).map((s) => [s.id, s]));
  const listed = new Set(sessions.map((s) => s.id));
  const jobs = companionPhoneJobs(companion, sessions);
  const seen = new Set(jobs.map((job) => job.id));
  const elsewhere = [...known.values()].filter((s) => !seen.has(s.id)).map((s): PhoneJob => {
    const there = s.computer;
    const status = there?.asking ? 'needs-you' : there?.unread && there.status === 'idle' ? 'unread' : (there?.status ?? 'idle');
    const state = phoneJobState(status, s.followUp !== undefined, s.doneAt !== undefined || !there);
    return { id: s.id, title: s.title, project: there?.projectName ?? '', status, state, followUp: state === 'follow-up', at: Math.max(s.startedAt, there?.updatedAt ?? 0, s.doneAt ?? 0), startedAt: s.startedAt, lane: s.lane ?? 0, pr: s.pr ?? null, ...(s.summary ? { summary: s.summary } : {}) };
  });
  return [...jobs, ...elsewhere].map((job) => ({ ...job, pending: known.get(job.id)?.followUp?.label ?? null, listed: listed.has(job.id), where: known.get(job.id)?.computer?.name ?? null, cantSend: known.get(job.id)?.cantSend ?? null }));
}

/**
 * Why the thread's box can't write to this session now, in a sentence; null when it can. A computer from before
 * `REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE` takes messages only for the sessions in the phone's list.
 */
export function cantMessage(job: Pick<CompanionJob, 'listed' | 'where' | 'cantSend'>, features: readonly string[]): string | null {
  if (!features.includes(REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE)) return job.listed ? null : job.where ? `Answer it on ${job.where}.` : 'That session is in Done.';
  switch (job.cantSend) {
    case null:
    case undefined:
      return null;
    case 'offline':
      return `${job.where} is offline. You can send when it is back.`;
    case 'unpaired':
      return 'The computer it runs on is no longer paired with yours.';
    case 'older':
      return `It is in Done on ${job.where}. Update Seshboard there to send to it.`;
    case 'gone':
      return 'That session is no longer on your computer.';
    case 'read-only':
      return 'Seshboard can only read that session.';
    // A reason a newer computer has.
    default:
      return 'That session can’t take messages now.';
  }
}

/** What keeps this message from a session on another computer, which takes words and pictures; null when it can go. */
export function cantRelay(job: Pick<CompanionJob, 'where'>, message: { text: string; files: number }): string | null {
  if (!job.where) return null;
  if (message.files) return `Only pictures can go to a session on ${job.where}. Remove the other files.`;
  return message.text.trim() ? null : `Add a few words to send pictures to a session on ${job.where}.`;
}

/** What a session's prompt asks, in a line, and what it wants from you. */
export function promptWaits(prompt: Pick<RemotePrompt, 'toolName' | 'input' | 'title' | 'approval' | 'detail'>): { text: string; want: string } {
  if (prompt.approval) return { text: prompt.title ?? 'A card to approve', want: 'Yours to decide' };
  const kind = promptKind(prompt);
  if (kind === 'question') return { text: promptLine(prompt) || 'A question', want: 'Asked you' };
  if (kind === 'plan') return { text: promptLine(prompt) || 'A plan', want: 'Wants to start' };
  return { text: prompt.detail ?? promptText(prompt).split('\n')[0]!, want: 'Wants to run' };
}

const DECIDES = new Set<RemoteCompanionCard['kind']>(['proposal', 'change']);

/** What waits on you in all of a companion's work. `cards`: its cards, for a computer that doesn't say which ones ask you to decide. */
export function companionWaiting(companion: Pick<RemoteCompanion, 'sessionId' | 'started' | 'startedSessions' | 'questions' | 'decides' | 'suggestions' | 'later'>, list: Pick<RemoteSessions, 'sessions' | 'prompts'>, now: number, cards: readonly RemoteCompanionCard[] = []): WaitingList {
  const ask = (prompt: RemotePrompt) => ({ id: prompt.requestId, ...promptWaits(prompt), at: prompt.createdAt });
  const firstOf = new Map([...list.prompts].reverse().map((prompt) => [prompt.sessionId, prompt]));
  return waitingList(
    {
      questions: (companion.questions ?? []).map((q) => ({ ...q, state: q.later ? ('later' as const) : ('open' as const) })),
      jobs: companionJobs(companion, list.sessions).map((job) => ({ id: job.id, title: job.title, state: job.state, status: job.status, at: job.at, pending: job.pending === null ? null : { label: job.pending }, ask: firstOf.has(job.id) ? ask(firstOf.get(job.id)!) : null })),
      own: list.prompts.filter((prompt) => prompt.sessionId === companion.sessionId).map(ask),
      cards: companion.decides ?? cards.filter((card) => card.state === 'open' && DECIDES.has(card.kind)).map((card) => ({ id: card.id, title: card.title, at: card.at })),
      // Its computer sends them oldest first, without a time.
      suggestions: (companion.suggestions ?? []).map((s, i) => ({ id: s.id, text: s.text, at: i })),
      later: companion.later ?? [],
    },
    now,
  );
}

const RANK: Record<CompanionJob['state'], number> = { 'needs-you': 0, running: 1, review: 2, 'follow-up': 3, done: 4 };

/** Overview's lists: what is alive with what needs you first, the pull requests with the open ones first, and what was done today. */
export function overviewLists(jobs: readonly CompanionJob[], now: number): { alive: CompanionJob[]; prs: CompanionJob[]; done: CompanionJob[] } {
  const today = startOfDay(now);
  return {
    alive: jobs.filter((job) => job.state !== 'done').sort((a, b) => RANK[a.state] - RANK[b.state] || b.at - a.at),
    prs: jobs.filter((job) => job.pr).sort((a, b) => Number(b.pr!.state === 'open') - Number(a.pr!.state === 'open') || b.at - a.at),
    done: jobs.filter((job) => job.state === 'done' && job.at >= today).sort((a, b) => b.at - a.at),
  };
}

/** What it changed on its canvas in this conversation, the newest first. */
export function canvasChangesOf(items: readonly TranscriptItem[], results: Results, canvas: string, timeOf: (key: string) => number | null): Array<{ call: CanvasChangeCall; at: number | null }> {
  return items.flatMap((item) => (item.kind === 'run' ? item.steps.flatMap((step) => {
    const call = step.type === 'tool_use' ? canvasChangeCall({ id: step.id, name: step.name, input: step.input, result: results.get(step.id) ?? null }) : null;
    return call && sameCanvasName(call.canvas, canvas) ? [{ call, at: timeOf(item.key) }] : [];
  }) : [])).reverse();
}
