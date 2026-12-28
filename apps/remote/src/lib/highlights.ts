import { decisionReply, type CompanionStatus } from '@seshboard/protocol/remote-client';
import type { Block, Inline } from './markdown.ts';
import type { TranscriptItem } from './steps.ts';

/*
 * What a block in a reply holds (Highlights in replies), read from its parsed text: a Decision's options and the files of
 * What I changed. And which reply's Decision can be answered.
 */

const inlineText = (nodes: readonly Inline[]): string =>
  nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.text;
        case 'file':
          return node.link ? inlineText(node.link) : (node.text ?? node.path);
        case 'image':
          return node.alt;
        case 'br':
          return '\n';
        default:
          return inlineText(node.children);
      }
    })
    .join('');

/** The words of a list's item; null when it holds more than a line of text (a list in it, code), which a button would hide. */
function itemText(item: readonly Block[]): string | null {
  const only = item[0];
  return item.length === 1 && only?.type === 'paragraph' ? plain(inlineText(only.children)) : null;
}

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * Where in a Decision its options are: the first numbered list, when its items read as the buttons would (`openDecision`
 * without its Markdown, `decisionReply`). -1 when they don't: a button must never show or send other words than the list,
 * such as `init.py` for `__init__.py`, so that list stays text. The same rule as on the computer (`sameOptions`).
 */
export function optionsAt(children: readonly Block[], options: readonly string[]): number {
  const at = children.findIndex((block) => block.type === 'list' && block.ordered);
  const list = children[at];
  if (list?.type !== 'list' || list.items.length !== options.length) return -1;
  return list.items.every((item, i) => itemText(item) === plain(decisionReply(options[i]!))) ? at : -1;
}

/** Where in a reply its open Decision can be: its last one (`openDecision`), so an earlier one with the same options stays a list. */
export const lastDecisionAt = (blocks: readonly Block[]): number => blocks.findLastIndex((block) => block.type === 'alert' && block.token === 'DECISION');

/** What the view knows of a session when it decides whether its last reply waits for you. */
export interface WaitingSession {
  items: readonly TranscriptItem[];
  status: CompanionStatus | undefined;
  readOnly: boolean;
  /** Permission prompts, questions and plans that wait for an answer. */
  prompts: number;
  /** Messages in Up next: your answer may be one of them. */
  queued: number;
  /** The conversation is as the computer has it now; one kept from before a reconnect may end in a question answered since. */
  upToDate: boolean;
}

/** The key of the reply the session waits on you with, whose Decision can be answered; null while anything else is next. */
export function waitingReply({ items, status, readOnly, prompts, queued, upToDate }: WaitingSession): string | null {
  if (!upToDate || !status || readOnly || status === 'working' || status === 'needs-you' || prompts > 0 || queued > 0) return null;
  const last = items.findLast((item) => item.kind === 'text' || item.kind === 'message');
  return last?.kind === 'text' ? last.key : null;
}

/** How many files What I changed names: the items of its list, or its lines when the agent wrote one per file without a list. */
export function changedFiles(children: readonly Block[]): number {
  const list = children.find((block) => block.type === 'list');
  if (list?.type === 'list') return list.items.length;
  return children.flatMap((block) => (block.type === 'paragraph' ? inlineText(block.children).split('\n') : [])).filter((line) => line.trim()).length;
}
