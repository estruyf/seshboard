import { describe, expect, it } from 'vitest';
import { FocusedPages, type FocusedPage } from './focusedPages.ts';
import { PageDebuggers } from './pageDebugger.ts';

const setup = (connection: { attached?: boolean; answers?: boolean; attaches?: boolean } = {}) => {
  const it = { attached: false, answers: true, attaches: true, gone: false, ...connection };
  const did: string[] = [];
  const page: FocusedPage = {
    id: 1,
    isDestroyed: () => it.gone,
    debugger: {
      isAttached: () => it.attached,
      attach: () => {
        if (!it.attaches) throw new Error('no');
        it.attached = true;
        did.push('attach');
      },
      detach: () => {
        it.attached = false;
        did.push('detach');
      },
      once: () => {},
      sendCommand: (_method, params) => {
        did.push(`focused ${(params as { enabled: boolean }).enabled}`);
        return it.answers ? Promise.resolve() : new Promise(() => {});
      },
    },
  };
  const debuggers = new PageDebuggers();
  return { it, did, page, debuggers, pages: new FocusedPages(debuggers) };
};

describe('FocusedPages', () => {
  it('has a page go on as if it had the focus until it ends, over one connection', async () => {
    const { did, page, pages } = setup();
    await pages.keep(page);
    // Again at each press: DevTools turns it off.
    await pages.keep(page);
    expect(pages.has(1)).toBe(true);
    await pages.end(page);
    await pages.end(page);
    expect(did).toEqual(['attach', 'focused true', 'focused true', 'focused false', 'detach']);
    expect(pages.has(1)).toBe(false);
  });

  it('ends also when something else keeps the connection', async () => {
    const { did, page, pages, debuggers } = setup();
    const network = debuggers.take(page)!;
    await pages.keep(page);
    await pages.end(page);
    expect(did).toEqual(['attach', 'focused true', 'focused false']);
    network();
    expect(did.at(-1)).toBe('detach');
  });

  it('lets the press go on without a connection, or an answer', async () => {
    for (const connection of [{ attached: true }, { attaches: false }]) {
      const { did, page, pages } = setup(connection);
      await pages.keep(page);
      expect(did).toEqual([]);
      expect(pages.has(1)).toBe(false);
    }
    const { page, pages } = setup({ answers: false });
    await pages.keep(page);
    expect(pages.has(1)).toBe(true);
  });

  it('leaves a page that closed alone', async () => {
    const { it: now, did, page, pages } = setup();
    await pages.keep(page);
    now.gone = true;
    await pages.end(page);
    expect(did).toEqual(['attach', 'focused true']);
  });
});
