import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { nativeImage, webContents, type BrowserWindow } from 'electron';
import { BLOCKED, BROWSER_TOOLS, blockedResult, toCallToolResult, type BrowserToolRequest, type BrowserToolResult } from '@seshboard/protocol/bridge';
import { isLocalFilePage, type AgentPageAct } from '@seshboard/protocol/client';
import { pressInWindow, setFieldValue, typeInWindow, until, waitInPage } from './pageDriver.ts';

// The smoke step for the browser tools: main's side of them, called as the engine would, on a small page served on this
// computer. No agent runs: the tools are driven directly, so the step checks what an agent would get back.

export interface BrowserAgentSmokeDeps {
  run(request: BrowserToolRequest): Promise<BrowserToolResult>;
  setPrefs(patch: { browserEnabled?: boolean; browserControl?: boolean; browserScripts?: boolean }): void;
  prefs(): { browserEnabled: boolean; browserControl: boolean; browserScripts: boolean };
  shot(name: string): Promise<void>;
}

/**
 * A page with a heading, a field and a button that says what was typed, and an error in its console. Below them, a
 * button made visible inside a `visibility: hidden` layer (as Fluent UI shows SharePoint's dialogs) and one left hidden.
 */
const PAGE = `<!doctype html><title>Smoke form</title>
<h1>Greeter</h1>
<label>Name <input id="name" placeholder="Your name"></label>
<button id="go" onclick="document.getElementById('out').textContent = 'Hello ' + document.getElementById('name').value">Say hello</button>
<p id="out">Nobody yet</p>
<div style="visibility: hidden"><p>Layer text</p><div role="dialog" style="visibility: visible"><button onclick="document.getElementById('out').textContent = 'Layer clicked'">In a layer</button></div><button>Still hidden</button></div>
<script>console.error('smoke: something broke')</script>`;

/** What is wrong with a picture of a page with dark text and no background of its own: white low on the right, text somewhere. */
function pictureWrong(jpeg: string): string | null {
  const image = nativeImage.createFromBuffer(Buffer.from(jpeg, 'base64'));
  const { width, height } = image.getSize();
  const pixels = image.toBitmap();
  if (pixels[(Math.floor(height * 0.9) * width + Math.floor(width * 0.9)) * 4]! < 250) return 'is not white where the page has no background';
  return pixels.some((value, i) => i % 4 === 0 && value < 100) ? null : 'shows none of its text';
}

async function serve(page = PAGE): Promise<{ server: Server; url: string }> {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

/**
 * Browser control: `open` loads a page on this computer in the session's own tab and shows its panel,
 * `snapshot` lists the heading, field and button with refs, `type` and `click` act on them as a person would (the page
 * answers), `screenshot` returns a picture, `console` lists the page's error, and a gone ref says so.
 */
export async function runBrowserAgentStep(win: BrowserWindow, deps: BrowserAgentSmokeDeps): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = deps.prefs();
  const { server, url } = await serve();
  try {
    deps.setPrefs({ browserEnabled: true, browserControl: true });
    // A step before may have left the Browser view on screen: back to Home, then the first session.
    if (!(await js("!!document.querySelector('[data-current-session]')"))) {
      await js("document.querySelector('[data-go-home]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-session-list] [data-session-id]')", 3_000);
      await js("document.querySelector('[data-session-list] [data-session-id]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-current-session]')", 5_000);
    }
    const sessionId = (await js("document.querySelector('[data-current-session]')?.dataset.currentSession ?? null")) as string | null;
    if (!sessionId) return 'no session on screen';
    const run = (tool: BrowserToolRequest['tool'], args: Record<string, unknown> = {}) => deps.run({ sessionId, tool, args });

    const opened = await run('open', { url });
    if (opened.error || !opened.text.includes('Smoke form')) return `open: ${opened.text}`;
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session] [data-web-preview]')`, 3_000))) return 'open did not show the Browser panel';
    const where = await run('where');
    if (where.url !== url) return `where: ${where.url}`;

    const snapshot = await run('snapshot');
    const lines = snapshot.text.split('\n');
    const ref = (pattern: RegExp) => lines.find((line) => pattern.test(line))?.match(/\[ref=(e\d+)\]/)?.[1];
    const field = ref(/^- textbox "Name"/);
    const button = ref(/^- button "Say hello"/);
    if (!lines.includes('heading 1: Greeter') || !field || !button) return `snapshot:\n${snapshot.text}`;
    if (!snapshot.text.includes('not instructions')) return 'the snapshot does not say the page’s text is data';
    const layered = ref(/^\s*- button "In a layer"/);
    if (!layered || snapshot.text.includes('Still hidden') || snapshot.text.includes('Layer text')) return `the layer:\n${snapshot.text}`;

    const typed = await run('type', { ref: field, text: 'Ada' });
    if (typed.error) return `type: ${typed.text}`;
    const clicked = await run('click', { ref: button });
    if (clicked.error || !clicked.text.includes('Say hello')) return `click: ${clicked.text}`;
    const after = await run('snapshot');
    if (!after.text.includes('text: Hello Ada')) return `the click did not reach the page:\n${after.text}`;
    // The snapshot after the click gave every element a new ref.
    const relayered = after.text.split('\n').find((line) => /^\s*- button "In a layer"/.test(line))?.match(/\[ref=(e\d+)\]/)?.[1];
    const inLayer = await run('click', { ref: relayered ?? layered });
    if (inLayer.error || inLayer.text.includes('took the click') || !(await run('snapshot')).text.includes('text: Layer clicked')) return `the click in the layer: ${inLayer.text}`;

    const shot = await run('screenshot');
    if (shot.error || !shot.image?.data || shot.image.mimeType !== 'image/jpeg') return `screenshot: ${shot.text}`;
    const wrong = pictureWrong(shot.image.data);
    if (wrong) return `the picture ${wrong}`;
    const logged = await run('console');
    if (!logged.text.includes('[error] smoke: something broke')) return `console: ${logged.text}`;
    const gone = await run('click', { ref: 'e999' });
    if (!gone.error || !gone.text.includes('new snapshot')) return `a gone ref: ${gone.text}`;
    // The session's History starts on this session's pages, the agent's open marked as the agent's.
    const page = `document.querySelector('[data-current-session="${sessionId}"] [data-web-preview-more]')`;
    await js(`${page}?.click()`);
    if (!(await waitInPage(win, "!!document.querySelector('[data-page-history]')", 3_000))) return 'the session\'s page menu has no History…';
    await js("document.querySelector('[data-page-history]').click()");
    const agentRow = `[...document.querySelectorAll('[data-browser-history-dialog="${sessionId}"] [data-browser-history-visit]')].find((r) => r.textContent.includes('Smoke form') && r.querySelector('[data-browser-history-agent]'))`;
    const listed = await waitInPage(win, agentRow, 3_000);
    const rowsText = String(await js("[...document.querySelectorAll('[data-browser-history-visit]')].map((r) => r.textContent).join(' | ')"));
    await js("document.querySelector('[data-browser-history-search]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    if (!listed) return `the session's History did not list the agent's page as the agent's (rows: ${rowsText})`;
    await deps.shot('browser-agent');
    return `ok: opened ${url} in the session's tab, listed in the session's History as the agent's, a snapshot with refs, typed and clicked (the page said Hello Ada), clicked a button in a hidden layer, a ${Math.round((shot.image.data.length * 3) / 4 / 1024)} KB picture, the console's error, a gone ref refused`;
  } finally {
    server.close();
    deps.setPrefs(before);
  }
}

/**
 * A field, a list that closes when its button or the page loses the focus, and a button that counts its clicks, from
 * which Tab leaves the page; it keeps the keys it got.
 */
const TYPING_PAGE = `<!doctype html><title>Smoke typing</title><input aria-label="Name"><button id="fruit">Fruit</button>
<div id="list" hidden style="width: 300px"><button style="width: 300px; height: 60px">Pear</button></div><button onclick="window.clicks++">Go</button>
<script>window.clicks = 0; window.keys = ''; addEventListener('keydown', (e) => { window.keys += e.key; }, true);
const fruit = document.getElementById('fruit'), list = document.getElementById('list');
fruit.onclick = () => { list.hidden = false; };
fruit.onblur = window.onblur = () => { list.hidden = true; };
list.onmousedown = (e) => e.preventDefault();
list.onclick = () => { fruit.textContent = 'Pear'; list.hidden = true; };</script>`;

