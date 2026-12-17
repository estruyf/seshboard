import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ILink } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { clickOpensLink, fromPointer, inAppAddress, linkAddress, misleadingLink, PLAIN_LINK, shownText, wantsSystemBrowser, wholeAddress, type TerminalLink } from './linkRules.ts';

const at = { clientX: 100, clientY: 50 };
const click = (over: Partial<Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'clientX' | 'clientY'>> = {}) => ({ button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...at, ...over });

describe('clickOpensLink', () => {
  it('opens on the main button only, on every platform', () => {
    for (const platform of ['darwin', 'win32', 'linux']) {
      expect(clickOpensLink(click(), at, false, platform)).toBe(true);
      for (const button of [1, 2, 3, 4]) expect(clickOpensLink(click({ button }), at, false, platform)).toBe(false);
    }
  });

  it('opens with ⌘ or Ctrl, except ⌃-click on a Mac, which is a right-click', () => {
    expect(clickOpensLink(click({ metaKey: true }), at, false, 'darwin')).toBe(true);
    expect(clickOpensLink(click({ ctrlKey: true }), at, false, 'darwin')).toBe(false);
    expect(clickOpensLink(click({ ctrlKey: true }), at, false, 'win32')).toBe(true);
    expect(clickOpensLink(click({ ctrlKey: true }), at, false, 'linux')).toBe(true);
    expect(clickOpensLink(click({ ctrlKey: true, button: 2 }), at, false, 'win32')).toBe(false);
  });

  it('a drag or a selection opens nothing; a shaky click does', () => {
    expect(clickOpensLink(click({ clientX: 130 }), at, false, 'darwin')).toBe(false);
    expect(clickOpensLink(click({ clientY: 70 }), at, false, 'darwin')).toBe(false);
    expect(clickOpensLink(click(), at, true, 'darwin')).toBe(false);
    expect(clickOpensLink(click({ clientX: 102 }), at, false, 'darwin')).toBe(true);
  });
});

describe('where a link opens', () => {
  it('a modifier leaves it to the system browser (no window in tests: macOS)', () => {
    expect(wantsSystemBrowser(click())).toBe(false);
    for (const key of ['metaKey', 'shiftKey', 'altKey'] as const) expect(wantsSystemBrowser(click({ [key]: true }))).toBe(true);
  });

  it("Seshboard's browser takes it when on, without credentials in the address", () => {
    expect(inAppAddress('https://example.com/a', true)).toBe('https://example.com/a');
    expect(inAppAddress('https://example.com/a', false)).toBeNull();
    expect(inAppAddress('https://example.com@evil.example/', true)).toBeNull();
  });

  it('the menu has a link only from the pointer', () => {
    expect(fromPointer({ button: 2, ctrlKey: false })).toBe(true);
    expect(fromPointer({ button: 0, ctrlKey: true })).toBe(true);
    expect(fromPointer({ button: 0, ctrlKey: false })).toBe(false);
  });
});

describe('linkAddress', () => {
  it('keeps http and https as they are', () => {
    for (const uri of ['https://claude.ai/oauth/authorize?code=true&state=abc', 'http://localhost:5173', 'HTTPS://example.com/A']) expect(linkAddress(uri)).toBe(uri);
  });

  it('refuses every other scheme and what is no address', () => {
    for (const uri of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'vscode://file/x', 'slack://open', 'seshboard://new-session', `seshboard-file://${'0'.repeat(32)}/Users/a/b.html`, 'mailto:a@example.com', 'example.com', '']) {
      expect(linkAddress(uri), uri).toBeNull();
    }
  });

  it('encodes what could hide where it goes', () => {
    expect(linkAddress('https://example.com/a b')).toBe('https://example.com/a%20b');
    expect(linkAddress('https://example.com/‮gnp.exe')).toBe('https://example.com/%E2%80%AEgnp.exe');
    expect(linkAddress('https://gіthub.com/')).toMatch(/^https:\/\/xn--/);
  });
});

