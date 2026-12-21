import { describe, expect, it } from 'vitest';
import { drivePathInMarkdown, findSessionFiles, replyImageFile, sessionFileKind } from './sessionFileLinks.ts';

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

describe('replyImageFile for a computer that gives project files', () => {
  it('takes a path from the session folder or the home folder too', () => {
    for (const src of ['docs/shot.png', './shot.png', '../shot.png', '~/shot.png', 'docs\\shot.png']) expect(replyImageFile(src, { relative: true }), src).toBe(src);
    expect(replyImageFile('my%20shot.png', { relative: true })).toBe('my shot.png');
    expect(replyImageFile('C:\\a\\shot.png', { relative: true })).toBe('C:\\a\\shot.png');
  });

  it('still refuses web addresses, shares and other files', () => {
    for (const src of ['https://example.com/a.png', '//host/a.png', '\\\\host\\a.png', '%5C%5Chost/a.png', '%2F%2Fhost/a.png', 'file://host/a.png', 'C://host/a.png', 'C:a.png', 'data:image/png;base64,AAAA', '#a.png', '.env', 'src/a.ts']) {
      expect(replyImageFile(src, { relative: true }), src).toBeNull();
    }
  });
});

describe('drivePathInMarkdown', () => {
  it('reads a Windows path whole, with the backslashes Markdown takes for escapes', () => {
    expect(drivePathInMarkdown('![x](C:\\repo\\.out\\_a.png)', 'C:\\repo.out_a.png')).toBe('C:\\repo\\.out\\_a.png');
    expect(drivePathInMarkdown('![x](<C:\\my repo\\(1)\\-a.png> "Title")', 'C:\\my repo(1)-a.png')).toBe('C:\\my repo\\(1)\\-a.png');
    expect(drivePathInMarkdown('[shot]: C:\\a\\_b.png', 'C:\\a_b.png')).toBe('C:\\a\\_b.png');
    expect(drivePathInMarkdown('![x][shot]', 'C:\\a\\b.png')).toBe('C:\\a\\b.png');
  });

  it('leaves doubled backslashes as Markdown read them, and any other address alone', () => {
    expect(drivePathInMarkdown('![x](C:\\\\repo\\\\my\\_a.png)', 'C:\\repo\\my_a.png')).toBe('C:\\repo\\my_a.png');
    for (const url of ['/a/b_c.png', 'https://example.com/a.png', 'C:/a/b.png', '\\host\\a.png']) expect(drivePathInMarkdown(`![x](${url})`, url), url).toBeNull();
  });
});
