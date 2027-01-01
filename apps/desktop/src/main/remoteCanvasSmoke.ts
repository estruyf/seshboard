import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { webContents, type BrowserWindow } from 'electron';
import { setFieldValue, waitInPage } from './pageDriver.ts';

/** The session of the made-up computer that has canvases (scripts/remote-demo.ts, scripts/demo-canvases.ts). */
export const CANVAS_SESSION = 'a0000000-0000-4000-8000-000000000006';

/** A server this computer runs for itself: what a canvas of another computer may never reach. */
export async function forbiddenServer(): Promise<{ port: number; hits(): number; close(): void }> {
  let hits = 0;
  const server = createServer((_request, response) => (hits++, response.setHeader('access-control-allow-origin', '*').end('private')));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, hits: () => hits, close: () => server.close() };
}

/** In the page: what each way out of the canvas came to. Nothing may be `out`. */
export const tryOut = (port: number) => `(async () => {
  const within = (p) => Promise.race([p.then(() => 'out', () => 'refused'), new Promise((r) => setTimeout(() => r('refused'), 3000))]);
  const at = 'http://127.0.0.1:${port}/';
  return {
    fetch: await within(fetch(at, { mode: 'no-cors' })),
    localhost: await within(fetch('http://localhost:${port}/', { mode: 'no-cors' })),
    image: await within(new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = at + 'x.png'; })),
    socket: await within(new Promise((ok, no) => { try { const s = new WebSocket('ws://127.0.0.1:${port}/'); s.onopen = ok; s.onerror = no; } catch (e) { no(e); } })),
    file: await within(fetch('file:///etc/hosts')),
  };
})()`;

/**
 * other computers: a canvas of a session there (docs/canvases.md, On another device). It runs on that computer; its page
 * opens beside the chat here, with its scripts, styles, data and an action. It opens when you ask, never by itself, and
 * reaches nothing else on this computer. An untrusted one says where to trust it.
 */
