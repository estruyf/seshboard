import { parseGithubBlocks, phoneJobCalls, simpleNotice, simplePrompt, simpleStream, withoutContext, type BlockedNotice, type PhoneJob, type PhoneStartedSession, type PlainJob, type PlainPlaces, type RemoteCompanion, type SimpleQuestion, type SimpleRow, type SimpleSource } from '@seshboard/protocol/remote-client';
import { phoneJobState } from './companionReplies.ts';
import type { TranscriptItem } from './steps.ts';

/*
 * A Simple chat companion's conversation on the phone: the same stream as on the computer (`simpleStream`), from the
 * phone's own items. Pure, with tests.
 */

/** What a row draws: an item of the conversation (a run's steps one by one), or what Seshboard stopped. */
export type SimplePhoneItem = TranscriptItem | { kind: 'blocked'; key: string; notice: BlockedNotice };
export type SimplePhoneRow = SimpleRow<SimplePhoneItem>;

type Results = ReadonlyMap<string, { text: string; isError: boolean }>;

/** A session that waits in the queue, until it starts: known by the call that asked for it. */
const QUEUED = 'queued:';

/** What your message says in its bubble: your words, without what Seshboard put around them. Null for one that isn't yours. */
export function simpleWords(item: Extract<TranscriptItem, { kind: 'message' }>): { text: string; pictures: number; attached: string[] } | null {
  const raw = item.message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
  const said = simplePrompt(raw);
  if (said === null) return null;
  return { text: withoutContext(said), pictures: item.message.blocks.filter((b) => b.type === 'image').length, attached: parseGithubBlocks(said).blocks.map((b) => `#${b.number} ${b.title}`) };
}

/** An item as the stream takes it; a run gives one per step, so each call can be a job, a question or a canvas's change. */
function sourcesOf(item: TranscriptItem, results: Results, at: number | null, blocked: ReadonlyMap<string, BlockedNotice>): Array<SimpleSource<SimplePhoneItem>> {
  const base = { key: item.key, at, item };
  switch (item.kind) {
    case 'message':
      return [{ ...base, as: simpleWords(item) ? 'you' : 'hidden', starts: true }];
    case 'text':
      return [{ ...base, as: 'companion' }];
    case 'notice': {
      const text = simpleNotice(item.text);
      return [text ? { ...base, as: 'note', text } : { ...base, as: 'hidden' }];
    }
    case 'thinking':
      return [{ ...base, as: 'work' }];
    case 'image':
    case 'visual':
      return [{ ...base, as: 'keep' }];
    case 'run':
      return item.steps.flatMap((step, i): Array<SimpleSource<SimplePhoneItem>> => {
        const key = stepKey(item.key, i);
        const one: SimplePhoneItem = { kind: 'run', key, steps: [step] };
        if (step.type !== 'tool_use') return [{ key, at, item: one, as: 'work' }];
        const result = results.get(step.id);
        const stopped = blocked.get(step.id);
        return [
          { key, at, item: one, as: 'work', tool: { id: step.id, name: step.name, input: step.input, result: result ? { text: result.text, isError: result.isError } : null } },
          ...(stopped ? [{ key: stopped.key, at, item: { kind: 'blocked' as const, key: stopped.key, notice: stopped }, as: 'keep' as const }] : []),
        ];
      });
  }
}

const stepKey = (run: string, index: number) => `${run}#${index}`;

export interface SimplePhoneOptions {
  companion: Pick<RemoteCompanion, 'started' | 'startedSessions' | 'questions'>;
  results: Results;
  places: PlainPlaces;
  opened: ReadonlySet<string>;
  blocked: readonly BlockedNotice[];
  /** When an item came. */
  timeOf: (key: string) => number | null;
}

/** The conversation as rows, and the sessions that still wait in the queue, by their job id. */
export function simplePhoneRows(items: readonly TranscriptItem[], options: SimplePhoneOptions): { rows: SimplePhoneRow[]; queued: ReadonlyMap<string, string> } {
  const { companion, results } = options;
  const known: readonly PhoneStartedSession[] = companion.startedSessions ?? [];
  const calls = phoneJobCalls(items, companion.started, results, known);
  const jobs = new Map<string, string>();
  const queued = new Map<string, string>();
  for (const item of items) {
    if (item.kind !== 'run') continue;
    item.steps.forEach((step, i) => {
      if (step.type !== 'tool_use') return;
      const title = calls.queued.get(step.id);
      const job = calls.begun.get(step.id) ?? (title !== undefined ? QUEUED + step.id : null);
      if (job) jobs.set(stepKey(item.key, i), job);
      if (title !== undefined) queued.set(QUEUED + step.id, title);
    });
  }
  // Older pages come on request: a job from before what is loaded has its line there, not at the top of this one.
  const from = items.map((item) => options.timeOf(item.key)).find((at) => at !== null) ?? Infinity;
  const called = new Set(jobs.values());
  const blocked = new Map(options.blocked.map((notice) => [notice.callId, notice]));
  const rows = simpleStream(
    items.flatMap((item) => sourcesOf(item, results, options.timeOf(item.key), blocked)),
    {
      places: options.places,
      opened: options.opened,
      jobs,
      looseJobs: known.filter((s) => !called.has(s.id) && s.startedAt >= from).map((s) => ({ id: s.id, at: s.startedAt })),
      questions: (companion.questions ?? []).map((q): SimpleQuestion => ({ ...q })),
    },
  );
  return { rows, queued };
}

/** A job's status line on the phone: from the list, a queued start, or what the computer heard of one that runs elsewhere. */
export function simplePhoneJob(id: string, jobs: readonly PhoneJob[], queued: ReadonlyMap<string, string>, companion: Pick<RemoteCompanion, 'startedSessions'>): (PlainJob & { at: number }) | null {
  const waits = queued.get(id);
  if (waits !== undefined) return { id, title: waits, state: 'running', failed: false, at: 0 };
  const listed = jobs.find((job) => job.id === id);
  if (listed) return { id, title: listed.title, state: listed.state, failed: listed.status === 'error', summary: listed.summary, at: listed.summary?.at ?? listed.at };
  const known = companion.startedSessions?.find((s) => s.id === id);
  if (!known) return null;
  const there = known.computer;
  const status = there?.asking ? 'needs-you' : (there?.status ?? 'idle');
  return { id, title: known.title, state: phoneJobState(status, known.followUp !== undefined, known.doneAt !== undefined), failed: status === 'error', summary: known.summary ?? null, at: known.summary?.at ?? there?.updatedAt ?? known.startedAt };
}

/** A turn's steps back in runs, as Detailed draws them: what a turn's Details show. */
export function simpleTurnItems(items: readonly SimplePhoneItem[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  for (const item of items) {
    if (item.kind === 'blocked') continue;
    const last = out.at(-1);
    if (item.kind === 'run' && last?.kind === 'run') out[out.length - 1] = { ...last, steps: [...last.steps, ...item.steps] };
    else out.push(item);
  }
  return out;
}

/** The room above a row, as on the computer: one side's bubbles close together, a plain line close to what it belongs to. */
export function simplePhoneGap(row: SimplePhoneRow, before: SimplePhoneRow | undefined): string {
  if (!before) return '';
  if (row.kind === 'bubble' || row.kind === 'question') return before.kind === 'plain' && !(row.kind === 'bubble' && row.side === 'you') ? 'mt-1.5' : row.first ? 'mt-4' : 'mt-1';
  return row.kind === 'plain' || row.kind === 'job' || row.kind === 'details' ? 'mt-2' : 'mt-4';
}
