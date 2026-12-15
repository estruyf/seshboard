import { useMemo } from 'react';
import { textLinks } from '@seshboard/protocol/remote-client';

/** Text you typed, as written, with its web addresses as links (`textLinks`), opened as links in Claude's answers are. */
export function LinkedText({ text }: { text: string }) {
  const parts = useMemo(() => textLinks(text), [text]);
  return parts.map((part, i) =>
    part.type === 'link' ? (
      <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="text-link underline decoration-link/40 underline-offset-2 hover:decoration-link" data-text-link>
        {part.text}
      </a>
    ) : (
      part.text
    ),
  );
}