export async function runRemoteCanvasStep(win: BrowserWindow, computerId: string, deps: { open(rowId: string): void; shotBoth(name: string): Promise<void> }): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  const view = '[data-remote-session]';
  const panel = `${view} [data-remote-canvas-panel]`;
  const page = (title: string) => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && !c.isDestroyed() && c.getTitle() === title);
  const rail = (name: string) => `[...document.querySelectorAll('[data-toggle-canvas]')].find((b) => b.getAttribute('aria-label').startsWith('${name}'))`;
  const say = async (text: string) => {
    await setFieldValue(win, `${view} [data-remote-composer] textarea`, text);
    await js(`document.querySelector('${view} [data-remote-composer] textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  };
  const forbidden = await forbiddenServer();
  try {
    deps.open(`remote:${computerId}:${CANVAS_SESSION}`);
    if (!(await waitInPage(win, `!!${rail('This week')} && !!${rail('Race plan')}`, 15_000))) return 'the rail has no buttons for the canvases of that computer';
    if (await js(`!!document.querySelector('${panel}')`)) return 'a canvas opened by itself';

    // Its agent opens one there: here it is offered.
    await say('Show me the week');
    if (!(await waitInPage(win, `!!document.querySelector('${view} [data-remote-canvas-offer="this-week"]')`, 10_000))) return 'the canvas its agent opened is not offered here';
    if (await js(`!!document.querySelector('${panel}')`)) return 'the canvas its agent opened came up by itself';
    await deps.shotBoth('remote-canvas-offer');
    await click(`${view} [data-remote-canvas-offer-open]`);
    if (!(await waitInPage(win, `document.querySelector('${panel}')?.dataset.remoteCanvasState === 'page'`, 20_000))) return `the canvas did not open (${await js(`document.querySelector('${panel}')?.innerText ?? 'no panel'`)})`;
    if (!(await waitInPage(win, `!document.querySelector('${view} [data-remote-canvas-offer]')`, 2_000))) return 'the offer stayed with its canvas in front';
    let guest = page('This week');
    for (let i = 0; i < 100 && !guest; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      guest = page('This week');
    }
    if (!guest) return 'the page of the canvas did not load';
    const there = (code: string) => guest!.executeJavaScript(code);
    const waitThere = async (code: string, ms = 10_000) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) if (await there(code)) return true;
      return false;
    };
    if (!(await waitThere("document.body?.dataset.ready === 'yes' && Number(document.getElementById('live').textContent) > 1"))) return 'its scripts, data or live updates did not come through';
    if (!(await there("getComputedStyle(document.querySelector('.tiles')).display === 'grid' && document.getElementById('logo').naturalWidth > 0"))) return 'its styles or pictures did not come through';
    if ((await there("getComputedStyle(document.documentElement).getPropertyValue('--sb-bg').trim()")) === '') return 'its page has none of the theme’s colours';
    const before = Number(await there("document.getElementById('count').textContent"));
    await there("document.getElementById('add').click()");
    if (!(await waitThere(`Number(document.getElementById('count').textContent) === ${before + 1}`))) return 'its button changed nothing on that computer';
    await deps.shotBoth('remote-canvas-panel');

    // Its page has the app's own background: a line sets it apart from the chat over the full height, where you drag to
    // resize, except at Full.
    const edge = `(() => {
      const aside = document.querySelector('${panel}');
      const style = getComputedStyle(aside);
      const box = aside.getBoundingClientRect();
      const row = aside.parentElement.getBoundingClientRect();
      const line = parseFloat(style.borderLeftWidth) > 0 && style.borderLeftStyle === 'solid' && style.borderLeftColor !== getComputedStyle(document.body).backgroundColor;
      const inside = document.querySelector('${panel} [data-remote-canvas-slot]').getBoundingClientRect().left >= box.left + parseFloat(style.borderLeftWidth);
      const handle = aside.querySelector('[data-panel-resize]')?.getBoundingClientRect();
      return !line ? 'none' : !handle || handle.left > box.left || handle.right <= box.left ? 'not where you resize' : !inside ? 'under the page' : Math.abs(box.height - row.height) > 1 ? 'not the full height' : 'line';
    })()`;
    const resize = async (size: string) => {
      const seen = (selector: string) => `[...document.querySelectorAll('${selector}')].find((b) => b.checkVisibility())`;
      const option = seen(`${panel} [data-panel-size="${size}"], [role="menu"] [data-panel-size="${size}"]`);
      if (!(await js(`!!${option}`))) await js(`${seen(`${panel} [data-panel-size-menu]`)}?.click()`);
      if (!(await waitInPage(win, `!!${option}`, 2_000))) return false;
      await js(`${option}.click()`);
      return true;
    };
    for (const [size, want] of [['half', 'line'], ['full', 'none'], ['side', 'line']] as const) {
      if (!(await resize(size))) return `the canvas's panel has no ${size} size`;
      if (!(await waitInPage(win, `${edge} === '${want}'`, 3_000))) return `at ${size}, the edge between the chat and the canvas is: ${await js(edge)}, not: ${want}`;
    }

    const out = (await there(tryOut(forbidden.port))) as Record<string, string>;
    const leaked = Object.entries(out).filter(([, how]) => how !== 'refused').map(([way]) => way);
    if (leaked.length || forbidden.hits()) return `the canvas reached another server of this computer (${leaked.join(', ')}, ${forbidden.hits()} requests)`;
    const at = guest.getURL();
    await there(`void (location.href = 'http://127.0.0.1:${forbidden.port}/')`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (forbidden.hits() || new URL(guest.getURL()).origin !== new URL(at).origin) return 'the canvas went to another server of this computer';
    if (await there("typeof window.seshboard !== 'undefined' || typeof require !== 'undefined'")) return 'the canvas has something of the app';

    // That computer out of reach, and back: the page stays as it is, and works again.
    await there("void (window.smokeTyped = 'kept')");
    await say('Now go away');
    if (!(await waitInPage(win, `!!document.querySelector('${panel} [data-remote-canvas-strip="offline"]')`, 10_000)) || page('This week') !== guest) return 'with its computer out of reach, the canvas does not say so, or its page went';
    if (!(await waitInPage(win, `document.querySelector('${panel}') && !document.querySelector('${panel} [data-remote-canvas-strip]')`, 30_000))) return 'its computer is back, and the canvas still says it is not';
    const works = "fetch('/api/week').then((r) => r.ok, () => false)";
    if (!(await waitThere(works))) return `back, the page reaches its canvas no more (${await js(`document.querySelector('${panel}')?.innerText`)})`;
    if (page('This week') !== guest || (await there('window.smokeTyped')) !== 'kept') return 'back, the page was loaded again';

    // One nobody trusted there: this computer can't either.
    await js(`${rail('Race plan')}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${panel}')?.innerText.includes('Trust Race plan on')`, 10_000))) return `an untrusted canvas does not say to trust it there (${await js(`document.querySelector('${panel}')?.innerText`)})`;
    if (await js(`!!document.querySelector('${panel} [data-canvas-trust], ${panel} [data-remote-canvas-retry]')`)) return 'an untrusted canvas can be trusted or tried again from here';
    await deps.shotBoth('remote-canvas-untrusted');
    await js(`${rail('Broken')}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${panel}')?.innerText.includes('The rides file is missing') && !!document.querySelector('${panel} [data-remote-canvas-retry]')`, 15_000))) return `a canvas that fails does not say why (${await js(`document.querySelector('${panel}')?.innerText`)})`;

    // Back to the first: as it was left. Closed, its page and its port go.
    await js(`${rail('This week')}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${panel}')?.dataset.remoteCanvasPanel === 'this-week'`, 3_000)) || page('This week') !== guest) return 'behind another canvas, its page was loaded again';
    await click(`${panel} [data-remote-canvas-close]`);
    let gone = false;
    for (let i = 0; i < 50 && !gone; i++) {
      gone = !page('This week') && (await fetch(at).then(() => false, () => true));
      if (!gone) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!gone) return 'closed, its page or its port on this computer stayed';
    return 'ok: offered, opened beside the chat with its data, an action ran there, it went on after its computer was away, nothing else on this computer was reached, untrusted and failing ones say so, and closing ends its port';
  } finally {
    forbidden.close();
    await js(`[...document.querySelectorAll('${panel} [data-remote-canvas-close]')].forEach((b) => b.click())`).catch(() => {});
  }
}
