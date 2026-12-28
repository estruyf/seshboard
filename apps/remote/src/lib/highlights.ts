import { decisionReply } from '@seshboard/protocol/remote-client';
import { parseMarkdown, type Block, type Inline } from './markdown.ts';

/* What a block in a reply holds (Highlights in replies), read from its parsed text: a Decision's options, the files of What I changed. */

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
  return item.length === 1 && only?.type === 'paragraph' ? inlineText(only.children).trim() : null;
}

/**
 * Where in a Decision its options are: the first numbered list, when its items are these options (`openDecision`, as
 * written). -1 when they aren't, such as in an older Decision of the same reply: that list stays text.
 */
export function optionsAt(children: readonly Block[], options: readonly string[]): number {
  const at = children.findIndex((block) => block.type === 'list' && block.ordered);
  const list = children[at];
  if (list?.type !== 'list' || list.items.length !== options.length) return -1;
  // Read the same way, so only the words can differ. The words a button shows are `decisionReply`'s.
  return list.items.every((item, i) => {
    const words = itemText(item);
    return words !== null && words !== '' && words === itemText(parseMarkdown(options[i]!)) && decisionReply(options[i]!) !== '';
  })
    ? at
    : -1;
}

/** How many files What I changed names: the items of its list, or its lines when the agent wrote one per file without a list. */
export function changedFiles(children: readonly Block[]): number {
  const list = children.find((block) => block.type === 'list');
  if (list?.type === 'list') return list.items.length;
  return children.flatMap((block) => (block.type === 'paragraph' ? inlineText(block.children).split('\n') : [])).filter((line) => line.trim()).length;
}
