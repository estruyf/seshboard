import { describe, expect, it } from 'vitest';
import { findSessionFiles, replyImageFile, sessionFileKind } from './sessionFileLinks.ts';

describe('sessionFileKind', () => {
  it('knows the preview kinds and images, not other files', () => {
    expect(sessionFileKind('/a/review.md')).toBe('markdown');
    expect(sessionFileKind('/a/main.ts')).toBe('code');
    expect(sessionFileKind('/a/shot.PNG')).toBe('image');
    expect(sessionFileKind('C:\\a\\photo.jpeg')).toBe('image');
    expect(sessionFileKind('/a/report.pdf')).toBeNull();
    expect(sessionFileKind('/a/.env')).toBeNull();
  });
});

describe('findSessionFiles', () => {
  const paths = (text: string) => findSessionFiles(text).map((f) => f.path);

  it('finds a path in a sentence, without the full stop after it', () => {
    const text = 'The full list is in /private/tmp/claude-501/-Users-me-web/abc/scratchpad/code-review.md.';
    const [found] = findSessionFiles(text);
    expect(found?.path).toBe('/private/tmp/claude-501/-Users-me-web/abc/scratchpad/code-review.md');
    expect(text.slice(found!.start, found!.end)).toBe(found!.path);
  });

  it('finds paths in brackets, quotes and code, with a line after them, and Windows paths', () => {
    expect(paths('See (/a/b.md) and "/c/d.ts:12", `/e/f.png`, then C:\\work\\notes.md: done')).toEqual(['/a/b.md', '/c/d.ts', '/e/f.png', 'C:\\work\\notes.md']);
  });

  it('leaves out web addresses, relative paths and files that do not open', () => {
    expect(paths('https://example.com/a.md src/a.ts ./b.md /a/report.pdf /usr/bin/node a/b/c.md')).toEqual([]);
  });
});

describe('replyImageFile', () => {
  it('takes an absolute path to an image, of either platform, plain or as a file address', () => {
    expect(replyImageFile('/tmp/claude-501/x/scratchpad/shot.png')).toBe('/tmp/claude-501/x/scratchpad/shot.png');
    expect(replyImageFile('/a/my%20shot.PNG')).toBe('/a/my shot.PNG');
    expect(replyImageFile('/a/my shot.webp')).toBe('/a/my shot.webp');
    expect(replyImageFile('/a/100%.png')).toBe('/a/100%.png');
    expect(replyImageFile('file:///a/chart.svg')).toBe('/a/chart.svg');
    expect(replyImageFile('file:///C:/a/shot.jpeg')).toBe('C:/a/shot.jpeg');
    expect(replyImageFile('C:\\a\\shot.gif')).toBe('C:\\a\\shot.gif');
  });

  it('refuses web addresses, relative paths, shares and other files', () => {
    for (const src of ['', 'https://example.com/a.png', 'a.png', './a.png', '../a.png', '//host/a.png', '\\\\host\\a.png', '/%5Chost/a.png', '%2F%2Fhost/a.png', 'file://host/a.png', 'file:////host/a.png', 'C://host/a.png', 'data:image/png;base64,AAAA', '/a\n.png', '/etc/passwd', '/a/.env']) {
      expect(replyImageFile(src), JSON.stringify(src)).toBeNull();
    }
  });
});
