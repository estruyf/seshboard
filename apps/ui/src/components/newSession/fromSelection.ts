import { linkLabel, type ContextItem } from '@seshboard/protocol/client';
import type { SelectionOrigin } from '@seshboard/protocol/bridge';
import { asQuote } from '../composer/editing.ts';
import { fenceFor, isLongPaste, pastedItem, relativeTo } from '../composer/contextItems.ts';
import { padTag } from '../composer/tags.ts';

// New session from selection: text selected in a conversation, a file or a terminal becomes New session's prompt, for
// you to check and send. Pure, so the prompt and the project can be tested without the stores.

/** What the stores know about the session the text came from. */
export interface SelectionFacts {
  /** Its title, for the link's chip. */
  title: string;
  /** Its project (a worktree's main checkout, not the worktree), or its folder; null when neither is known. */
  projectRoot: string | null;
  /** Its folder, for a file's path relative to it. */
  cwd: string | null;
  /** A quick question: no project, so the picker opens. */
  question: boolean;
  /** A companion's own chat: the companion's name. Its folder is no project either. */
  companion: string | null;
  /** The file's language, for its fence. */
  language?: string;
}

/** What New session gets: the folder (null: the picker opens), the box's text and chips, and the session it goes under. */
export interface SelectionStart {
  root: string | null;
  /** The box's text: the quote, the line that says where it came from, and an empty line for what to do with it. */
  prompt: string;
  /** The linked session's chip, and a long selection's Pasted text. */
  context: ContextItem[];
  /** The session the new one goes under in the sidebar, once started. */
  parent: { sessionId: string; label: string } | null;
  /** The selection was too long for the box, so it went in as a Pasted text card. */
  long: boolean;
}

/** `text` in a fenced block, longer fences when it holds backticks. */
function fenced(text: string, language = ''): string {
  const fence = fenceFor(text);
  return `${fence}${language}\n${text.replace(/\s+$/, '')}\n${fence}`;
}

/** "lines 12-40", or "line 12". */
const linesWord = (lines: { start: number; end: number }) => (lines.start === lines.end ? `line ${lines.start}` : `lines ${lines.start}-${lines.end}`);

/**
 * The prompt for New session from `text`, selected where `origin` says. A conversation's text is a Markdown quote, as
 * Quote writes it; a file's or the terminal's a fenced block. Under it, one line says where it came from: the session as
 * a link (its chip and `@label`, so Claude gets its brief), a companion's chat by name, a file by its path and lines, or
 * the terminal. A selection longer than a paste the box keeps as text goes in as a Pasted text card, in the quote's place.
 * The project is the session's (its main checkout, not its worktree); a quick question or a companion's chat has none.
 */
export function selectionStart(text: string, origin: SelectionOrigin, facts: SelectionFacts): SelectionStart | null {
  const body = text.replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').replace(/\s+$/, '');
  if (!body.trim()) return null;
  const noProject = facts.question || facts.companion !== null;
  const root = noProject ? null : facts.projectRoot;
  const context: ContextItem[] = [];
  let from: string;
  let parent: SelectionStart['parent'] = null;
  if (origin.kind === 'file') {
    const path = relativeTo(origin.path, facts.cwd);
    from = `From \`${path}\`${origin.lines ? `, ${linesWord(origin.lines)}` : ''}`;
  } else if (origin.kind === 'terminal') {
    from = 'From the terminal';
  } else if (facts.companion !== null) {
    from = `From your chat with ${facts.companion}`;
  } else {
    const label = linkLabel(facts.title);
    context.push({ kind: 'session', sessionId: origin.sessionId, label });
    from = `From ${padTag(`@${label}`)}`;
    // Under its session in the sidebar, as a sub-session: not for a quick question, which isn't where the new one starts.
    if (!noProject) parent = { sessionId: origin.sessionId, label };
  }
  const long = isLongPaste(body);
  let block: string;
  if (long) {
    const paste = pastedItem(body, context);
    context.push(paste);
    block = padTag(`@${paste.label}`);
  } else block = origin.kind === 'session' ? asQuote(body) : fenced(body, origin.kind === 'file' ? (facts.language ?? '') : '');
  return { root, prompt: `${block}\n\n${from}\n\n`, context, parent, long };
}

/**
 * The prompt for New session on another computer (its own box, no chips): the quote and the session it came from by
 * name. A long selection stays whole there, since that box keeps a paste as text.
 */
export function remoteSelectionPrompt(text: string, title: string): string | null {
  const quote = asQuote(text);
  if (!quote || quote === '>') return null;
  return `${quote}\n\nFrom the session “${linkLabel(title)}”\n\n`;
}

/** What New session's box had, with `added` after it, a blank line between. */
export function withDraft(draft: string, added: string): string {
  const before = draft.replace(/\s+$/, '');
  return before ? `${before}\n\n${added}` : added;
}
