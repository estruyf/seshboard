import { useMemo } from 'react';
import { textLinks } from '@seshboard/protocol/client';

/**
 * Text you typed, as written, with its web addresses as links (`textLinks`). For a message shown as plain text rather
 * than Markdown. A link opens as one in Claude's answers does: main sends http(s) links to the browser.
 */
export function LinkedText({ text }: { text: string }) {
  const parts = useMemo(() => textLinks(text), [text]);
  return parts.map((part, i) =>
    part.type === 'link' ? (
      <a key={i} href={part.href} target="_blank" rel="noreferrer" className="text-link underline decoration-link/40 underline-offset-2" data-text-link>
        {part.text}
      </a>
    ) : (
      part.text
    ),
  );
}
