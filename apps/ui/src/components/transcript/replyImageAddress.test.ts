import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { replyImageAddress } from './replyImageAddress.ts';

// The image itself comes from the engine and opens in the lightbox, which need a window; what shows around it doesn't.
const read = vi.hoisted(() => ({ result: { url: null as string | null, error: null as string | null }, asked: vi.fn() }));
vi.mock('../filePreview/useFileImage.ts', () => ({
  useFileImage: (path: string, remote: unknown) => {
    read.asked(path, remote);
    return read.result;
  },
}));
vi.mock('./TranscriptImage.tsx', () => ({ TranscriptImage: ({ image }: { image: object }) => createElement('i', { 'data-image': JSON.stringify({ ...image, url: undefined }) }) }));
vi.mock('./FileLink.tsx', async () => {
  const { createContext } = await import('react');
  return { SessionFolderContext: createContext('/work/app'), ImageComputerContext: createContext(null), useAsksComputer: () => true };
});

const { InLinkContext, ReplyImage } = await import('./ReplyImage.tsx');
const { ImageComputerContext } = await import('./FileLink.tsx');

describe('replyImageAddress', () => {
  it('finds a file on this computer, a relative one in the session folder', () => {
    expect(replyImageAddress('/a/my%20shot.png', '/work/app')).toEqual({ path: '/a/my shot.png' });
    expect(replyImageAddress('file:///a/shot.png', null)).toEqual({ path: '/a/shot.png' });
    expect(replyImageAddress('C:\\a\\shot.png', null)).toEqual({ path: 'C:\\a\\shot.png' });
    expect(replyImageAddress('docs/shot.png', '/work/app')).toEqual({ path: '/work/app/docs/shot.png' });
    expect(replyImageAddress('../shot.png', '/work/app')).toEqual({ path: '/work/shot.png' });
    expect(replyImageAddress('docs/shot.png', null)).toBeNull();
  });

  it('keeps a web address as one, and looks nowhere else', () => {
    expect(replyImageAddress('https://example.com/a.png', '/work/app')).toEqual({ web: 'https://example.com/a.png' });
    for (const src of [undefined, '', '//host/a.png', '\\\\host\\a.png', '%5C%5Chost%5Ca.png', '%2F%2Fhost/a.png', 'file://host/a.png', '/net/host/a.png', 'data:image/png;base64,AAAA', 'ftp://host/a.png', '#a']) {
      expect(replyImageAddress(src, '/work/app'), src).toBeNull();
    }
  });
});

describe('ReplyImage', () => {
  const html = (props: { src?: string; alt?: string }, inLink = false) => renderToStaticMarkup(createElement(InLinkContext.Provider, { value: inLink }, createElement(ReplyImage, props)));

  it('shows the alt text of an image it looks nowhere for', () => {
    expect(html({ src: '', alt: 'diagram' })).toBe('<span class="text-muted">[diagram]</span>');
    expect(html({ src: '', alt: '' })).toBe('');
  });

  it('never loads an image from the web: it is a link, or text inside one', () => {
    expect(html({ src: 'https://example.com/a.png', alt: 'badge' })).toMatch(/^<a href="https:\/\/example\.com\/a\.png"[^>]*>badge<\/a>$/);
    expect(html({ src: 'https://example.com/a.png', alt: 'badge' }, true)).toBe('badge');
  });

  it('shows a file once it is read, and its name with the reason when it can not be', () => {
    read.result = { url: 'data:image/png;base64,AAAA', error: null };
    expect(html({ src: '/a/shot.png', alt: 'The menu' })).toContain('&quot;mediaType&quot;:&quot;image/png&quot;,&quot;bytes&quot;:3,&quot;fileName&quot;:&quot;shot.png&quot;,&quot;alt&quot;:&quot;The menu&quot;');
    expect(html({ src: '/a/shot.png', alt: 'The menu' }, true)).toMatch(/^<img src="data:image\/png;base64,AAAA" alt="The menu"/);
    read.result = { url: null, error: 'Not found: /a/shot.png' };
    expect(html({ src: '/a/shot.png' })).toMatch(/data-tooltip="Not found: \/a\/shot\.png" data-reply-image="failed".*shot\.png/);
  });

  it('has the other computer read an image of a session there, never this one', () => {
    const there = { computerId: 'work', sessionId: 's1' };
    const onOther = (src: string) => renderToStaticMarkup(createElement(ImageComputerContext.Provider, { value: there }, createElement(ReplyImage, { src, alt: 'shot' })));
    for (const [src, path] of [['/a/shot.png', '/a/shot.png'], ['C:/repo/my%20shot.png', 'C:/repo/my shot.png'], ['docs/shot.png', 'docs/shot.png']] as const) {
      read.asked.mockClear();
      onOther(src);
      expect(read.asked.mock.calls).toEqual([[path, there]]);
    }
    read.asked.mockClear();
    expect(onOther('')).toBe('<span class="text-muted">[shot]</span>');
    expect(onOther('//host/a.png')).toBe('<span class="text-muted">[shot]</span>');
    expect(read.asked).not.toHaveBeenCalled();
  });
});