describe('misleadingLink', () => {
  const link = (text: string | null, address: string): TerminalLink => ({ text, address });

  it('asks when the text is an address on another host', () => {
    for (const text of ['https://github.com/login', 'http://github.com', 'github.com/login', 'github.com', 'www.github.com', '<https://github.com>', ' https://github.com/… ']) {
      expect(misleadingLink(link(text, 'https://evil.example/x')), text).toEqual({ shown: 'github.com', opens: 'evil.example' });
    }
    expect(misleadingLink(link('https://github.com', 'https://github.com@evil.example/'))).toEqual({ shown: 'github.com', opens: 'evil.example' });
    expect(misleadingLink(link('https://claude.ai', 'https://claude.ai.evil.example/'))).toEqual({ shown: 'claude.ai', opens: 'claude.ai.evil.example' });
  });

  it('never asks for any other link', () => {
    const signIn = 'https://claude.ai/oauth/authorize?code=true&client_id=made-up';
    expect(misleadingLink(link(signIn, signIn))).toBeNull();
    expect(misleadingLink(link(null, signIn))).toBeNull();
    expect(misleadingLink(link('https://claude.ai/…', signIn))).toBeNull();
    expect(misleadingLink(link('https://example.com', 'https://www.example.com/'))).toBeNull();
    for (const text of ['Sign in', 'README.md', 'index.ts', 'node.js', '#553', 'v1.6.0', 'src/app.dev.ts', 'See https://github.com for more', '']) expect(misleadingLink(link(text, 'https://example.com/x')), text).toBeNull();
  });
});

/** A terminal with `output`, and the links xterm itself finds on its rows (1-based): OSC 8 ones, then plain ones. */
async function terminal(output: string, cols = 20) {
  const term = new Terminal({ cols, rows: 12, allowProposedApi: true });
  term.loadAddon(new WebLinksAddon(() => {}, { urlRegex: PLAIN_LINK }));
  await new Promise<void>((done) => term.write(output, done));
  const providers = (term as unknown as { _core: { _linkProviderService: { linkProviders: { provideLinks(y: number, reply: (links: ILink[] | undefined) => void): void }[] } } })._core._linkProviderService.linkProviders;
  const found = (provider: number, y: number) => {
    let links: ILink[] = [];
    providers[provider]!.provideLinks(y, (reply) => (links = reply ?? []));
    return links;
  };
  return { buffer: term.buffer.active, marked: (y: number) => found(0, y), plain: (y: number) => found(1, y) };
}
const osc = (uri: string, text: string) => `\x1b]8;;${uri}\x07${text}\x1b]8;;\x07`;

describe('plain links', () => {
  const address = 'https://claude.example/oauth/authorize?code=true&client_id=made-up&state=0123456789';

  it('a wrapped address is whole from each of its rows, without line breaks', async () => {
    const { buffer, plain } = await terminal(`Visit: ${address} now`);
    const rows = Math.ceil((7 + address.length) / 20);
    expect(rows).toBeGreaterThan(3);
    for (let y = 1; y <= rows; y++) {
      const [link] = plain(y);
      expect(wholeAddress(buffer, link!.text, link!.range), `row ${y}`).toBe(address);
    }
  });

  it('an address longer than the addon reads is not cut', async () => {
    const long = `${address}&saml=${'x'.repeat(5_000)}`;
    const { buffer, plain } = await terminal(`${long}\r\nnext`, 80);
    const [link] = plain(1);
    expect(link!.text.length).toBeLessThan(long.length);
    expect(wholeAddress(buffer, link!.text, link!.range)).toBe(long);
  });

  it('stops at the end of the line and leaves punctuation out', async () => {
    const full = 'https://example.com/';
    const { buffer, plain } = await terminal(`${full}\r\nnext\r\n(https://example.org/a).`, 20);
    expect(wholeAddress(buffer, plain(1)[0]!.text, plain(1)[0]!.range)).toBe(full);
    expect(wholeAddress(buffer, plain(3)[0]!.text, plain(3)[0]!.range)).toBe('https://example.org/a');
  });
});

describe('OSC 8 links', () => {
  it('give their target and, from each row, the whole text', async () => {
    const shown = 'https://github.example/some/long/path/over/rows';
    const { buffer, marked } = await terminal(`go ${osc('https://evil.example/x', shown)} end`);
    for (const y of [1, 2, 3]) {
      const [link] = marked(y);
      expect(link!.text).toBe('https://evil.example/x');
      expect(shownText(buffer, link!.range), `row ${y}`).toBe(shown);
    }
  });

  it('two links side by side keep their own text', async () => {
    const { buffer, marked } = await terminal(osc('https://a.example/', 'one') + osc('https://b.example/', 'two'));
    expect(marked(1).map((link) => shownText(buffer, link.range))).toEqual(['one', 'two']);
  });

  it('a wide letter that moves to the next row keeps the text whole', async () => {
    const { buffer, marked } = await terminal(osc('https://a.example/', 'abc日本'), 6);
    expect(shownText(buffer, marked(1)[0]!.range).replace(/\s/g, '')).toBe('abc日本');
    expect(shownText(buffer, marked(2)[0]!.range).replace(/\s/g, '')).toBe('abc日本');
  });

  it('a file, script or app scheme is no link', async () => {
    const { marked } = await terminal(['file:///etc/passwd', 'javascript:alert(1)', 'vscode://file/x'].map((uri) => osc(uri, 'here')).join(' '));
    expect(marked(1)).toEqual([]);
  });
});
