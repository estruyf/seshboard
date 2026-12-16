import { describe, expect, it } from 'vitest';
import { fileUrlOf, isLocalFilePage, localFileInput, localFilePageAddress, localFilePageParts, localFilePageUrl, opensInBrowser } from './localFiles.ts';
import { copiedAddress, shortUrl, webPageUrl } from './webPreview.ts';
import { browserNavigation } from './webPreview.ts';

const TAG = '0123456789abcdef0123456789abcdef';

describe('localFilePageUrl and localFilePageParts', () => {
  it('round-trips a Windows path, drive first, with backslashes back', () => {
    const url = localFilePageUrl(TAG, 'E:\\repos\\brain\\.local\\split\\index.html');
    expect(url).toBe(`seshboard-file://${TAG}/E:/repos/brain/.local/split/index.html`);
    expect(localFilePageParts(url)).toEqual({ tag: TAG, path: 'E:\\repos\\brain\\.local\\split\\index.html' });
  });

  it('round-trips a POSIX path', () => {
    const url = localFilePageUrl(TAG, '/Users/a/site/index.html');
    expect(url).toBe(`seshboard-file://${TAG}/Users/a/site/index.html`);
    expect(localFilePageParts(url)).toEqual({ tag: TAG, path: '/Users/a/site/index.html' });
  });

  it('encodes names with spaces, # and ?', () => {
    const url = localFilePageUrl(TAG, '/Users/a/my site/#1?.html');
    expect(url).toBe(`seshboard-file://${TAG}/Users/a/my%20site/%231%3F.html`);
    expect(localFilePageParts(url)?.path).toBe('/Users/a/my site/#1?.html');
  });

  it('refuses another scheme, a bad tag, credentials, a port and dot segments left in', () => {
    expect(localFilePageParts(`https://${TAG}/a.html`)).toBeNull();
    expect(localFilePageParts('seshboard-file://nothex/a.html')).toBeNull();
    expect(localFilePageParts(`seshboard-file://u:p@${TAG}/a.html`)).toBeNull();
    expect(localFilePageParts(`seshboard-file://${TAG}:81/a.html`)).toBeNull();
    expect(localFilePageParts(`seshboard-file://${TAG}/a%2F..%2Fb.html`)).toBeNull();
    // URL itself resolves an encoded `..`: what is left is a plain path, checked against the tag like any other.
    expect(localFilePageParts(`seshboard-file://${TAG}/a/%2e%2e/b.html`)?.path).toBe('/b.html');
    expect(localFilePageParts(`seshboard-file://${TAG}/a%00.html`)).toBeNull();
    expect(isLocalFilePage(null)).toBe(false);
  });

  it('URL resolves .. before main sees it, so a relative link stays a plain path', () => {
    const resolved = new URL('../b.html', `seshboard-file://${TAG}/Users/a/site/index.html`).href;
    expect(localFilePageParts(resolved)?.path).toBe('/Users/a/b.html');
  });
});

describe('localFilePageAddress and fileUrlOf', () => {
  it('gives the file: address of a file page', () => {
    expect(localFilePageAddress(localFilePageUrl(TAG, 'C:\\a b\\c.html'))).toBe('file:///C:/a%20b/c.html');
    expect(localFilePageAddress('https://example.com/')).toBeNull();
    expect(fileUrlOf('/Users/a/c.html')).toBe('file:///Users/a/c.html');
  });
});

describe('localFileInput', () => {
  it('reads file: addresses, drive paths and POSIX paths', () => {
    expect(localFileInput('file:///E:/repos/brain/.local/split/index.html')).toBe('E:\\repos\\brain\\.local\\split\\index.html');
    expect(localFileInput('file:///Users/a/my%20site/index.html')).toBe('/Users/a/my site/index.html');
    expect(localFileInput('file://localhost/Users/a/x.html')).toBe('/Users/a/x.html');
    expect(localFileInput('E:\\repos\\x.html')).toBe('E:\\repos\\x.html');
    expect(localFileInput('E:/repos/x.html')).toBe('E:\\repos\\x.html');
    expect(localFileInput('"C:\\Users\\a\\x.html"')).toBe('C:\\Users\\a\\x.html');
    expect(localFileInput('/Users/a/x.html')).toBe('/Users/a/x.html');
  });

  it('refuses network paths, relative paths and web addresses', () => {
    expect(localFileInput('\\\\server\\share\\x.html')).toBeNull();
    expect(localFileInput('//server/share/x.html')).toBeNull();
    expect(localFileInput('file://server/share/x.html')).toBeNull();
    expect(localFileInput('src/x.html')).toBeNull();
    expect(localFileInput('https://example.com/')).toBeNull();
    expect(localFileInput('')).toBeNull();
  });
});

describe('opensInBrowser', () => {
  it('offers pages and pictures, never programs or scripts', () => {
    expect(opensInBrowser('C:\\a\\index.HTML')).toBe(true);
    expect(opensInBrowser('/a/logo.svg')).toBe(true);
    expect(opensInBrowser('/a/run.bat')).toBe(false);
    expect(opensInBrowser('/a/app.exe')).toBe(false);
    expect(opensInBrowser('/a/notes.md')).toBe(false);
    expect(opensInBrowser('/a/.html')).toBe(false);
  });
});

describe('file pages in the browser helpers', () => {
  const page = localFilePageUrl(TAG, 'E:\\repos\\x\\index.html');

  it('load and stay in the page; plain file: never does', () => {
    expect(webPageUrl(page)).toBe(page);
    expect(browserNavigation(page)).toBe('stay');
    expect(webPageUrl('file:///E:/repos/x/index.html')).toBeNull();
    expect(browserNavigation('file:///E:/repos/x/index.html')).toBe('block');
  });

  it('show as their path and copy as their file: address', () => {
    expect(shortUrl(page)).toBe('E:\\repos\\x\\index.html');
    expect(copiedAddress(page, shortUrl(page), 0, shortUrl(page).length)).toBe('file:///E:/repos/x/index.html');
    expect(copiedAddress(page, shortUrl(page), 3, 8)).toBeNull();
  });
});
