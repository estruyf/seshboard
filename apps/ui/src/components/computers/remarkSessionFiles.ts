import type { Parent, PhrasingContent, Root, RootContent } from 'mdast';
import { fileRefFromHref, fileRefInCode, findFileRefs, findSessionFiles, type FileRef } from '@seshboard/protocol/client';

/**
 * Marks the paths in another computer's text, so `RemoteText` can make them links that preview the file through that
 * computer. A path in a sentence becomes a `span` with `data-session-file`; inline code that is only a path gets the same
 * attribute. Code blocks stay as they are. Nothing is looked up here: the other computer decides what it gives.
 *
 * `asks`: that computer says which paths open (`files.resolve`), so everything with the shape of a path is marked:
 * relative ones in inline code and links (`src/a.ts:12`, `[a](src/a.ts)`), and files of any kind. Without it, only the
 * absolute paths to a file that previews (`findSessionFiles`), and links stay as they are.
 */
export function remarkSessionFiles(options: { asks?: boolean } = {}) {
  return (tree: Root) => mark(tree, options.asks ?? false);
}

/** The attributes a marked node renders with: the path, and the lines it named. */
export const SESSION_FILE_ATTRIBUTE = 'data-session-file';

/** The file a rendered node was marked with, or null. */
export function markedFile(props: object): FileRef | null {
  const of = props as Record<string, unknown>;
  const path = of[SESSION_FILE_ATTRIBUTE];
  if (typeof path !== 'string') return null;
  const line = Number(of[`${SESSION_FILE_ATTRIBUTE}-line`] ?? 0);
  const endLine = Number(of[`${SESSION_FILE_ATTRIBUTE}-end-line`] ?? 0);
  return { path, ...(line ? { line } : {}), ...(endLine ? { endLine } : {}) };
}

const attributes = ({ path, line, endLine }: FileRef) => ({ dataSessionFile: path, ...(line ? { dataSessionFileLine: line } : {}), ...(endLine ? { dataSessionFileEndLine: endLine } : {}) });

function mark(parent: Parent, asks: boolean): void {
  const next: RootContent[] = [];
  for (const node of parent.children) {
    if (node.type === 'text') next.push(...split(node.value, asks));
    else if (node.type === 'inlineCode') next.push(markCode(node, asks));
    else if (node.type === 'link') {
      const ref = asks ? fileRefFromHref(node.url) : null;
      // A link's text is the link's: the paths in it stay text.
      next.push(ref ? { type: 'emphasis', data: { hName: 'span', hProperties: attributes(ref) }, children: node.children } : node);
    } else {
      if ('children' in node && node.type !== 'linkReference') mark(node, asks);
      next.push(node);
    }
  }
  parent.children = next;
}

function markCode(node: Extract<PhrasingContent, { type: 'inlineCode' }>, asks: boolean): PhrasingContent {
  const ref = asks ? fileRefInCode(node.value) : onlyPath(node.value);
  return ref ? { ...node, data: { ...node.data, hProperties: { ...(node.data?.hProperties ?? {}), ...attributes(ref) } } } : node;
}

function onlyPath(value: string): FileRef | null {
  const [found] = findSessionFiles(value);
  return found && found.start === 0 && found.end === value.length ? { path: found.path } : null;
}

/** The text with each path in a `span` of its own (an emphasis node renamed, so its text stays as it is). */
function split(value: string, asks: boolean): PhrasingContent[] {
  const found: Array<FileRef & { start: number; end: number }> = asks ? findFileRefs(value) : findSessionFiles(value);
  if (!found.length) return [{ type: 'text', value }];
  const out: PhrasingContent[] = [];
  let at = 0;
  for (const { start, end, ...ref } of found) {
    if (start > at) out.push({ type: 'text', value: value.slice(at, start) });
    out.push({ type: 'emphasis', data: { hName: 'span', hProperties: attributes(ref) }, children: [{ type: 'text', value: value.slice(start, end) }] });
    at = end;
  }
  if (at < value.length) out.push({ type: 'text', value: value.slice(at) });
  return out;
}
