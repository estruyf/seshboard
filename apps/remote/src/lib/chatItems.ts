import { parsePeerMessage, type ChatItem, type RemoteCompanion, type ThreadJob } from '@seshboard/protocol/remote-client';
import type { TranscriptItem } from './steps.ts';

/*
 * A companion's conversation on the phone as its threads read it (`readThreads`), the same as on the computer. Pure,
 * with tests.
 */

export type Results = ReadonlyMap<string, { text: string; isError: boolean; /** When it came. */ at?: number | null }>;

/** A run's steps go one by one, so each call is known by itself. */
export const stepKey = (run: string, index: number): string => `${run}#${index}`;

/** The key the threads know an item by: a run goes by its first step. */
export const threadKey = (item: TranscriptItem): string => (item.kind === 'run' ? stepKey(item.key, 0) : item.key);

export function chatItems(items: readonly TranscriptItem[], results: Results, timeOf: (key: string) => number | null): ChatItem[] {
  return items.flatMap((item): ChatItem[] => {
    const base = { key: item.key, at: timeOf(item.key) };
    switch (item.kind) {
      case 'message': {
        const text = item.message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
        return [{ ...base, as: 'message', text, ...(parsePeerMessage(text) ? { peer: true } : {}) }];
      }
      case 'text':
        return [{ ...base, as: 'companion', text: item.text }];
      case 'thinking':
        return [{ ...base, as: 'work' }];
      case 'run':
        return item.steps.map((step, i): ChatItem => {
          const one = { ...base, key: stepKey(item.key, i) };
          if (step.type !== 'tool_use') return { ...one, as: 'work' };
          const result = results.get(step.id);
          return { ...one, as: 'work', tool: { id: step.id, name: step.name, input: step.input, result: result ? { text: result.text, isError: result.isError } : null }, doneAt: result?.at ?? null };
        });
      default:
        return [{ ...base, as: 'other' }];
    }
  });
}

/** The sessions the companion started. One the computer gave no details of is still known by its id. */
export function threadJobs(companion: Pick<RemoteCompanion, 'started' | 'startedSessions'>): ThreadJob[] {
  const known = companion.startedSessions ?? [];
  const ids = new Set(known.map((s) => s.id));
  return [...known.map((s) => ({ id: s.id, title: s.title, startedAt: s.startedAt })), ...companion.started.filter((id) => !ids.has(id)).map((id) => ({ id, title: '', startedAt: 0 }))];
}
