import type { Blockquote, Paragraph, Root, RootContent } from 'mdast';
import { HIGHLIGHT_MARKER, highlightTitle } from '@seshboard/protocol/client';

export const ALERT_KINDS = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

/** The title line of each of GitHub's kinds. */
export const ALERT_TITLES: Record<AlertKind, string> = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };

/** The title line of a block: GitHub's own, or one made from its token (the app shows its block's own name over it). */
const titleOf = (kind: string): string => ALERT_TITLES[kind as AlertKind] ?? highlightTitle(kind);

/** The block a blockquote starts, lower case, or null; the marker is cut out of its first text. */
function alertOf(quote: Blockquote): string | null {
  const first = quote.children[0];
  if (first?.type !== 'paragraph') return null;
  const text = first.children[0];
  if (text?.type !== 'text') return null;
  const match = HIGHLIGHT_MARKER.exec(text.value);
  if (!match) return null;
  // The line break after the marker goes with it.
  text.value = text.value.slice(match[0].length).replace(/^\r?\n/, '');
  if (!text.value) first.children.shift();
  // A soft break right after the marker (`> [!NOTE]` then `> text`) leaves the text starting on its own line.
  if (first.children[0]?.type === 'break') first.children.shift();
  if (first.children.length === 0) quote.children.shift();
  return match[1]!.toLowerCase();
}

function visit(nodes: RootContent[]): void {
  for (const node of nodes) {
    if (node.type === 'blockquote') {
      const kind = alertOf(node);
      if (kind) {
        const title: Paragraph = { type: 'paragraph', children: [{ type: 'text', value: titleOf(kind) }], data: { hProperties: { dataAlertTitle: '' } } };
        node.children.unshift(title);
        node.data = { ...node.data, hProperties: { dataAlert: kind } };
      }
    }
    if ('children' in node) visit(node.children as RootContent[]);
  }
}

/**
 * GitHub's alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`) and every other block a reply
 * may use (Highlights in replies: `[!DELETED]`, `[!DECISION]`, your own): the blockquote gets `data-alert="deleted"`
 * and a title line, and the marker is taken out of the text. The app draws each kind it knows with its icon and colour
 * (`HighlightQuote`), and any other as a plain note. A blockquote without a marker is left alone.
 */
export function remarkAlerts() {
  return (tree: Root) => visit(tree.children);
}
