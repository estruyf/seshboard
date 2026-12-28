import type { ChatItem, CompanionStarted, PlainTool, ThreadJob } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';

/*
 * A companion's conversation as its threads read it (`readThreads`): the items of a session here or on a paired
 * computer, one by one. Pure, so tests import it.
 */

/** A tool call as the shared, plain readers take it. */
export const plainTool = (item: Extract<DisplayItem, { kind: 'tool' }>): PlainTool => ({ id: item.id, name: item.name, input: item.input, result: item.result && { text: item.result.text, isError: item.result.isError } });

function chatItem(item: RenderItem): ChatItem[] {
  if (item.kind === 'activity') return item.items.flatMap(chatItem);
  const base = { key: item.key, at: item.at };
  switch (item.kind) {
    case 'user':
      return [item.subagent ? { ...base, as: 'other' } : { ...base, as: 'message', text: item.text, ...(item.peer ? { peer: true } : {}) }];
    case 'command':
      return [{ ...base, as: 'message', text: `${item.name} ${item.args}`.trim() }];
    case 'text':
      return [item.subagent ? { ...base, as: 'other' } : { ...base, as: 'companion', text: item.text }];
    case 'thinking':
      return [{ ...base, as: 'work' }];
    case 'tool':
      return [item.subagent ? { ...base, as: 'other' } : { ...base, as: 'work', tool: plainTool(item), doneAt: item.result?.at ?? null }];
    case 'companion-card':
      return [{ ...base, as: 'card' }];
    case 'companion-relay':
      return [{ ...base, as: 'relay', text: item.relay.text, job: item.relay.sessionId }];
    // Your answers to its permissions, and what you asked other companions from here: always in the chat, in no thread.
    case 'companion-question':
    case 'companion-ask':
      return [];
    default:
      return [{ ...base, as: 'other' }];
  }
}

export const chatItems = (items: readonly RenderItem[]): ChatItem[] => items.flatMap(chatItem);

/** The key the threads know a row by: a run of steps goes by its first one. */
export const threadKey = (item: RenderItem): string => (item.kind === 'activity' ? (item.items[0]?.key ?? item.key) : item.key);

/** The sessions a companion started, as its threads take them. */
export const threadJobs = (started: readonly Pick<CompanionStarted, 'sessionId' | 'title' | 'startedAt'>[]): ThreadJob[] => started.map((s) => ({ id: s.sessionId, title: s.title, startedAt: s.startedAt }));
