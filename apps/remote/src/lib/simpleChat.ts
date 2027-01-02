import { bubbleQuote, choicesInOrder, isDutyResult, parseCanvasMessage, type CanvasMessageView, parseGithubBlocks, readThreads, simpleNotice, simplePrompt, simpleStream, withoutContext, type BlockedNotice, type PhoneJob, type PlainJob, type PlainPlaces, type RemoteCompanion, type RemoteCompanionCard, type ReplyTarget, type SimpleQuestion, type SimpleRow, type SimpleSource } from '@seshboard/protocol/remote-client';
import { chatItems, stepKey, threadJobs, type Results } from './chatItems.ts';
import { phoneJobState } from './companionReplies.ts';
import type { TranscriptItem } from './steps.ts';

/*
 * A Simple chat companion's conversation on the phone: the same stream as on the computer (`simpleStream`), from the
 * phone's own items. Pure, with tests.
 */

/** What a row draws: an item of the conversation (a run's steps one by one), what Seshboard stopped, or one of the companion's cards. */
export type SimplePhoneItem = TranscriptItem | { kind: 'blocked'; key: string; notice: BlockedNotice } | { kind: 'card'; key: string; card: RemoteCompanionCard };
export type SimplePhoneRow = SimpleRow<SimplePhoneItem>;

/** What your message says in its bubble: your words, without what Seshboard put around them, and the message they answer. Null for one that isn't yours. */
export function simpleWords(item: Extract<TranscriptItem, { kind: 'message' }>): { text: string; pictures: number; attached: string[]; quote: ReplyTarget | null; /** The canvas you sent it from (`host.send`). */ canvas: CanvasMessageView | null; /** As it went out, for a reply to it. */ sent: string } | null {
  const raw = item.message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
  const said = simplePrompt(raw);
  if (said === null) return null;
  return { text: withoutContext(said), pictures: item.message.blocks.filter((b) => b.type === 'image').length, attached: parseGithubBlocks(said).blocks.map((b) => `#${b.number} ${b.title}`), quote: bubbleQuote(raw), canvas: parseCanvasMessage(raw), sent: raw };
}

/** An item as the stream takes it; a run gives one per step, so each call can be a job, a question or a canvas's change. */
function sourcesOf(item: TranscriptItem, results: Results, at: number | null, blocked: ReadonlyMap<string, BlockedNotice>): Array<SimpleSource<SimplePhoneItem>> {
  const base = { key: item.key, at, item };
  switch (item.kind) {
    case 'message': {
      const words = simpleWords(item);
      return [words ? { ...base, as: 'you', starts: true, text: words.sent } : { ...base, as: 'hidden', starts: true }];
    }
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

export interface SimplePhoneOptions {
  companion: Pick<RemoteCompanion, 'started' | 'startedSessions' | 'questions'>;
  results: Results;
  places: PlainPlaces;
  opened: ReadonlySet<string>;
  blocked: readonly BlockedNotice[];
  /** When an item came. */
  timeOf: (key: string) => number | null;
  /** Its cards that aren't pinned over the chat: each in its place by time. */
  cards?: readonly RemoteCompanionCard[];
  /** Older messages are left to load: a card from before the first one here waits for them. */
  hasMore?: boolean;
}

/** The conversation with its cards put in: each before the first message newer than it, the newest at the end. */
function withCards(sources: ReadonlyArray<SimpleSource<SimplePhoneItem>>, cards: readonly RemoteCompanionCard[], hasMore: boolean): Array<SimpleSource<SimplePhoneItem>> {
  const from = hasMore ? (sources.find((s) => s.at !== null)?.at ?? Infinity) : -Infinity;
  const queue = cards.filter((card) => card.at >= from).sort((a, b) => a.at - b.at).map((card): SimpleSource<SimplePhoneItem> & { at: number } => ({ key: `companion-card:${card.id}`, at: card.at, item: { kind: 'card', key: `companion-card:${card.id}`, card }, ...(isDutyResult(card) ? { as: 'companion' as const, apart: true as const } : { as: 'keep' as const }) }));
  const out: Array<SimpleSource<SimplePhoneItem>> = [];
  for (const source of sources) {
    while (queue.length && source.at !== null && queue[0]!.at < source.at) out.push(queue.shift()!);
    out.push(source);
  }
  return [...out, ...queue];
}

/** The conversation as rows, and the sessions that still wait in the queue, by their job id. */
export function simplePhoneRows(items: readonly TranscriptItem[], options: SimplePhoneOptions): { rows: SimplePhoneRow[]; queued: ReadonlyMap<string, string> } {
  const { companion, results } = options;
  const asks = readThreads(chatItems(items, results, options.timeOf), threadJobs(companion));
  const blocked = new Map(options.blocked.map((notice) => [notice.callId, notice]));
  const rows = simpleStream(
    withCards(items.flatMap((item) => sourcesOf(item, results, options.timeOf(item.key), blocked)), options.cards ?? [], options.hasMore ?? false),
    {
      places: options.places,
      opened: options.opened,
      asks,
      questions: (companion.questions ?? []).map((q): SimpleQuestion => ({ ...q, choices: choicesInOrder(q) })),
    },
  );
  return { rows, queued: new Map([...asks.queued].map(([id, start]) => [id, start.title])) };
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
    if (item.kind === 'blocked' || item.kind === 'card') continue;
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
