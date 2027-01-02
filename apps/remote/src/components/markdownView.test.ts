import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The components read the browser at load.
vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: () => {} }), addEventListener: () => {} });
const { Markdown } = await import('./Markdown.tsx');

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe('a reply on the phone', () => {
  it('colours only the label of Next step, and its text runs on from it', () => {
    const html = render('> [!NEXT]\n> When Check ends, I publish.\n>\n> Then:\n> - I report.');
    expect(html).toMatch(/<div data-alert="next"[^>]*><span data-next-label[^>]*text-link[^>]*><svg[\s\S]*?<\/svg>Next:<\/span> <p>When Check ends/);
    expect(html.match(/text-link/g)).toHaveLength(1);
    expect(html).toMatch(/<\/p><p>Then:<\/p><ul/);
  });

  it('breaks code and paths only when they are longer than a line', () => {
    const html = render('On `dev`, in `SESHBOARD_DATA_DIR`, see `src/a.ts` and src/webhooks/router.ts.');
    expect(html).toContain('wrap-anywhere');
    expect(html).not.toContain('break-all');
  });
});