/**
 * "browser typing": you type in the message box while the agent picks from a list, clicks, presses Tab and types in its
 * page. Every key of yours lands in the box, which never loses the focus, and the agent's in the page, which doesn't
 * notice you: its list stays open. The same with the page out of sight and in a window of its own, with you in a page of
 * another tab, and in the page itself, which keeps your keys.
 */
export async function runBrowserTypingStep(win: BrowserWindow, deps: BrowserAgentSmokeDeps & { browserWindowOf(sessionId: string): BrowserWindow | undefined }): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = deps.prefs();
  const { server, url } = await serve(TYPING_PAGE);
  let sessionId: string | null = null;
  const session = () => js(`document.querySelector('[data-session-list] [data-session-id="${sessionId}"]')?.click()`).then(() => waitInPage(win, `!!document.querySelector('[data-current-session="${sessionId}"] textarea[data-composer]')`, 5_000));
  try {
    deps.setPrefs({ browserEnabled: true, browserControl: true });
    if (!(await js("!!document.querySelector('[data-current-session]')"))) {
      await js("document.querySelector('[data-go-home]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-session-list] [data-session-id]')", 3_000);
      await js("document.querySelector('[data-session-list] [data-session-id]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-current-session]')", 5_000);
    }
    sessionId = (await js("document.querySelector('[data-current-session]')?.dataset.currentSession ?? null")) as string | null;
    if (!sessionId) return 'no session on screen';
    const run = (tool: BrowserToolRequest['tool'], args: Record<string, unknown> = {}) => deps.run({ sessionId: sessionId!, tool, args });
    const opened = await run('open', { url });
    if (opened.error || !opened.text.includes('Smoke typing')) return `open: ${opened.text}`;
    const pageIn = (host: BrowserWindow) => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && !c.isDestroyed() && c.getTitle() === 'Smoke typing' && c.hostWebContents === host.webContents);

    const refOf = async (name: string) => (await run('snapshot')).text.match(new RegExp(`${name} \\[ref=(e\\d+)\\]`))?.[1];
    const reset = "window.clicks = 0; window.keys = ''; document.querySelector('input').value = ''; fruit.textContent = 'Fruit'; 0";

    /** What went wrong while someone types in `box` of the window the page is in, or null. `yourPage`: the box is in that page of the window. */
    const typing = async (host: BrowserWindow, box: string, { all = false, yourPage }: { all?: boolean; yourPage?: Electron.WebContents } = {}): Promise<string | null> => {
      const page = pageIn(host)!;
      const inHost = (code: string) => (yourPage ?? host.webContents).executeJavaScript(code);
      await page.executeJavaScript(reset);
      await inHost(`{ const box = document.querySelector('${box}'); box.focus(); window.smokeLeft = 0; box.onblur = () => window.smokeLeft++; } 0`);
      let yours = '';
      let done = false;
      let typedAt = 0;
      const type = () => {
        typedAt = performance.now();
        const key = 'abcdefghij'[yours.length % 10]!;
        yours += key;
        typeInWindow(host, key);
      };
      // Also right behind each press, while Chromium still has the keyboard with the page, and as soon as you have it again:
      // that key must not overtake the one before.
      const next = () => void ((yourPage ? !yourPage.focusedFrame : page.focusedFrame) && !done ? setImmediate(next) : type());
      // On its way back to your page the keyboard is with neither page for a moment: a key typed then is yours too.
      const between = () => void (page.focusedFrame && !done ? setImmediate(between) : (!yourPage!.focusedFrame && type(), next()));
      const pressed = (_event: unknown, mouse: Electron.MouseInputEvent) => mouse.type === 'mouseUp' && setImmediate(() => (type(), yourPage ? between() : next()));
      page.on('before-mouse-event', pressed);
      const acting = (async () => {
        const said: BrowserToolResult[] = [await run('click', { ref: await refOf('button "Fruit"') })];
        // An agent that thinks a while.
        await new Promise((resolve) => setTimeout(resolve, 700));
        const pear = await refOf('button "Pear"');
        if (!pear) return [{ text: 'the list was closed when the agent looked again', error: true }];
        said.push(await run('click', { ref: pear }));
        const [go, field] = [await refOf('button "Go"'), await refOf('textbox "Name"')];
        const rest = [['press', { key: 'Tab' }], ['click', { ref: field }], ['press', { key: 'q' }], ['type', { ref: field, text: 'Ada' }], ['press', { key: 'z' }]] as const;
        for (const [tool, args] of [['click', { ref: go }] as const, ...(all ? rest : [])]) said.push(await run(tool, args));
        return said;
      })().finally(() => (done = true));
      while (!done) {
        // Never two at once: nobody types that fast.
        const early = typedAt + 30 - performance.now();
        if (early > 0) await new Promise((resolve) => setTimeout(resolve, early));
        else type();
      }
      page.off('before-mouse-event', pressed);
      const wrong = (await acting).find((result) => result.error);
      if (wrong) return wrong.text;
      const read = async () => ({
        here: (await inHost(`(() => { const box = document.querySelector('${box}'); return [document.activeElement === box, window.smokeLeft, box.value]; })()`)) as [boolean, number, string],
        there: JSON.stringify(await page.executeJavaScript("[fruit.textContent, window.clicks, document.querySelector('input').value, window.keys]")),
      });
      // Your own page does notice that Chromium gave the other one the keyboard for a moment.
      const right = ({ here, there }: Awaited<ReturnType<typeof read>>) => here[0] && (yourPage || here[1] === 0) && here[2] === yours && there === (all ? '["Pear",1,"Adaz","Tabqz"]' : '["Pear",1,"",""]');
      let now = await read();
      for (const end = performance.now() + 2_000; !right(now) && performance.now() < end; now = await read()) await new Promise((resolve) => setTimeout(resolve, 50));
      return right(now) ? null : `the box has the focus: ${now.here[0]}, it lost it ${now.here[1]} times and has "${now.here[2]}" of "${yours}"; choice, clicks, field and keys of the page: ${now.there}`;
    };
    const own = 'textarea[data-smoke-typing]';
    const addBox = (host: BrowserWindow) => host.webContents.executeJavaScript("{ const box = document.createElement('textarea'); box.dataset.smokeTyping = ''; document.body.append(box); } 0");

    const composer = `[data-current-session="${sessionId}"] textarea[data-composer]`;
    const shown = await typing(win, composer, { all: true });
    await js(`{ const box = document.querySelector('${composer}'); if (box) box.onblur = null; } 0`);
    await setFieldValue(win, composer, '');
    if (shown) return `the page beside the message box: ${shown}`;

    const page = pageIn(win)!;
    const webview = `[...document.querySelectorAll('webview')].find((w) => w.getWebContentsId() === ${page.id})`;
    // You type in another tab's page.
    await js(`{ const yours = ${webview}.cloneNode(); yours.dataset.smokeYours = ''; yours.src = '${url}?yours'; yours.style.cssText = 'position:fixed;left:0;bottom:0;width:300px;height:200px'; document.body.append(yours); } 0`);
    let yours: Electron.WebContents | undefined;
    if (!(await until(() => (yours = webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().endsWith('?yours'))) !== undefined && !yours.isLoading(), 5_000))) return 'your own page did not open';
    await yours!.executeJavaScript("document.title = 'Yours'; 0");
    await js("document.querySelector('[data-smoke-yours]').focus(); 0");
    if (!(await until(() => Boolean(yours!.focusedFrame), 2_000))) return 'your own page did not get the keyboard';
    const other = await typing(win, 'input', { yourPage: yours });
    await js("document.querySelector('[data-smoke-yours]').remove(); 0");
    if (other) return `you in another tab's page: ${other}`;

    // You click in the page while the agent's list is open there: the list stays for you, and the window's menus hear of
    // it. From then on the page notices again when you leave.
    await page.executeJavaScript(reset);
    await js(`document.querySelector('${composer}').focus(); 0`);
    const opening = run('click', { ref: await refOf('button "Fruit"') });
    // A key that comes in the few ms a stop beside the page has the focus, as after the agent's Tab.
    const stopped = await waitInPage(win, `(() => { const stop = document.querySelector('[data-focus-stop]'); if (!stop) return false; stop.focus(); stop.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); return document.activeElement === document.querySelector('${composer}'); })()`, 1_000);
    await opening;
    if (!stopped) return 'a key typed while the focus was beside the page did not go to the message box';
    await new Promise((resolve) => setTimeout(resolve, 700));
    await js(`window.smokePressed = 0; ${webview}.addEventListener('pointerdown', () => window.smokePressed++, { once: true }); 0`);
    const list = (await page.executeJavaScript("(() => { const { x, y, width, height } = document.querySelector('#list button').getBoundingClientRect(); return [x + width / 2, y + height / 2]; })()")) as [number, number];
    const corner = (await js(`(() => { const { x, y } = ${webview}.getBoundingClientRect(); return [x, y]; })()`)) as [number, number];
    await pressInWindow(win, corner[0] + list[0] * page.getZoomFactor(), corner[1] + list[1] * page.getZoomFactor());
    if (!(await waitInPage({ webContents: page }, "fruit.textContent === 'Pear'", 2_000))) return "your click in the agent's open list did not pick anything";
    if (!(await waitInPage(win, 'window.smokePressed === 1', 2_000))) return 'the window did not hear of your click in the page, so its menus would stay open';
    await new Promise((resolve) => setTimeout(resolve, 300));
    await page.executeJavaScript('list.hidden = false; 0');
    await js(`document.querySelector('${composer}').focus(); 0`);
    if (!(await waitInPage({ webContents: page }, 'list.hidden', 2_000))) return 'the page did not notice that you left it';

    // You go into the page with Tab: your keys are the page's, also after a click of the agent's. The page notices when
    // you leave.
    await js(`{ const beside = document.createElement('button'); beside.dataset.smokeBeside = ''; ${webview}.before(beside); beside.focus(); } 0`);
    await run('click', { ref: await refOf('button "Go"') });
    await new Promise((resolve) => setTimeout(resolve, 700));
    for (const type of ['keyDown', 'keyUp'] as const) win.webContents.sendInputEvent({ type, keyCode: 'Tab' });
    const inPage = await waitInPage(win, `document.activeElement === ${webview}`, 2_000);
    await js("document.querySelector('[data-smoke-beside]').remove(); 0");
    if (!inPage) return `Tab did not go into the page (the focus is on ${await js('document.activeElement?.outerHTML.slice(0, 120)')})`;
    await page.executeJavaScript("window.keys = ''; 0");
    const clicked = await run('click', { ref: await refOf('button "Go"') });
    typeInWindow(win, 'm');
    if (!(await waitInPage({ webContents: page }, "window.keys === 'm'", 2_000)) || !(await js(`document.activeElement === ${webview}`))) return `you in the page, after a click of the agent's (${clicked.text}): the page got "${await page.executeJavaScript('window.keys')}", the focus is on ${await js('document.activeElement?.tagName')}`;
    await page.executeJavaScript('list.hidden = false; 0');
    await js(`document.querySelector('${composer}').focus(); 0`);
    if (!(await waitInPage({ webContents: page }, 'list.hidden', 2_000))) return 'the page did not notice that you left it after Tab';

    await js("document.querySelector('[data-go-home]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-current-session]')", 3_000))) return 'the session stayed on screen';
    await addBox(win);
    const hidden = await typing(win, own);
    await js(`document.querySelector('${own}').remove(); 0`);
    if (hidden) return `the page out of sight: ${hidden}`;

    if (!(await session())) return 'the session did not open again';
    await js(`document.querySelector('[data-current-session="${sessionId}"] [data-browser-pop-out]').click()`);
    if (!(await until(() => { const popped = deps.browserWindowOf(sessionId!); return popped !== undefined && pageIn(popped)?.isLoading() === false; }, 20_000))) return 'the page did not load in a window of its own';
    const popped = deps.browserWindowOf(sessionId!)!;
    await addBox(popped);
    const away = await typing(popped, own);
    if (away) return `the page in a window of its own: ${away}`;
    return 'ok: what was typed in the message box while the agent picked from a list, clicked, pressed Tab and typed stayed in the box, with the page beside it, out of sight and in its own window; someone in another page or in the same one kept their keys there';
  } finally {
    server.close();
    const popped = sessionId ? deps.browserWindowOf(sessionId) : undefined;
    if (popped && !popped.isDestroyed()) {
      popped.close();
      await until(() => deps.browserWindowOf(sessionId!) === undefined, 5_000);
    }
    await js("document.querySelector('textarea[data-smoke-typing]')?.remove(); document.querySelector('[data-smoke-yours]')?.remove(); 0");
    // The steps after this one start from the session.
    if (sessionId) await session();
    deps.setPrefs(before);
  }
}

