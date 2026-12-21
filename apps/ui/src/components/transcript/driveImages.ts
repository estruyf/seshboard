import type { Nodes, Root } from 'mdast';
import { drivePathInMarkdown } from '@seshboard/protocol/client';

/**
 * Keeps the Windows path of an image (`![x](C:\repo\.out\a.png)`) whole. Markdown drops the backslashes it takes for
 * escapes, and react-markdown writes the rest as `%5C`, which no longer reads as a path (`isLocalImage`); with `/` it is
 * the same file. A definition too (`[x]: C:\a.png`), which an image can refer to.
 */
export function remarkDriveImages() {
  return (tree: Root, file: { toString(): string }) => {
    const text = file.toString();
    const walk = (node: Nodes) => {
      if (node.type === 'image' || node.type === 'definition') {
        const source = text.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
        const path = drivePathInMarkdown(source, node.url);
        if (path) node.url = path.replace(/\\/g, '/');
      } else if ('children' in node) node.children.forEach(walk);
    };
    walk(tree);
  };
}
