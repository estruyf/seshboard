/*
 * Replying to one message in Simple chat, here, on a paired computer and on the phone: what a bubble's quote says, and
 * the prompt your words go in. The format is the companion chats' own (`companionReply.ts`), so a reply reads the same
 * in Detailed, where it is in that message's thread. Pure, without zod.
 */

import { parseCanvasMessage } from './canvasMessage.ts';
import { parseCompanionReply, REPLY_PART_LENGTH, replyExcerpt, writeCompanionReply, type ReplyTarget } from './companionReply.ts';
import { parseGithubBlocks, withoutContext } from './githubContext.ts';
import { isAbsolutePath } from './paths.ts';
import { simplePrompt } from './simpleChat.ts';

/** A bubble, as a reply to it needs it. */
export interface RepliedBubble {
  /** Its item's key, the same on every device. */
  key: string;
  side: 'you' | 'companion';
  /** Its words: yours as they were sent, or the companion's. */
  text: string;
  /** How many pictures went with it. */
  pictures?: number;
}

/** A file in a message, as the box writes it: `@src/a.ts`, or `@"/a folder/b.pdf"`. */
const MENTION = /(^|\s)@(?:"([^"\n]+)"|(\S*[\\/.]\S*))/g;
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** Your words with each file by its name: its path says nothing in a quote. */
function filesByName(text: string): string {
  const only = !text.replace(MENTION, '').trim();
  if (only) return [...text.matchAll(MENTION)].map(([, , quoted, bare]) => nameOf(quoted ?? bare!)).join(', ');
  // Between words, `@types/node` can be a package: only what is a path for sure.
  return text.replace(MENTION, (whole: string, space: string, quoted: string | undefined, bare: string | undefined) => (quoted !== undefined || isAbsolutePath(bare!) || bare!.startsWith('~') ? space + nameOf(quoted ?? bare!) : whole));
}

/** What a quote of this bubble says: its words, else its pictures or what is attached to it. Never the quote it has itself. */
function quotedWords({ side, text, pictures = 0 }: RepliedBubble): string {
  const said = side === 'you' ? (simplePrompt(text) ?? text) : text;
  const words = replyExcerpt(side === 'you' ? filesByName(withoutContext(said)) : said);
  if (words) return words;
  if (pictures > 0) return pictures === 1 ? 'Picture' : `${pictures} pictures`;
  if (side === 'companion') return /!\[/.test(said) ? 'Picture' : '';
  return parseGithubBlocks(said).blocks.map((block) => `#${block.number} ${block.title}`).join(', ');
}

/** The message you reply to. Which session it is about isn't said: Simple chat has no sessions to name. */
export const replyToBubble = (bubble: RepliedBubble): ReplyTarget => ({ key: bubble.key, who: bubble.side, job: null, excerpt: quotedWords(bubble) });

/**
 * A reply to the part of a bubble you selected: the same target with only those words. Null for a selection too long to
 * go in a reply's quote whole (the plain Quote takes it), or without words.
 */
export function replyToPart({ key, side }: Pick<RepliedBubble, 'key' | 'side'>, selected: string): ReplyTarget | null {
  const excerpt = replyExcerpt(selected, REPLY_PART_LENGTH + 1);
  return excerpt && excerpt.length <= REPLY_PART_LENGTH ? { key, who: side, job: null, excerpt } : null;
}

/** What goes out for your words in the box: a reply to `to`, or the words alone. A command goes as it is. */
export const replyPrompt = (to: ReplyTarget | null, text: string): string => (to === null || text.trimStart().startsWith('/') ? text : writeCompanionReply({ to, text }));

/** What your message answers, for the quote in its bubble; null when it quotes nothing. */
export function bubbleQuote(text: string): ReplyTarget | null {
  const to = parseCompanionReply(text)?.to;
  return to && to.key !== null ? { ...to, job: null } : null;
}

/** Your words in a prompt, without the head and the quote of a reply, or what marks a canvas's message: for Up next and other lists of what you sent. */
export const replyWords = (text: string): string => parseCompanionReply(text)?.text ?? parseCanvasMessage(text)?.text ?? text;
