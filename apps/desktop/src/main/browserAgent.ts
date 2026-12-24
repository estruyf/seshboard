import { app, ipcMain, nativeImage, webContents, type BrowserWindow, type NativeImage, type WebContents } from 'electron';
import { blockedResult, IpcChannel, isScriptTool, siteOf, type BrowserAgentTarget, type BrowserAgentTargetRequest, type BrowserToolRequest, type BrowserToolResult } from '@seshboard/protocol/bridge';
import { isProfilePartition, browserProfilePartition, localFileInput, shortUrl, isLocalFilePage } from '@seshboard/protocol/client';
import type { LocalFilePages } from './localFilePages.ts';
import { isBrowserSession } from './webPreview.ts';
import { CONSOLE_KEEP, consoleLevel, consoleText, EVALUATE_MS, evaluateSource, evaluateText, focusScript, keyEvents, locateScript, nameScript, pagedText, READ_SCRIPT, readText, SNAPSHOT_SCRIPT, snapshotText, type ConsoleEntry, type EvaluateResult } from './browserAgentScripts.ts';
import { bodyText, NetworkLog, networkText } from './browserNetwork.ts';
import { AgentPages } from './agentPages.ts';
import { PageDebuggers } from './pageDebugger.ts';
import type { AgentPageAct } from '@seshboard/protocol/client';
import { pageEvents } from './pageInput.ts';
import { PageStream } from './pageStream.ts';
import { shotAttempts, shotRefusal, type ShotAttempt, type ShotPlace } from './browserShot.ts';

/*
 * Browser control (docs/browser.md): the engine hands each browser tool call to main, which drives the session's
 * page. The window that shows the session (its pop-out, or the main window) says which page that is and opens it
 * (`BrowserAgentTargetRequest`); main then reads it with a script and clicks and types with input events, as a person
 * would. Which sites a call may touch was decided before it got here, in the engine's permission check.
 */

export interface BrowserAgentDeps {
  /** The window that shows a session: its pop-out, or the main window. */
  windowFor(sessionId: string): BrowserWindow | null;
  /** Settings › General › Allow browser, and Settings › Browser › Allow Seshboard to control the browser. */
  enabled(): boolean;
  /** Settings › Browser › Allow scripts in pages: evaluate and network (the engine checks it too, and asks per site). */
  scripts(): boolean;
  /** Files on this computer: `open` takes a path or a `file:` address and loads the file's page (`localFilePages.ts`). */
  localFiles: Pick<LocalFilePages, 'pageFor'>;
}

/** How long a page may take to load before `open` answers anyway. */
const LOAD_MS = 20_000;
/** How long a window may take to say which page it is. */
const TARGET_MS = 8_000;
/** The widest picture `screenshot` sends, so a large window doesn't cost too much of Claude's context. */
const SHOT_WIDTH = 1280;
/** How long one screenshot attempt may take: a page that isn't drawn may never answer. */
const SHOT_MS = 5_000;
/** How long a page stays drawn for a screenshot, and its window awake: longer than both attempts at a hidden one. */
const DRAWN_MS = 2 * SHOT_MS + 2_000;
/** Someone watches from another computer: how often the agent's page is looked up again, and kept drawn. */
const FOLLOW_MS = 2_000;
/** The least time between two pictures they get. */
const FRAME_MS = 100;
/** How long to wait for the page to change before saying nothing did, and how long after the last question to stop. */
const NEXT_MS = 10_000;
/** How long a repaint may take before `screenshot` captures again. */
const REPAINT_MS = 250;

/** What the protocol may buffer of a page's responses for `network`, so a body can still be read after it arrived. */
const NETWORK_BUFFER = { maxTotalBufferSize: 50 * 1024 * 1024, maxResourceBufferSize: 10 * 1024 * 1024 };

const NOT_DRAWN = 'The page did not draw a picture. Its window can be minimized, or that computer locked.';

