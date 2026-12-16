import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localFilePageParts, localFilePageUrl } from '@seshboard/protocol/client';
import { LocalFilePages, localFilePagesSecret } from './localFilePages.ts';

let dir: string;
let pages: LocalFilePages;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sb-local-files-'));
  mkdirSync(join(dir, 'site', 'img'), { recursive: true });
  mkdirSync(join(dir, 'other'), { recursive: true });
  writeFileSync(join(dir, 'site', 'index.html'), '<h1>Site</h1>');
  writeFileSync(join(dir, 'site', 'img', 'logo.svg'), '<svg/>');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  writeFileSync(join(dir, 'other', 'page.html'), '<h1>Other</h1>');
  pages = new LocalFilePages(Buffer.alloc(32, 7));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const urlOf = async (path: string) => {
  const page = await pages.pageFor(path);
  if ('error' in page) throw new Error(page.error);
  return page.url;
};

describe('LocalFilePages', () => {
  it('serves the file it opened and what is under its folder', async () => {
    const url = await urlOf(join(dir, 'site', 'index.html'));
    expect(await pages.fileFor(url)).toMatch(/index\.html$/);
    expect(await pages.fileFor(new URL('img/logo.svg', url).href)).toMatch(/logo\.svg$/);
  });

  it('opens a folder as its index.html', async () => {
    const url = await urlOf(join(dir, 'site'));
    expect(localFilePageParts(url)?.path).toBe(join(dir, 'site', 'index.html'));
  });

  it('never serves a file above the folder or in another one with the same tag', async () => {
    const url = await urlOf(join(dir, 'site', 'index.html'));
    expect(await pages.fileFor(new URL('../secret.txt', url).href)).toBeNull();
    const tag = localFilePageParts(url)!.tag;
    expect(await pages.fileFor(localFilePageUrl(tag, join(dir, 'other', 'page.html')))).toBeNull();
  });

  it('refuses a tag made with another secret', async () => {
    const url = await urlOf(join(dir, 'site', 'index.html'));
    expect(await new LocalFilePages(Buffer.alloc(32, 9)).fileFor(url)).toBeNull();
  });

  it('refuses a link inside the folder that leads out of it', async () => {
    try {
      symlinkSync(join(dir, 'secret.txt'), join(dir, 'site', 'leak.txt'));
    } catch {
      return; // Windows without Developer Mode can't make links.
    }
    const url = await urlOf(join(dir, 'site', 'index.html'));
    expect(await pages.fileFor(new URL('leak.txt', url).href)).toBeNull();
  });

  it('says what is wrong with a path that is no file', async () => {
    expect(await pages.pageFor(join(dir, 'missing.html'))).toEqual({ error: expect.stringContaining('There is no file') });
    expect(await pages.pageFor(join(dir, 'other'))).toEqual({ error: expect.stringContaining('without an index.html') });
    expect(await pages.pageFor('site/index.html')).toEqual({ error: expect.stringContaining('full path') });
  });

  it('keeps the same address for the same folder and secret', async () => {
    const again = new LocalFilePages(Buffer.alloc(32, 7));
    const page = await again.pageFor(join(dir, 'site', 'index.html'));
    expect(page).toEqual({ url: await urlOf(join(dir, 'site', 'index.html')) });
  });
});

describe('localFilePagesSecret', () => {
  it('makes a secret once and reads the same one back', () => {
    const file = join(dir, 'keys', 'local-file-pages.key');
    const first = localFilePagesSecret(file);
    expect(first).toHaveLength(32);
    expect(localFilePagesSecret(file).equals(first)).toBe(true);
  });
});
