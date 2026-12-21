import { createContext, type ReactNode } from 'react';
import { namedJobs, type ThreadJob } from '@seshboard/protocol/client';

/*
 * The sessions a companion's message names, as chips in its text (board 22). A rehype plugin that runs after the text
 * is sanitised: it wraps each name in a span that says which session it is, and the renderers draw it with the context's chip. Names in code
 * and in links stay as they are. Pure, so tests import it.
 */

interface Node {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

const SKIP = new Set(['code', 'pre', 'a', 'svg', 'math']);

/** `jobs`: the sessions it started, read once per run so one plugin serves every message. */
export function rehypeSessionNames(options: { jobs: readonly ThreadJob[] }) {
  return (tree: Node): void => {
    if (!options.jobs.length) return;
    const visit = (node: Node) => {
      if (!node.children || (node.tagName && SKIP.has(node.tagName))) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== 'text' || !child.value) {
          visit(child);
          return [child];
        }
        const named = namedJobs(child.value, options.jobs);
        if (!named.length) return [child];
        const out: Node[] = [];
        let from = 0;
        for (const one of named) {
          if (one.from > from) out.push({ type: 'text', value: child.value.slice(from, one.from) });
          out.push({ type: 'element', tagName: 'span', properties: { dataSessionJob: one.id }, children: [{ type: 'text', value: child.value.slice(one.from, one.to) }] });
          from = one.to;
        }
        if (from < child.value.length) out.push({ type: 'text', value: child.value.slice(from) });
        return out;
      });
    };
    visit(tree);
  };
}

/** The sessions a text names and how one is drawn (`SessionNames` gives it); null where names stay words, as in every other conversation. */
export const SessionNamesContext = createContext<{ jobs: readonly ThreadJob[]; chip(job: string, children: ReactNode): ReactNode } | null>(null);
