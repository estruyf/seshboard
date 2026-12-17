import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The renderer's code blocks bring in the app's stores, which read `window` and put the theme on the page when they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));
vi.mock('../../state/themeStore.ts', () => ({ useThemes: () => null }));
const { ReleaseNotes } = await import('./ReleaseNotes.tsx');

const render = (notes: string) => renderToStaticMarkup(createElement(ReleaseNotes, { notes, className: 'max-h-60' }));

describe('ReleaseNotes', () => {
  it('shows headings, lists and bold', () => {
    const html = render('### Added\n\n- **One.** First \\& only.\n- Two');
    expect(html).toContain('<h3>Added</h3>');
    expect(html).toMatch(/<ul>\s*<li><strong>One\.<\/strong> First &amp; only\.<\/li>\s*<li>Two<\/li>\s*<\/ul>/);
  });

  it('caps the text’s line, not the box that scrolls', () => {
    const [box, text] = [...render('Hi').matchAll(/class="([^"]*)"/g)].map((match) => match[1]!);
    expect(box).toContain('overflow-y-auto');
    expect(box).not.toContain('max-w');
    expect(text).toContain('max-w-[80ch]');
  });

  it('opens web links the app’s way, and no others', () => {
    const html = render('[web](https://x.dev) [script](javascript:alert(1)) [file](file:///etc/passwd)');
    expect(html).toMatch(/<a href="https:\/\/x\.dev" target="_blank" rel="noreferrer"/);
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it('renders no raw HTML and loads no image', () => {
    const html = render('<script>alert(1)</script>\n\n<img src="https://evil.dev/a.png" onerror="x()">\n\nA <b onclick="x()">b</b> ![pic](https://evil.dev/b.png)');
    expect(html).not.toMatch(/<(script|img|b)\b/);
    expect(html).not.toContain('evil.dev/b.png');
    expect(html).toContain('[pic]');
  });
});
