/*
 * A reply to one message in a companion's chat (#424, board 10): your words with a quote of the message you mean, yours
 * or the companion's (one of its answers, or a session update). It travels in the prompt itself, like an agent message,
 * so it survives a restart and the companion reads which job you mean. Plain TypeScript, so the engine, the windows and
 * the remote app share it.
 */

/** The job a message is about: a session the companion started. */
export interface ReplyJob {
  sessionId: string;
  title: string;
}

/** What a reply quotes. */
export interface ReplyTarget {
  /**
   * The quoted item's key in the chat (`DisplayItem.key`: the transcript entry's uuid, `:<block>` for a reply's part).
   * Null for a message about a job that quotes nothing (sent from the job's thread, board 14): it then has a `job`.
   */
  key: string | null;
  /** Whose message it is: yours, or the companion's (its answers and the session updates it got). */
  who: 'you' | 'companion';
  job: ReplyJob | null;
  /** Its first 200 characters, on one line, without markdown (`replyExcerpt`), or the part of it you selected. */
  excerpt: string;
}

export interface CompanionReply {
  to: ReplyTarget;
  text: string;
  /** Sent from a thread with Also send to chat: the chat shows it too, with a small link back to the thread. */
  overview?: boolean;
}

/** The first words of every reply's prompt. */
export const COMPANION_REPLY_PREFIX = 'Replying to ';

/** The first words of a message about a job that quotes nothing (from the job's thread). */
export const COMPANION_JOB_PREFIX = 'About the job ';

/** How long an excerpt is at most. */
export const REPLY_EXCERPT_LENGTH = 200;

/** How long a part you selected is at most, as a reply's quote: its reader sees no more of it than the quote. */
export const REPLY_PART_LENGTH = 1_000;

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** A message's first 200 characters on one line, without markdown: what a quote shows. */
export function replyExcerpt(text: string, length = REPLY_EXCERPT_LENGTH): string {
  const plain = text
    // Code fences and the reply's own tags go; the code in them stays.
    .replace(/^\s*(```|~~~).*$/gm, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, ' ')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, '$1$2');
  return oneLine(plain).slice(0, length).trim();
}

/** The head the model reads: whose message, and about which job. */
function head(to: ReplyTarget): string {
  const job = to.job ? `"${oneLine(to.job.title).slice(0, 200)}" (session ${to.job.sessionId})` : null;
  if (to.who === 'companion') return job ? `${COMPANION_REPLY_PREFIX}your update on ${job}:` : `${COMPANION_REPLY_PREFIX}your message:`;
  return job ? `${COMPANION_REPLY_PREFIX}my message about ${job}:` : `${COMPANION_REPLY_PREFIX}my earlier message:`;
}

/** An id as the comment holds it: no spaces, nothing that ends the comment. */
const safeId = (id: string) => id.replace(/\s|-->/g, '');

/**
 * The prompt for a reply: a head the model reads plainly, the quote, then your words. The head line ends in a comment
 * with the quoted item's key and the job's session id, so the windows read them back without changing what the model
 * reads:
 *
 * ```
 * Replying to your update on "Fix login redirect" (session 8f2c…): <!-- reply-to key=… job=8f2c… -->
 * > Finished. PR #212 opened, 2 tests added, all green.
 *
 * Can it also cover the expired-token case?
 * ```
 */
export function writeCompanionReply({ to, text, overview }: CompanionReply): string {
  // About a job, quoting nothing (from its thread): its head and your words.
  if (to.key === null) {
    if (!to.job) return text.trim();
    return `${COMPANION_JOB_PREFIX}"${oneLine(to.job.title).slice(0, 200)}" (session ${to.job.sessionId}): <!-- reply-to job=${safeId(to.job.sessionId)}${overview ? ' overview' : ''} -->\n\n${text.trim()}`;
  }
  const job = to.job ? ` job=${safeId(to.job.sessionId)}` : '';
  // Whoever made the target cut a whole message already; a part you selected goes out in full.
  const excerpt = replyExcerpt(to.excerpt, REPLY_PART_LENGTH);
  return `${head(to)} <!-- reply-to key=${safeId(to.key)}${job}${overview ? ' overview' : ''} -->\n>${excerpt ? ` ${excerpt}` : ''}\n\n${text.trim()}`;
}

const HEAD = /^Replying to (your update on|your message|my message about|my earlier message)(?: "(.*)" \(session ([^()\s]+)\))?: <!-- reply-to key=(\S+)(?: job=(\S+))?( overview)? -->$/;

const JOB_HEAD = /^About the job "(.*)" \(session ([^()\s]+)\): <!-- reply-to job=(\S+)( overview)? -->$/;

/** The reply in a prompt, or null when it is a plain message. */
export function parseCompanionReply(prompt: string): CompanionReply | null {
  if (prompt.startsWith(COMPANION_JOB_PREFIX)) {
    const lines = prompt.split('\n');
    const match = JOB_HEAD.exec(lines[0]!.trimEnd());
    if (!match || (lines[1] ?? '') !== '') return null;
    const [, title, , sessionId, overview] = match;
    return { to: { key: null, who: 'you', job: { sessionId: sessionId!, title: title! }, excerpt: '' }, text: lines.slice(2).join('\n').trim(), ...(overview ? { overview: true } : {}) };
  }
  if (!prompt.startsWith(COMPANION_REPLY_PREFIX)) return null;
  const lines = prompt.split('\n');
  const match = HEAD.exec(lines[0]!.trimEnd());
  if (!match) return null;
  const [, phrase, title, headJob, key, commentJob, overview] = match;
  const withJob = phrase === 'your update on' || phrase === 'my message about';
  // The comment's job is the one the windows trust; the head's says the same for the model.
  const sessionId = commentJob ?? headJob ?? null;
  if (withJob !== (title !== undefined) || (withJob && !sessionId)) return null;
  const quote = lines[1] ?? '';
  if (!quote.startsWith('>')) return null;
  return {
    to: {
      key: key!,
      who: phrase!.startsWith('your') ? 'companion' : 'you',
      job: withJob ? { sessionId: sessionId!, title: title! } : null,
      excerpt: quote.replace(/^>\s?/, '').trim(),
    },
    text: lines.slice(2).join('\n').trim(),
    ...(overview ? { overview: true } : {}),
  };
}