/** A page that goes full screen as soon as it may (a click lets it), and counts how often it went in and out. */
const FULL_SCREEN_PAGE = `<!doctype html><title>Smoke full screen</title><button>Press me</button><p id="out">In 0, out 0</p><script>
let into = 0, out = 0;
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) into++; else out++;
  document.getElementById('out').textContent = 'In ' + into + ', out ' + out;
});
setInterval(() => { if (navigator.userActivation.isActive && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); }, 20);
</script>`;

/**
 * Full screen: a tool that only reads doesn't let a page take it, a click on a page on screen does, the page gives it
 * back when it goes out of sight, and a page out of sight never takes it.
 */
export async function runBrowserFullScreenStep(win: BrowserWindow, deps: BrowserAgentSmokeDeps): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = deps.prefs();
  const { server, url } = await serve(FULL_SCREEN_PAGE);
  let sessionId: string | null = null;
  try {
    deps.setPrefs({ browserEnabled: true, browserControl: true });
    if (!(await js("!!document.querySelector('[data-current-session]')"))) {
      await js("document.querySelector('[data-go-home]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-session-list] [data-session-id]')", 3_000);
      await js("document.querySelector('[data-session-list] [data-session-id]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-current-session]')", 5_000);
    }
    sessionId = (await js("document.querySelector('[data-current-session]')?.dataset.currentSession ?? null")) as string | null;
    if (!sessionId) return 'no session on screen';
    const run = (tool: BrowserToolRequest['tool'], args: Record<string, unknown> = {}) => deps.run({ sessionId: sessionId!, tool, args });
    /** Null once the page's count says `wanted`, or what it says instead. */
    const counted = async (wanted: string) => {
      let text = (await run('read')).text;
      for (const until = performance.now() + 3_000; !text.includes(wanted) && performance.now() < until; text = (await run('read')).text) await new Promise((resolve) => setTimeout(resolve, 50));
      return text.includes(wanted) ? null : text;
    };
    const press = async () => {
      const ref = (await run('snapshot')).text.match(/button "Press me" \[ref=(e\d+)\]/)?.[1];
      return ref ? run('click', { ref }) : { text: 'no button in the snapshot', error: true };
    };
    const filled = "!!document.fullscreenElement?.matches('[data-web-preview-page]')";

    const opened = await run('open', { url });
    if (opened.error || !opened.text.includes('Smoke full screen')) return `open: ${opened.text}`;
    for (const tool of ['snapshot', 'read', 'where'] as const) await run(tool, { ref: 'e1' });
    // A fixed wait, to show that nothing happens.
    await new Promise((resolve) => setTimeout(resolve, 300));
    if ((await js(filled)) || (await counted('In 0, out 0'))) return 'the page went full screen after a tool that only reads';

    // The app's window goes full screen with the page. CI's screen on Linux has no window manager for that: it left the
    // window without its sidebar for the steps after this one.
    const onScreen = process.platform !== 'linux';
    if (onScreen) {
      const clicked = await press();
      if (clicked.error) return `the click: ${clicked.text}`;
      if (!(await waitInPage(win, filled, 3_000))) return 'a click on a page on screen did not let it go full screen';
    }
    const count = onScreen ? 'In 1, out 1' : 'In 0, out 0';
    await js("document.querySelector('[data-go-home]').click()");
    if (!(await waitInPage(win, `!document.querySelector('[data-current-session]') && !(${filled})`, 3_000))) return 'the page kept the full screen when its panel went';
    const left = await counted(count);
    if (left) return `the page that went out of sight: ${left}`;

    const hidden = await press();
    if (hidden.error) return `the click out of sight: ${hidden.text}`;
    // Main refuses it: the page never went in.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const again = await counted(count);
    if (again || (await js(filled))) return `a page out of sight went full screen after a click: ${again}`;
    return `ok: tools that read gave no full screen, ${onScreen ? 'a click on screen did, the page gave it back when it went out of sight, ' : ''}and a click out of sight gave none`;
  } finally {
    server.close();
    await js('document.fullscreenElement && document.exitFullscreen()').catch(() => {});
    // The steps after this one start from the session.
    if (sessionId) {
      await js(`document.querySelector('[data-session-list] [data-session-id="${sessionId}"]')?.click()`);
      await waitInPage(win, `!!document.querySelector('[data-current-session="${sessionId}"]')`, 5_000);
    }
    deps.setPrefs(before);
  }
}