/** A page someone watches from another computer. */
interface Live {
  /** The number of `last`, 0 before the first. */
  frame: number;
  last: BrowserToolResult;
  /** When `last` came. */
  at: number;
  /** Questions waiting for an answer now. */
  asking: number;
  stream: PageStream | null;
  startedAt: number;
  /** The stream gave a picture. */
  drew: boolean;
  /** Called at each new picture or reason. */
  heard: Set<() => void>;
  idle?: ReturnType<typeof setTimeout>;
}

const fail = (text: string): BrowserToolResult => ({ text, error: true });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function installBrowserAgent(deps: BrowserAgentDeps): { run(request: BrowserToolRequest): Promise<BrowserToolResult> } {
  // A page an agent works in runs at full speed while its panel is hidden.
  const agentPages = new AgentPages();
  // On Windows and Linux a hidden or covered window draws none of its pages unless it runs at full speed itself.
  const drawnWindows = new AgentPages(DRAWN_MS);
  // Each page's console, from the moment it exists, so `console` can say what happened before Claude asked.
  const consoles = new Map<number, ConsoleEntry[]>();
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;
    const id = contents.id;
    contents.on('console-message', (event: Electron.Event & { level?: unknown; message?: string; lineNumber?: number; sourceId?: string }, ...legacy: unknown[]) => {
      const level = event.level ?? legacy[0];
      const message = event.message ?? (legacy[1] as string | undefined) ?? '';
      const line = event.lineNumber ?? (legacy[2] as number | undefined) ?? null;
      const source = event.sourceId ?? (legacy[3] as string | undefined) ?? null;
      const list = consoles.get(id) ?? [];
      list.push({ level: consoleLevel(level), text: String(message), source: source || null, line: line || null });
      consoles.set(id, list.slice(-CONSOLE_KEEP));
    });
    contents.once('destroyed', () => consoles.delete(id));
  });

  // Each page's one DevTools connection, for what here uses it.
  const debuggers = new PageDebuggers();
  // `evaluate`'s last result on each page, so a long one is read on in parts without running the script again.
  const evaluated = new Map<number, { script: string; url: string; result: EvaluateResult }>();
  // `network`: each page's requests, from the first call on it (the debugger attaches then), until the page goes.
  const networks = new Map<number, { log: NetworkLog; stopped: string | null }>();
  const listen = async (page: WebContents): Promise<{ log: NetworkLog; started: boolean } | { error: string }> => {
    const known = networks.get(page.id);
    if (known && !known.stopped) return { log: known.log, started: false };
    const again = known?.stopped ? ` (it stopped listening before: ${known.stopped})` : '';
    try {
      // Someone else's debugger on the page (the person's developer tools in some versions) would clash: say so.
      if (!debuggers.take(page, 'network')) throw new Error('another debugger is attached to the page');
    } catch (error) {
      return { error: `Seshboard can’t listen to this page’s requests: ${(error as Error).message}${again}. Close the page’s developer tools and try again.` };
    }
    const state = { log: new NetworkLog(), stopped: null as string | null };
    networks.set(page.id, state);
    page.debugger.on('message', (_event, method, params) => state.log.onEvent(method, (params ?? {}) as Record<string, unknown>));
    page.debugger.once('detach', (_event, reason) => {
      state.stopped = reason || 'the debugger was detached';
    });
    if (!known) page.once('destroyed', () => networks.delete(page.id));
    try {
      await page.debugger.sendCommand('Network.enable', NETWORK_BUFFER);
    } catch (error) {
      networks.delete(page.id);
      debuggers.give(page, 'network');
      return { error: `Seshboard can’t listen to this page’s requests: ${(error as Error).message}.` };
    }
    return { log: state.log, started: true };
  };
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;
    const id = contents.id;
    contents.once('destroyed', () => {
      evaluated.delete(id);
      networks.delete(id);
    });
  });

  // Each question to a window, answered by its id.
  let nextId = 1;
  const pending = new Map<number, { window: WebContents; resolve(target: BrowserAgentTarget): void }>();
  ipcMain.on(IpcChannel.browserAgentTargetReply, (event, reply: (BrowserAgentTarget & { requestId?: unknown }) | null) => {
    const id = typeof reply?.requestId === 'number' ? reply.requestId : -1;
    const asked = pending.get(id);
    if (!asked || asked.window !== event.sender) return;
    pending.delete(id);
    asked.resolve({
      contentsId: typeof reply!.contentsId === 'number' ? reply!.contentsId : null,
      url: typeof reply!.url === 'string' ? reply!.url : null,
      profileId: typeof reply!.profileId === 'string' ? reply!.profileId : null,
      ...(typeof reply!.onScreen === 'boolean' ? { onScreen: reply!.onScreen } : {}),
      ...(typeof reply!.error === 'string' ? { error: reply!.error } : {}),
    });
  });

  const target = (win: BrowserWindow, sessionId: string, open: string | null, ensure: boolean, profileId: string | null = null, draw = false, acts = false, watch = false) =>
    new Promise<BrowserAgentTarget>((resolve) => {
      const requestId = nextId++;
      const timer = setTimeout(() => {
        pending.delete(requestId);
        resolve({ contentsId: null, url: null, error: 'The window did not answer' });
      }, TARGET_MS);
      pending.set(requestId, {
        window: win.webContents,
        resolve: (answer) => {
          clearTimeout(timer);
          resolve(answer);
        },
      });
      const request: BrowserAgentTargetRequest = { requestId, sessionId, open, ensure, ...(open ? { profileId } : {}), ...(draw ? { draw: DRAWN_MS } : {}), ...(acts ? { acts } : {}), ...(watch ? { watch } : {}) };
      win.webContents.send(IpcChannel.browserAgentTarget, request);
    });

  /** The page, only when it is one of this window's browser pages, in a browser profile's guarded partition. */
  const pageOf = (win: BrowserWindow, contentsId: number | null): WebContents | null => {
    const page = contentsId === null ? null : webContents.fromId(contentsId);
    if (!page || page.isDestroyed() || page.getType() !== 'webview' || page.hostWebContents !== win.webContents) return null;
    return isBrowserSession(page.session) ? page : null;
  };

  /** Waits until the page stops loading, once it has started on something new or a moment passed. */
  const settled = async (page: WebContents, before: string | null) => {
    const start = Date.now();
    while (Date.now() - start < LOAD_MS && !page.isDestroyed()) {
      const moved = page.getURL() !== before || Date.now() - start > 1_500;
      if (moved && !page.isLoading()) return;
      await wait(100);
    }
  };

  /** A page's address for the agent: a file page as its file's path, not the scheme main serves it on. */
  const addressOf = (page: WebContents) => (isLocalFilePage(page.getURL()) ? shortUrl(page.getURL()) : page.getURL());
  const describe = (page: WebContents) => `${page.getTitle() || 'Untitled'} (${addressOf(page)})`;

  /** Resolves with `promise`, or rejects with `timeout` after `ms`. */
  const within = <T>(promise: Promise<T>, ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => (timer = setTimeout(() => reject(new Error('timeout')), ms)));
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  };

  /** One attempt at the page's picture (browserShot.ts says which, in order): the image, or why there is none. */
  const shoot = async (page: WebContents, attempt: ShotAttempt): Promise<NativeImage | string> => {
    try {
      if (attempt === 'repaint') {
        page.invalidate();
        await wait(REPAINT_MS);
      }
      if (attempt !== 'devtools') {
        const image = await within(page.capturePage(), SHOT_MS);
        return image.isEmpty() ? 'empty' : image;
      }
      // DevTools asks the page for a new frame and keeps it visible while it copies. Someone else's
      // debugger (the page's developer tools) is left alone.
      if (!debuggers.take(page, 'screenshot')) return 'debugger';
      try {
        const shot = (await within(page.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true }), SHOT_MS)) as { data?: string };
        const image = shot.data ? nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64')) : null;
        return image && !image.isEmpty() ? image : 'empty';
      } finally {
        debuggers.give(page, 'screenshot');
      }
    } catch (error) {
      return page.isDestroyed() ? 'Frame Gone' : ((error as Error)?.message ?? String(error));
    }
  };

  /** The page as it is now, as a JPEG; or where it was and why no attempt gave one. */
  const picture = async (win: BrowserWindow, page: WebContents, onScreen: boolean | null): Promise<{ data: string; mimeType: string } | { place: ShotPlace; errors: string[] }> => {
    const place = { onScreen, windowHidden: win.isMinimized() || !win.isVisible() };
    const errors: string[] = [];
    for (const attempt of shotAttempts(place)) {
      const shot = await shoot(page, attempt);
      if (typeof shot === 'string') {
        errors.push(shot);
        if (page.isDestroyed()) break;
        continue;
      }
      const image = shot.getSize().width > SHOT_WIDTH ? shot.resize({ width: SHOT_WIDTH }) : shot;
      return { data: image.toJPEG(80).toString('base64'), mimeType: 'image/jpeg' };
    }
    console.warn(`[browser] screenshot: ${errors.join(', ')} (on screen: ${place.onScreen}, window hidden: ${place.windowHidden})`);
    return { place, errors };
  };

  /** The page a session's agent opened, drawn wherever it is; or what someone who looks from another computer is told. */
  const watchedPage = async (sessionId: string): Promise<{ win: BrowserWindow; page: WebContents; onScreen: boolean | null } | BrowserToolResult> => {
    if (!deps.enabled()) return fail('The browser is off there.');
    const win = deps.windowFor(sessionId);
    if (!win || win.isDestroyed()) return fail('No Seshboard window is open there.');
    drawnWindows.keepAwake(win.webContents);
    const found = await target(win, sessionId, null, false, null, true, false, true);
    if (found.error) return fail('Its window did not answer.');
    if (found.url === null) return { text: '' };
    const page = pageOf(win, found.contentsId);
    return page ? { win, page, onScreen: found.onScreen ?? null } : fail('The page did not load there.');
  };

  /**
   * Someone on another computer looks at the page a session's agent opened (docs/remote-access.md): its picture, nothing
   * without an open page, or why there is none, in words for them. Nothing opens or moves on this screen.
   */
  const watch = async (sessionId: string): Promise<BrowserToolResult> => {
    const found = await watchedPage(sessionId);
    if (!('page' in found)) return found;
    const { win, page } = found;
    // One that was dropped to save memory loads again first.
    if (page.isLoading()) await Promise.race([settled(page, null), wait(SHOT_MS)]);
    const shot = await picture(win, page, found.onScreen);
    if ('errors' in shot) return fail(NOT_DRAWN);
    return { text: '', image: shot, url: addressOf(page) };
  };

  /** The pages watched live, by session: whoever watches the same one shares its pictures. */
  const lives = new Map<string, Live>();
  /** Numbers every picture and reason, so a reader's `after` stays right when watching starts over. */
  let frames = 0;

  /** Watches a session's agent's page until nobody asks any more: the tab it works in now, wherever it goes. */
  const begin = (sessionId: string): Live => {
    const it: Live = { frame: 0, last: { text: '' }, at: 0, asking: 0, stream: null, startedAt: 0, drew: false, heard: new Set() };
    lives.set(sessionId, it);
    const say = (result: BrowserToolResult) => {
      it.last = result;
      it.frame = ++frames;
      it.at = Date.now();
      for (const hear of it.heard) hear();
    };
    /** Something other than a picture, said once. */
    const sayOnce = (result: BrowserToolResult) => {
      if (!it.frame || it.last.image || it.last.text !== result.text) say(result);
    };
    const drop = () => {
      it.stream?.stop();
      it.stream = null;
    };
    const follow = async () => {
      const found = await watchedPage(sessionId);
      if (lives.get(sessionId) !== it) return;
      if (!('page' in found)) return drop(), sayOnce(found);
      const { page } = found;
      if (it.stream?.page !== page || !it.stream.live) {
        drop();
        it.startedAt = Date.now();
        it.drew = false;
        it.stream = PageStream.start(page, debuggers, (data) => {
          it.drew = true;
          say({ text: '', image: { data, mimeType: 'image/jpeg' }, url: addressOf(page) });
        });
      }
      if (!it.stream) sayOnce(fail('The page’s developer tools are open there.'));
      else if (!it.drew && Date.now() - it.startedAt > SHOT_MS) sayOnce(fail(NOT_DRAWN));
    };
    void (async () => {
      while (lives.get(sessionId) === it) {
        await follow().catch((error: Error) => (drop(), sayOnce(fail(`The page can’t be watched: ${error.message}`))));
        await wait(FOLLOW_MS);
      }
      drop();
    })();
    return it;
  };

  /** The next picture of that page (`WatchNext`), or the last one again when nothing changed for a while. */
  const watchNext = async (sessionId: string, after: number): Promise<BrowserToolResult> => {
    const it = lives.get(sessionId) ?? begin(sessionId);
    clearTimeout(it.idle);
    it.asking++;
    try {
      if (it.frame <= after || !it.frame) {
        let hear = () => {};
        const next = new Promise<void>((resolve) => it.heard.add((hear = resolve)));
        await wait(Math.max(0, it.at + FRAME_MS - Date.now()));
        if (it.frame <= after || !it.frame) {
          it.stream?.more();
          await within(next, NEXT_MS).catch(() => {});
        }
        it.heard.delete(hear);
      }
      return { ...it.last, frame: it.frame || after };
    } finally {
      it.asking--;
      if (!it.asking && lives.get(sessionId) === it) it.idle = setTimeout(() => lives.delete(sessionId), NEXT_MS);
    }
  };

  /** Someone who took that page over acts in it: only in the page they see now, so nothing without a picture. */
  const act = async (sessionId: string, input: AgentPageAct): Promise<BrowserToolResult> => {
    const stream = lives.get(sessionId)?.stream;
    if (!deps.enabled() || !stream?.live || !stream.view.width || stream.page.isDestroyed()) return fail('No page is watched now.');
    const page = stream.page as WebContents;
    for (const event of pageEvents(input, stream.view)) page.sendInputEvent(event);
    // A page that hangs or goes away meanwhile doesn't hold up what comes after, such as giving it back.
    if ('text' in input) await within(page.insertText(input.text), 2_000).catch(() => {});
    if ('key' in input && input.key === 'SelectAll') page.selectAll();
    return { text: '' };
  };

  const run = async (request: BrowserToolRequest): Promise<BrowserToolResult> => {
    if (typeof request.watch === 'object' && 'act' in request.watch) return act(request.sessionId, request.watch.act);
    if (typeof request.watch === 'object') return watchNext(request.sessionId, request.watch.after);
    if (request.watch) return watch(request.sessionId);
    if (request.tool === 'shared_tabs' || request.tool === 'shared_script' || request.tool === 'shared_network' || 'sharedTab' in request.args) return fail('Shared tabs are only available through the browser extension.');
    if (!deps.enabled()) return blockedResult('browser-off');
    const win = deps.windowFor(request.sessionId);
    if (!win || win.isDestroyed()) return fail('No Seshboard window is open for this session.');
    const { tool, args } = request;

    if (tool === 'where') {
      const where = await target(win, request.sessionId, null, false);
      // A click or type names its element by ref: the card says which one, in the page's own words.
      const ref = typeof args.ref === 'string' ? args.ref : null;
      const page = ref && where.contentsId !== null ? pageOf(win, where.contentsId) : null;
      const name = page ? ((await page.executeJavaScript(nameScript(ref!), true).catch(() => null)) as string | null) : null;
      return { text: '', url: where.url, profileId: where.profileId ?? null, target: name };
    }

    if (tool === 'open') {
      let url = String(args.url ?? '').trim();
      // A file on this computer (a path or a `file:` address) opens as its page on `seshboard-file:`.
      const file = localFileInput(url);
      if (file) {
        const page = await deps.localFiles.pageFor(file);
        if ('error' in page) return fail(page.error);
        url = page.url;
      } else if (!siteOf(url)) {
        return fail(`Only web addresses (http, https) and files on this computer open in the browser, not “${url}”.`);
      }
      // The browser profile the engine found for the name the agent gave (null: Default); only ever a profile's own id.
      const profileId = typeof args.profileId === 'string' && isProfilePartition(browserProfilePartition(args.profileId)) ? args.profileId : null;
      const profileName = profileId && typeof args.profileName === 'string' ? args.profileName : null;
      const opened = await target(win, request.sessionId, url, true, profileId);
      if (opened.error) return fail(opened.error);
      const page = pageOf(win, opened.contentsId);
      if (!page) return fail('The page did not open. Is the browser allowed in Settings › General?');
      agentPages.keepAwake(page);
      await settled(page, null);
      return { text: `Opened ${describe(page)}${profileName ? ` in the browser profile ${profileName}` : ''}. Use snapshot to read it.`, url: page.getURL() };
    }

    // The engine refuses too, and asks per site; this is the last word.
    if (isScriptTool(tool) && !deps.scripts()) return blockedResult('scripts-off');
    // A screenshot has the page drawn, wherever it is, in a window that draws.
    if (tool === 'screenshot') drawnWindows.keepAwake(win.webContents);
    // A tool that acts on the page may lead to another: the window marks what it lands on as the agent's.
    const acts = tool === 'click' || tool === 'type' || tool === 'press' || tool === 'evaluate';
    const found = await target(win, request.sessionId, null, true, null, tool === 'screenshot', acts);
    if (found.error) return fail(found.error);
    const page = pageOf(win, found.contentsId);
    if (!page) return fail('No page is open in this session’s browser. Open one with the open tool first: a web address or a file on this computer.');
    agentPages.keepAwake(page);

    switch (tool) {
      case 'snapshot': {
        const snapshot = (await page.executeJavaScript(SNAPSHOT_SCRIPT, true)) as { title: string; url: string; lines: string[]; truncated: boolean };
        return { text: snapshotText(snapshot), url: page.getURL() };
      }
      case 'click': {
        const ref = String(args.ref ?? '');
        const spot = (await page.executeJavaScript(locateScript(ref), true)) as { x: number; y: number; name: string; covered: boolean } | null;
        if (!spot) return fail(`No element ${ref} on the page now. Take a new snapshot.`);
        const before = page.getURL();
        // Input events are in the page's own pixels, which its zoom scales.
        const zoom = page.getZoomFactor();
        const x = Math.round(spot.x * zoom);
        const y = Math.round(spot.y * zoom);
        page.sendInputEvent({ type: 'mouseMove', x, y });
        page.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
        page.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
        await wait(150);
        await settled(page, before);
        return { text: `Clicked “${spot.name}”${spot.covered ? ' (something else was on top of it, and took the click)' : ''}. Now at ${describe(page)}.`, url: page.getURL() };
      }
      case 'type': {
        const ref = String(args.ref ?? '');
        const text = String(args.text ?? '');
        if (!(await page.executeJavaScript(focusScript(ref), true))) return fail(`No element ${ref} on the page now. Take a new snapshot.`);
        const before = page.getURL();
        if (text) await page.insertText(text);
        else for (const event of keyEvents('Backspace')!) page.sendInputEvent(event);
        if (args.submit === true) for (const event of keyEvents('Enter')!) page.sendInputEvent(event);
        await wait(100);
        if (args.submit === true) await settled(page, before);
        return { text: `Typed into ${ref}${args.submit === true ? ' and pressed Enter' : ''}. Now at ${describe(page)}.`, url: page.getURL() };
      }
      case 'press': {
        const events = keyEvents(String(args.key ?? ''));
        if (!events) return fail(`“${String(args.key)}” is not a key the browser tools know.`);
        const before = page.getURL();
        for (const event of events) page.sendInputEvent(event);
        await wait(100);
        await settled(page, before);
        return { text: `Pressed ${String(args.key)}. Now at ${describe(page)}.`, url: page.getURL() };
      }
      case 'screenshot': {
        const shot = await picture(win, page, found.onScreen ?? null);
        if ('errors' in shot) return shotRefusal(shot.place, shot.errors);
        return { text: `A picture of ${describe(page)}.`, image: shot, url: page.getURL() };
      }
      case 'console':
        return { text: consoleText(consoles.get(page.id) ?? []), url: page.getURL() };
      case 'read': {
        const read = (await page.executeJavaScript(READ_SCRIPT, true)) as { title: string; url: string; kind: string; text: string };
        return { text: readText(read, args.offset), url: page.getURL() };
      }
      case 'evaluate': {
        const script = String(args.script ?? '');
        if (!script.trim()) return fail('Give a script to run, such as document.title.');
        const url = page.getURL();
        const offset = typeof args.offset === 'number' ? args.offset : 0;
        // Reading on: the same script on the same page answers from its last result and doesn't run again.
        const last = evaluated.get(page.id);
        if (offset > 0 && last && last.script === script && last.url === url) {
          const answer = evaluateText(last.result, url, offset);
          return { ...answer, url };
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<EvaluateResult>((resolve) => (timer = setTimeout(() => resolve({ kind: 'timeout', text: '' }), EVALUATE_MS)));
        const ran = page.executeJavaScript(evaluateSource(script), true).then(
          (value) => value as EvaluateResult,
          (error: Error) => ({ kind: 'error' as const, text: error?.message ?? String(error) }),
        );
        const result = await Promise.race([ran, timeout]).finally(() => clearTimeout(timer));
        evaluated.set(page.id, { script, url, result });
        return { ...evaluateText(result, url, offset), url: page.isDestroyed() ? url : page.getURL() };
      }
      case 'network': {
        const listening = await listen(page);
        if ('error' in listening) return fail(listening.error);
        const url = page.getURL();
        const id = typeof args.id === 'string' ? args.id.trim() : '';
        if (!id) {
          const text = networkText(listening.log.list(typeof args.filter === 'string' ? args.filter : null), url, typeof args.filter === 'string' ? args.filter : null);
          return { text: listening.started ? `Seshboard started listening to this page’s requests now.\n${text}` : text, url };
        }
        const entry = listening.log.find(id);
        if (!entry) return fail(`No request ${id} on this page. Call network without id for the list.`);
        if (entry.state === 'pending') return fail(`Request ${id} hasn’t finished yet. Try again in a moment.`);
        if (entry.state === 'failed') return fail(`Request ${id} failed (${entry.error}): it has no body.`);
        let body: { body: string; base64Encoded: boolean };
        try {
          body = (await page.debugger.sendCommand('Network.getResponseBody', { requestId: entry.requestId })) as { body: string; base64Encoded: boolean };
        } catch (error) {
          return fail(`The body of ${id} isn’t available (${(error as Error).message}). A redirect has none, and a page that loaded since forgets the ones before: repeat the request and read it again.`);
        }
        const decoded = bodyText(body, entry.mimeType);
        return { text: pagedText(`The response body of ${id}, ${entry.method} ${entry.status ?? ''} ${entry.url}${entry.mimeType ? ` (${entry.mimeType})` : ''}:`, decoded.text, args.offset, 'network', `id ${id} and `), url };
      }
    }
  };

  return {
    run: (request) =>
      run(request).catch((error: Error) => fail(`The browser could not do that: ${error.message}`)),
  };
}
