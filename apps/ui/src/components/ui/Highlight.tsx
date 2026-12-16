import type { ReactNode } from 'react';

/** The letters of `text` at `indices` in the readable accent, the rest as is. */
export function Highlight({ text, indices, className = '', mark = 'text-accent-ink' }: { text: string; indices: readonly number[]; className?: string; /** How a matched run looks. */ mark?: string }) {
  if (indices.length === 0) return <span className={className}>{text}</span>;
  const marked = new Set(indices);
  const parts: ReactNode[] = [];
  let run = '';
  let runMarked = false;
  const flush = (key: number) => {
    if (!run) return;
    parts.push(runMarked ? <span key={key} className={mark}>{run}</span> : run);
    run = '';
  };
  text.split('').forEach((char, i) => {
    if (marked.has(i) !== runMarked) {
      flush(i);
      runMarked = marked.has(i);
    }
    run += char;
  });
  flush(text.length);
  return <span className={className}>{parts}</span>;
}
