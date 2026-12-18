import { parseCompanionReply, startOfDay, trayCounts, trayGroups, type CompanionQuestion, type TrayGroups, type TrayState } from '@seshboard/protocol/client';
import type { SeenMap } from '../../state/companionSeen.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import { isMessage, itemAt, overviewRows, reportLine } from './companionChatLayout.ts';
import { QUEUED_JOB } from './companionJobs.ts';
import type { ChatJob } from './companionReplyState.ts';

export const GENERAL = 'general';

export interface ThreadRow {
  id: string;
  title: string;
  job: ChatJob | null;
  state: TrayState | 'idle' | 'queued';
  lastAt: number;
  preview: string;
  fresh: number;
  today: boolean;
  lane: number | null;
}

export interface CompanionThreads {
  rows: ThreadRow[];
  groups: TrayGroups<ChatJob, CompanionQuestion>;
  counts: Record<TrayState, number>;
}

function preview(item: RenderItem): string {
  switch (item.kind) {
    case 'user': return reportLine(item) ?? parseCompanionReply(item.text)?.text ?? item.text;
    case 'text': return item.text;
    case 'command': return `${item.name} ${item.args}`;
    case 'companion-relay': return item.relay.text;
    case 'companion-card': return item.card.title;
    default: return '';
  }
}

/** Keep the virtualised general chat intact. Job threads carry messages, not the calls that attributed them. */
export function threadItems(items: readonly RenderItem[], tags: readonly (string | readonly string[] | null)[], starts: ReadonlyMap<string, string>, about: ReadonlyMap<string, readonly string[]>) {
  const byId = new Map<string, RenderItem[]>();
  const lastAt = new Map<string, number>();
  const general = overviewRows(items, tags, starts, about);
  const kept = new Set(general.map((item) => item.key));
  const add = (id: string, item: RenderItem) => {
    let list = byId.get(id);
    if (!list) byId.set(id, list = []);
    list.push(item);
    const at = itemAt(item);
    if (at === null) return;
    lastAt.set(id, Math.max(at, lastAt.get(id) ?? 0));
  };
  items.forEach((item, i) => {
    if (!isMessage(item)) return;
    if (kept.has(item.key)) return add(GENERAL, item);
    const tag = tags[i];
    for (const id of about.get(item.key) ?? (typeof tag === 'string' ? [tag] : tag ?? [])) add(id, item);
  });
  return { general, byId, lastAt };
}

/** The inbox order and the board are two views of the same jobs. Only real sessions enter the state groups. */
export function companionThreads(overview: ReturnType<typeof threadItems>, jobs: readonly ChatJob[], queued: ReadonlyMap<string, { title: string; at: number }>, seen: SeenMap, questions: readonly CompanionQuestion[], name: string, running: boolean, now: number): CompanionThreads {
  const day = startOfDay(now);
  const row = (id: string, title: string, state: ThreadRow['state'], at: number, job: ChatJob | null): ThreadRow => {
    const messages = overview.byId.get(id) ?? [];
    const lastAt = Math.max(overview.lastAt.get(id) ?? 0, at);
    const latest = messages.at(-1);
    const fresh = messages.filter((item) => (itemAt(item) ?? 0) > (seen[id] ?? 0)).length;
    return { id, title, state, job, lastAt, today: lastAt >= day, fresh, lane: job?.lane ?? null, preview: latest ? preview(latest).trim().split('\n')[0]! : '' };
  };
  const rows = jobs.map((job) => row(job.id, job.title, job.state, job.at, job));
  rows.push(row(GENERAL, `You and ${name}`, running ? 'running' : 'idle', 0, null));
  for (const [key, { title, at }] of queued) rows.push(row(`${QUEUED_JOB}${key}`, title, 'queued', at, null));
  // The chat with the companion is never done: it leads, whatever its state or time. The jobs follow by activity.
  rows.sort((a, b) => Number(b.id === GENERAL) - Number(a.id === GENERAL) || b.lastAt - a.lastAt);
  const groups = trayGroups(jobs, questions.filter((q) => q.state !== 'answered').map((q) => ({ ...q, later: q.state === 'later' })), day);
  return { rows, groups, counts: trayCounts(groups) };
}

/** Freeze the boundary for this visit so marking a thread seen doesn't fold what you're reading. */
export function threadBoundary(messages: readonly RenderItem[], seen: number) {
  const first = messages.findIndex((item) => (itemAt(item) ?? 0) > seen);
  const earlier = first < 0 ? Math.max(0, messages.length - 3) : first;
  return { earlier, fresh: first < 0 ? 0 : messages.length - first, key: messages[earlier]?.key };
}
