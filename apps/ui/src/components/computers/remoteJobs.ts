import type { BlockedNotice } from '@seshboard/protocol/bridge';
import { companionPhoneJobs, phoneCardLine, sessionPanelStatus, VISUAL_TOOL, type CompanionCard, type CompanionQuestion, type CompanionRelay, type CompanionStarted, type RemoteCompanion, type RemoteCompanionRelay, type RemoteSessions, type ThreadJob } from '@seshboard/protocol/client';
import { remoteProjectKey } from '../../state/remoteRows.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import { jobStateOf, relayItem, type ChatJob } from '../companions/companionReplyState.ts';
import { canvasChangeOfItem } from '../canvas/canvasChanges.ts';
import { groupActivity, withBlockedCards, withTimed, type DisplayItem, type RenderItem } from '../transcript/displayItems.ts';
import type { RemoteChatRow } from './remoteCardRows.ts';
import type { RemoteTool } from './computerSessions.ts';

/*
 * A companion on another computer as the views of a companion here read it: the sessions it started, by their rows'
 * ids, its questions, and the rows of its conversation. Pure, so tests import it.
 */

export interface RemoteJobs {
  /** The sessions it started, by their row's id here. */
  jobs: ReadonlyMap<string, ChatJob>;
  started: CompanionStarted[];
  /** The same as the shared model names them: the conversation has each session's own id there. */
  threadJobs: ThreadJob[];
  /** A session's own id on that computer, by its row's id. */
  raw: ReadonlyMap<string, string>;
  /** What each session does now, in a line. */
  lines: ReadonlyMap<string, string | null>;
  questions: CompanionQuestion[];
}

export function remoteJobs(computerId: string, companion: RemoteCompanion, list: Pick<RemoteSessions, 'sessions' | 'prompts'>): RemoteJobs {
  const key = (sessionId: string) => remoteRowId({ computerId, sessionId });
  const sessions = new Map(list.sessions.map((session) => [session.id, session]));
  const lines = new Map(companionPhoneJobs(companion, list.sessions).map((job) => [key(job.id), phoneCardLine(job, null)]));
  const details = new Map(companion.startedSessions?.map((s) => [s.id, s]));
  const jobs = new Map<string, ChatJob>();
  const started: CompanionStarted[] = [];
  const raw = new Map<string, string>();
  for (const id of new Set([...companion.started, ...details.keys()])) {
    const info = details.get(id);
    const session = sessions.get(id);
    const state = session ?? info?.computer;
    const status = state?.status ? sessionPanelStatus({ status: state.status, unread: state.unread }, info?.computer?.asking ?? list.prompts.some((p) => p.sessionId === id)) ?? undefined : undefined;
    const title = info?.title ?? session?.title ?? id;
    const startedAt = info?.startedAt ?? session?.updatedAt ?? 0;
    const lane = info?.lane ?? jobs.size % 64;
    const projectRoot = remoteProjectKey(computerId, session?.projectId ?? id);
    const job = key(id);
    raw.set(job, id);
    started.push({ sessionId: job, title, startedAt, projectRoot, kind: 'worker', lane, summary: info?.summary ?? null, startedFrom: info?.startedFrom ?? null });
    jobs.set(job, {
      id: job, title, startedAt, lane, status, root: projectRoot, project: state?.projectName ?? companion.projects,
      branch: session?.branch ?? null, pr: info?.pr ?? null, at: Math.max(startedAt, state?.updatedAt ?? 0, info?.doneAt ?? 0),
      state: jobStateOf(status, info?.doneAt != null ? 'done' : info?.followUp ? 'follow-up' : null),
      pending: info?.followUp ? { ...info.followUp, action: 'open', actionLabel: 'Open session' } : null,
    });
  }
  const questions = companion.questions?.map((q): CompanionQuestion => ({
    ...q, companionId: companion.id, job: q.job ? key(q.job) : null, state: q.later ? 'later' : 'open',
  })) ?? [];
  return { jobs, started, threadJobs: started.map((s) => ({ id: s.sessionId, sessionId: raw.get(s.sessionId)!, title: s.title, startedAt: s.startedAt })), raw, lines, questions };
}

/** What you sent straight to its sessions, in this computer's shape. */
export const remoteRelays = (computerId: string, companion: RemoteCompanion, relays: readonly RemoteCompanionRelay[]): CompanionRelay[] =>
  relays.map((r) => ({ ...r, sessionId: remoteRowId({ computerId, sessionId: r.sessionId }), companionId: companion.id, chatSessionId: remoteRowId({ computerId, sessionId: companion.sessionId ?? '' }) }));

/**
 * Its conversation as a chat here lays it out: each run of steps in one row (`rows`), and one by one (`flow`), with its
 * cards and your messages to its sessions by time. What is older than the first loaded message waits for it.
 */
export function remoteFlow(items: readonly DisplayItem[], blocked: readonly BlockedNotice[], cards: readonly CompanionCard[], relays: readonly CompanionRelay[], complete: boolean): { rows: RenderItem[]; flow: RenderItem[] } {
  const from = complete ? -Infinity : (items.find((item) => item.at !== null)?.at ?? Infinity);
  const timed = [...cards.map((card) => ({ kind: 'companion-card' as const, key: `companion-card:${card.id}`, at: card.at, card })), ...relays.map(relayItem)].filter((row) => row.at >= from);
  const grouped = groupActivity(items, (item) => canvasChangeOfItem(item) !== null);
  return { rows: withTimed(withBlockedCards(grouped, [...blocked]), timed), flow: withTimed(withBlockedCards([...items], [...blocked]), timed) };
}

/** A tool call as the session view of that computer draws it. */
export const remoteToolOf = (item: Extract<DisplayItem, { kind: 'tool' }>): RemoteTool => ({
  id: item.id,
  name: item.name,
  input: item.input,
  truncated: item.inputTruncated,
  failed: item.result?.isError === true,
  result: item.result && { text: item.result.text, isError: item.result.isError, truncated: item.result.truncated },
});

/** A row as the session view of another computer draws it. */
export type RemoteRow = RemoteChatRow | { kind: 'blocked'; key: string; notice: BlockedNotice };

/** A row of its conversation as the session view of that computer draws it; null for one it doesn't show (thinking). */
export function remoteRowOf(item: RenderItem): RemoteRow | null {
  switch (item.kind) {
    case 'activity': {
      const tools = item.items.flatMap((step) => (step.kind === 'tool' ? [remoteToolOf(step)] : []));
      return tools.length ? { kind: 'tools', key: item.key, tools } : null;
    }
    case 'tool': {
      const change = canvasChangeOfItem(item);
      if (change) return { kind: 'change', key: item.key, call: change };
      const tool = remoteToolOf(item);
      return item.name === VISUAL_TOOL ? { kind: 'visual', key: item.key, tool } : { kind: 'tools', key: item.key, tools: [tool] };
    }
    case 'user':
      return { kind: 'user', key: item.key, text: item.text, device: null, at: item.at };
    case 'command':
      return { kind: 'user', key: item.key, text: `${item.name} ${item.args}`.trim(), device: null, at: item.at };
    case 'notice':
      return { kind: 'notice', key: item.key, text: item.text, ...(item.summary ? { summary: item.summary } : {}) };
    case 'text':
      return item.subagent ? null : { kind: 'text', key: item.key, text: item.text };
    case 'companion-card':
      return { kind: 'card', key: item.key, card: item.card };
    case 'blocked':
      return { kind: 'blocked', key: item.key, notice: item.notice };
    default:
      return null;
  }
}