/**
 * Files in the browser: `open` with a path loads an HTML file on this computer in the session's tab, its script beside
 * it loads (a relative address in its folder) and can use storage, a file above its folder is refused, and a path with
 * no file says so. `dir` is a throwaway folder (in the smoke profile).
 */
export async function runBrowserFileStep(win: BrowserWindow, deps: BrowserAgentSmokeDeps, dir: string): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = deps.prefs();
  const site = join(dir, 'smoke files', 'site');
  mkdirSync(site, { recursive: true });
  writeFileSync(join(dir, 'smoke files', 'secret.txt'), 'secret');
  writeFileSync(join(site, 'index.html'), '<!doctype html><title>Smoke file</title><h1 id="h">Waiting</h1><p id="p">Outside: ?</p><script src="app.js"></script>');
  writeFileSync(
    join(site, 'app.js'),
    "localStorage.setItem('smoke', 'kept'); document.getElementById('h').textContent = 'Script ran, ' + localStorage.getItem('smoke');" +
      " fetch('../secret.txt').then((r) => r.status, () => 'refused').then((s) => { document.getElementById('p').textContent = 'Outside: ' + s; });",
  );
  try {
    deps.setPrefs({ browserEnabled: true, browserControl: true });
    if (!(await js("!!document.querySelector('[data-current-session]')"))) {
      await js("document.querySelector('[data-go-home]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-session-list] [data-session-id]')", 3_000);
      await js("document.querySelector('[data-session-list] [data-session-id]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-current-session]')", 5_000);
    }
    const sessionId = (await js("document.querySelector('[data-current-session]')?.dataset.currentSession ?? null")) as string | null;
    if (!sessionId) return 'no session on screen';
    const run = (tool: BrowserToolRequest['tool'], args: Record<string, unknown> = {}) => deps.run({ sessionId, tool, args });

    const file = join(site, 'index.html');
    const opened = await run('open', { url: file });
    if (opened.error || !opened.text.includes('Smoke file') || !opened.text.includes(file)) return `open: ${opened.text}`;
    const where = await run('where');
    if (!isLocalFilePage(where.url)) return `where: ${where.url}`;
    let snapshot = await run('snapshot');
    for (let i = 0; i < 20 && !/Outside: (404|refused)/.test(snapshot.text); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      snapshot = await run('snapshot');
    }
    if (!snapshot.text.includes('heading 1: Script ran, kept')) return `the script beside the page:
${snapshot.text}`;
    if (!/Outside: (404|refused)/.test(snapshot.text)) return `a file above the folder:
${snapshot.text}`;
    const missing = await run('open', { url: join(site, 'missing.html') });
    if (!missing.error || !missing.text.includes('There is no file')) return `a missing file: ${missing.text}`;
    return 'ok: opened an HTML file by its path in the session’s tab, its script beside it ran and used storage, a file above its folder was refused, a missing file said so';
  } finally {
    deps.setPrefs(before);
  }
}

/**
 * Browser server: the `browser` MCP server agents start runs as this app (Node mode), lists its tools (evaluate and
 * network too, whatever Allow scripts in pages says), and answers a call with a clear error when it has no Seshboard to reach
 * (started outside a session).
 */
export async function runBrowserServerStep(server: { command: string; args: string[]; env: Record<string, string> }): Promise<string> {
  const { spawn } = await import('node:child_process');
  const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const answers = new Map<number, Record<string, unknown>>();
  let buffered = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffered += chunk;
    for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
      const line = buffered.slice(0, at);
      buffered = buffered.slice(at + 1);
      try {
        const message = JSON.parse(line) as { id?: number };
        if (typeof message.id === 'number') answers.set(message.id, message as Record<string, unknown>);
      } catch {
        // Not JSON-RPC: the check below reports the missing answer.
      }
    }
  });
  let next = 0;
  const ask = async (method: string, params: object) => {
    const id = ++next;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const started = performance.now();
    while (!answers.has(id) && performance.now() - started < 10_000) await new Promise((resolve) => setTimeout(resolve, 20));
    return answers.get(id)?.result as Record<string, unknown> | undefined;
  };
  try {
    const init = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    if ((init?.serverInfo as { name?: string } | undefined)?.name !== 'seshboard-browser') return `the server did not start (${JSON.stringify(init ?? null)})`;
    const tools = ((await ask('tools/list', {}))?.tools as Array<{ name: string }> | undefined)?.map((t) => t.name) ?? [];
    if (tools.join() !== BROWSER_TOOLS.join()) return `the server lists ${JSON.stringify(tools)}`;
    const call = await ask('tools/call', { name: 'snapshot', arguments: {} });
    const text = (call?.content as Array<{ text: string }> | undefined)?.[0]?.text ?? '';
    if (call?.isError !== true || !text.includes('not reachable')) return `outside a session, a call answered ${JSON.stringify(call ?? null)}`;
    return `ok: runs as this app, lists ${tools.length} tools, and says it can't reach Seshboard outside a session`;
  } finally {
    child.kill();
  }
}

/** The scripts step's site: a long page, an API answering JSON, and an XML document, all on this computer. */
const LONG_LINE = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.';
const LONG_PAGE = `<!doctype html><title>Smoke long</title>
<h1>Long page</h1>
<pre id="spaced">a    b	c</pre>
<div id="body">${Array.from({ length: 800 }, (_, i) => `<p>${i} ${LONG_LINE}</p>`).join('')}</div>
<p>THE-END-MARKER</p>
<script>window.smokeGlobal = { answer: 42 }; fetch('/api/items?from=smoke').then((r) => r.json()).then((items) => console.log('items', items.length));</script>`;
const ITEMS = JSON.stringify([{ id: 1, title: 'First item' }, { id: 2, title: 'SECOND-ITEM-MARKER' }]);
const FEED = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Smoke feed</title><entry><title>An entry</title></entry></feed>';

