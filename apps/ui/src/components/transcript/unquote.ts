import type { Blockquote, RootContent } from 'mdast';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { MARKDOWN_SYNTAX } from './escapeLoneTags.ts';

const processor = unified().use(remarkParse).use(MARKDOWN_SYNTAX);

/** A GitHub alert (`> [!NOTE]`): a callout, not a quote, so it stays as written. */
const ALERT = /^\[!(?:note|tip|important|warning|caution)\]/i;

const isAlert = (quote: Blockquote) => {
  const first = quote.children[0];
  const text = first?.type === 'paragraph' ? first.children[0] : undefined;
  return text?.type === 'text' && ALERT.test(text.value);
};

/** The blockquotes that are not inside another one, alerts left out. */
function outerQuotes(nodes: readonly RootContent[], found: Blockquote[]): Blockquote[] {
  for (const node of nodes) {
    if (node.type === 'blockquote') {
      if (!isAlert(node)) found.push(node);
    } else if ('children' in node) outerQuotes(node.children as RootContent[], found);
  }
  return found;
}

/**
 * A reply's Markdown as Copy puts it on the clipboard: a blockquote is the text it quotes, without its `> ` markers, so a
 * draft Claude wrote in a quote pastes as the draft. What is inside keeps its Markdown (paragraphs, lists and their
 * nesting, bold, code); a quote inside the quote and a GitHub alert stay quoted. Everything outside a quote is unchanged.
 */
export function unquoteMarkdown(markdown: string): string {
  if (!markdown.includes('>')) return markdown;
  const quotes = outerQuotes(processor.parse(markdown).children, []);
  if (quotes.length === 0) return markdown;
  const lines = markdown.split('\n');
  /** Lines (0-based) a blank line goes before: a quote right under a paragraph would join it once its markers are gone. */
  const blankBefore = new Set<number>();
  for (const quote of quotes) {
    const { start, end } = quote.position!;
    // Where the quote's `>` sits; what is before it on a line belongs to a list item around the quote.
    const column = start.column - 1;
    for (let line = start.line - 1; line < end.line; line++) {
      const text = lines[line]!;
      const prefix = text.slice(0, column);
      // A lazy line (a paragraph's next line without its `>`) has no marker to take off.
      if (line !== start.line - 1 && prefix.trim() !== '') continue;
      lines[line] = prefix + text.slice(column).replace(/^ {0,3}> ?/, '');
    }
    const above = lines[start.line - 2];
    if (above !== undefined && above.trim() !== '') blankBefore.add(start.line - 1);
  }
  return lines.flatMap((line, i) => (blankBefore.has(i) ? ['', line] : [line])).join('\n');
}
