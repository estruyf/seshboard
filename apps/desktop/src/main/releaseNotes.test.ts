import { describe, expect, it } from 'vitest';
import { cleanReleaseNotes, RELEASE_NOTES_LIMIT } from './releaseNotes.ts';

const clean = (raw: unknown, limit?: number) => cleanReleaseNotes(raw, '1.6.0-beta.45', limit);
const MORE = '[See the full changelog](https://github.com/estruyf/seshboard/releases/tag/v1.6.0-beta.45)';

describe('release notes from GitHub’s HTML', () => {
  it('keeps headings, lists and bold', () => {
    const html = '<h3>Projects</h3><ul><li>A <strong>new</strong> view &amp; more</li><li>Fixes&nbsp;#4</li></ul><p>Thanks!</p>';
    expect(clean(html)).toBe('### Projects\n\n- A **new** view \\& more\n- Fixes #4\n\nThanks!');
  });

  it('puts a loose list’s text on the line of its dash, as in a tight one', () => {
    const loose = '<h3>Added</h3>\n<ul>\n<li>\n<p><strong>One.</strong> First.</p>\n</li>\n<li>\n<p><strong>Two.</strong> Second.</p>\n</li>\n</ul>\n<h3>Fixed</h3>\n<ul>\n<li>\n<p>Three.</p>\n</li>\n</ul>';
    const tight = '<h3>Added</h3>\n<ul>\n<li><strong>One.</strong> First.</li>\n<li><strong>Two.</strong> Second.</li>\n</ul>\n<h3>Fixed</h3>\n<ul>\n<li>Three.</li>\n</ul>';
    expect(clean(loose)).toBe('### Added\n\n- **One.** First.\n- **Two.** Second.\n\n### Fixed\n\n- Three.');
    expect(clean(tight)).toBe(clean(loose));
  });

  it('indents a nested list and a second paragraph under their item', () => {
    expect(clean('<ul><li>A<ul><li>B</li><li>C</li></ul></li><li>D</li></ul>')).toBe('- A\n  - B\n  - C\n- D');
    expect(clean('<ol><li><p>A</p><p>More</p></li><li><p>B</p></li></ol><p>End</p>')).toBe('1. A\n\n   More\n\n2. B\n\nEnd');
    // Without end tags, and with a list that ends around them.
    expect(clean('<ul><li>A<li>B</ul><p>End</p>')).toBe('- A\n- B\n\nEnd');
  });

  it('keeps code, line breaks and web links', () => {
    expect(clean('<p>Run <code>a `b` *c*</code><br>- or <a href="https://x.dev/a_(b)?c=1&amp;d=2">read_this</a></p>')).toBe('Run ``a `b` *c*``\\\n\\- or [read\\_this](https://x.dev/a_%28b%29?c=1\\&d=2)');
    expect(clean('<pre><code>a &lt; b\n  c\n</code></pre>')).toBe('```\na < b\n  c\n```');
  });

  it('drops scripts, images, unsafe links and every other tag', () => {
    expect(clean('<p onclick="x()">Hi<script>alert(1)</script><SCRIPT>alert(2)</SCRIPT><style>p{}</style><!-- <b>no</b> --></p>')).toBe('Hi');
    expect(clean('<p>A <img src="https://evil.dev/x.png" alt="picture" onerror="x()"> B</p>')).toBe('A picture B');
    expect(clean('<p><a href="javascript:alert(1)">one</a> <a href="file:///etc/passwd">two</a> <a href="/rel">three</a></p>')).toBe('one two three');
    expect(clean('<p><iframe src="https://evil.dev">x</iframe>ok<svg onload="x()"><text>no</text></svg></p>')).toBe('ok');
    expect(clean('<p>Fine</p><script>alert(1)')).toBe('Fine');
  });

  it('shows text that looks like HTML or Markdown as it is written', () => {
    expect(clean('<p>&lt;img src=x&gt; *a* [b](javascript:c)</p><p># d</p><p>1. e</p>')).toBe('\\<img src=x\\> \\*a\\* \\[b\\](javascript:c)\n\n\\# d\n\n1\\. e');
  });
});

describe('release notes in Markdown', () => {
  it('keeps them, also when they name a tag in code', () => {
    const notes = '### Fixed\n\n* **Restart** works, see [#4](https://x.dev) and `</p>`';
    expect(clean(`${notes}\n\n\n\n`)).toBe(notes);
  });

  it('joins a full changelog under its versions', () => {
    expect(clean([{ version: '0.0.5', note: '<p>Five</p>' }, { version: '0.0.4', note: '' }, null])).toBe('## 0.0.5\n\nFive');
  });

  it('gives null for nothing usable', () => {
    for (const raw of [null, undefined, 4, {}, { html: 'x' }, '', '  <p> </p> ', [], [null]]) expect(clean(raw)).toBeNull();
  });
});

describe('long release notes', () => {
  const item = (n: number) => `<li>\n<p><strong>Change ${n}.</strong> ${'word '.repeat(20)}end ${n}.</p>\n</li>`;
  const section = (title: string, from: number, count: number) => `<h3>${title}</h3>\n<ul>\n${Array.from({ length: count }, (_, i) => item(from + i)).join('\n')}\n</ul>\n`;

  it('are left alone at the limit', () => {
    const notes = clean(section('Added', 0, 3), 1e6)!;
    expect(clean(section('Added', 0, 3), notes.length)).toBe(notes);
  });

  it('end at a whole item, with a link to the rest', () => {
    const notes = clean(section('Added', 0, 300))!;
    const lines = notes.split('\n');
    expect(notes.length).toBeLessThan(RELEASE_NOTES_LIMIT + MORE.length + 3);
    expect(notes.length).toBeGreaterThan(RELEASE_NOTES_LIMIT - 200);
    expect(lines.at(-1)).toBe(MORE);
    expect(lines.at(-2)).toBe('');
    expect(lines.at(-3)).toMatch(/^- \*\*Change (\d+)\.\*\* .* end \1\.$/);
  });

  it('leave no heading with nothing under it', () => {
    const whole = clean(section('Added', 0, 2), 1e6)!;
    const cut = clean(section('Added', 0, 2) + section('Fixed', 2, 2), whole.length + 30);
    expect(cut).toBe(`${whole}\n\n${MORE}`);
  });

  it('keep an item with its nested list, or leave it out', () => {
    const notes = '- One\n- Two\n  - Under two\n\n  More of two\n- Three';
    expect(clean(notes, 30)).toBe(`- One\n\n${MORE}`);
    expect(clean(notes, 45)).toBe(`- One\n- Two\n  - Under two\n\n  More of two\n\n${MORE}`);
  });

  it('cut the first item as plain text when it is too long on its own', () => {
    const notes = clean(`<h3>Added</h3><ul><li><strong>${'bold '.repeat(100)}</strong></li></ul>`, 150)!;
    expect(notes).toMatch(/^### Added\n\n(bold )+bold…\n\n\[See the full changelog\]/);
    expect(notes).not.toContain('*');
  });

  it('take a huge or broken feed without hanging', () => {
    for (const piece of ['<', '<li>', '<ul><li>', '<script>', '<a <b', '**', '[', '`']) expect(() => clean(`<p>x</p>${piece.repeat(500_000)}`)).not.toThrow();
  });
});