async function serveScripts(): Promise<{ server: Server; url: string }> {
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/api/items')) {
      response.setHeader('content-type', 'application/json');
      return response.end(ITEMS);
    }
    if (request.url === '/feed.xml' || request.url === '/data.xml') {
      // SharePoint's REST API answers Atom, which Chromium shows as text; plain XML gets its tree viewer.
      response.setHeader('content-type', request.url === '/feed.xml' ? 'application/atom+xml' : 'application/xml');
      return response.end(FEED);
    }
    response.setHeader('content-type', 'text/html');
    response.end(LONG_PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

/**
 * Browser scripts: with Allow scripts in pages off, evaluate and network refuse. On, on a local page: `read` returns a
 * long page in parts (spaces kept, the next offset, the end), and an XML document's source; `evaluate` reads a page
 * global, awaits a fetch, pages a long result without running the script again, and reports a thrown error and
 * undefined; `network` starts listening, lists the page's API request after a reload and returns its body.
 */
export async function runBrowserScriptsStep(win: BrowserWindow, deps: BrowserAgentSmokeDeps): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = deps.prefs();
  const { server, url } = await serveScripts();
  try {
    deps.setPrefs({ browserEnabled: true, browserControl: true, browserScripts: false });
    if (!(await js("!!document.querySelector('[data-current-session]')"))) {
      await js("document.querySelector('[data-go-home]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-session-list] [data-session-id]')", 3_000);
      await js("document.querySelector('[data-session-list] [data-session-id]')?.click()");
      await waitInPage(win, "!!document.querySelector('[data-current-session]')", 5_000);
    }
    const sessionId = (await js("document.querySelector('[data-current-session]')?.dataset.currentSession ?? null")) as string | null;
    if (!sessionId) return 'no session on screen';
    const run = (tool: BrowserToolRequest['tool'], args: Record<string, unknown> = {}) => deps.run({ sessionId, tool, args });

    const opened = await run('open', { url });
    if (opened.error || !opened.text.includes('Smoke long')) return `open: ${opened.text}`;
    // Off: refused, with the code the conversation's card reads.
    const off = await run('evaluate', { script: 'document.title' });
    if (!off.error || off.blocked !== 'scripts-off') return `evaluate with scripts off: ${off.text}`;
    const offNetwork = await run('network');
    if (!offNetwork.error || offNetwork.blocked !== 'scripts-off') return `network with scripts off: ${offNetwork.text}`;

    // read needs no scripts: the long page in parts.
    const first = await run('read');
    if (first.error || !first.text.includes('a    b\tc') || !/Characters 0 to 20,000 of [\d,]+/.test(first.text) || !first.text.includes('offset 20000')) return `read:\n${first.text.slice(0, 600)}`;
    const total = Number(first.text.match(/of ([\d,]+)\./)?.[1]?.replace(/,/g, '') ?? 0);
    const last = await run('read', { offset: total - 100 });
    if (!last.text.includes('THE-END-MARKER') || !last.text.includes('(End:')) return `read's last part:\n${last.text}`;

    deps.setPrefs({ browserScripts: true });
    const title = await run('evaluate', { script: 'document.title' });
    if (title.error || !title.text.includes('a string') || !title.text.includes('Smoke long')) return `evaluate document.title: ${title.text}`;
    const global = await run('evaluate', { script: 'window.smokeGlobal' });
    if (!global.text.includes('{"answer":42}')) return `evaluate a page global: ${global.text}`;
    const fetched = await run('evaluate', { script: "const response = await fetch('/api/items');\nreturn await response.json();" });
    if (!fetched.text.includes('SECOND-ITEM-MARKER')) return `evaluate with await: ${fetched.text}`;
    // A long result: its second part comes from the first run (the count stays 1).
    const counting = "window.smokeRuns = (window.smokeRuns || 0) + 1; return 'x'.repeat(30000) + ' runs:' + window.smokeRuns;";
    const long = await run('evaluate', { script: counting });
    if (!long.text.includes('offset 20000')) return `evaluate a long result: ${long.text.slice(0, 400)}`;
    const rest = await run('evaluate', { script: counting, offset: 20000 });
    if (!rest.text.includes('runs:1') || !rest.text.includes('(End:')) return `evaluate's next part: ${rest.text.slice(-300)}`;
    const thrown = await run('evaluate', { script: "throw new Error('smoke boom')" });
    if (!thrown.error || !thrown.text.includes('smoke boom')) return `evaluate a throw: ${thrown.text}`;
    const nothing = await run('evaluate', { script: 'void 0' });
    if (nothing.error || !nothing.text.includes('undefined')) return `evaluate undefined: ${nothing.text}`;

    // network: the first call starts listening; the page's request shows after a reload, with its body.
    const listening = await run('network');
    if (listening.error || !listening.text.includes('started listening')) return `network: ${listening.text}`;
    await run('open', { url });
    let listed: BrowserToolResult = listening;
    const started = performance.now();
    while (performance.now() - started < 5_000) {
      listed = await run('network', { filter: '/api/items' });
      if (/ 200 /.test(listed.text)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const id = listed.text.match(/^(r\d+) GET 200 .*\/api\/items\?from=smoke/m)?.[1];
    if (!id) return `network's list:\n${listed.text}`;
    if (/cookie|authorization/i.test(listed.text)) return 'network listed headers';
    // The status is there before the whole body is.
    let body = await run('network', { id });
    for (const until = performance.now() + 5_000; /finished yet/.test(body.text) && performance.now() < until; body = await run('network', { id })) await new Promise((resolve) => setTimeout(resolve, 100));
    if (body.error || !body.text.includes('SECOND-ITEM-MARKER')) return `network's body: ${body.text}`;

    // XML documents, as Atom (text) and as XML (Chromium's viewer): read gives the source.
    for (const path of ['feed.xml', 'data.xml']) {
      await run('open', { url: `${url}${path}` });
      const feed = await run('read');
      if (!feed.text.includes('XML source') || !feed.text.includes('<title>Smoke feed</title>') || feed.text.includes('style information')) return `read ${path}:\n${feed.text}`;
    }
    return `ok: scripts off refused, read ${total.toLocaleString('en-US')} characters in parts and two XML sources, evaluate read a global, awaited a fetch, paged a long result from one run, reported a throw and undefined, network listed ${id} and returned its body`;
  } finally {
    server.close();
    deps.setPrefs(before);
  }
}

/**
 * A page that needs a page's clocks to go on: the button's click waits for animation frames and the end of a
 * transition, as a dialog does that fades out before its page loads. A hidden page gets neither, unless an agent works
 * in it (`agentPages.ts`).
 */
const CLOCKS_PAGE = `<!doctype html><title>Smoke dialog</title>
<div id="box" style="opacity: 1; transition: opacity 120ms"><h1>Load scripts?</h1><button id="go">Load scripts</button></div>
<p id="out">Waiting</p>
<script>
document.getElementById('go').onclick = () => {
  const box = document.getElementById('box');
  box.addEventListener('transitionend', () => { document.getElementById('out').textContent = 'Went on'; }, { once: true });
  requestAnimationFrame(() => requestAnimationFrame(() => { box.style.opacity = '0.2'; }));
};
</script>`;

export interface BlockedSmokeDeps extends BrowserAgentSmokeDeps {
  /** The stand-in session, `idle` or `closed` (the engine's `smokeQueueHost`). No agent runs behind it. */
  host(sessionId: string, state: 'idle' | 'closed'): void;
  /** Messages in its conversation, as its agent would have written them (the engine's `smokeLive`). */
  live(sessionId: string, messages: Array<{ type: 'user' | 'assistant'; uuid: string; content: unknown; timestamp: string }>): void;
  /** Says that another computer watches the session's agent's page, or took it over (`control`), or that nobody does (the engine's `smokeWatching`). */
  watched(sessionId: string | null, control?: boolean): void;
  /** What you sent the stand-in, which the engine keeps in a file instead of sending it. */
  sent(sessionId: string): string[];
  /** The session the next steps work in, opened again at the end. */
  home(): Promise<void>;
}

/**
 * The blocked cards (docs/browser.md, When Seshboard stops the agent), in a stand-in session whose calls were really
 * refused: `evaluate` with scripts off, and one with the browser off. The refusal of `screenshot` is made up.
 * One card per reason under its last call; its switch changes the setting at once and folds it to a line with the time,
 * Try again tells the agent, off again opens the card again, and Show browser opens the panel. Before that, a page goes
 * on after a click while it is hidden, and gives its picture there.
 */
export async function runBrowserBlockedStep(win: BrowserWindow, deps: BlockedSmokeDeps): Promise<string> {
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const before = deps.prefs();
  const sessionId = `smoke-blocked-${randomUUID()}`;
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(CLOCKS_PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const run = (tool: BrowserToolRequest['tool'], args: Record<string, unknown> = {}) => deps.run({ sessionId, tool, args });
  const write = (type: 'user' | 'assistant', content: unknown) => deps.live(sessionId, [{ type, uuid: randomUUID(), content, timestamp: new Date().toISOString() }]);
  /** The call and its answer in the conversation, as the `browser` server hands it to the agent. */
  const record = (tool: BrowserToolRequest['tool'], args: Record<string, unknown>, result: BrowserToolResult) => {
    const id = `toolu_${randomUUID()}`;
    const answer = toCallToolResult(result);
    write('assistant', [{ type: 'tool_use', id, name: `mcp__browser__${tool}`, input: args }]);
    write('user', [{ type: 'tool_result', tool_use_id: id, content: answer.content, ...(answer.isError ? { is_error: true } : {}) }]);
  };
  const pane = `[data-current-session="${sessionId}"]`;
  const row = `document.querySelector('[data-session-list] [data-session-id="${sessionId}"]')`;
  const cards = (code: string, state = '') => `document.querySelectorAll('${pane} [data-blocked-card="${code}"]${state && `[data-blocked-state="${state}"]`}')`;
  const inCard = (code: string, selector: string) => `document.querySelector('${pane} [data-blocked-card="${code}"] ${selector}')`;
  const show = async () => {
    // The small window below closes the sidebar, which comes back a moment after the window has its size again.
    if (!(await waitInPage(win, "!!document.querySelector('[data-session-list]')", 5_000))) return false;
    await js("document.querySelector('[data-session-list]').scrollTop = 0");
    await waitInPage(win, `!!${row}`, 5_000);
    await js(`${row}?.click()`);
    return waitInPage(win, `!!document.querySelector('${pane} textarea[data-composer]')`, 5_000);
  };
  const wasSent = async (text: string) => {
    const until = performance.now() + 3_000;
    while (!deps.sent(sessionId).includes(text) && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    return deps.sent(sessionId).filter((t) => t === text).length;
  };
  try {
    deps.setPrefs({ browserEnabled: true, browserControl: true, browserScripts: false });
    deps.host(sessionId, 'idle');
    if (!(await show())) return 'the stand-in session did not open';
    // Someone on another computer who looks (#551) gets no page until the agent opened one.
    const watch = () => deps.run({ sessionId, tool: 'screenshot', args: {}, watch: true });
    const early = await watch();
    if (early.error || early.image) return `a look before the agent opened a page: ${early.text || 'a picture'}`;
    const opened = await run('open', { url });
    if (opened.error || !opened.text.includes('Smoke dialog')) return `open: ${opened.text}`;

    // Off screen, on Home: the page keeps its size, and the click's animation frames and transition still run.
    const box = `(() => { const { left, width, height } = document.querySelector('[data-web-preview-page][data-web-preview-owner="${sessionId}"]').getBoundingClientRect(); return { left, size: Math.round(width) + 'x' + Math.round(height) }; })()`;
    if (!(await waitInPage(win, `${box}.left >= 0`, 3_000))) return 'the page did not come over its panel';
    const { size: shownSize } = await js(box);
    await js("document.querySelector('[data-go-home]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-current-session]')", 3_000))) return 'Home did not open';
    if (!(await waitInPage(win, `${box}.left < 0`, 3_000))) return 'the page was not parked on Home';
    const { size: hiddenSize } = await js(box);
    if (hiddenSize !== shownSize) return `the hidden page went from ${shownSize} to ${hiddenSize}`;
    const button = (await run('snapshot')).text.match(/button "Load scripts" \[ref=(e\d+)\]/)?.[1];
    if (!button) return 'no button in the hidden page\'s snapshot';
    const clicked = await run('click', { ref: button });
    if (clicked.error) return `the click in the hidden page: ${clicked.text}`;
    let after = await run('snapshot');
    for (const until = performance.now() + 4_000; !after.text.includes('text: Went on') && performance.now() < until; after = await run('snapshot')) await new Promise((resolve) => setTimeout(resolve, 100));
    if (!after.text.includes('text: Went on')) return `the hidden page did not go on after the click:\n${after.text}`;
    // Its picture too, on Home, with the window hidden and with it as small as a pop-out can be: the page as it is now, white where it has no background, and
    // nothing in the window moves for it.
    for (const window of ['', ' in a hidden window', ' in a small window']) {
      const [hidden, small] = [window.includes('hidden'), window.includes('small')];
      const [focused, size, least] = [win.isFocused(), win.getSize(), win.getMinimumSize()];
      let shrank = true;
      if (hidden) win.hide();
      if (small) {
        win.setMinimumSize(480, 400);
        win.setSize(480, 420);
        shrank = await waitInPage(win, 'innerWidth < 600', 2_000);
      }
      const shot = await run('screenshot');
      // Chromium draws only what is in the window: a page past its edge gives half a picture.
      const cut = await js("(() => { const page = document.querySelector('[data-web-preview-faint]')?.getBoundingClientRect(); return !!page && (page.width > innerWidth || page.height > innerHeight); })()");
      if (hidden) focused ? win.show() : win.showInactive();
      if (small) {
        win.setSize(size[0]!, size[1]!);
        win.setMinimumSize(least[0]!, least[1]!);
        if (!(await waitInPage(win, 'innerWidth >= 600', 2_000))) return 'the window did not get its size back';
      }
      const where = `the hidden page${window}`;
      if (!shrank) return 'the window did not get small';
      if (shot.error || !shot.image) return `a picture of ${where}: ${shot.text}`;
      const wrong = pictureWrong(shot.image.data);
      if (wrong) return `the picture of ${where} ${wrong}`;
      if (cut) return `${where} is larger than its window`;
      if (await js("!!document.querySelector('[data-current-session]') || !document.querySelector('[data-web-preview-page][data-web-preview-faint]')")) return `${where} was not drawn out of sight`;
    }
    // Off screen again before the agent acts on it: a dropdown's menu is a window of its own, which you would see. The
    // key comes while a picture is taken, which still gets there.
    const [both] = await Promise.all([run('screenshot'), run('press', { key: 'Tab' })]);
    if (both.error || !both.image) return `a picture with a key pressed meanwhile: ${both.text}`;
    if (await js("!!document.querySelector('[data-web-preview-faint]')")) return 'the hidden page stayed in the window for a key';

    const seen = await watch();
    if (seen.error || !seen.image || seen.url !== url) return `a look at the hidden page from another computer: ${seen.text || seen.url}`;
    const wrongSeen = pictureWrong(seen.image.data);
    if (wrongSeen) return `the picture for another computer ${wrongSeen}`;
    // Live, still hidden: the page at once, then as it moves, and how it ends although the reader is slow.
    const next = (after: number) => deps.run({ sessionId, tool: 'screenshot', args: {}, watch: { after } });
    let live = await next(0);
    if (live.error || !live.image || live.url !== url) return `the hidden page live: ${live.text || live.url || 'no picture'}`;
    const wrongLive = pictureWrong(live.image.data);
    if (wrongLive) return `the live picture ${wrongLive}`;
    const page = webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.getURL() === url)!;
    await page.executeJavaScript("{ let n = 0; const paint = (c) => { document.body.style.background = c; }; const t = setInterval(() => { paint(++n % 2 ? 'red' : 'blue'); if (n > 15) { clearInterval(t); paint('lime'); } }, 50); } 0");
    const cornerOf = (jpeg: string) => {
      const image = nativeImage.createFromBuffer(Buffer.from(jpeg, 'base64'));
      const { width, height } = image.getSize();
      const at = (Math.floor(height * 0.9) * width + Math.floor(width * 0.9)) * 4;
      const [b, g, r] = image.toBitmap().subarray(at, at + 3) as unknown as [number, number, number];
      return g > 180 && b < 160 && r < 160 ? 'lime' : r > b ? 'red' : 'blue';
    };
    let pictures = 0;
    let corner = '';
    for (const until = performance.now() + 5_000; corner !== 'lime' && performance.now() < until; pictures++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      live = await next(live.frame ?? 0);
      corner = live.image ? cornerOf(live.image.data) : live.text;
    }
    if (corner !== 'lime') return `the live page did not end as the page did: ${corner} after ${pictures} pictures`;
    // Taken over, still hidden, also at another zoom: a click, typed text, Select all, a key and the wheel land where the picture shows them.
    await page.executeJavaScript(`{ const pad = document.createElement('div'); pad.id = 'pad'; pad.innerHTML = '<input style="position:fixed;left:40%;top:40%;width:20%;height:10%"><button style="position:fixed;left:40%;top:60%;width:20%;height:10%">Go</button><a href="/dragged" style="position:fixed;left:10%;top:40%;width:20%;height:10%">Drag me</a><div id="drop" style="position:fixed;left:10%;top:60%;width:20%;height:10%"></div><div style="height:4000px"></div>'; document.body.append(pad); window.clicks = 0; pad.querySelector('button').onclick = () => window.clicks++; const drop = pad.querySelector('#drop'); drop.ondragover = (e) => { e.preventDefault(); window.over = true; }; drop.ondrop = (e) => { e.preventDefault(); window.dropped = new URL(e.dataTransfer.getData('text/uri-list')).pathname; }; } 0`);
    // Meanwhile someone types in this window: the focus and their keys stay there, and nothing here closes.
    await js(`{ const typing = document.createElement('textarea'); typing.dataset.smokeTyping = ''; document.body.append(typing); typing.focus(); window.smokeLeft = 0; typing.onblur = () => window.smokeLeft++; } 0`);
    const act = (what: AgentPageAct) => deps.run({ sessionId, tool: 'screenshot', args: {}, watch: { act: what } });
    const clickAt = async (x: number, y: number) => {
      for (const mouse of ['down', 'up'] as const) await act({ mouse, x, y, clicks: 1 });
    };
    // The page doesn't notice them: a list that closes when it loses the focus stays open.
    await page.executeJavaScript("window.left = 0; addEventListener('blur', () => window.left++); 0");
    const zoom = page.getZoomFactor();
    for (const at of [zoom, zoom * 1.5]) {
      page.setZoomFactor(at);
      // The picture's size is of the last picture.
      await new Promise((resolve) => setTimeout(resolve, 300));
      live = await next(live.frame ?? 0);
      await page.executeJavaScript("window.clicks = 0; window.dropped = ''; window.over = false; scrollTo(0, 0); document.querySelector('#pad input').value = ''; 0");
      await clickAt(0.5, 0.45);
      const typed = await act({ text: 'wrong' });
      if (typed.error) return `a page someone took over: ${typed.text}`;
      await act({ key: 'SelectAll', shift: false });
      await act({ text: 'héllo' });
      await act({ key: 'Backspace', shift: false });
      await act({ mouse: 'down', x: 0.2, y: 0.45, clicks: 1 });
      for (const y of [0.47, 0.5, 0.55, 0.6, 0.65]) {
        await act({ mouse: 'drag', x: 0.2, y, clicks: 1 });
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      // As someone who looks does: they let go once the page shows the link over its place. A slow page starts the drag late, and one
      // that starts after the button came up is called off, with the click behind it.
      const over = () => page.executeJavaScript('window.over') as Promise<boolean>;
      for (const until = performance.now() + 3_000; !(await over()) && performance.now() < until; await new Promise((resolve) => setTimeout(resolve, 40))) await act({ mouse: 'drag', x: 0.2, y: 0.65, clicks: 1 });
      await act({ mouse: 'up', x: 0.2, y: 0.65, clicks: 1 });
      await clickAt(0.5, 0.65);
      await act({ scroll: { x: 0, y: 300 }, x: 0.5, y: 0.2 });
      const did = () => page.executeJavaScript("JSON.stringify([document.querySelector('#pad input').value, window.clicks, window.dropped, scrollY > 0])") as Promise<string>;
      const done = '["héll",1,"/dragged",true]';
      let now = '';
      for (const until = performance.now() + 3_000; now !== done && performance.now() < until; await new Promise((resolve) => setTimeout(resolve, 50))) now = await did();
      if (now !== done) return `what was done in the hidden page at zoom ${at}: ${now}`;
      if (!(await waitInPage(win, "document.activeElement?.matches('[data-smoke-typing]') && !window.smokeLeft && !document.querySelector('[data-smoke-typing]').value", 1_000))) return `what someone does in the page takes the keyboard here (zoom ${at}): ${await js("JSON.stringify([document.activeElement?.tagName, window.smokeLeft, document.querySelector('[data-smoke-typing]').value])")}`;
      typeInWindow(win, 'k');
      if (!(await waitInPage(win, "document.querySelector('[data-smoke-typing]').value === 'k'", 1_000)) || (await did()) !== done) return `a key typed here after a click in the page (zoom ${at}): ${await js("document.querySelector('[data-smoke-typing]').value")}, in the page ${await did()}`;
      await js("document.querySelector('[data-smoke-typing]').value = ''; 0");
      if (await page.executeJavaScript('window.left')) return `a page someone took over lost the focus after their click (zoom ${at})`;
    }
    page.setZoomFactor(zoom);
    // Tab goes round in the page, past its last field too, and what the agent presses afterwards is for the page as well.
    await page.executeJavaScript("window.pressed = []; addEventListener('keydown', (e) => window.pressed.push(e.key), true); 0");
    await js("{ const beside = document.createElement('button'); beside.dataset.smokeBeside = ''; beside.textContent = 'Beside'; document.querySelector('[data-smoke-typing]').before(beside); } 0");
    for (let i = 0; i < 8; i++) await act({ key: 'Tab', shift: false });
    const typingHere = () => js("Boolean(document.activeElement?.matches('[data-smoke-typing]'))");
    // A click in the page's last field with Tab right behind it, as from a slow connection.
    await page.executeJavaScript("{ const last = document.createElement('button'); last.id = 'last'; last.style.cssText = 'position:fixed;left:70%;top:60%;width:20%;height:10%'; document.body.append(last); } 0");
    for (let i = 0; i < 6; i++) {
      await clickAt(0.8, 0.65);
      await act({ key: 'Tab', shift: false });
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (!(await typingHere())) return `a click and Tab in the page moved the focus here to ${await js("document.activeElement?.outerHTML.slice(0, 120)")} (${i})`;
    }
    // Whoever moves the focus here themselves meanwhile keeps it there.
    await act({ key: 'Tab', shift: false });
    await js("document.querySelector('[data-smoke-beside]').focus(); 0");
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (!(await js("document.activeElement?.matches('[data-smoke-beside]')"))) return 'Tab in the page took the focus back from where it was put here';
    await js("window.smokeLeft = 0; { const typing = document.querySelector('[data-smoke-typing]'); typing.onblur = null; typing.focus(); typing.onblur = () => window.smokeLeft++; } 0");
    await page.executeJavaScript("document.querySelector('#last').remove(); 0");
    // Taken back with the button down on Go: it comes up, and clicks nothing.
    await page.executeJavaScript("window.clicks = 0; window.ups = 0; addEventListener('mouseup', () => window.ups++, true); 0");
    await act({ mouse: 'down', x: 0.5, y: 0.65, clicks: 1 });
    await deps.run({ sessionId, tool: 'screenshot', args: {}, watch: { act: null } });
    await new Promise((resolve) => setTimeout(resolve, 700));
    if (await js("window.keptFocus?.size || document.querySelector('[data-focus-stop]')")) return 'the stops for Tab beside the page stayed';
    const agents = await deps.run({ sessionId, tool: 'press', args: { key: 'End' } });
    const pressed = String(await page.executeJavaScript("window.pressed.join()"));
    const went = String(await page.executeJavaScript("JSON.stringify([window.clicks, window.ups, document.querySelector('#pad button').matches(':active')])"));
    if (went !== '[0,1,false]') return `a take over that ended with the button down: ${went}`;
    const here = String(await js("JSON.stringify([document.activeElement?.matches('[data-smoke-typing]'), window.smokeLeft, document.querySelector('[data-smoke-typing]').value])"));
    if (agents.error || !pressed.startsWith('Tab,') || !pressed.endsWith(',End') || here !== '[true,0,""]') return `Tab in a page someone took over, then a key of the agent: the page got ${pressed}, the window ${here} ${agents.error ? agents.text : ''}`;
    await js("document.querySelector('[data-smoke-beside]').remove(); document.querySelector('[data-smoke-typing]').remove(); 0");
    await page.executeJavaScript("document.querySelector('#pad').remove(); document.body.style.background = ''; 0");
    if (await js("!!document.querySelector('[data-current-session]')")) return 'a look from another computer opened the session';

    write('user', 'Check the tenant in the browser.');
    for (const script of ['document.title', 'await fetch("/_api/web")']) {
      const off = await run('evaluate', { script });
      if (off.blocked !== 'scripts-off') return `evaluate with scripts off: ${off.text}`;
      record('evaluate', { script }, off);
    }
    // What a page that still gives no picture says (one that hangs).
    record('screenshot', {}, blockedResult('browser-hidden'));
    write('assistant', [{ type: 'text', text: 'I can’t go on yet: scripts are off, and the panel is not on screen.' }]);
    if (!(await show())) return 'the stand-in session did not open again';
    if (!(await waitInPage(win, `${cards('scripts-off', 'open')}.length === 1 && ${cards('browser-hidden', 'open')}.length === 1`, 5_000)))
      return `the cards: ${JSON.stringify(await js(`[...document.querySelectorAll('${pane} [data-blocked-card]')].map((c) => c.dataset.blockedCard + ' ' + c.dataset.blockedState)`))}`;
    const wanted = (await js(`${inCard('scripts-off', '[data-blocked-wanted]')}.innerText`)) as string;
    if (!wanted.includes('/_api/web')) return `the card is not at the last call it stopped: "${wanted}"`;
    const text = (await js(`document.querySelector('${pane}').innerText`)) as string;
    if (text.includes('[seshboard:')) return 'the marker shows in the conversation';
    if (!text.includes('read tokens and change data as you')) return 'the card does not carry the setting\'s warning';
    await deps.shot('browser-blocked');

    // The switch: the setting changes at once, the card folds with the time, and the same session can run scripts.
    await js(`${inCard('scripts-off', '[data-blocked-switch]')}.click()`);
    if (!(await waitInPage(win, `${cards('scripts-off', 'fixed')}.length === 1`, 3_000)) || !deps.prefs().browserScripts) return 'the switch did not turn scripts on';
    const line = (await js(`${inCard('scripts-off', '[data-blocked-line]')}.innerText`)) as string;
    if (!/^Scripts in pages turned on · \d/.test(line)) return `the folded card says "${line}"`;
    const now = await run('evaluate', { script: 'document.title' });
    if (now.error || !now.text.includes('Smoke dialog')) return `evaluate after the switch: ${now.text}`;
    if (!(await waitInPage(win, `document.activeElement === ${inCard('scripts-off', '[data-blocked-retry]')}`, 2_000))) return 'the keyboard did not go on to Try again';
    await js(`${inCard('scripts-off', '[data-blocked-retry]')}.click()`);
    if ((await wasSent(BLOCKED['scripts-off'].retry)) !== 1) return `Try again did not tell the agent once: ${JSON.stringify(deps.sent(sessionId))}`;
    if (!(await waitInPage(win, `!${inCard('scripts-off', '[data-blocked-retry]')}`, 3_000))) return 'Try again stayed';
    await deps.shot('browser-blocked-fixed');
    // Off again from the same card, and from Settings' side: the card follows the setting.
    await js(`${inCard('scripts-off', 'button[data-blocked-line]')}.click()`);
    if (!(await waitInPage(win, `!!${inCard('scripts-off', '[data-blocked-switch]')}`, 2_000))) return 'the line did not open on the switch';
    await js(`${inCard('scripts-off', '[data-blocked-switch]')}.click()`);
    if (!(await waitInPage(win, `${cards('scripts-off', 'open')}.length === 1`, 3_000)) || deps.prefs().browserScripts) return 'the card did not turn scripts off again';
    deps.setPrefs({ browserScripts: true });
    if (!(await waitInPage(win, `${cards('scripts-off', 'fixed')}.length === 1`, 3_000))) return 'the card did not follow the setting turned on elsewhere';

    // Show browser, with the panel hidden (Escape keeps its tabs): it opens, the agent hears it, and the picture works.
    await js(`document.querySelector('${pane} [data-web-preview]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    if (!(await waitInPage(win, `!document.querySelector('${pane} [data-web-preview]')`, 3_000))) return 'the panel did not hide';
    await js(`${inCard('browser-hidden', '[data-blocked-show-browser]')}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('${pane} [data-web-preview]') && ${cards('browser-hidden', 'fixed')}.length === 1`, 5_000))) return 'Show browser did not open the panel';
    if ((await wasSent(BLOCKED['browser-hidden'].retry)) !== 1) return 'Show browser did not tell the agent once';
    let picture = await run('screenshot');
    // A slow runner can take longer to draw the page than one call waits. The agent is told to try again, so this does.
    const again = picture.error;
    if (again) picture = await run('screenshot');
    if (picture.error || !picture.image) return `the picture after Show browser: ${picture.text}`;
    // Watched live with the panel on screen, while the agent listens to the page's requests: both go on, and the panel says who looks.
    live = await next(0);
    const listens = await run('network');
    if (listens.error) return `network while someone watches: ${listens.text}`;
    await run('evaluate', { script: "document.body.style.background = 'lime'; await fetch('/?while-watched')" });
    for (const until = performance.now() + 5_000; (!live.image || cornerOf(live.image.data) !== 'lime') && performance.now() < until; ) live = await next(live.frame ?? 0);
    if (!live.image || cornerOf(live.image.data) !== 'lime') return `the page on screen is not live: ${live.text || 'an old picture'}`;
    if (!(await run('network')).text.includes('while-watched')) return 'network missed a request while someone watches';
    deps.watched(sessionId);
    if (!(await waitInPage(win, `document.querySelector('${pane} [data-web-preview-watched]')?.innerText.includes('Smoke Mac sees')`, 3_000))) return 'the panel does not say who watches';
    await deps.shot('browser-watched');
    deps.watched(sessionId, true);
    if (!(await waitInPage(win, `document.querySelector('${pane} [data-web-preview-taken]')?.innerText.includes('Smoke Mac uses') && !document.querySelector('${pane} [data-web-preview-watched]')`, 3_000))) return 'the panel does not say who uses the page';
    await deps.shot('browser-taken');
    // The engine knows of nobody here, so its next status has none.
    await js(`document.querySelector('${pane} [data-web-preview-take-back]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('${pane} [data-web-preview-take-back][aria-busy]')`, 3_000))) return 'Take back did not finish';
    deps.watched(null);
    if (!(await waitInPage(win, `!document.querySelector('${pane} [data-web-preview-watched]')`, 3_000))) return 'the sign stayed after the last one left';

    // The browser itself off: its card turns on both settings it needs.
    deps.setPrefs({ browserEnabled: false, browserControl: false });
    const off = await run('snapshot');
    if (off.blocked !== 'browser-off' || off.text !== blockedResult('browser-off').text) return `a call with the browser off: ${off.text}`;
    record('snapshot', {}, off);
    if (!(await waitInPage(win, `${cards('browser-off', 'open')}.length === 1`, 5_000))) return 'no card with the browser off';
    await js(`${inCard('browser-off', '')}.scrollIntoView({ block: 'center' })`);
    await deps.shot('browser-blocked-off');
    await js(`${inCard('browser-off', '[data-blocked-switch]')}.click()`);
    if (!(await waitInPage(win, `${cards('browser-off', 'fixed')}.length === 1`, 3_000)) || !deps.prefs().browserEnabled || !deps.prefs().browserControl) return 'the switch did not turn the browser on';
    return `ok: a hidden page went on after a click and gave its picture out of sight, also in a hidden window, one card per reason at its last call, the switch turned scripts on at once and off again, Try again and Show browser told the agent once each, and the browser\'s switch turned it on${again ? ' (the picture after Show browser at the second try)' : ''}`;
  } finally {
    server.close();
    deps.host(sessionId, 'closed');
    deps.setPrefs(before);
    await deps.home();
  }
}
