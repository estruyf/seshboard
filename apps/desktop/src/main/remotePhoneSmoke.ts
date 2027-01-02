import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BrowserWindow, nativeTheme } from 'electron';
import { sameBubbleWidth } from './companionSmokeParts.ts';
import { forbiddenServer, tryOut } from './remoteCanvasSmoke.ts';
import { checkRemoteVisual } from './visualsSmoke.ts';
import { setFieldValue, settle, until, waitInPage } from './pageDriver.ts';

/**
 * The smoke steps of the remote app on a phone: the real app from apps/remote, served by Vite, in a hidden 390×844
 * window with a throwaway session of its own, paired with a made-up computer (scripts/remote-demo.ts, "Phone Mac").
 * The smoke script starts both and writes the computer's pairing links to `SESHBOARD_SMOKE_PHONE_LINK`. The window
 * pairs once, for the first step that needs it, so each step also runs on its own with `--only`. Nothing here
 * touches real data: the computer is made up, and the window has no preload.
 */

let phone: Promise<BrowserWindow | string> | null = null;

/** The paired phone, on Home; a string when it couldn't get there. */
function remotePhone(): Promise<BrowserWindow | string> {
  // The computer sometimes refuses the first pairing on a slow runner (Linux); a second one goes through.
  phone ??= openPhone().then((first) => (typeof first === 'string' && !first.startsWith('ok:') ? openPhone() : first)).then((result) => {
    // A failed pairing is tried again by the next step rather than failing it too.
    if (typeof result === 'string') phone = null;
    return result;
  });
  return phone;
}

async function openPhone(): Promise<BrowserWindow | string> {
  const linkFile = process.env.SESHBOARD_SMOKE_PHONE_LINK;
  if (!linkFile) return 'ok: skipped, no remote app to drive (run through npm run smoke)';
  // The file is there a moment before what is in it.
  if (!(await until(() => existsSync(linkFile) && readFileSync(linkFile, 'utf8') !== '', 20_000))) return "the phone's computer wrote no pairing link";
  const win = new BrowserWindow({ width: 390, height: 844, show: false, webPreferences: { partition: `smoke-phone-${Date.now()}`, sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await win.loadURL(readFileSync(linkFile, 'utf8').trim());
    // Vite compiles the app on the first load: this can take a while on a fresh runner.
    if (!(await waitInPage(win, "[...document.querySelectorAll('button')].some((b) => b.textContent === 'Pair')", 30_000))) {
      win.destroy();
      return 'the remote app did not show Pair';
    }
    await win.webContents.executeJavaScript("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Pair').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-computer-title][data-remote-connection=\"connected\"]')", 20_000))) {
      const text = (await win.webContents.executeJavaScript("document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160)")) as string;
      win.destroy();
      return `the phone did not connect: ${text}`;
    }
    return win;
  } catch (error) {
    win.destroy();
    return `the remote app did not load: ${(error as Error).message}`;
  }
}

/** Runs a step on the paired phone, back on Home first (a step before may have left a page or the drawer open). */
async function onPhone(run: (js: (code: string) => Promise<unknown>, win: BrowserWindow) => Promise<string>): Promise<string> {
  const win = await remotePhone();
  if (typeof win === 'string') return win;
  const js = (code: string) => win.webContents.executeJavaScript(code);
  await js("document.querySelector('[data-remote-drawer-close]')?.click(); document.querySelector('[data-remote-settings-back]')?.click(); document.querySelector('[data-remote-done-back]')?.click()");
  // A session, a run or New session (with a sheet over it, maybe): the list again, from a reload on its history entry.
  if (await js("Boolean(document.querySelector('[data-remote-session-view], [data-remote-run-view], [data-remote-new-session]'))")) {
    await js("history.replaceState({ kind: 'list' }, ''); location.reload()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-computer-title][data-remote-connection=\"connected\"]')", 15_000))) return 'the phone did not come back to Home';
  }
  if (!(await waitInPage(win, "document.querySelector('[data-remote-menu-button]') && !document.querySelector('[data-remote-drawer]') && !document.querySelector('[data-remote-settings]') && !document.querySelector('[data-remote-done]')", 5_000))) return 'the phone is not back on Home';
  return run(js, win);
}

/**
 * On Linux and Windows a window that isn't on screen draws no frames, and Chromium waits for one before it sends a touch:
 * the call never returns. So there the phone comes on screen for its first touch, over the app's window (a covered window
 * draws nothing either) and without its focus, and stays until the phone steps are done. A Mac draws a hidden window.
 */
function drawnForTouch(win: BrowserWindow): void {
  if (process.platform === 'darwin' || win.isVisible()) return;
  win.setAlwaysOnTop(true);
  win.showInactive();
}

/**
 * What is wrong with the top of the screen shown, or null: the page is taller than the screen, `header` moves when the page
 * and `scroller` (a part under it) scroll, or it is no bar that keeps the blur of iOS 27 away (styles.css, `header.safe-top`).
 */
async function topMoves(js: (code: string) => Promise<unknown>, header: string, scroller?: string): Promise<string | null> {
  const found = (await js(`(() => {
    const page = document.scrollingElement, header = ${header}, scroller = ${scroller ?? 'null'};
    if (!header) return { missing: true };
    window.scrollTo(0, 99999);
    document.getElementById('root').scrollTop = 99999;
    if (scroller) scroller.scrollTop = 0;
    const { top, height, width } = header.getBoundingClientRect();
    const style = getComputedStyle(header);
    const at = { over: page.scrollHeight - innerHeight, moved: Math.round(top), scrolls: scroller ? scroller.scrollHeight - scroller.clientHeight : 1, bar: style.position === 'sticky' && height > 10 && width >= innerWidth * 0.9 && /^rgb\\(/.test(style.backgroundColor) };
    window.scrollTo(0, 0);
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    return at;
  })()`)) as { missing?: true; over: number; moved: number; scrolls: number; bar: boolean };
  if (found.missing) return 'there is no header';
  if (found.scrolls <= 0) return 'what is under the header is too short to scroll, so this shows nothing';
  if (found.over > 0) return `the page is ${found.over}px taller than the screen`;
  if (found.moved !== 0) return `the header moved to ${found.moved}px`;
  return found.bar ? null : 'the header is no solid sticky bar';
}

type Point = { x: number; y: number };

/** A tap, as single touch events. */
async function tapAt(devtools: Electron.Debugger, at: Point): Promise<void> {
  await devtools.sendCommand('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await devtools.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/**
 * Chromium's own long press, which selects a word. Touches sent one by one never become one, and
 * `Input.synthesizeTapGesture` reaches the page only on a Mac. So this holds the mouse while Chromium turns it into a
 * finger, as the device mode of its developer tools does: that is the same code on every platform.
 */
async function longPressAt(win: BrowserWindow, at: Point): Promise<void> {
  const { debugger: devtools } = win.webContents;
  // Not through the debugger: its call for a mouse event that became a touch never returns.
  const mouse = (type: 'mouseDown' | 'mouseUp') => win.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
  await devtools.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
  try {
    mouse('mouseDown');
    await new Promise((resolve) => setTimeout(resolve, 900));
    mouse('mouseUp');
    // The page has the finger's end before the mouse is a mouse again.
    await settle(win);
  } finally {
    await devtools.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: false });
    // Turning that off turns the touch screen off with it.
    await devtools.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  }
}

/** A finger on the phone, through Chromium's touch input: its own long press selects and its own tap clicks. */
async function touchOn(win: BrowserWindow) {
  drawnForTouch(win);
  const { debugger: devtools } = win.webContents;
  const attached = !devtools.isAttached();
  if (attached) devtools.attach('1.3');
  await devtools.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const middle = (of: string) => win.webContents.executeJavaScript(`(() => { const r = ${of}.getBoundingClientRect(); return { x: Math.round(r.left + Math.min(30, r.width / 2)), y: Math.round(r.top + Math.min(20, r.height / 2)) }; })()`) as Promise<{ x: number; y: number }>;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => devtools.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  return {
    tap: async (of: string) => tapAt(devtools, await middle(of)),
    longPress: async (of: string) => longPressAt(win, await middle(of)),
    /** To the right, and `dy` down on the way. `held` runs before the finger lifts; `back`: it goes back first, so nothing replies. */
    swipe: async (of: string, dx: number, { dy = 0, held, back = false }: { dy?: number; held?: () => Promise<void>; back?: boolean } = {}) => {
      const at = await middle(of);
      await send('touchStart', at);
      const steps = Math.ceil(dx / 15);
      for (let i = 1; i <= steps; i++) await send('touchMove', { x: Math.round(at.x + (dx * i) / steps), y: Math.round(at.y + (dy * i) / steps) });
      await held?.();
      if (back) await send('touchMove', { x: at.x + 20, y: at.y + dy });
      await send('touchEnd');
    },
    off: async () => {
      await devtools.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
      if (attached && devtools.isAttached()) devtools.detach();
    },
  };
}

/** How light the page's background is (0 black, 1 white). */
const LIGHTNESS = "(() => { const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number); return (r + g + b) / 765; })()";

/**
 * Home has the round menu button at its top left; a tap opens the drawer ("Menu"), which starts with the search and has
 * no app icon, with Triggers, Done and Settings in one row of icons and the computer pinned to its bottom.
 */
export function runPhoneDrawerStep(): Promise<string> {
  return onPhone(async (js, win) => {
    await js("document.querySelector('[data-remote-menu-button]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-drawer=\"open\"] [data-remote-drawer-panel]')", 3_000))) return 'the menu button did not open the drawer';
    // The phone is connected a moment before the computer's list is there. The demo has a working session: it is under Working.
    if (!(await waitInPage(win, "document.querySelector('[data-remote-drawer-panel] [data-remote-group=\"working\"] [data-remote-session-status=\"working\"]')", 5_000))) return 'the drawer has no Working group with the working session';
    const drawer = (await js(`(() => {
      const panel = document.querySelector('[data-remote-drawer-panel]');
      const bottom = panel.getBoundingClientRect().bottom;
      const settings = panel.querySelector('[data-remote-drawer-settings]');
      const computer = panel.querySelector('[data-remote-drawer-computer]');
      return {
        label: panel.getAttribute('aria-label'),
        // The companions' faces are images too, and are there once the computer has sent them.
        icon: Boolean(panel.querySelector('img:not([data-remote-companion-face])')),
        search: Boolean(panel.querySelector('[data-remote-search]')),
        settings: settings ? Math.round(bottom - settings.getBoundingClientRect().bottom) : null,
        computer: computer ? computer.innerText.replace(/\\s+/g, ' ') : null,
        // What works or waits has its own group, never Recent.
        activeInRecent: panel.querySelectorAll('[data-remote-group="recent"] :is([data-remote-session-status="working"], [data-remote-session-status="needs-you"])').length,
        nearBottom: computer ? bottom - computer.getBoundingClientRect().bottom < 60 : false,
        // Triggers, Done and Settings side by side: one row, each an icon over its short name.
        pages: [...panel.querySelectorAll('[data-remote-drawer-automation], [data-remote-drawer-done], [data-remote-drawer-settings]')].map((b) => ({ top: Math.round(b.getBoundingClientRect().top), icon: Boolean(b.querySelector('svg')), text: b.innerText.trim() })),
      };
    })()`)) as { label: string; icon: boolean; search: boolean; settings: number | null; computer: string | null; activeInRecent: number; nearBottom: boolean; pages: Array<{ top: number; icon: boolean; text: string }> };
    if (drawer.label !== 'Menu') return `the drawer is labelled "${drawer.label}", not "Menu"`;
    if (drawer.icon) return 'the drawer still shows the app icon';
    if (!drawer.search) return 'the drawer has no search';
    if (drawer.activeInRecent) return `${drawer.activeInRecent} working or waiting sessions are in Recent`;
    if (drawer.settings === null) return 'the drawer has no Settings button';
    if (new Set(drawer.pages.map((p) => p.top)).size !== 1) return `the drawer's pages are not in one row: ${JSON.stringify(drawer.pages)}`;
    if (drawer.pages.some((p) => !p.icon)) return "a page in the drawer's row has no icon";
    if (!drawer.computer || !drawer.nearBottom) return 'the computer row is not at the bottom of the drawer';
    if (!drawer.computer.includes('Phone Mac')) return `the computer row says "${drawer.computer}"`;
    await js("document.querySelector('[data-remote-drawer-close]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-drawer]')", 3_000))) return '× did not close the drawer';
    return `ok: drawer "Menu" with search, no app icon, ${drawer.pages.map((p) => p.text).join(', ')} in one row and "${drawer.computer}" at the bottom`;
  });
}

/** Picks Light or Dark on the Settings page, goes Back, and says whether Home shows in it. Null when it does. */
async function themeRoundTrip(js: (code: string) => Promise<unknown>, win: BrowserWindow, mode: 'light' | 'dark'): Promise<string | null> {
  await js(`document.querySelector('[data-remote-settings] [data-remote-theme-mode-option="${mode}"]').click()`);
  if (!(await waitInPage(win, `document.documentElement.dataset.mode === '${mode}'`, 2_000))) return `${mode} did not apply`;
  await js('history.back()');
  if (!(await waitInPage(win, "!document.querySelector('[data-remote-settings]') && document.querySelector('[data-remote-computer-title]')", 3_000))) return 'Back did not return to Home';
  const lightness = (await js(LIGHTNESS)) as number;
  return (mode === 'light') === lightness > 0.5 ? null : `Home is not ${mode} (lightness ${lightness.toFixed(2)})`;
}

/** Settings, from the drawer: Dark, Back to Home in dark; then Light, Back to Home in light. */
export function runPhoneSettingsThemeStep(): Promise<string> {
  return onPhone(async (js, win) => {
    for (const mode of ['dark', 'light'] as const) {
      await js("document.querySelector('[data-remote-menu-button]').click()");
      if (!(await waitInPage(win, "document.querySelector('[data-remote-drawer=\"open\"] [data-remote-drawer-settings]')", 3_000))) return 'the drawer did not open';
      await js("document.querySelector('[data-remote-drawer-settings]').click()");
      if (!(await waitInPage(win, "document.querySelector('[data-remote-settings]') && !document.querySelector('[data-remote-drawer]')", 3_000))) return 'Settings did not open from the drawer';
      if ((await js("history.state?.kind")) !== 'settings') return 'Settings has no history entry of its own';
      const failed = await themeRoundTrip(js, win, mode);
      if (failed) return failed;
    }
    // Back as it was: the phone's own light or dark.
    await js("document.querySelector('[data-remote-more]').click()");
    await waitInPage(win, "document.querySelector('[data-remote-menu-item=\"theme\"] [data-remote-menu-option=\"system\"]')", 2_000);
    // Picking keeps the menu open; its button closes it again.
    await js("document.querySelector('[data-remote-menu-option=\"system\"]')?.click(); document.querySelector('[data-remote-more]').click()");
    return 'ok: Settings from the drawer, Dark then Light, and Home followed after Back each time';
  });
}

/** Home's ⋯ has the quick settings, and All settings opens the Settings page. */
export function runPhoneMoreStep(): Promise<string> {
  return onPhone(async (js, win) => {
    await js("document.querySelector('[data-remote-more]').click()");
    if (!(await waitInPage(win, "document.querySelector('[role=menu] [data-remote-menu-item=\"settings\"]')", 3_000))) return '⋯ has no All settings';
    const items = (await js("[...document.querySelectorAll('[role=menu] [data-remote-menu-item]')].map((el) => el.dataset.remoteMenuItem).join(',')")) as string;
    if (items !== 'theme,notifications,refresh,done,settings') return `⋯ has ${items}`;
    if ((await js("document.querySelectorAll('[role=menu] [data-remote-menu-item=\"theme\"] [role=menuitemradio]').length")) !== 3) return 'Theme in ⋯ has no Auto, Dark and Light';
    await js("document.querySelector('[data-remote-menu-item=\"settings\"]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-settings]')", 3_000))) return 'All settings did not open Settings';
    await js('history.back()');
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-settings]')", 3_000))) return 'Back did not leave Settings';
    return `ok: ⋯ has ${items.replaceAll(',', ', ')}; All settings opened Settings`;
  });
}

/**
 * Done on a working session asks first, and Cancel leaves it in the list (the question is the page's own confirm, stubbed
 * here). Done from a row's menu takes a session out of the list ("Upgrade to Node 24", which no other step uses); ⋯ ›
 * Done sessions lists it, and Reopen puts it back in the list and off the page.
 */
export function runPhoneDoneStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const doneItem = "[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((item) => item.innerText.trim() === 'Done')";
    const busy = "document.querySelector('[data-remote-list] [data-remote-session-status=\"working\"]')";
    if (!(await waitInPage(win, `Boolean(${busy})`, 5_000))) return 'the list has no working session';
    const busyId = (await js(`${busy}.dataset.remoteSession`)) as string;
    const busyRow = `document.querySelector('[data-remote-list] [data-remote-session=${JSON.stringify(busyId)}]')`;
    await js("window.__asked = []; window.__confirm = window.confirm; window.confirm = (q) => (window.__asked.push(q), false); true");
    let asked: string[] = [];
    try {
      await js(`${busyRow}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 300 }))`);
      if (!(await waitInPage(win, `Boolean(${doneItem})`, 3_000))) return "the working row's menu has no Done";
      await js(`${doneItem}.click()`);
    } finally {
      // The next steps get the page's own confirm back, also after a failure.
      asked = (await js('(window.confirm = window.__confirm, window.__asked)')) as string[];
    }
    if (!asked[0]?.startsWith('Stop it and mark it done?')) return `Done on a working session asked ${JSON.stringify(asked)}`;
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (!(await js(`Boolean(${busyRow})`))) return 'Cancel took the working session out of the list anyway';
    const title = 'Upgrade to Node 24';
    const row = `[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes(${JSON.stringify(title)}))`;
    if (!(await waitInPage(win, `Boolean(${row})`, 5_000))) return `"${title}" is not in the list`;
    await js(`${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 300 }))`);
    if (!(await waitInPage(win, `Boolean(${doneItem})`, 3_000))) return "the row's menu has no Done";
    await js(`${doneItem}.click()`);
    if (!(await waitInPage(win, `!${row}`, 5_000))) return `Done did not take "${title}" out of the list`;
    // Opened from its entry in the history, as from a companion's chat: it shows its conversation, and stays in Done.
    await js("history.replaceState({ kind: 'session', sessionId: 'a0000000-0000-4000-8000-000000000008' }, ''); location.reload()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] [data-remote-in-done]') && document.querySelector('[data-remote-session-view] [data-remote-item]')", 15_000))) return `opened in Done, it shows ${(await js("document.body.innerText.replace(/\\s+/g, ' ').slice(0, 300)")) as string}`;
    await js("history.replaceState({ kind: 'list' }, ''); location.reload()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-computer-title][data-remote-connection=\"connected\"]') && document.querySelector('[data-remote-list] [data-remote-session]')", 15_000))) return 'the phone did not come back to its list';
    if (await js(`Boolean(${row})`)) return `opening "${title}" took it out of Done`;
    await js("document.querySelector('[data-remote-more]').click()");
    if (!(await waitInPage(win, "document.querySelector('[role=menu] [data-remote-menu-item=\"done\"]')", 3_000))) return '⋯ has no Done sessions';
    await js("document.querySelector('[data-remote-menu-item=\"done\"]').click()");
    const listed = `[...document.querySelectorAll('[data-remote-done-session]')].find((r) => r.innerText.includes(${JSON.stringify(title)}))`;
    if (!(await waitInPage(win, `Boolean(${listed})`, 5_000))) return `the Done page does not list "${title}": ${(await js("document.querySelector('[data-remote-done]')?.innerText.replace(/\\s+/g, ' ').slice(0, 160)")) as string}`;
    const line = (await js(`${listed}.innerText.replace(/\\s+/g, ' ')`)) as string;
    if (!line.includes('done just now')) return `its row says "${line}"`;
    await js(`${listed}.querySelector('[data-remote-reopen]').click()`);
    if (!(await waitInPage(win, `!${listed}`, 5_000))) return 'Reopen left it on the Done page';
    await js('history.back()');
    if (!(await waitInPage(win, `Boolean(${row})`, 5_000))) return `Reopen did not put "${title}" back in the list`;
    return `ok: Done on a working session asked first and Cancel kept it; Done took "${title}" out of the list, opened there it showed its conversation and stayed, the Done page listed it ("${line}"), Reopen put it back`;
  });
}

/**
 * A message never lies over what is on top: Done on "Upgrade to Node 24" leaves one with Undo, which is above the message
 * box in a chat, and above the sheet once Canvases opens there. The sheet's close button is on its title's line. Undo in
 * the message over the sheet puts the session back.
 */
export function runPhoneMessageOverSheetStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const row = (title: string) => `[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes(${JSON.stringify(title)}))`;
    const doneItem = "[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((item) => item.innerText.trim() === 'Done')";
    const title = 'Upgrade to Node 24';
    const undo = "document.querySelector('[data-remote-toast] [data-remote-toast-action]')";
    // The step before this one marks the same session done: its message goes first.
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-toast]')", 10_000))) return 'a message of an earlier step stays on screen';
    if (!(await waitInPage(win, `Boolean(${row(title)} && ${row('Tidy up the release notes')})`, 10_000))) return 'the list lacks the sessions for this';
    await js(`${row(title)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 300 }))`);
    if (!(await waitInPage(win, `Boolean(${doneItem})`, 3_000))) return "the row's menu has no Done";
    await js(`${doneItem}.click()`);
    if (!(await waitInPage(win, `Boolean(${undo})`, 5_000))) return 'Done left no message with Undo';
    let undone = false;
    try {
      /** Null when every message is on screen and clear of `part`; else where both are. */
      const over = async (part: string) =>
        (await js(`(() => {
          const box = (el) => { const { top, bottom } = el.getBoundingClientRect(); return { top: Math.round(top), bottom: Math.round(bottom) }; };
          const part = box(${part}), messages = [...document.querySelectorAll('[data-remote-toast]')].map(box);
          const clear = messages.length > 0 && messages.every((m) => m.top >= 0 && m.bottom <= innerHeight && (m.bottom <= part.top || m.top >= part.bottom));
          return clear ? null : JSON.stringify({ part, messages });
        })()`)) as string | null;
      await js(`${row('Tidy up the release notes')}.click()`);
      if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] [data-remote-canvases]') && document.querySelector('[data-remote-composer]')", 5_000))) return 'the session has no Canvases button';
      const box = await over("document.querySelector('[data-remote-composer]')");
      if (box) return `in the chat, the message is over the message box: ${box}`;
      await js("document.querySelector('[data-remote-canvases]').click()");
      const sheet = '[data-remote-sheet="canvases"]';
      const panel = `(document.querySelector('${sheet} [data-remote-sheet-panel]') ?? document.querySelector('${sheet} [role=dialog]'))`;
      // At rest: it slides in from the bottom.
      if (!(await waitInPage(win, `Boolean(document.querySelector('${sheet} [data-remote-canvas-row]')) && ${panel}.getAnimations().length === 0`, 3_000))) return 'the Canvases sheet did not open';
      const covered = await over(panel);
      if (covered) return `the message is over the Canvases sheet: ${covered}`;
      if (!(await js(`Boolean(${undo}?.closest('[aria-modal=true]'))`))) return 'the message is outside the dialog, where a screen reader can’t reach Undo';
      const off = (await js(`(() => {
        const middle = (r) => r.top + r.height / 2;
        const title = document.createRange();
        title.selectNodeContents(document.querySelector('${sheet} h2'));
        return middle(title.getClientRects()[0]) - middle(document.querySelector('${sheet} button[aria-label=Close]').getBoundingClientRect());
      })()`)) as number;
      await js(`${undo}.click()`);
      undone = true;
      if (Math.abs(off) > 2) return `the close button is ${Math.round(Math.abs(off))}px off its title's line`;
      if (!(await waitInPage(win, "!document.querySelector('[data-remote-toast]')", 2_000))) return 'Undo left the message';
      if (!(await js(`Boolean(document.querySelector('${sheet}'))`))) return 'Undo closed the sheet';
      await shotBoth(win, 'phone-canvases-sheet');
      await js(`document.querySelector('${sheet} button[aria-label=Close]').click()`);
      if (!(await waitInPage(win, `!document.querySelector('${sheet}') && !history.state?.sheet`, 3_000))) return 'the sheet did not close';
      await js("history.replaceState({ kind: 'list' }, ''); location.reload()");
      if (!(await waitInPage(win, `Boolean(${row(title)})`, 15_000))) return `Undo over the sheet did not put "${title}" back in the list`;
      return 'ok: the message was above the message box in the chat and above the Canvases sheet, its Undo put the session back, and the close button is on the title’s line';
    } finally {
      // The steps after this one have the session in the list.
      if (!undone) await js(`${undo}?.click()`).catch(() => {});
    }
  });
}

/**
 * What a trigger started on the computer (the demo's: failing CI started "Fix the flaky upload test", a new issue the
 * webhook run): the bolt on both rows, and "Started by …" with the link under the run's header.
 */
export function runPhoneTriggerStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const row = (title: string) => `[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes(${JSON.stringify(title)}))`;
    // It waits for you: its card under Needs you has the bolt.
    const card = `[...document.querySelectorAll('[data-remote-prompt-card]')].find((c) => c.innerText.includes('Fix the flaky upload test'))`;
    if (!(await waitInPage(win, `Boolean(${card}?.querySelector('[data-remote-row-triggered]'))`, 5_000))) return 'the session failing CI started has no bolt on its card';
    if (!(await js(`Boolean(${row('Retry failed webhook deliveries')}?.querySelector('[data-remote-row-triggered]'))`))) return 'the run an issue started has no bolt on its row';
    await shot?.(win, 'phone-triggered-rows.png');
    await js(`${row('Retry failed webhook deliveries')}.click()`);
    if (!(await waitInPage(win, "document.querySelector('[data-remote-run-view] [data-remote-trigger-origin]')", 5_000))) return 'the run an issue started does not say which trigger started it';
    const line = (await js("document.querySelector('[data-remote-run-view] [data-remote-trigger-origin]').innerText.replace(/\\s+/g, ' ')")) as string;
    if (!line.includes('Started by New bug issues') || !line.includes('#212')) return `the run's trigger line says "${line}"`;
    if ((await js("document.querySelector('[data-remote-trigger-link]')?.href")) !== 'https://github.com/acme/harbor-api/issues/212') return 'the trigger line has no link to the issue';
    if (!(await js("document.querySelector('[data-remote-run-meta]')?.innerText.includes('without stopping for you')"))) return 'the run a trigger started does not say it runs without stopping for you';
    await shot?.(win, 'phone-triggered-run.png');
    return `ok: the bolt on the Needs you card and the run's row, and "${line}" under the run's header`;
  });
}

/**
 * Seshboard's approval card on the phone ("Publish the beta" asks to save a schedule): its card in the list opens the
 * session, never allows from there; the docked card has its lines, its whole prompt and Save, which answers it.
 */
export function runPhoneApprovalStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const listed = "document.querySelector('[data-remote-prompt-card$=\"r-schedule\"]')";
    if (!(await waitInPage(win, `Boolean(${listed})`, 5_000))) return 'the schedule’s card is not under Needs you';
    if (await js(`Boolean(${listed}.querySelector('[data-remote-allow]'))`)) return 'the list offers Allow on an approval card';
    await js(`${listed}.click()`);
    if (!(await waitInPage(win, "document.querySelector('[data-remote-prompt] [data-remote-prompt-pager] [aria-label=\"Next prompt\"]')", 5_000))) return 'the session does not show both of its questions';
    if (!(await js("Boolean(document.querySelector('[data-remote-approval]'))"))) await js("document.querySelector('[data-remote-prompt-pager] [aria-label=\"Next prompt\"]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-approval=\"schedule\"]')?.dataset.remoteApprovalReady === 'true'", 5_000))) return 'the schedule’s card did not show with all of its text';
    const seen = (await js("(() => { const c = document.querySelector('[data-remote-approval]'); return { lines: c.querySelectorAll('[data-remote-approval-line]').length, text: c.querySelector('[data-remote-approval-block=\"Prompt\"] pre').textContent.length, allow: c.querySelector('[data-remote-allow]').innerText.trim() }; })()")) as { lines: number; text: number; allow: string };
    if (seen.lines !== 2 || seen.text < 20_000 || seen.allow !== 'Save') return `the card has ${seen.lines} lines, ${seen.text} characters and "${seen.allow}"`;
    await shot?.(win, 'phone-approval-card.png');
    await js("document.querySelector('[data-remote-approval-option=\"now\"]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-approval-option=\"now\"]')?.getAttribute('aria-checked') === 'true'", 2_000))) return 'its option could not be ticked';
    await js("document.querySelector('[data-remote-approval] [data-remote-allow]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-approval]') && document.querySelector('[data-remote-prompt]')", 5_000))) return 'Save did not take the card away, or took the other question too';
    return `ok: the schedule’s card with ${seen.lines} lines and ${seen.text} characters, its option ticked, Save answered it`;
  });
}

/**
 * An orchestrator on the computer (Tidy up the release notes, scripts/remote-demo.ts): a bar under its header says
 * "1 waiting on you" and opens the overview, which groups Publish the beta under Waiting on you and a queued start under
 * Queued. A tap on a session opens it, with a bar back to the orchestrator.
 */
export function runPhoneOrchestratorStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const row = `[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes('Tidy up the release notes'))`;
    if (!(await waitInPage(win, `Boolean(${row})`, 5_000))) return 'the orchestrator is not in the list';
    await js(`${row}.click()`);
    if (!(await waitInPage(win, "document.querySelector('[data-remote-orchestrator-bar] [data-remote-orchestrator-line]')?.innerText.includes('1 waiting on you')", 5_000))) {
      return `the orchestrator has no bar saying what waits on you (${await js("document.querySelector('[data-remote-orchestrator-bar]')?.innerText ?? 'no bar'")})`;
    }
    await js("document.querySelector('[data-remote-orchestrator-open]').click()");
    const sheet = '[data-remote-sheet="orchestrator"]';
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-orchestrator-group="waiting"] [data-remote-worker-open]') && document.querySelector('${sheet} [data-remote-orchestrator-group="queued"] [data-remote-orchestrator-worker]')`, 3_000))) {
      return `the overview has no Waiting on you with a way in, or no Queued (${await js(`document.querySelector('${sheet}')?.innerText.replace(/\\s+/g, ' ').slice(0, 200) ?? 'no sheet'`)})`;
    }
    if (!(await js(`document.querySelector('${sheet} [data-remote-worker-pr]')?.href === 'https://github.com/acme/tideline/pull/318'`))) return 'the overview has no link to the pull request';
    await shot?.(win, 'phone-orchestrator-overview.png');
    await js(`document.querySelector('${sheet} [data-remote-worker-open]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('${sheet}') && document.querySelector('[data-remote-session-view] h1')?.innerText === 'Publish the beta' && document.querySelector('[data-remote-orchestrator-back]')`, 5_000))) return 'a tap in the overview did not open the session with a way back';
    await js("document.querySelector('[data-remote-orchestrator-back] button').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] h1')?.innerText === 'Tidy up the release notes' && document.querySelector('[data-remote-orchestrator-bar]')", 5_000))) return 'the way back did not open the orchestrator';
    return 'ok: the bar said 1 waiting on you, the overview had Waiting on you, Queued and the pull request, a tap opened the session, and the way back the orchestrator';
  });
}

/** Real touches in the window, as the browser itself sees them: a tap, or a long press with `long`. */
async function withFinger<T>(win: BrowserWindow, run: (press: (at: Point, long?: boolean) => Promise<void>) => Promise<T>): Promise<T> {
  drawnForTouch(win);
  const { debugger: page } = win.webContents;
  const attached = page.isAttached();
  if (!attached) page.attach('1.3');
  try {
    await page.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    // A finger's window has the phone's larger type: what is on screen moves first.
    await waitInPage(win, "matchMedia('(pointer: coarse)').matches", 2_000);
    await settle(win);
    return await run((at, long = false) => (long ? longPressAt(win, at) : tapAt(page, at)));
  } finally {
    await page.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
    if (!attached) page.detach();
  }
}

/**
 * Companions (#424) on the computer (scripts/remote-demo.ts): Home has a strip with Nova, which what waits on you puts
 * first with a badge, and Atlas; Nova's chat is not in the list. The drawer has each one's face and Change order, which
 * holds after a reload. A tap opens Nova's chat in Detailed (scripts/demo-nova.ts): Messages with what a request started
 * and its replies, the thread over it, Waiting and Overview. Its ⋯ has Rename, Pause and Notes; Notes shows its notes. A session Nova started says "Started by Nova", which leads back to its chat.
 */
export function runPhoneCompanionsStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const shotBoth = async (name: string) => {
      const before = nativeTheme.themeSource;
      for (const mode of ['dark', 'light'] as const) {
        nativeTheme.themeSource = mode;
        await waitInPage(win, `matchMedia('(prefers-color-scheme: dark)').matches === ${mode === 'dark'}`, 2_000);
        await shot?.(win, `${name}-${mode}.png`);
      }
      nativeTheme.themeSource = before;
    };
    const chip = (name: string) => `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="${name}"]')`;
    if (!(await waitInPage(win, `Boolean(${chip('Nova')}) && Boolean(${chip('Atlas')})`, 5_000))) return `Home has no companions strip with Nova and Atlas (${await js("document.querySelector('[data-remote-companions]')?.innerText ?? 'none'")})`;
    const first = (await js(`document.querySelector('[data-remote-companions="chips"] [data-remote-companion]').dataset.remoteCompanion`)) as string;
    if (first !== 'Nova') return `the strip starts with ${first}, not Nova, whose session asks`;
    if (!(await js(`${chip('Nova')}.querySelector('[data-remote-companion-badge]')?.innerText === '2'`))) return 'Nova’s badge does not count its question and the one of its session';
    // Something unread in its chat (a reply, its brief), and an open question of its own.
    if (!(await js(`Boolean(${chip('Nova')}.querySelector('[data-remote-companion-unread]')) && ${chip('Nova')}.innerText.includes('Needs you') && !${chip('Atlas')}.querySelector('[data-remote-companion-unread]')`))) return `Nova’s chip has no unread dot or does not say Needs you (${String(await js(`${chip('Nova')}.innerText`))})`;
    if (await js("[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].some((r) => r.innerText.startsWith('Nova'))")) return 'Nova’s chat is in the session list too';
    const card = await js("[...document.querySelectorAll('[data-remote-prompt-card]')].some((c) => c.querySelector('[data-remote-prompt-companion=\"Nova\"]') && c.innerText.includes('Pick a cache'))");
    if (!card) return 'the Needs you card of the session Nova started does not name Nova';
    if (!(await js("!!document.querySelector('[data-remote-prompt-companion=\"Nova\"] [data-companion-avatar=\"face\"]')"))) return 'the Needs you card does not show Nova’s face';
    await shot?.(win, 'phone-companions.png');
    // The drawer's rows show each companion's own face, not one robot for all.
    const drawerRow = (name: string) => `document.querySelector('[data-remote-drawer="open"] [data-remote-companions="rows"] [data-remote-companion="${name}"]')`;
    await js("document.querySelector('[data-remote-menu-button]').click()");
    if (!(await waitInPage(win, `Boolean(${drawerRow('Nova')}) && Boolean(${drawerRow('Atlas')})`, 3_000))) return 'the drawer has no Nova and Atlas';
    const faces = (await js(`[${drawerRow('Nova')}, ${drawerRow('Atlas')}].map((row) => row.querySelector('img[data-remote-companion-face]')?.src ?? null)`)) as Array<string | null>;
    if (!faces[0] || !faces[1] || faces[0] === faces[1]) return 'the drawer’s rows do not show Nova’s and Atlas’s own faces';
    await shotBoth('phone-companions-drawer');
    // Your own order: Change order on the heading, Nova moved down. It holds in the drawer and on Home after a reload,
    // also for Nova, which needs you; the default order puts it first again.
    const names = (variant: 'chips' | 'rows') => `[...document.querySelectorAll('[data-remote-companions="${variant}"] [data-remote-companion]')].map((c) => c.dataset.remoteCompanion).join()`;
    const sheet = `document.querySelector('[data-remote-sheet="companion-order"]')`;
    const openOrder = async () => {
      await js("document.querySelector('[data-remote-drawer=\"open\"] [data-remote-companions-order]')?.click()");
      return waitInPage(win, `${sheet}?.querySelectorAll('[data-remote-companion-order-row]').length === 2`, 3_000);
    };
    const closeOrder = async () => {
      await js(`${sheet}?.querySelector('[data-remote-sheet-done]')?.click()`);
      return waitInPage(win, `!${sheet}`, 3_000);
    };
    if (!(await openOrder())) return 'Change order did not list Nova and Atlas';
    await js(`${sheet}.querySelector('[data-remote-companion-order-row="Nova"] [data-remote-companion-order-down]').click()`);
    if (!(await waitInPage(win, `!!${sheet}.querySelector('[data-remote-companion-order="own"]') && ${names('rows')} === 'Atlas,Nova'`, 3_000))) return `Move down did not put Nova under Atlas in the drawer (${String(await js(names('rows')))})`;
    await shotBoth('phone-companions-order');
    if (!(await closeOrder())) return 'Done did not close the order of companions';
    await js("history.replaceState({ kind: 'list' }, ''); location.reload()");
    if (!(await waitInPage(win, `document.querySelector('[data-remote-computer-title][data-remote-connection="connected"]') && ${names('chips')} === 'Atlas,Nova'`, 15_000))) return `your own order did not hold on Home after a reload (${String(await js(names('chips')))})`;
    await js("document.querySelector('[data-remote-menu-button]').click()");
    if (!(await waitInPage(win, `${names('rows')} === 'Atlas,Nova'`, 3_000))) return `your own order did not hold in the drawer after a reload (${String(await js(names('rows')))})`;
    if (!(await openOrder())) return 'Change order did not open after a reload';
    await js(`${sheet}.querySelector('[data-remote-companion-order-reset]').click()`);
    if (!(await waitInPage(win, `!!${sheet}.querySelector('[data-remote-companion-order="default"]') && ${names('rows')} === 'Nova,Atlas'`, 3_000))) return 'Use the default order did not put Nova, which needs you, first again';
    if (!(await closeOrder())) return 'Done did not close the order of companions after the reset';
    await js("document.querySelector('[data-remote-drawer-close]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-drawer]') && !history.state?.sheet", 3_000))) return 'the drawer did not close';
    // The first look at a chat marks what is there as seen. With the phone's clock an hour back for it, the replies since
    // are new, as when you come back to it.
    await js('window.__clock = Date.now; Date.now = () => window.__clock() - 3_600_000; undefined');
    await js(`${chip('Nova')}.click()`);
    if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] h1')?.innerText === 'Nova'", 5_000))) return 'a tap on Nova did not open its chat';
    // Its message box names Nova, not the agent.
    if (!(await waitInPage(win, "[...document.querySelectorAll('[data-remote-session-view] textarea')].some((t) => (t.placeholder ?? '').includes('Nova'))", 5_000))) return `Nova's message box says ${JSON.stringify(await js("[...document.querySelectorAll('[data-remote-session-view] textarea')].map((t) => t.placeholder)"))}`;
    // Detailed: Messages, Waiting and Overview under the header, and no card or bar over the messages.
    const view = "document.querySelector('[data-remote-session-view]')";
    const tab = (name: string) => `${view}.querySelector('[data-remote-companion-tab="${name}"]')`;
    if (!(await waitInPage(win, `${view}.querySelector('[data-remote-companion-tabs="messages"]') && [...${view}.querySelectorAll('[data-remote-companion-tab]')].map((t) => t.innerText.replace(/\\s+/g, ' ').trim()).join('|').replace(/ \\d+/, ' N') === 'Messages|Waiting N|Overview'`, 5_000))) return `Nova’s tabs read ${JSON.stringify(await js(`[...${view}.querySelectorAll('[data-remote-companion-tab]')].map((t) => t.innerText)`))}`;
    if (await js(`!!${view}.querySelector('[data-remote-companion-fold], [data-remote-suggestion], [data-remote-companion-bar]')`)) return 'Nova’s Messages still has its suggestions or a bar over them';
    // The request's own row: where it stands, a chip for each session it started, its reports only as replies.
    const root = 'nova-request';
    const foot = `${view}.querySelector('[data-remote-thread-foot="${root}"]')`;
    if (!(await waitInPage(win, `${foot}?.querySelectorAll('[data-remote-thread-started="2"] [data-remote-session-chip]').length === 2 && !!${foot}.querySelector('[data-remote-thread-replies]')`, 5_000))) return `the request that started two sessions says ${JSON.stringify(await js(`${foot}?.innerText ?? 'nothing under it'`))}`;
    const fresh = await waitInPage(win, `!!${foot}.querySelector('[data-remote-thread-new]')`, 5_000);
    await js('Date.now = window.__clock; undefined');
    if (!fresh) return 'the replies since you last looked are not new under the request';
    if (await js(`${view}.innerText.includes('Session update (from Seshboard')`)) return 'Messages shows a session’s report as a message';
    // What answers the request is in its thread; a plain question is answered in the chat. Each message says who wrote it.
    const said = (await js(`(() => ({ onIt: ${view}.innerText.includes('Both are on their way'), plain: ${view}.innerText.includes('The login form is nearly there'), by: [...${view}.querySelectorAll('[data-remote-message-row]')].map((r) => r.dataset.remoteMessageRow).join() }))()`)) as { onIt: boolean; plain: boolean; by: string };
    if (said.onIt || !said.plain || !said.by.includes('you,you,companion')) return `Messages does not keep the answer to the request in its thread, or a plain answer in the chat: ${JSON.stringify(said)}`;
    // One of its sessions waits on you, so the request does; the other works, so the line under them says what it does.
    const stands = (await js(`(() => { const line = ${foot}.querySelector('[data-remote-thread-replies]'); return { states: [...${view}.querySelectorAll('[data-remote-byline] [data-remote-thread-state]')].map((s) => s.innerText.trim()).join(), preview: line.querySelector('[data-remote-thread-preview]')?.dataset.remoteThreadPreview ?? null, border: getComputedStyle(line).borderTopWidth, named: /^\\d+ repl.*, \\d+ new, ./.test(line.getAttribute('aria-label')), wide: ${view}.querySelector('[data-remote-byline]').scrollWidth <= innerWidth }; })()`)) as { states: string; preview: string | null; border: string; named: boolean; wide: boolean };
    if (stands.states !== 'Needs you' || stands.preview !== 'live' || stands.border !== '0px' || !stands.named || !stands.wide) return `the request does not say where it stands, and in one line what its session does: ${JSON.stringify(stands)}`;
    // The message itself is as tall as what it says: the phone it came from is on the line with its name, its picture a chip,
    // and Reply and Copy behind the ⋯ at the end of that line. Its parts are close together, at every text size.
    const own = `${foot}.closest('[data-remote-message-row]')`;
    const parts = `(() => { const row = ${own}; const scroller = row.closest('.overflow-y-auto'); const line = row.querySelector('[data-remote-byline]').getBoundingClientRect(); const boxes = [row.querySelector('[data-remote-byline]'), row.querySelector('[data-quote-source] > p'), row.querySelector('[data-remote-images]'), row.querySelector('[data-remote-thread-started]'), row.querySelector('[data-remote-thread-replies]')].map((e) => e.getBoundingClientRect()); const more = row.querySelector('[data-remote-message-more]').getBoundingClientRect(); return { gaps: boxes.slice(1).map((box, i) => Math.round(box.top - boxes[i].bottom)), from: row.querySelector('[data-remote-byline] [data-remote-from]')?.dataset.remoteFrom, chip: row.querySelector('[data-remote-images]').innerText.split(',')[0].trim(), fits: more.right <= innerWidth && more.top >= line.top - 8 && more.bottom <= line.bottom + 8 && scroller.scrollWidth <= scroller.clientWidth, buttons: ${view}.querySelectorAll('[data-remote-message-row] :is([data-remote-copy="message"], [data-remote-copy="reply"], [data-remote-reply], [data-remote-read])').length }; })()`;
    for (const size of ['', 'large', 'larger']) {
      await js(`document.documentElement.${size ? `setAttribute('data-text-size', '${size}')` : "removeAttribute('data-text-size')"}`);
      const at = (await js(parts)) as { gaps: number[]; from: string; chip: string; fits: boolean; buttons: number };
      if (size === 'larger') await shotBoth('phone-detailed-messages-larger');
      if (at.gaps.some((gap) => gap < 0 || gap > 8) || at.from !== 'iPhone' || at.chip !== 'Image' || !at.fits || at.buttons) return `at text size ${size || 'normal'}, the parts of your message do not belong together: ${JSON.stringify(at)}`;
    }
    await js("document.documentElement.removeAttribute('data-text-size')");
    const menuOf = async (row: string) => {
      await js(`${row}.querySelector('[data-remote-message-more]').click()`);
      if (!(await waitInPage(win, "!!document.querySelector('[role=menu]')", 2_000))) return 'none';
      return (await js("(() => { const menu = document.querySelector('[role=menu]'); const box = menu.getBoundingClientRect(); return [...menu.querySelectorAll('[role=menuitem]')].map((i) => i.innerText.trim()).join() + (box.bottom <= innerHeight && box.right <= innerWidth ? '' : ' (off the screen)'); })()")) as string;
    };
    const closeMenu = async () => {
      await js("document.querySelector('[role=menu]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
      return waitInPage(win, "!document.querySelector('[role=menu]')", 2_000);
    };
    // Your message near the end of the chat, whose menu has to open upwards, then a reply of Nova's.
    const mine = await menuOf(own);
    if (mine !== 'Reply,Copy') return `the ⋯ of your message has ${mine}`;
    if (!(await closeMenu()) || !(await js(`document.activeElement === ${own}.querySelector('[data-remote-message-more]')`))) return 'Escape did not close the ⋯ of a message and go back to it';
    const last = `[...${view}.querySelectorAll('[data-remote-message-row="companion"]')].at(-1)`;
    const theirs = await menuOf(last);
    if (!/^Reply,Copy as Markdown,Read(,Listen)?$/.test(theirs) || !(await js("!!document.querySelector('[role=menu] [data-turn-meta]')"))) return `the ⋯ of Nova’s reply has ${theirs}`;
    await shot?.(win, 'phone-detailed-message-menu.png');
    if (!(await closeMenu())) return 'Escape did not close the ⋯ of Nova’s reply';
    // With a real finger: a tap on the message has the same menu, a long press still selects text for Quote, and the tap
    // that puts the selection away, or closes the menu, does nothing else.
    const words = `${own}.querySelector('[data-quote-source] > p')`;
    const menu = "document.querySelector('[role=menu]')";
    const pill = "document.querySelector('[data-remote-quote-selection]')";
    const touched = await withFinger(win, async (press) => {
      const on = async (what: string, long = false) => {
        await js(`${what}.scrollIntoView({ block: 'center' })`);
        await settle(win);
        const at = (await js(`(() => { const r = ${what}.getBoundingClientRect(); return { x: Math.round(r.left + 30), y: Math.round(r.top + 10) }; })()`)) as { x: number; y: number };
        await press(at, long);
        return at;
      };
      const at = await on(words);
      if (!(await waitInPage(win, `!!${menu}`, 2_000))) return 'a tap on your message showed nothing';
      const shown = (await js(`(() => { const box = ${menu}.getBoundingClientRect(); return { items: [...${menu}.querySelectorAll('[role=menuitem]')].map((i) => i.innerText.trim()).join(), near: Math.min(Math.abs(box.top - ${at.y}), Math.abs(box.bottom - ${at.y})) <= 8 && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth }; })()`)) as { items: string; near: boolean };
      if (shown.items !== 'Reply,Copy' || !shown.near) return `a tap on your message showed ${JSON.stringify(shown)}`;
      await shot?.(win, 'phone-detailed-message-tap.png');
      await on(last);
      await settle(win);
      if (await js(`!!${menu}`)) return 'the tap that closed the menu opened another';
      await on(words, true);
      if (!(await waitInPage(win, `getSelection().toString().trim().length > 0 && !!${pill} && getComputedStyle(${pill}).visibility !== 'hidden'`, 3_000))) return `a long press on your message did not select text for Quote (${JSON.stringify(await js('getSelection().toString()'))})`;
      if (await js(`!!${menu}`)) return 'a long press on your message opened its menu too';
      await shot?.(win, 'phone-detailed-message-select.png');
      await on(`${last}.querySelector('[data-quote-source]')`);
      await waitInPage(win, `!${pill}`, 2_000);
      if (await js(`!!${menu}`)) return 'the tap that put the selection away opened a menu';
      return null;
    });
    await js('getSelection().removeAllRanges()');
    if (touched) return touched;
    await shotBoth('phone-detailed-messages');
    // Its thread, full screen: the request, the sessions, the replies, the question, and a box with To and Also send to chat.
    const thread = `document.querySelector('[data-remote-thread="${root}"]')`;
    const openThread = async () => {
      await js(`${foot}.querySelector('[data-remote-thread-replies]').click()`);
      return waitInPage(win, `!!${thread}`, 3_000);
    };
    // A tap on a session's name is one on the replies line: the thread, not the session or the message's menu.
    await withFinger(win, async (press) => press((await js(`(() => { const line = ${foot}.querySelector('[data-remote-session-chip]'); line.scrollIntoView({ block: 'center' }); const r = line.getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }; })()`)) as Point));
    if (!(await waitInPage(win, `!!${thread} && !document.querySelector('[role=menu]')`, 3_000))) return 'a tap on a session’s name did not open the thread, or opened a menu too';
    const inThread = `(() => { const t = ${thread}; const v = t.getBoundingClientRect(); return { whole: v.top === 0 && v.width === innerWidth && Math.abs(v.bottom - innerHeight) < 2, asks: t.innerText.includes('Move the login form to the new API, and pick a cache'), sessions: t.querySelectorAll('[data-remote-session-row]').length, question: !!t.querySelector('[data-remote-question="demo-question-1"]'), prompt: !!t.querySelector('[data-remote-session-prompt]'), to: [...t.querySelectorAll('[data-remote-thread-target]')].map((b) => b.innerText.trim()), also: t.querySelector('[data-remote-thread-also]')?.getAttribute('aria-checked') ?? null, box: t.querySelector('textarea[data-remote-message]')?.placeholder ?? null }; })()`;
    const shown = (await js(inThread)) as { whole: boolean; asks: boolean; sessions: number; question: boolean; prompt: boolean; to: string[]; also: string | null; box: string | null };
    if (!shown.whole || !shown.asks || shown.sessions !== 2 || !shown.question || !shown.prompt || shown.to[0] !== 'Nova' || shown.to.length !== 3 || shown.also !== 'false' || shown.box !== 'Reply in thread') return `the thread is not whole: ${JSON.stringify(shown)}`;
    if (!(await js(`${thread}.innerText.includes('Both are on their way')`))) return 'the first answer to the request is not in its thread';
    if (!(await waitInPage(win, `(() => { const r = ${thread}.querySelector('[data-remote-new-divider]')?.getBoundingClientRect(); return !!r && r.top >= ${thread}.querySelector('header').getBoundingClientRect().bottom - 1 && r.bottom < innerHeight; })()`, 2_000))) return 'the thread did not open at the line where the new replies start';
    await shotBoth('phone-detailed-thread');
    // At its end, they are read.
    await js(`(() => { const s = ${thread}.querySelector('.overflow-y-auto'); s.scrollTop = s.scrollHeight; })()`);
    if (!(await waitInPage(win, `!${foot}.querySelector('[data-remote-thread-new]')`, 5_000))) return 'the replies are still new after you read them';
    const toLogin = `[...${thread}.querySelectorAll('[data-remote-thread-target]')].find((b) => b.innerText.includes('Move the login form'))`;
    await js(`${toLogin}.click()`);
    if (!(await waitInPage(win, `${toLogin}.getAttribute('aria-checked') === 'true' && ${thread}.querySelector('textarea[data-remote-message]')?.placeholder === 'Message the session' && !${thread}.querySelector('[data-remote-thread-also]')`, 2_000))) return 'To did not switch the thread’s box to the session';
    // The back gesture closes it, and only it.
    await waitInPage(win, '!!history.state?.sheet', 2_000);
    await js('history.back()');
    if (!(await waitInPage(win, `!${thread} && ${view}?.querySelector('h1')?.innerText === 'Nova' && !history.state?.sheet`, 3_000))) return 'the back gesture did not go from the thread to Nova’s chat';
    // Waiting: the first call is open; what its look found is under Needs your look.
    const waiting = `${view}.querySelector('[data-remote-waiting]')`;
    const count = (id: string) => `${waiting}?.querySelectorAll('[data-remote-waiting-section="${id}"] [data-remote-waiting-item]').length`;
    const question = `${waiting}?.querySelector('[data-remote-question="demo-question-1"]')`;
    await js(`${tab('waiting')}.click()`);
    if (!(await waitInPage(win, `${count('call')} === 2 && ${count('look')} >= 1`, 3_000))) return `Waiting does not list what needs your call and your look (${JSON.stringify(await js(`${waiting}?.innerText ?? 'nothing'`))})`;
    // The tab counts the rows it lists, and says how many of them need an answer.
    const counts = `(() => { const e = ${tab('waiting')}.querySelector('[data-remote-waiting-count]'); return Number(e?.dataset.remoteWaitingCount) === ${count('call')} + ${count('look')} && Number(e.dataset.remoteWaitingNeeds) === ${count('call')}; })()`;
    if (!(await waitInPage(win, counts, 2_000))) return `the Waiting tab does not count its rows: ${String(await js(`${tab('waiting')}.outerHTML`))}`;
    const waitingRow = (key: string) => `${waiting}.querySelector('[data-remote-waiting-row="${key}"]')`;
    if (!(await js(`!!${question}`))) {
      await js(`${waitingRow('question:demo-question-1')}.click()`);
      if (!(await waitInPage(win, `!!${question}`, 2_000))) return 'the question did not open in Waiting';
    }
    await shotBoth('phone-detailed-waiting');
    // Later, with its times: it leaves the list and the count, and Remove brings it back.
    await js(`${question}.querySelector('[data-remote-later]').click()`);
    if (!(await waitInPage(win, `document.querySelectorAll('[data-remote-sheet="companion-later"] [data-remote-later-choice]').length >= 4`, 3_000))) return 'Later did not open its times';
    await shotBoth('phone-detailed-later');
    await js(`document.querySelector('[data-remote-sheet="companion-later"] [data-remote-later-choice]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-remote-sheet]') && ${count('call')} === 1 && ${counts} && !!${waiting}.querySelector('[data-remote-later-list="1"]')`, 5_000))) return 'Later did not put the question off';
    await js(`${waiting}.querySelector('[data-remote-later-list]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-remote-sheet="companion-later-list"] [data-remote-later-remove="question:demo-question-1"]')`, 3_000))) return 'the Later list does not have the question';
    await js(`document.querySelector('[data-remote-later-remove="question:demo-question-1"]').click()`);
    if (!(await waitInPage(win, `${count('call')} === 2`, 5_000))) return 'Remove did not bring the question back';
    await js(`document.querySelector('[data-remote-sheet="companion-later-list"] button[aria-label="Close"]')?.click()`);
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-sheet]') && !history.state?.sheet", 3_000))) return 'the Later list did not close';
    // What its look found, answered there.
    const suggestion = `${waiting}?.querySelector('[data-remote-suggestion="demo-suggestion-1"]')`;
    await js(`${waitingRow('suggestion:demo-suggestion-1')}.click()`);
    if (!(await waitInPage(win, `!!${suggestion}?.querySelector('[data-remote-suggestion-start]')`, 2_000))) return 'Nova’s suggestion did not open under Needs your look';
    await js(`${suggestion}.querySelector('[data-remote-suggestion-not-now]').click()`);
    if (!(await waitInPage(win, `!${waiting}?.querySelector('[data-remote-waiting-item="suggestion:demo-suggestion-1"]')`, 5_000))) return 'Not now did not put the suggestion away';
    // Overview: its cards, one under the other.
    await js(`${tab('overview')}.click()`);
    const cards = `[...${view}.querySelectorAll('[data-remote-overview] [data-remote-overview-card]')]`;
    if (!(await waitInPage(win, `['waiting', 'sessions', 'pull-requests', 'done'].every((name) => ${cards}.some((c) => c.dataset.remoteOverviewCard === name)) && new Set(${cards}.map((c) => Math.round(c.getBoundingClientRect().left))).size === 1 && ${cards}.find((c) => c.dataset.remoteOverviewCard === 'sessions').querySelectorAll('[data-remote-session-row]').length === 2`, 3_000))) return `Overview reads ${JSON.stringify(await js(`${view}.querySelector('[data-remote-overview]')?.innerText ?? 'nothing'`))}`;
    await shotBoth('phone-detailed-overview');
    // From Waiting to the message a question came from, with its thread open; ← is back at the message.
    await js(`${tab('waiting')}.click()`);
    const goTo = `${waiting}?.querySelector('[data-remote-waiting-jump="question:demo-question-1"]')`;
    if (!(await waitInPage(win, `!!${goTo}`, 2_000))) return 'the question in Waiting has no Go to thread';
    await js(`${goTo}.click()`);
    if (!(await waitInPage(win, `${thread}?.innerText.includes('Friday') && ${tab('messages')}.getAttribute('aria-selected') === 'true'`, 3_000))) return 'Go to thread in Waiting did not open the thread of the question';
    await js(`${thread}.querySelector('[data-remote-thread-back]').click()`);
    if (!(await waitInPage(win, `!${thread} && !history.state?.sheet`, 3_000))) return '← did not close the thread of the question';
    // What needs you, out of sight: a pill at the top, tall enough for a thumb and clear of the message box, opens its thread.
    const messages = `(() => { let el = ${foot}; while (getComputedStyle(el).overflowY !== 'auto') el = el.parentElement; return el; })()`;
    const news = `${view}.querySelector('[data-remote-news-pill="above"]')`;
    const finger = await touchOn(win);
    try {
      await waitInPage(win, "matchMedia('(pointer: coarse)').matches", 2_000);
      await js(`${messages}.style.height = '96px'`);
      if (!(await waitInPage(win, `(((el) => { el.scrollTop = el.scrollHeight; })(${messages}), ${news}?.dataset.remoteNewsNeeds === '2' && ${news}.innerText.includes('2 need you'))`, 5_000))) return `with what needs you out of sight, the pill reads ${JSON.stringify(await js(`${news}?.innerText ?? 'nothing'`))}`;
      const fits = (await js(`(() => { const go = ${news}.querySelector('[data-remote-news-go]').getBoundingClientRect(); const box = ${view}.querySelector('textarea[data-remote-message]').getBoundingClientRect(); return go.height >= 44 && go.left >= 0 && ${news}.getBoundingClientRect().right <= innerWidth && go.bottom < box.top; })()`)) as boolean;
      if (!fits) return 'the pill is too small for a thumb, or over the message box';
      await shotBoth('phone-detailed-news');
      await js(`${news}.querySelector('[data-remote-news-go]').click()`);
      if (!(await waitInPage(win, `!!${thread}`, 3_000))) return 'the pill did not open the thread that needs you';
      await js(`${thread}.querySelector('[data-remote-thread-back]').click()`);
      if (!(await waitInPage(win, `!${thread} && !history.state?.sheet && (() => { const r = ${foot}.closest('[data-remote-message-row]').getBoundingClientRect(); const v = ${messages}.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; })()`, 3_000))) return '← from the pill’s thread did not come back at its message';
    } finally {
      await js(`${messages}.style.removeProperty('height')`);
      await finger.off();
    }
    // The answer, in the thread: a choice and Send, folded to one line, and Edit for another.
    // By a swipe to the right on your message this time, slanted as a thumb makes it: the list stays put under it.
    const message = `${view}.querySelector('[data-remote-item="${root}"] [data-swipe-reply]')`;
    if (!(await js(`!!${message}`))) return 'your message in Detailed takes no swipe';
    const scroller = `(() => { let el = ${message}; while (getComputedStyle(el).overflowY !== 'auto') el = el.parentElement; return el; })()`;
    const list = `((el) => [el.scrollTop, el.scrollWidth - el.clientWidth].join())(${scroller})`;
    const atEnd = `((el) => el.clientHeight > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 1)(${scroller})`;
    // Its rows. Room under them makes the conversation longer, as a new line does.
    const rows = `${scroller}.firstElementChild.firstElementChild.lastElementChild`;
    // The question from the thread is at the end of the chat too, with the way to its thread. It would put your message
    // out of sight there, so it is away while a finger is on that one.
    const chatAsk = `${view}.querySelector('[data-remote-chat-ask="demo-question-1"]')`;
    if (!(await js(`!!${chatAsk}?.querySelector('[data-remote-question]') && ${chatAsk}.querySelector('[data-remote-ask-thread="${root}"]')?.innerText.includes('Move the login form')`))) return 'the question of a thread is not at the end of the chat too, with its thread';
    await js(`${chatAsk}.scrollIntoView({ block: 'end' })`);
    await shotBoth('phone-thread-question-chat');
    await js(`${chatAsk}.style.display = 'none'`);
    const touch = await touchOn(win);
    try {
      // A finger's window has the phone's larger type: what is on screen moves first.
      await waitInPage(win, "matchMedia('(pointer: coarse)').matches", 2_000);
      await settle(win);
      // The message it came back at stops flashing, which takes the list to its end too.
      if (!(await waitInPage(win, `!${view}.querySelector('.reply-flash')`, 3_000))) return 'the message the pill went to keeps flashing';
      // From its end, where the list goes by itself: only what comes in under the finger could move it from here.
      await js(`((el) => { el.scrollTop = el.scrollHeight; })(${scroller})`);
      await settle(win);
      if (!(await js(`${atEnd} && ((m) => { const r = m.getBoundingClientRect(); return m.contains(document.elementFromPoint(r.left + Math.min(30, r.width / 2), r.top + Math.min(20, r.height / 2))); })(${message})`))) return 'your message is not under a finger with the list in Detailed at its end';
      const before = await js(list);
      let ready = false;
      let during: unknown = null;
      await touch.swipe(message, 90, {
        dy: 35,
        back: true,
        held: async () => {
          ready = await waitInPage(win, `${message}.dataset.swipeReply === 'ready'`, 1_000);
          await js(`${rows}.style.paddingBottom = '40px'`);
          // The page sees the new size in a frame, and what that scrolls shows in the next.
          await settle(win);
          during = await js(list);
        },
      });
      if (!ready) return 'a slanted swipe on your message in Detailed never got as far as a reply';
      if (during !== before || !String(before).endsWith(',0')) return `the list in Detailed moved with a swiped message (${JSON.stringify({ before, during })})`;
      if (!(await waitInPage(win, `${message}.dataset.swipeReply === '' && ${atEnd}`, 2_000))) return `the list in Detailed did not go to its new end after the swipe (${JSON.stringify({ before, after: await js(list) })})`;
      if (await js(`!!${thread}`)) return 'a swipe that went back opened the thread';
      await js(`${rows}.style.removeProperty('padding-bottom')`);
      await settle(win);
      await touch.swipe(message, 90, { dy: 35 });
    } finally {
      await touch.off();
      await js(`${rows}.style.removeProperty('padding-bottom')`).catch(() => {});
      await js(`${chatAsk}?.style.removeProperty('display')`).catch(() => {});
    }
    if (!(await waitInPage(win, `!!${thread}`, 3_000))) return 'a slanted swipe on your message did not open its thread';
    const ask = `${thread}?.querySelector('[data-remote-question="demo-question-1"]')`;
    const choose = async (choice: string) => {
      await js(`[...${ask}.querySelectorAll('[data-remote-question-choice], [role="radio"]')].find((c) => c.innerText.includes(${JSON.stringify(choice)})).click()`);
      await waitInPage(win, `!${ask}.querySelector('[data-remote-question-send]').disabled`, 2_000);
      await js(`${ask}.querySelector('[data-remote-question-send]').click()`);
      return waitInPage(win, `!${ask} && [...${thread}.querySelectorAll('[data-remote-question-answered]')].some((l) => l.innerText.includes(${JSON.stringify(`You chose ${choice}`)}))`, 5_000);
    };
    if (!(await choose('Wait for Friday'))) return 'an answer did not fold the question to You chose Wait for Friday';
    if (!(await waitInPage(win, `!${chatAsk}`, 3_000))) return 'answered in its thread, the question still waits at the end of the chat';
    await js(`${thread}.querySelector('[data-remote-question-edit]').click()`);
    if (!(await waitInPage(win, `!!${ask}`, 2_000)) || !(await choose('Push to dev'))) return 'Edit did not change the answer';
    // A reply in the thread stays in it, and its line in the chat counts it.
    await setFieldValue(win, `[data-remote-thread="${root}"] textarea[data-remote-message]`, 'And the old endpoint?');
    await js(`${thread}.querySelector('[data-remote-send="ready"]').click()`);
    if (!(await waitInPage(win, `${thread}.innerText.includes('And the old endpoint?') && ${thread}.querySelector('textarea[data-remote-message]').value === '' && Number(${thread}.querySelector('[data-remote-thread-count]').dataset.remoteThreadCount) > 1`, 5_000))) return 'a reply in the thread did not show in it';
    // What Nova asks for work on this thread is a card in it, full screen, and in the chat, which says which thread it is
    // about. Allow in the thread settles both.
    await setFieldValue(win, `[data-remote-thread="${root}"] textarea[data-remote-message]`, 'Ask me first, then push it.');
    await js(`${thread}.querySelector('[data-remote-send="ready"]').click()`);
    const ownAsk = '[data-remote-prompt="r-nova"]';
    if (!(await waitInPage(win, `(() => { const card = ${thread}?.querySelector('${ownAsk}')?.getBoundingClientRect(); const box = ${thread}?.querySelector('textarea[data-remote-message]')?.getBoundingClientRect(); return !!card && card.height > 0 && card.bottom <= box.top; })()`, 5_000))) return 'a permission for work on the thread does not show in it, above its box';
    await js('document.activeElement?.blur()');
    await shotBoth('phone-thread-ask');
    await js(`${thread}.querySelector('[data-remote-thread-back]').click()`);
    if (!(await waitInPage(win, `!${thread} && !history.state?.sheet`, 3_000))) return '← did not close the thread';
    if (!(await waitInPage(win, `!!${view}.querySelector('${ownAsk} [data-remote-prompt-thread]')?.innerText.includes('Move the login form')`, 3_000))) return 'in the chat, the permission does not say which thread it is about';
    await shotBoth('phone-thread-ask-chat');
    await js(`${view}.querySelector('${ownAsk} [data-remote-prompt-thread]').click()`);
    if (!(await waitInPage(win, `!!${thread}?.querySelector('${ownAsk} [data-remote-allow]')`, 3_000))) return 'Open thread on the permission did not open its thread';
    await js(`${thread}.querySelector('${ownAsk} [data-remote-allow]').click()`);
    if (!(await waitInPage(win, `!document.querySelector('${ownAsk}')`, 5_000))) return 'Allow in the thread did not settle the permission in both places';
    await js(`${thread}.querySelector('[data-remote-thread-back]').click()`);
    if (!(await waitInPage(win, `!${thread} && !history.state?.sheet`, 3_000))) return '← did not close the thread after Allow';
    if (await js(`[...${view}.querySelectorAll('[data-remote-item]')].some((i) => i.innerText.includes('And the old endpoint?'))`)) return 'a reply in the thread shows in the chat too';
    // Its Activity is in its ⋯ menu, with what it started, and takes no bar over the messages.
    if (await js("!!document.querySelector('[data-remote-companion-bar]')")) return 'Nova’s chat still has the Activity bar over its messages';
    const activityItem = `document.querySelector('[data-remote-menu-item="companion-activity"]')`;
    await js("document.querySelector('[data-remote-session-more]').click()");
    if (!(await waitInPage(win, `${activityItem}?.innerText.includes('1 working · 1 waiting for you')`, 5_000))) return `Nova's ⋯ has no Activity with what it started (${await js(`${activityItem}?.innerText ?? 'none'`)})`;
    await js(`${activityItem}.click()`);
    if (!(await waitInPage(win, `document.querySelectorAll('[data-remote-sheet="companion-activity"] [data-remote-companion-row]').length === 2 && document.querySelector('[data-remote-sheet="companion-activity"]').innerText.includes('tokens today')`, 5_000))) return `the Activity sheet did not list its two sessions and its tokens (${await js(`document.querySelector('[data-remote-sheet="companion-activity"]')?.innerText.replace(/\\s+/g, ' ').slice(0, 200) ?? 'no sheet'`)})`;
    await shot?.(win, 'phone-companion-activity.png');
    await js(`document.querySelector('[data-remote-sheet="companion-activity"] button[aria-label="Close"]')?.click()`);
    await waitInPage(win, `!document.querySelector('[data-remote-sheet="companion-activity"]')`, 3_000);
    // A session it started opens from the button at the end of its line, as its own chat.
    const login = `${foot}.querySelector('[data-remote-open-session="a0000000-0000-4000-8000-000000000004"]')`;
    if (!(await waitInPage(win, `!!${login}`, 2_000))) return 'the login session has no Open session under the request';
    await js(`${login}.click()`);
    // Its thread is the job's own chat, full screen (board 16): Started by Nova over it, and its box sends to the session
    // or, with the switch, to Nova.
    const box = `document.querySelector('[data-remote-session-view] textarea[data-remote-message]')`;
    const target = (which: string) => `document.querySelector('[data-remote-session-view] [data-job-thread-target="${which}"]')`;
    if (!(await waitInPage(win, `!!document.querySelector('[data-remote-started-by-companion="Nova"]') && ${target('session')}?.getAttribute('aria-checked') === 'true' && ['Message the session', 'Add to Up next'].includes(${box}?.placeholder) && (document.querySelector('[data-remote-session-view] [data-job-thread-sees]')?.innerText ?? '') === 'Nova sees what you send here'`, 5_000)))
      return `Open session on the session's line did not open its own chat with Started by Nova and the switch on The session (${await js(`JSON.stringify({ title: document.querySelector('[data-remote-session-view] h1')?.innerText ?? null, placeholder: ${box}?.placeholder ?? null, switch: !!${target('session')} })`)})`;
    await js(`${target('companion')}.click()`);
    if (!(await waitInPage(win, `${target('companion')}?.getAttribute('aria-checked') === 'true' && ${box}?.placeholder === 'Ask Nova about this job'`, 3_000))) return 'Ask Nova instead did not switch the box to Nova';
    await shot?.(win, 'phone-companion-thread.png');
    await js(`${target('session')}.click()`);
    if (!(await waitInPage(win, `['Message the session', 'Add to Up next'].includes(${box}?.placeholder)`, 3_000))) return 'the switch did not go back to The session';
    // Started by Nova leads back to its chat.
    await js(`document.querySelector('[data-remote-started-by-companion="Nova"] button').click()`);
    if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] h1')?.innerText === 'Nova'", 5_000))) return 'Started by Nova did not lead back from the job’s chat';
    await js("document.querySelector('[data-remote-session-more]').click()");
    if (!(await waitInPage(win, "['companion-rename', 'companion-pause', 'companion-notes'].every((h) => document.querySelector(`[data-remote-menu-item=\"${h}\"]`))", 3_000))) return 'Nova’s ⋯ has no Rename, Pause and Notes';
    await js(`document.querySelector('[data-remote-menu-item="companion-notes"]').click()`);
    if (!(await waitInPage(win, `Boolean(document.querySelector('[data-remote-sheet="companion-notes"] [data-remote-companion-note="people/elio.md"]'))`, 5_000))) return 'Notes did not show Nova’s index';
    await js(`document.querySelector('[data-remote-sheet="companion-notes"] [data-remote-companion-note="people/elio.md"]').click()`);
    if (!(await waitInPage(win, `document.querySelector('[data-remote-sheet="companion-notes"] [data-remote-companion-notes="people/elio.md"]')?.innerText.includes('small pull requests')`, 5_000))) return 'a line of the index did not open its notes file';
    await js(`document.querySelector('[data-remote-sheet="companion-notes"] button[aria-label="Close"], [data-remote-sheet="companion-notes"] [data-remote-sheet-done]')?.click()`);
    // Closed by its button, a sheet takes its history entry back a moment later: a reload before that lands on Nova's chat.
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-sheet]') && !history.state?.sheet", 3_000))) return 'Notes did not close';
    await js("history.replaceState({ kind: 'list' }, ''); location.reload()");
    if (!(await waitInPage(win, `document.querySelector('[data-remote-computer-title][data-remote-connection="connected"]')`, 15_000))) return 'the phone did not come back to Home';
    const row = `[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes('Move the login form'))`;
    if (!(await waitInPage(win, `Boolean(${row})`, 5_000))) return 'the session Nova started is not in the list';
    await js(`${row}.click()`);
    if (!(await waitInPage(win, `document.querySelector('[data-remote-started-by-companion="Nova"] button')`, 5_000))) return 'the session Nova started does not say Started by Nova';
    await js(`document.querySelector('[data-remote-started-by-companion="Nova"] button').click()`);
    if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] h1')?.innerText === 'Nova'", 5_000))) return 'Started by Nova did not open its chat';
    // Settings has a switch for each companion's notifications on this phone.
    await js("history.replaceState({ kind: 'settings' }, ''); location.reload()");
    if (!(await waitInPage(win, `Boolean(document.querySelector('[data-remote-settings-switch="companion:Nova"]')) && Boolean(document.querySelector('[data-remote-settings-switch="companion:Atlas"]'))`, 15_000))) return 'Settings has no notifications switch per companion';
    await js("document.querySelector('[data-remote-settings-back]')?.click()");
    return 'ok: Settings had a notifications switch per companion; the strip had Nova first with a badge for what waits and Atlas, its chat stayed out of the list, the card named Nova with its face, the drawer’s rows had each one’s own face, an own order held in the drawer and on Home after a reload until the default one was back, its chat had Messages, Waiting and Overview, a request listed what it started, its thread opened over the chat with its question, To and Also send to chat and the back gesture closed it, Waiting had its sections, Later with times put the question off and Remove brought it back, Not now put the suggestion away, Overview stacked its cards, an answer folded to one line with Edit, the replies since you last looked were new, a reply stayed in its thread, its ⋯ had Activity, whose sheet listed what it started with its tokens, a session’s row opened its own chat, with Started by Nova and The session or Ask Nova instead over its box, its ⋯ had Rename, Pause and Notes, Notes showed its index and opened a file from it, and Started by Nova led back';
  });
}

/**
 * Simple chat on the phone (a companion's Chat style): the made-up computer gets Coach (scripts/demo-coach.ts) for this
 * step. Its chat is bubbles with one plain line for what it did, its jobs on one line each, the job that waits with its
 * card in plain words and the exact request under Details, a canvas's change as a card without Show or Undo, and its
 * question as chips. A tap on a bubble has the time, Details and Reply; Show details shows the chat as Detailed until
 * you leave. A swipe to the right on a bubble replies to it: a scroll, a swipe from the edge, one on code and one while
 * text is selected don't. A long press selects text, and Quote replies with only that part. The touches go through
 * Chromium's own touch input, so its long press and tap are the real ones; iOS Safari's aren't tried here.
 */
export function runPhoneSimpleChatStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  const coachFile = process.env.SESHBOARD_SMOKE_PHONE_LINK ? join(dirname(process.env.SESHBOARD_SMOKE_PHONE_LINK), 'simple-chat') : null;
  return onPhone(async (js, win) => {
    if (!coachFile) return 'ok: skipped, no made-up computer';
    const touch = await touchOn(win);
    writeFileSync(coachFile, '');
    try {
      const chip = `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="Coach"]')`;
      if (!(await waitInPage(win, `Boolean(${chip})`, 5_000))) return 'Home has no Coach';
      await js(`${chip}.click()`);
      const view = "document.querySelector('[data-remote-session-view]')";
      const chat = `${view}?.querySelector('[data-chat-style="simple"]')`;
      if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-simple-question]') && !!${chat}.querySelector('[data-simple-bubble="you"]')`, 8_000))) return `Coach’s chat is not Simple chat (${String(await js(`${view}?.innerText.slice(0, 200) ?? 'none'`))})`;
      const top = await topMoves(js, `${view}.querySelector('header')`, `${chat}.closest('.overflow-y-auto') ?? ${chat}.querySelector('.overflow-y-auto')`);
      if (top) return `Coach’s chat: ${top}`;
      const lines = (await js(`[...${chat}.querySelectorAll('[data-simple-line]')].map((l) => l.innerText.trim())`)) as string[];
      if (lines.join('|') !== 'Looked at your notes and Strava') return `what it did reads ${JSON.stringify(lines)}`;
      const chrome = (await js(`['[data-remote-run]', '[data-turn-meta]', '[data-remote-companion-tabs]', '[data-remote-thread-foot]', '[data-remote-working-line]', '[data-remote-companion-bar]', '[data-session-update]'].filter((s) => ${view}.querySelector(s))`)) as string[];
      if (chrome.length) return `Simple chat still shows ${chrome.join(', ')}`;
      if (!(await js(`${view}.querySelector('[data-simple-header]')?.innerText.includes('training diary')`))) return 'its header does not name its project';
      const job = (id: string) => `${chat}?.querySelector('[data-simple-job="a0000000-0000-4000-8000-0000000000${id}"]')`;
      if (!(await js(`${job('c1')}?.dataset.simpleJobState === 'done' && ${job('c1')}.innerText.includes('The letter to your coach mentions the knee.')`))) return `its finished job reads ${String(await js(`${job('c1')}?.innerText ?? 'nothing'`))}`;
      if (!(await js(`!!${chat}.querySelector('[data-canvas-change-card]') && !${chat}.querySelector('[data-canvas-change-show], [data-canvas-change-undo]')`))) return 'the canvas’s change shows no card, or one with Show or Undo';
      // The job that waits: plain words, and the exact request one tap away on the card itself.
      const ask = `${job('c2')}?.querySelector('[data-simple-job-ask]')`;
      if (!(await js(`${job('c2')}?.dataset.simpleJobState === 'waiting' && ${ask}?.innerText.includes('May I look this up online?') && !${ask}.innerText.includes('routes.example')`))) return `the job that waits reads ${String(await js(`${job('c2')}?.innerText ?? 'nothing'`))}`;
      await shotBoth(win, 'phone-simple-chat-job-asks');
      await js(`${ask}.querySelector('[data-remote-prompt-details]').click()`);
      if (!(await waitInPage(win, `${ask}?.querySelector('[data-remote-prompt-exact]')?.innerText.includes('https://routes.example/flat-60k')`, 2_000))) return 'Details on the job’s card do not show the exact address';
      await js(`${ask}.querySelector('[data-remote-allow]').click()`);
      if (!(await waitInPage(win, `!${ask}`, 5_000))) return 'Allow did not answer the job’s card';
      // A tap on a bubble: its time and Details, which open the turn under it.
      const bubble = `[...${chat}.querySelectorAll('[data-simple-bubble="companion"]')].find((b) => b.innerText.includes('A good one.'))`;
      await js(`${bubble}.scrollIntoView({ block: 'center' })`);
      await touch.tap(bubble);
      if (!(await waitInPage(win, `!!${chat}.querySelector('[data-simple-actions] [data-simple-time]') && !!${chat}.querySelector('[data-simple-actions] [data-simple-details-toggle]')`, 2_000))) return 'a tap on a bubble did not show its time and Details';
      await js(`${chat}.querySelector('[data-simple-actions] [data-simple-details-toggle]').click()`);
      if (!(await waitInPage(win, `!!${chat}.querySelector('[data-simple-details] [data-remote-run]') && !${chat}.querySelector('[data-simple-actions]')`, 2_000))) return 'Details did not show what the turn did';
      await shotBoth(win, 'phone-simple-chat');
      await js(`${chat}.querySelector('[data-simple-details-close]').click()`);
      // Its question: a chip answers it, and its guess at your next message is a chip under its reply.
      const question = `${chat}?.querySelector('[data-simple-question="demo-question-coach"]')`;
      await js(`${question}.scrollIntoView({ block: 'end' })`);
      const uneven = await sameBubbleWidth(win, chat, 'Your coach knows', 'How long do you want to ride');
      if (uneven) return uneven;
      await shotBoth(win, 'phone-simple-chat-question');
      await js(`${question}.querySelector('[data-simple-choice="Two hours"]').click()`);
      if (!(await waitInPage(win, `!${question} && [...${chat}.querySelectorAll('[data-simple-bubble="you"]')].at(-1)?.innerText.trim() === 'Two hours' && !!${chat}.querySelector('[data-simple-suggestion]')`, 5_000))) return 'a chip did not answer its question, or its suggested reply has no chip';
      // Show details: the chat as Detailed, for this visit.
      const menuItem = `document.querySelector('[data-remote-menu-item="companion-details"]')`;
      const more = "document.querySelector('[data-remote-session-more]').click()";
      await js(more);
      if (!(await waitInPage(win, `!!${menuItem}`, 2_000))) return 'its ⋯ has no Show details';
      await js(`${menuItem}.click()`);
      const feet = `${view}.querySelectorAll('[data-remote-thread-foot]')`;
      if (!(await waitInPage(win, `!${chat} && !!${view}.querySelector('[data-remote-run]') && ${feet}.length === 2`, 3_000))) return 'Show details did not show its steps, and a thread under each request that started a session';
      // Each request says where it stands (the second's card is answered above) and what was said last, with a line between the two.
      const requests = `[...${feet}].map((f) => [f.closest('[data-remote-message-row]').querySelector('[data-remote-byline] [data-remote-thread-state]')?.innerText.trim(), f.querySelector('[data-remote-thread-preview]')?.dataset.remoteThreadPreview].join()).join('|') + '|' + ${view}.querySelectorAll('[data-remote-request-line]').length`;
      if (!(await waitInPage(win, `${requests} === 'Done,said|Done,said|1'`, 3_000))) return `its two requests stand at ${String(await js(requests))}`;
      // What it did for a request is in the request's thread.
      if (await js(`!!${view}.querySelector('[data-canvas-change-card]')`)) return 'the canvas’s change for a request shows in Messages, not in its thread';
      const thread = "document.querySelector('[data-remote-thread]')";
      await js(`${feet}[0].querySelector('[data-remote-thread-replies]').click()`);
      if (!(await waitInPage(win, `!!${thread}?.querySelector('[data-canvas-change-card]') && ${thread}.innerText.includes('On it.')`, 3_000))) return 'the request’s thread does not have its first answer and the canvas’s change';
      await js(`${thread}.querySelector('[data-remote-thread-back]').click()`);
      if (!(await waitInPage(win, `!${thread} && !history.state?.sheet`, 3_000))) return 'the thread did not close';
      await js(more);
      await waitInPage(win, `!!${menuItem}`, 2_000);
      await js(`${menuItem}.click()`);
      if (!(await waitInPage(win, `!!${job('c1')}`, 3_000))) return 'Simple chat did not come back from its ⋯';
      // A swipe to the right replies: the bubble follows the finger, and its message is over the box, which has the focus.
      const strip = `${view}?.querySelector('[data-reply-strip]')`;
      const box = '[data-remote-session-view] [data-remote-message]';
      const swiped = (of: string) => js(`${of}.closest('[data-swipe-reply]').lastElementChild.style.transform`);
      const list = `(() => { let el = ${bubble}; while (!(el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto')) el = el.parentElement; return el; })()`;
      const place = async () => (await js(`(() => { const l = ${list}; return { top: l.scrollTop, over: l.scrollWidth - l.clientWidth, left: l.scrollLeft }; })()`)) as { top: number; over: number; left: number };
      await js(`${bubble}.scrollIntoView({ block: 'center' })`);
      await setFieldValue(win, box, 'Same again');
      await touch.swipe(bubble, 30);
      // One that starts down is the list's, however far right it goes. The browser scrolls with it, so back to the middle.
      await touch.swipe(bubble, 40, { dy: 90 });
      // Let go of while it moved, the list glides on, and Chromium doesn't let a page hold a finger that comes down on it then.
      if (!(await js(`(async () => { const l = ${list}; let last = -1; let same = 0; for (let i = 0; i < 100 && same < 10; i++) { same = l.scrollTop === last ? same + 1 : 0; last = l.scrollTop; await new Promise((r) => setTimeout(r, 30)); } return same >= 10; })()`))) return 'the list did not stop after a scroll';
      await js(`${bubble}.scrollIntoView({ block: 'center' })`);
      // From the edge it is the drawer's: a touch there, on the bubble, so nothing but the message could take it.
      await js(`(() => { const b = ${bubble}; const y = b.getBoundingClientRect().top + 10; const at = (type, x) => { const t = x === null ? [] : [new Touch({ identifier: 7, target: b, clientX: x, clientY: y })]; b.dispatchEvent(new TouchEvent(type, { cancelable: true, touches: t })); }; at('touchstart', 5); at('touchmove', 40); at('touchmove', 100); at('touchend', null); })()`);
      if (await js(`!!${strip}`)) return 'a short swipe, a scroll or one from the edge replied';
      // A slanted one, as a thumb makes it: the list stays put in both directions, and iOS taking the finger over
      // (pointercancel, which Chromium doesn't send here) changes nothing.
      const before = await place();
      let during: Awaited<ReturnType<typeof place>> | null = null;
      let follows = '';
      await touch.swipe(bubble, 90, {
        dy: 35,
        held: async () => {
          await js(`${bubble}.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch' }))`);
          await waitInPage(win, `${bubble}.closest('[data-swipe-reply="ready"]')`, 1_000);
          follows = String(await swiped(bubble));
          during = await place();
          await shotBoth(win, 'phone-simple-chat-swipe');
        },
      });
      if (follows !== 'translateX(80px)') return `the bubble does not follow the finger (${follows || 'it stays'}; ${JSON.stringify({ before, during })})`;
      if (JSON.stringify(during) !== JSON.stringify({ top: before.top, over: 0, left: 0 })) return `the list moved with the bubble (${JSON.stringify({ before, during })})`;
      if (!(await waitInPage(win, `${strip}?.innerText.includes('Coach') && ${strip}.innerText.includes('A good one.') && document.activeElement?.matches('${box}')`, 2_000))) return 'a slanted swipe on its bubble did not reply to it';
      if (await swiped(bubble)) return 'the bubble did not go back after the swipe';
      await js(`${strip}.querySelector('[data-reply-cancel]').click()`);
      if (!(await waitInPage(win, `!${strip} && document.querySelector('${box}').value === 'Same again'`, 2_000))) return '× did not put the reply away, or changed what was typed';
      // The same from a tap, on one of yours, then the companion's takes its place.
      const yours = `[...${chat}.querySelectorAll('[data-simple-bubble="you"]')].find((b) => b.innerText.includes('My knee is a bit sore'))`;
      for (const [of, who] of [[yours, 'You'], [bubble, 'Coach']] as const) {
        await touch.tap(of);
        if (!(await waitInPage(win, `!!${chat}.querySelector('[data-simple-actions] [data-simple-reply]')`, 2_000))) return 'a tap has no Reply';
        if (who === 'You') {
          await shotBoth(win, 'phone-simple-chat-tap');
          // The same bubble again, or anywhere else, puts the row away.
          await touch.tap(of);
          if (!(await waitInPage(win, `!${chat}.querySelector('[data-simple-actions]')`, 2_000))) return 'a second tap did not close the row';
          await touch.tap(of);
          await waitInPage(win, `!!${chat}.querySelector('[data-simple-actions]')`, 2_000);
          await touch.tap(`${view}.querySelector('h1')`);
          if (!(await waitInPage(win, `!${chat}.querySelector('[data-simple-actions]')`, 2_000))) return 'a tap elsewhere did not close the row';
          await touch.tap(of);
          await waitInPage(win, `!!${chat}.querySelector('[data-simple-actions]')`, 2_000);
        }
        await js(`${chat}.querySelector('[data-simple-actions] [data-simple-reply]').click()`);
        if (!(await waitInPage(win, `${strip}?.innerText.includes('${who}') && !${chat}.querySelector('[data-simple-actions]')`, 2_000))) return `Reply after a tap did not quote ${who}`;
      }
      // Code scrolls sideways: a swipe on it is not a reply.
      await js(`${strip}.querySelector('[data-reply-cancel]').click()`);
      const code = `[...${chat}.querySelectorAll('[data-simple-bubble="companion"] pre')].find((p) => p.scrollWidth > p.clientWidth)`;
      if (!(await js(`!!${code}`))) return 'no code in Coach’s chat that scrolls sideways';
      await js(`${code}.scrollIntoView({ block: 'center' })`);
      await touch.swipe(code, 90);
      if (await js(`!!${strip}`)) return 'a swipe on code that scrolls sideways replied';
      // A long press selects a word: no row, a pill to quote it, and no swipe or row until it is gone.
      await js(`${bubble}.scrollIntoView({ block: 'center' })`);
      await touch.longPress(bubble);
      const selected = 'window.getSelection().toString().trim()';
      if (!(await waitInPage(win, `${selected} !== '' && ${bubble}.innerText.includes(${selected})`, 2_000))) return 'a long press on a bubble selected nothing';
      if (await js(`!!${chat}.querySelector('[data-simple-actions]')`)) return 'a long press opened the row of actions';
      const word = (await js(selected)) as string;
      const pill = "document.querySelector('[data-remote-quote-selection]')";
      if (!(await waitInPage(win, `${pill} && getComputedStyle(${pill}).visibility !== 'hidden' && !!document.querySelector('[data-remote-new-session-selection]')`, 3_000))) return 'selected text in a bubble has no Quote and New session';
      await shotBoth(win, 'phone-simple-chat-selection');
      await touch.swipe(bubble, 90);
      if (await js(`!!${strip}`)) return 'a swipe while text was selected replied';
      await touch.longPress(bubble);
      await waitInPage(win, `${selected} !== '' && !!${pill}`, 2_000);
      await touch.tap(bubble);
      if (await js(`!!${chat}.querySelector('[data-simple-actions]')`)) return 'the tap that ended a selection opened the row';
      await js('window.getSelection().removeAllRanges()');
      await touch.longPress(bubble);
      if (!(await waitInPage(win, `${selected} === ${JSON.stringify(word)} && ${pill} && getComputedStyle(${pill}).visibility !== 'hidden'`, 3_000))) return 'the pill did not come back with a new selection';
      await touch.tap(pill);
      if (!(await waitInPage(win, `${strip}?.querySelector('[data-reply-quote]')?.innerText.trim().endsWith(${JSON.stringify(word)}) && !${strip}.innerText.includes('Three rides, 6h10') && document.activeElement?.matches('${box}') && !${pill}`, 2_000))) return `Quote on the selection left ${JSON.stringify(await js(`${strip}?.innerText ?? 'nothing'`))} over the box`;
      await shotBoth(win, 'phone-simple-chat-part-box');
      await setFieldValue(win, box, 'What about this?');
      await js(`${view}.querySelector('[data-remote-send="ready"]').click()`);
      const partly = `[...${chat}.querySelectorAll('[data-simple-bubble="you"]')].find((b) => b.innerText.includes('What about this?'))`;
      if (!(await waitInPage(win, `!${strip} && ${partly}?.querySelector('[data-reply-quote]')?.innerText.trim().endsWith(${JSON.stringify(word)})`, 5_000))) return `the bubble that answers a part reads ${JSON.stringify(await js(`${partly}?.innerText ?? 'nothing'`))}`;
      await shotBoth(win, 'phone-simple-chat-part');
      // A tap on the quote is the quote's own: it goes to the message, and no row opens.
      await touch.tap(`${partly}.querySelector('[data-reply-quote]')`);
      if (!(await waitInPage(win, `!!${bubble}?.closest('.reply-flash') && !${chat}.querySelector('[data-simple-actions]')`, 3_000))) return 'a tap on a part’s quote did not go to its message, or opened the row';
      await setFieldValue(win, box, 'Same again');
      // The jump there scrolls smoothly: once the bubble stands still.
      await js(`(async () => { const top = () => ${bubble}.getBoundingClientRect().top; for (let i = 0, still = 0, last = top(); i < 40 && still < 4; i++) { await new Promise((r) => setTimeout(r, 50)); still = top() === last ? still + 1 : 0; last = top(); } })()`);
      await touch.tap(bubble);
      if (!(await waitInPage(win, `!!${chat}.querySelector('[data-simple-actions] [data-simple-reply]')`, 2_000))) return `a tap after a jump did not open the row (${JSON.stringify(await js(`(() => { const r = ${bubble}.getBoundingClientRect(); const at = document.elementFromPoint(r.left + 30, r.top + 20); return [r.top, at?.tagName, at?.innerText?.slice(0, 40), ${selected}]; })()`))})`;
      await js(`${chat}.querySelector('[data-simple-actions] [data-simple-reply]').click()`);
      await shotBoth(win, 'phone-simple-chat-reply-box');
      await js(`${view}.querySelector('[data-remote-send="ready"]').click()`);
      const answer = `[...${chat}.querySelectorAll('[data-simple-bubble="you"]')].find((b) => b.innerText.includes('Same again'))`;
      if (!(await waitInPage(win, `!${strip} && ${answer}?.querySelector('[data-reply-quote]')?.innerText.includes('A good one.')`, 5_000))) return `the reply’s bubble reads ${JSON.stringify(await js(`${answer}?.innerText ?? 'nothing'`))}`;
      if (await js(`/reply-to|Replying to|<!--/.test(${chat}.innerText)`)) return 'the reply’s marker shows in the chat';
      if (!(await waitInPage(win, `(() => { const r = ${answer}.getBoundingClientRect(); return r.top > 0 && r.bottom < document.querySelector('${box}').getBoundingClientRect().top; })()`, 3_000))) return 'the reply you sent is not on screen';
      await shotBoth(win, 'phone-simple-chat-reply');
      await js(`${answer}.querySelector('[data-reply-quote]').click()`);
      if (!(await waitInPage(win, `!!${bubble}?.closest('.reply-flash')`, 3_000))) return 'a tap on the quote did not go to its message and flash it';
      // One from weeks ago isn't read yet: the quote reads back to it.
      const oldest = `${chat}?.querySelector('[data-remote-item="c0-old-1"]')`;
      if (await js(`!!${oldest}`)) return 'the whole chat was read at once, so a quote has nothing to read back to';
      await js(`${chat}.querySelector('[data-simple-bubble="you"] [data-reply-quote="c0-old-1"]').click()`);
      if (!(await waitInPage(win, `!!${oldest}?.classList.contains('reply-flash')`, 8_000))) return 'a quote did not read back to its message';
      // A job's Details: its thread, full screen.
      await js(`${job('c1')}.querySelector('[data-simple-job-details]').click()`);
      if (!(await waitInPage(win, `${view}?.querySelector('h1')?.innerText === 'Tell the coach about the knee' && !!document.querySelector('[data-remote-started-by-companion="Coach"]')`, 5_000))) return 'Details of a job did not open its thread';
      return 'ok: bubbles, one plain line for what it did, a finished job and one that waits with its card in plain words and the exact request under Details, a canvas’s change without Show or Undo, the time and Details on a tap, a chip that answered its question, its suggested reply as a chip, Show details and back, a long press that selects text and a part of it quoted, a reply by swipe and by tap with its quote over the box and in the bubble, a quote that goes to its message, also one not read yet, and a job’s thread full screen';
    } finally {
      await touch.off();
      rmSync(coachFile, { force: true });
    }
  });
}

/**
 * A companion's brief in Simple chat on the phone (`coachBrief`): pinned over the chat while its card waits. A choice
 * shows at once in place of the buttons, and they come back, with why, when it can't be carried out. Once it went, the
 * pinned line is gone, your message was sent once, and the brief is a quiet line with your choice in its place in the
 * chat.
 */
export function runPhoneBriefStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  const demo = process.env.SESHBOARD_SMOKE_PHONE_LINK ? dirname(process.env.SESHBOARD_SMOKE_PHONE_LINK) : null;
  return onPhone(async (js, win) => {
    if (!demo) return 'ok: skipped, no made-up computer';
    const files = ['simple-brief', 'card-fails', 'simple-chat'].map((name) => join(demo, name));
    files.forEach((file) => writeFileSync(file, ''));
    try {
      const chip = `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="Coach"]')`;
      if (!(await waitInPage(win, `Boolean(${chip})`, 5_000))) return 'Home has no Coach';
      await js(`${chip}.click()`);
      const view = "document.querySelector('[data-remote-session-view]')";
      const chat = `${view}?.querySelector('[data-chat-style="simple"]')`;
      const fold = `${view}?.querySelector('[data-remote-companion-fold]')`;
      if (!(await waitInPage(win, `!!${chat} && ${fold}?.innerText.includes('Brief · ')`, 8_000))) return `the brief that waits is not pinned over the chat (${String(await js(`${view}?.innerText.slice(0, 200) ?? 'none'`))})`;
      if (await js(`!!${chat}.querySelector('[data-remote-card]')`)) return 'the pinned brief is in the chat too';
      await js(`${fold}.querySelector('[data-remote-companion-fold-toggle]').click()`);
      const buttons = `[...(${fold}?.querySelectorAll('[data-remote-card-action="message"]') ?? [])]`;
      if (!(await waitInPage(win, `${buttons}.length === 2`, 3_000))) return 'the brief does not open with its two buttons';
      await shotBoth(win, 'phone-brief');
      // It can't be carried out: chosen at once, then the buttons again and why.
      await js(`${buttons}[1].click()`);
      if (!(await waitInPage(win, `${fold}?.querySelector('[data-remote-card-chosen="Back is sore"]') && ${buttons}.length === 0`, 350))) return 'a press does not show as chosen at once';
      if (!(await waitInPage(win, `${buttons}.length === 2 && !${fold}.querySelector('[data-remote-card-chosen]') && document.body.innerText.includes('“Back is sore” did not go through: Claude Code is not signed in.')`, 5_000))) return `a press that failed did not bring the buttons back with why (${String(await js(`${fold}?.innerText`))})`;
      await shotBoth(win, 'phone-brief-failed');
      rmSync(files[1]!, { force: true });
      await js(`(() => { const b = ${buttons}[0]; b.click(); b.click(); })()`);
      const line = `${chat}?.querySelector('[data-remote-card="brief"][data-remote-card-state="done"] [data-remote-card-fold]')`;
      if (!(await waitInPage(win, `!${fold} && ${line}?.getAttribute('aria-expanded') === 'false'`, 5_000))) return `the answered brief is still pinned, or has no line in the chat (${String(await js(`${view}?.innerText.slice(0, 300)`))})`;
      const read = String(await js(`${line}.textContent.replace(/\\s+/g, ' ')`));
      if (!read.includes('You chose Back feels good')) return `the brief's line is read out as “${read}”`;
      if (!(await waitInPage(win, `document.activeElement === ${line}`, 1_000))) return `the focus is not on the line that says what was chosen (${String(await js('document.activeElement?.outerHTML.slice(0, 160)'))})`;
      const sent = `[...${chat}.querySelectorAll('[data-simple-bubble="you"]')].filter((b) => b.innerText.includes('My back feels good this morning')).length`;
      if (!(await waitInPage(win, `${sent} === 1`, 5_000))) return `a double tap sent ${String(await js(sent))} messages`;
      if (await js(`document.body.innerText.includes('“Back feels good” did not go through')`)) return 'the second tap of a double tap was sent too, and refused';
      await js(`${line}.scrollIntoView({ block: 'center' })`);
      await shotBoth(win, 'phone-brief-answered');
      await js(`${line}.click()`);
      if (!(await waitInPage(win, `${chat}?.querySelector('[data-remote-brief-item] [data-remote-card-chosen="Back feels good"]') && !${chat}.querySelector('[data-remote-card-action]')`, 3_000))) return 'the brief’s line does not open to show the card with what was chosen';
      await shotBoth(win, 'phone-brief-answered-open');
      return 'ok: a brief that waits is pinned; a press showed as chosen at once, and a failed one brought both buttons back with why; a double tap sent one message, the pinned line went away, and the brief is one line in the chat that says and reads out the choice, takes the focus, and opens to the card';
    } finally {
      files.forEach((file) => rmSync(file, { force: true }));
    }
  });
}

/** What is wrong with a duty's whole result in `row` (an expression), or null: its words, its table and its drawn visual, and no card's buttons. */
async function wholeResult(win: BrowserWindow, row: string, visual: string): Promise<string | null> {
  const read = () => win.webContents.executeJavaScript(`${row}?.innerText.slice(0, 400) ?? 'nothing'`) as Promise<unknown>;
  if (!(await waitInPage(win, `${row}?.querySelector('[data-duty-result-state="ready"]') && ${row}.querySelector('table')?.innerText.includes('Easy ride along the river') && ${row}.innerText.includes('How do your legs feel?')`, 10_000))) return `the duty's result is not its whole answer (${String(await read())})`;
  if (!(await waitInPage(win, `!!${row}?.querySelector(${JSON.stringify(visual)})`, 10_000))) return `its visual is not drawn (${String(await win.webContents.executeJavaScript(`[...(${row}?.querySelectorAll('[data-remote-visual]') ?? [])].map((v) => v.innerText.slice(0, 80)).join() || 'none'`))})`;
  if (await win.webContents.executeJavaScript(`[...${row}.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Later')`)) return 'the result still has Later';
  if (await win.webContents.executeJavaScript(`${row}.innerText.includes('Your day is ready')`)) return 'the short text is there beside the whole answer';
  return null;
}

/**
 * What a duty found is a message from the companion: its whole answer with its visual in Simple chat and in Detailed, and
 * in the companion's own app, where no session opens; a notification's address opens the chat at it. On the made-up
 * computer's Coach (`demo-coach.ts`).
 */
export function runPhoneDutyResultStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  const linkFile = process.env.SESHBOARD_SMOKE_PHONE_LINK;
  const demo = linkFile ? dirname(linkFile) : null;
  return onPhone(async (js, win) => {
    if (!demo) return 'ok: skipped, no made-up computer';
    const files = ['simple-result', 'simple-chat', 'app-link', 'coach-detailed'].map((name) => join(demo, name));
    files.slice(0, 2).forEach((file) => writeFileSync(file, ''));
    let app: BrowserWindow | null = null;
    try {
      const chip = `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="Coach"]')`;
      if (!(await waitInPage(win, `Boolean(${chip})`, 5_000))) return 'Home has no Coach';
      await js(`${chip}.click()`);
      const view = "document.querySelector('[data-remote-session-view]')";
      const row = `${view}?.querySelector('[data-duty-result="demo-result"]')?.parentElement`;
      const drawn = '[data-remote-visual-drawn="drawn"]';
      if (!(await waitInPage(win, `!!${row}`, 8_000))) return `Simple chat has no result (${String(await js(`${view}?.innerText.slice(-300) ?? 'none'`))})`;
      await js(`${row}.scrollIntoView({ block: 'start' })`);
      const simple = await wholeResult(win, row, drawn);
      if (simple) return `in Simple chat ${simple}`;
      if (await js(`!!${view}.querySelector('[data-remote-companion-fold]')`)) return 'the result is pinned over the chat too';
      if (!(await js(`!!${row}.querySelector('[data-duty-result-open]')`))) return 'the result has no Open session where a session opens';
      if (((await js('document.documentElement.scrollWidth - innerWidth')) as number) > 0) return 'the result makes the page wider than the phone';
      await shotBoth(win, 'phone-duty-result');
      await js(`${row}.querySelector('[data-duty-result-open]').scrollIntoView({ block: 'end' })`);
      await shotBoth(win, 'phone-duty-result-end');

      // Its own app: a link to Coach, a second phone.
      const before = readFileSync(linkFile!, 'utf8');
      writeFileSync(files[2]!, '');
      if (!(await until(() => readFileSync(linkFile!, 'utf8') !== before && readFileSync(linkFile!, 'utf8').includes('/apps/'), 10_000))) return 'the computer wrote no link to Coach’s own app';
      app = new BrowserWindow({ width: 390, height: 844, show: false, webPreferences: { partition: `smoke-phone-app-${Date.now()}`, sandbox: true, contextIsolation: true, backgroundThrottling: false } });
      // `/apps/` goes on to the app's own place at once, which ends this load.
      await app.loadURL(readFileSync(linkFile!, 'utf8').trim()).catch(() => {});
      const inApp = (code: string) => app!.webContents.executeJavaScript(code) as Promise<unknown>;
      const pair = "document.querySelector('[data-app-connect]')";
      if (!(await waitInPage(app, `!!${pair}`, 30_000))) return `Coach’s app shows no Connect (${String(await inApp("document.body.innerText.slice(0, 300)"))})`;
      await inApp(`${pair}.click()`);
      const own = "document.querySelector('[data-duty-result=\"demo-result\"]')?.parentElement";
      if (!(await waitInPage(app, `!!${own}`, 20_000))) return `Coach’s app has no result (${String(await inApp("document.body.innerText.slice(0, 300)"))})`;
      await inApp(`${own}.scrollIntoView({ block: 'start' })`);
      const whole = await wholeResult(app, own, drawn);
      if (whole) return `in Coach’s own app ${whole}`;
      if (await inApp(`!!${own}.querySelector('[data-duty-result-open]')`)) return 'Coach’s own app offers to open a session';
      await shotBoth(app, 'phone-app-duty-result');

      // A tap on its notification, when the app was closed: the chat at that message, not at its end.
      const at = new URL(app.webContents.getURL());
      at.hash = '';
      at.searchParams.set('s', 'a0000000-0000-4000-8000-0000000000c0');
      at.searchParams.set('m', 'demo-result');
      await app.loadURL(at.href);
      if (!(await waitInPage(app, `(() => { const r = ${own}?.getBoundingClientRect(); return !!r && !!${own}.querySelector('${drawn}') && Math.abs(r.top - ${own}.closest('.overflow-y-auto').getBoundingClientRect().top) < 24; })()`, 15_000))) return `the notification’s address does not open the chat at the message (${String(await inApp(`JSON.stringify(${own}?.getBoundingClientRect() ?? null)`))})`;
      await shotBoth(app, 'phone-app-duty-notification');
      const off = await inApp(`Math.round(${own}.getBoundingClientRect().top - ${own}.closest('.overflow-y-auto').getBoundingClientRect().top)`);
      if (Math.abs(off as number) >= 24) return `the message a notification opened did not stay at its start (${String(off)}px off)`;

      // The same in Detailed: Coach goes and comes back with that chat style.
      await js("history.replaceState({ kind: 'list' }, ''); location.reload()");
      rmSync(files[1]!, { force: true });
      if (!(await waitInPage(win, `document.querySelector('[data-remote-companions="chips"]') && !${chip}`, 15_000))) return 'Coach did not go from Home';
      writeFileSync(files[3]!, '');
      writeFileSync(files[1]!, '');
      if (!(await waitInPage(win, `Boolean(${chip})`, 8_000))) return 'Coach did not come back in Detailed';
      await js(`${chip}.click()`);
      if (!(await waitInPage(win, `!!${row} && !${view}.querySelector('[data-chat-style="simple"]')`, 8_000))) return `Detailed has no result (${String(await js(`${view}?.innerText.slice(-300) ?? 'none'`))})`;
      await js(`${row}.scrollIntoView({ block: 'start' })`);
      const detailed = await wholeResult(win, row, drawn);
      if (detailed) return `in Detailed ${detailed}`;
      if (!(await js(`!!${row}.closest('[data-remote-item="companion-card:demo-result"]') && !${row}.closest('[data-remote-card]')`))) return 'in Detailed the result is a card, not a message';
      await shotBoth(win, 'phone-duty-result-detailed');
      return 'ok: the whole answer with its table and its visual is a message in Simple chat and Detailed, with Open session, and in the companion’s own app, without it; no Later, nothing pinned; a notification’s address opens the chat at it';
    } finally {
      app?.destroy();
      files.forEach((file) => rmSync(file, { force: true }));
    }
  });
}

/**
 * The computer out of reach and back, as after iOS froze the app: the page's sockets to it are closed (`drop`) and new
 * ones don't open until `reach`, also in a page that loads meanwhile. `titles` is every title a session's view had. Not
 * Vite's own socket, whose loss reloads the page.
 */
const OUT_OF_REACH = `(() => {
  const Real = window.WebSocket;
  const sockets = [];
  let reach = () => {};
  let reached = Promise.resolve();
  const shut = () => (reached = new Promise((resolve) => (reach = resolve)));
  if (localStorage.getItem('smoke:out-of-reach')) shut();
  window.WebSocket = class extends Real {
    constructor(url, protocols) {
      super(url, protocols);
      this.toComputer = protocols === undefined;
      if (this.toComputer) sockets.push(this);
    }
    addEventListener(type, listener, options) {
      super.addEventListener(type, this.toComputer && type === 'open' ? (event) => reached.then(() => listener.call(this, event)) : listener, options);
    }
  };
  const titles = [];
  new MutationObserver(() => {
    const title = document.querySelector('[data-remote-session-view] h1')?.innerText;
    if (title !== undefined && title !== titles.at(-1)) titles.push(title);
  }).observe(document, { subtree: true, childList: true, characterData: true });
  window.smokeReach = {
    titles,
    drop: () => (localStorage.setItem('smoke:out-of-reach', '1'), shut(), sockets.forEach((s) => s.close())),
    reach: () => (localStorage.removeItem('smoke:out-of-reach'), reach()),
  };
})()`;

/**
 * Every way back to a companion on the phone is to its chat, in its own style and where you left it: from a session you
 * went to it from in the menu, from one of its own sessions (Back, the menu, forward and back), after the menu opened
 * and closed over it, and with its computer out of reach or its list late, also in a page iOS had thrown away. Show
 * details is over once you leave.
 */
export function runPhoneCompanionBackStep(): Promise<string> {
  const coachFile = process.env.SESHBOARD_SMOKE_PHONE_LINK ? join(dirname(process.env.SESHBOARD_SMOKE_PHONE_LINK), 'simple-chat') : null;
  return onPhone(async (run, win) => {
    if (!coachFile) return 'ok: skipped, no made-up computer';
    const js = (code: string) => run(code).catch((error: Error) => Promise.reject(new Error(`${error.message.slice(0, 40)}: ${code.slice(-160)}`)));
    const { debugger: devtools } = win.webContents;
    const attached = !devtools.isAttached();
    if (attached) devtools.attach('1.3');
    await devtools.sendCommand('Page.enable');
    const { identifier } = (await devtools.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: OUT_OF_REACH })) as { identifier: string };
    writeFileSync(coachFile, '');
    // A short phone, so the chat is longer than its screen.
    const [width, height] = win.getSize() as [number, number];
    win.setSize(width, 520);
    try {
      await js('location.reload()');
      const view = "document.querySelector('[data-remote-session-view]')";
      const title = `${view}?.querySelector('h1')?.innerText`;
      const chip = `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="Coach"]')`;
      const JOB = 'Tell the coach about the knee';
      const home = `!${view} && !document.querySelector('[data-remote-drawer]') && !!${chip}`;
      const coach = `${title} === 'Coach' && !!${view}.querySelector('[data-simple-header]') && !!${view}.querySelector('[data-chat-style="simple"] [data-simple-bubble]')`;
      const session = `${title} === '${JOB}' && !${view}.querySelector('[data-chat-style="simple"]')`;
      const now = async () => String(await js(`${title} ? ${title} + (${view}.querySelector('[data-chat-style="simple"]') ? ' in Simple chat' : ' as a session') : document.querySelector('[data-remote-list]') ? 'Home' : 'nothing'`));
      const back = () => js('history.back()');
      const pick = async (row: string) => {
        await js("document.querySelector('[data-remote-drawer-button]').click()");
        if (!(await waitInPage(win, `!!document.querySelector('[data-remote-drawer="open"] ${row}')`, 3_000))) return false;
        await js(`document.querySelector('[data-remote-drawer="open"] ${row}').click()`);
        return waitInPage(win, "!document.querySelector('[data-remote-drawer]') && !history.state?.sheet", 3_000);
      };
      const inMenu = '[data-remote-companion="Coach"]';
      const row = `[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes('${JOB}'))`;
      if (!(await waitInPage(win, `!!window.smokeReach && ${home} && !!${row}`, 15_000))) return 'Home has no Coach, or not its session';
      // From a session to the companion in the menu: Back leads Home, not to the session.
      await js(`${row}.click()`);
      if (!(await waitInPage(win, session, 5_000))) return `a session from Home is ${await now()}`;
      if (!(await pick(inMenu)) || !(await waitInPage(win, coach, 5_000))) return `Coach in the menu, from a session, is ${await now()}`;
      await back();
      if (!(await waitInPage(win, home, 3_000))) return `Back from Coach, picked in the menu over a session, is ${await now()}, not Home`;
      // From the chat to one of its sessions, and back to where the chat was left.
      await js(`${chip}.click()`);
      if (!(await waitInPage(win, coach, 5_000))) return `Coach from Home is ${await now()}`;
      const oldest = `[...(${view}?.querySelectorAll('[data-remote-item]') ?? [])]`;
      const list = `(() => { let el = ${oldest}[0]; while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement; return el; })()`;
      const place = `(() => { const l = ${list}; if (!l) return 'nowhere'; const top = l.getBoundingClientRect().top; const first = ${oldest}.find((r) => r.getBoundingClientRect().bottom > top); return first ? first.dataset.remoteItem + ' ' + Math.round((first.getBoundingClientRect().top - top) / 4) : 'nowhere'; })()`;
      const details = `${view}?.querySelector('[data-simple-job="a0000000-0000-4000-8000-0000000000c1"] [data-simple-job-details]')`;
      if (!(await waitInPage(win, `!!${details}`, 5_000))) return 'Coach’s chat has no Details on its finished job';
      if (!(await waitInPage(win, `(() => { const l = ${list}; return l && l.scrollHeight > l.clientHeight + 200; })()`, 3_000))) return 'Coach’s chat is too short to leave halfway';
      // In messages it only has after Show earlier messages.
      const items = Number(await js(`${oldest}.length`));
      await js("[...document.querySelectorAll('[data-remote-session-view] button')].find((b) => b.innerText === 'Show earlier messages')?.click()");
      if (!(await waitInPage(win, `${oldest}.length > ${items}`, 5_000))) return 'Coach’s chat has no earlier messages to show';
      await js(`(() => { const l = ${list}; l.scrollTop = 300; })()`);
      await waitInPage(win, `!!${view}.querySelector('[data-remote-jump]')`, 2_000);
      const left = await js(place);
      const toJob = async () => {
        await js(`${details}.click()`);
        return waitInPage(win, session, 5_000);
      };
      if (!(await toJob())) return `Details of its job is ${await now()}`;
      await back();
      if (!(await waitInPage(win, coach, 5_000))) return `Back from its session is ${await now()}`;
      if (!(await waitInPage(win, `${place} === ${JSON.stringify(left)}`, 5_000))) return `Back in the chat it is at ${String(await js(place))}, not at ${String(left)}`;
      // Forward is the session you were in, as a session; the menu leads back to the chat, with Home behind it.
      await js('history.forward()');
      if (!(await waitInPage(win, session, 5_000))) return `forward to its session is ${await now()}`;
      if (!(await pick(inMenu)) || !(await waitInPage(win, coach, 5_000))) return `Coach in the menu, from its session, is ${await now()}`;
      if (!(await waitInPage(win, `${place} === ${JSON.stringify(left)}`, 5_000))) return `Coach in the menu, from its session, is at ${String(await js(place))}, not at ${String(left)}`;
      // The menu opened and closed over it is no step.
      await js("document.querySelector('[data-remote-drawer-button]').click()");
      await waitInPage(win, `!!document.querySelector('[data-remote-drawer="open"]') && !!history.state?.sheet`, 3_000);
      await js("document.querySelector('[data-remote-drawer-close]').click()");
      await waitInPage(win, "!document.querySelector('[data-remote-drawer]') && !history.state?.sheet", 3_000);
      await js('history.forward()');
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (!(await waitInPage(win, `${coach} && !history.state?.sheet`, 2_000))) return `forward after the menu closed over Coach is ${await now()}`;
      // A session picked in the menu goes on top of the chat.
      if (!(await pick('[data-remote-session]:not([data-remote-run-row])')) || !(await waitInPage(win, `!!${view} && ${title} !== 'Coach'`, 5_000))) return `a session picked in the menu over Coach is ${await now()}`;
      await back();
      if (!(await waitInPage(win, coach, 5_000))) return `Back from a session picked in the menu over Coach is ${await now()}`;
      // Show details is for this visit.
      const item = `document.querySelector('[data-remote-menu-item="companion-details"]')`;
      await js("document.querySelector('[data-remote-session-more]').click()");
      await waitInPage(win, `!!${item}`, 2_000);
      await js(`${item}.click()`);
      if (!(await waitInPage(win, `${title} === 'Coach' && !${view}.querySelector('[data-chat-style="simple"]')`, 3_000))) return 'Show details did not show them';
      await back();
      if (!(await waitInPage(win, home, 3_000))) return `Back from Coach is ${await now()}`;
      await js('history.forward()');
      if (!(await waitInPage(win, coach, 5_000))) return `Coach again after Show details is ${await now()}`;
      // Its computer out of reach: the chat stays as it is, and is that again after.
      await js('window.smokeReach.drop()');
      if (!(await waitInPage(win, `${view}?.innerText.includes("Can't reach")`, 5_000))) return 'the phone did not lose its computer';
      if (!(await js(coach))) return `with its computer out of reach, Coach is ${await now()}`;
      // The page thrown away with the last list, and the new one late: Coach all the time.
      await js("sessionStorage.clear(); location.reload()");
      if (!(await waitInPage(win, `window.smokeReach?.titles.length && ${title} === 'Coach' && !!${view}.querySelector('[data-simple-header]')`, 10_000))) return `without a list yet, Coach is ${await now()}`;
      await js('window.smokeReach.reach()');
      if (!(await waitInPage(win, coach, 15_000))) return `once the list came, Coach is ${await now()}`;
      const titles = (await js('window.smokeReach.titles')) as string[];
      if (titles.join('|') !== 'Coach') return `on the way back it showed ${JSON.stringify(titles)}`;
      return 'ok: Back from Coach was Home and not the session under the menu, Back from its session and Coach in the menu were its chat where it was left, forward was the session as a session, the menu opened and closed was no step, a session from the menu had the chat behind it, Show details was over after leaving, and Coach stayed in Simple chat with its computer out of reach and with its list late';
    } finally {
      win.setSize(width, height);
      await js('window.smokeReach?.reach()').catch(() => {});
      await devtools.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => {});
      if (attached && devtools.isAttached()) devtools.detach();
      rmSync(coachFile, { force: true });
      // Without the script again.
      await js("history.replaceState({ kind: 'list' }, ''); location.reload()").catch(() => {});
      await waitInPage(win, "document.querySelector('[data-remote-computer-title][data-remote-connection=\"connected\"]')", 15_000);
    }
  });
}

/**
 * A companion's session on another computer (scripts/demo-vega.ts), from the phone: the made-up computer pairs with the
 * Computers list's Studio Mac for this step. In the thread, To has that session, and not the one on a computer that is
 * no longer paired, with why. A message that computer refuses stays in the box; Send now reaches it there, through the
 * first computer, and shows in the thread.
 */
export function runPhoneRelayElsewhereStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  const elsewhere = process.env.SESHBOARD_SMOKE_PHONE_LINK ? join(dirname(process.env.SESHBOARD_SMOKE_PHONE_LINK), 'elsewhere') : null;
  const [link] = JSON.parse(process.env.SESHBOARD_SMOKE_STRIP_LINKS ?? '[]') as string[];
  return onPhone(async (js, win) => {
    if (!elsewhere || !link) return 'ok: skipped, no made-up computers';
    const arrived = () => (existsSync(`${link}.sent`) ? readFileSync(`${link}.sent`, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { sessionId: string; text: string; mode: string }) : []);
    writeFileSync(elsewhere, link);
    try {
      const chip = `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="Vega"]')`;
      if (!(await waitInPage(win, `Boolean(${chip})`, 20_000))) return 'Home has no Vega: the made-up computers did not pair';
      await js(`${chip}.click()`);
      const foot = `document.querySelector('[data-remote-session-view] [data-remote-thread-foot="vega-request"] [data-remote-thread-replies]')`;
      if (!(await waitInPage(win, `!!${foot}`, 5_000))) return 'Vega’s chat has no thread under the request';
      await js(`${foot}.click()`);
      const thread = `document.querySelector('[data-remote-thread="vega-request"]')`;
      const target = (title: string) => `[...${thread}.querySelectorAll('[data-remote-thread-target]')].find((b) => b.innerText.trim() === ${JSON.stringify(title)})`;
      const there = target('Move the login form there');
      const gone = target('Try it on the old Mac');
      if (!(await waitInPage(win, `!!${thread} && !!${there} && !!${gone}`, 3_000))) return 'the thread’s To does not have both sessions';
      if (!(await js(`!${there}.disabled && ${gone}.disabled && ${thread}.querySelector('[data-remote-thread-blocked]')?.innerText.replace(/\\s+/g, ' ').trim() === 'Try it on the old Mac The computer it runs on is no longer paired with yours.'`))) return `To does not tell the session that can take a message from the one that can’t: ${JSON.stringify(await js(`${thread}.querySelector('[data-remote-thread-blocked]')?.innerText ?? 'no reason'`))}`;
      await js(`${there}.click()`);
      const box = `${thread}.querySelector('textarea[data-remote-message]')`;
      if (!(await waitInPage(win, `${box}?.placeholder === 'Message the session' && !!${thread}.querySelector('[data-remote-send-menu]') && !${thread}.querySelector('[data-remote-stop]')`, 3_000))) return 'the box does not send to the working session there with Queue and Send now';
      // That computer says no: the reason names it, and the words stay.
      const field = '[data-remote-thread="vega-request"] textarea[data-remote-message]';
      await setFieldValue(win, field, 'refuse this, please');
      await js(`${thread}.querySelector('[data-remote-send="ready"]').click()`);
      const toasts = "[...document.querySelectorAll('[data-remote-toast]')].map((t) => t.innerText).join(' | ')";
      if (!(await waitInPage(win, `${toasts}.includes('Studio Mac didn’t take it: That session is open in a terminal.')`, 5_000))) return `a message the other computer refused does not say why: ${JSON.stringify(await js(toasts))}`;
      if (!(await js(`${box}.value === 'refuse this, please'`))) return 'the refused message did not stay in the box';
      if (!(await js("[...document.querySelectorAll('[data-remote-toast]')].every((t) => { const r = t.getBoundingClientRect(); const line = t.querySelector('span'); return r.left >= 0 && r.right <= innerWidth && line.scrollWidth <= line.clientWidth; })"))) return 'the reason runs off the screen or is cut off';
      await shotBoth(win, 'phone-relay-refused');
      const words = 'Keep the old endpoint until Friday';
      await setFieldValue(win, field, words);
      await js(`${thread}.querySelector('[data-remote-send-menu]').click()`);
      const now = "[...document.querySelectorAll('[role=\"menuitem\"]')].find((i) => i.innerText.includes('Send now'))";
      if (!(await waitInPage(win, `!!${now}`, 2_000))) return 'More ways to send has no Send now';
      await js(`${now}.click()`);
      if (!(await waitInPage(win, `${box}.value === '' && [...${thread}.querySelectorAll('[data-companion-relay^="remote:"]')].some((r) => r.innerText.includes(${JSON.stringify(words)}) && r.innerText.includes('Move the login form there'))`, 8_000))) return `the message does not show in the thread as sent to the session there (${JSON.stringify(await js(toasts))})`;
      const got = arrived();
      if (got.length !== 1 || got[0]!.text !== words || got[0]!.mode !== 'now' || !got[0]!.sessionId.endsWith('004')) return `the other computer got ${JSON.stringify(got)}`;
      await js(`(() => { const s = ${thread}.querySelector('.overflow-y-auto'); s.scrollTop = s.scrollHeight; })()`);
      await shotBoth(win, 'phone-relay-sent');
      return 'ok: To had the session on the other computer and not the one on a computer no longer paired, with why; a refused message stayed in the box with that computer’s reason; Send now reached the session there and shows in the thread';
    } finally {
      rmSync(elsewhere, { force: true });
      rmSync(`${link}.sent`, { force: true });
    }
  });
}

/** Closes the phone's window, at the end of the run. */
export async function closeRemotePhone(): Promise<void> {
  const win = await phone;
  if (win && typeof win !== 'string') win.destroy();
  phone = null;
}

/** Opens the demo's finished session from Home ("Add rate limits to the webhooks"), with its catch-up: the line over the conversation, or the card. */
async function openFinished(js: (code: string) => Promise<unknown>, win: BrowserWindow): Promise<string | null> {
  if (!(await waitInPage(win, "document.querySelector('[data-remote-list] [data-remote-session]')", 10_000))) return 'the list has no sessions';
  // Tap it as a finger does: the list holds its rows while touched (#261), so marking it read can't move it under the tap.
  await js(`(() => {
    const row = [...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.startsWith('Add rate limits'));
    const touch = (type) => row?.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', bubbles: true }));
    touch('pointerdown');
    row?.click();
    touch('pointerup');
  })()`);
  const opened = await waitInPage(win, "document.querySelector('[data-remote-session-view]')", 5_000);
  if (!opened) return 'the finished session did not open';
  if (!(await waitInPage(win, "document.querySelector('[data-remote-catchup-title], [data-remote-catchup-strip]')", 5_000))) return 'the finished session has no catch-up';
  return null;
}

/**
 * A tap on Send while you type sends, in a companion's chat in Detailed: the box keeps its focus. On an iPhone the view
 * takes what the keyboard leaves while the box has focus, and goes back to its whole height once it loses it; when that
 * came with the finger's mousedown, iOS gave the rest of the tap to what was under the finger then, and nothing went.
 * Here the box loses its focus the same way, and the view moves down as on an iPhone when it does. The tap is a finger
 * through Chromium's touch input. Nothing is sent: the submit is stopped before the app has it, and the box emptied after.
 */
export function runPhoneSendTapStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const chip = `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="Nova"]')`;
    if (!(await waitInPage(win, `Boolean(${chip})`, 5_000))) return 'Home has no Nova';
    await js(`${chip}.click()`);
    const view = `document.querySelector('[data-remote-session-view]')`;
    const box = `${view}.querySelector('[data-remote-composer] textarea[data-remote-message]')`;
    if (!(await waitInPage(win, `${view}?.querySelector('h1')?.innerText === 'Nova' && !!${box}`, 5_000))) return 'a tap on Nova did not open its chat with a message box';
    const words = 'Morgen is het mss beter weer, dus ik zou iets langer willen rijden';
    await setFieldValue(win, '[data-remote-session-view] [data-remote-composer] textarea[data-remote-message]', words);
    if (!(await waitInPage(win, `${view}.querySelector('[data-remote-composer] [data-remote-send]')?.dataset.remoteSend === 'ready'`, 2_000))) return 'Send is not ready with words in the box';
    await js(`(() => {
      const box = ${box};
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
      window.__sendTap = { submits: 0, blurs: 0 };
      // As the view does on an iPhone when the box loses its focus with the keyboard up.
      box.addEventListener('focusout', () => { window.__sendTap.blurs++; ${view}.style.transform = 'translateY(250px)'; }, { once: true });
      // Before the app's own handler, so nothing is sent to the made-up computer.
      ${view}.querySelector('[data-remote-composer]').addEventListener('submit', (event) => { window.__sendTap.submits++; event.preventDefault(); event.stopPropagation(); }, { capture: true });
    })()`);
    const touch = await touchOn(win);
    try {
      await touch.tap(`${view}.querySelector('[data-remote-composer] [data-remote-send]')`);
      await settle(win);
      const after = (await js(`({ ...window.__sendTap, focused: document.activeElement === ${box} })`)) as { submits: number; blurs: number; focused: boolean };
      if (after.submits !== 1) return `one tap on Send while typing did not send (${after.blurs ? 'the box lost its focus and the tap went to what moved under it' : 'no submit'}: ${JSON.stringify(after)})`;
      if (!after.focused || after.blurs) return `the box lost its focus on a tap on Send: ${JSON.stringify(after)}`;
      return 'ok: one tap on Send while typing in Nova’s chat sends, and the box keeps its focus, so nothing moves under the finger';
    } finally {
      await touch.off();
      await js(`(() => { const v = ${view}; if (v) v.style.transform = ''; delete window.__sendTap; })()`);
      await setFieldValue(win, '[data-remote-session-view] [data-remote-composer] textarea[data-remote-message]', '').catch(() => {});
      await js(`${box}?.blur()`);
    }
  });
}

/**
 * A session's message box: ⇧↵ on a list item starts the next one (and on an empty one ends the list), and a pasted
 * image alone makes Send ready, as on the computer. Nothing is sent: the image is removed and the box emptied after.
 */
export function runPhoneComposerStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const box = '[data-remote-session-view] [data-remote-message]';
    const set = (text: string) => js(`(() => {
      const box = document.querySelector('${box}');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, ${JSON.stringify(text)});
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    })()`);
    const newLine = `document.querySelector('${box}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }))`;
    const value = () => js(`document.querySelector('${box}').value`) as Promise<string>;
    try {
      await set('- one');
      await js(newLine);
      if (!(await waitInPage(win, `document.querySelector('${box}').value === '- one\\n- '`, 2_000))) return `⇧↵ after "- one" left ${JSON.stringify(await value())}`;
      await js(newLine);
      if (!(await waitInPage(win, `document.querySelector('${box}').value === '- one\\n'`, 2_000))) return `⇧↵ on an empty item left ${JSON.stringify(await value())}`;
      await set('1. one');
      await js(newLine);
      if (!(await waitInPage(win, `document.querySelector('${box}').value === '1. one\\n2. '`, 2_000))) return `⇧↵ after "1. one" left ${JSON.stringify(await value())}`;
      await set('');
      if ((await js("document.querySelector('[data-remote-session-view] [data-remote-send]')?.dataset.remoteSend")) !== 'empty') return 'Send is ready with an empty box';
      // The empty box offers Claude Code's guess at the next message (the demo's "commit it"). It is never tapped: nothing is sent.
      if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] [data-remote-quick-reply]')?.innerText.trim() === 'commit it'", 3_000))) return 'no suggested reply over the empty box';
      // A 1×1 PNG pasted the way a screenshot is.
      await js(`(() => {
        const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], 'screen.png', { type: 'image/png' }));
        document.querySelector('${box}').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      })()`);
      if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] [data-remote-image-remove]')", 5_000))) return 'the pasted image did not show in the box';
      if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] [data-remote-send]')?.dataset.remoteSend === 'ready'", 2_000))) return 'Send is not ready with only an image';
      return 'ok: ⇧↵ continues "- " and "1." and ends the list on an empty item; the suggested reply over the empty box; Send ready with only a pasted image';
    } finally {
      await js("document.querySelectorAll('[data-remote-session-view] [data-remote-image-remove]').forEach((b) => b.click())");
      await set('');
      await js(`document.querySelector('${box}')?.blur()`);
    }
  });
}

/**
 * Show catch-up first is off by default: a finished session opens on the whole conversation at its end, with the
 * catch-up's one line on top, which opens the card; the card says what you asked as the prompt's title, without its
 * Markdown `#`. Turned on in Settings, it opens on the card with the conversation folded under it. Put back after.
 */
export function runPhoneCatchUpStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const view = '[data-remote-session-view]';
    const failed = await openFinished(js, win);
    if (failed) return failed;
    if (!(await waitInPage(win, `document.querySelector('${view} [data-remote-catchup-strip]')`, 5_000))) return 'by default, no catch-up line over the conversation';
    if (await js(`Boolean(document.querySelector('${view} [data-remote-catchup], ${view} [data-remote-unfold]'))`)) return 'by default, the card or the folded conversation shows';
    const atEnd = `(() => { const item = [...document.querySelectorAll('${view} [data-remote-item]')].at(-1); let el = item?.parentElement; while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement; return Boolean(el) && el.scrollHeight - el.scrollTop - el.clientHeight < 80; })()`;
    if (!(await waitInPage(win, atEnd, 5_000))) return 'by default, the conversation is not shown at its end';
    if (!(await js(`Boolean(document.querySelector('${view} [data-remote-message]'))`))) return 'by default, no message box';
    const line = (await js(`document.querySelector('${view} [data-remote-catchup-strip]').innerText.replace(/\\s+/g, ' ')`)) as string;
    await js(`document.querySelector('${view} [data-remote-catchup-strip]').click()`);
    if (!(await waitInPage(win, `document.querySelector('${view} [data-remote-catchup-title]')`, 3_000))) return 'the catch-up line did not open the card';
    if (await js(`Boolean(document.querySelector('${view} [data-remote-unfold]'))`)) return 'opening the card folded the conversation';
    const title = (await js("document.querySelector('[data-remote-catchup-title]').textContent")) as string;
    if (title.includes('#')) return `the catch-up shows the prompt's Markdown: "${title}"`;
    if (title !== 'Rate limits for the webhooks') return `the catch-up's title is "${title}", not the prompt's heading`;
    await js("document.querySelector('[data-remote-catchup-prompt]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-sheet=\"prompt\"] h1, [data-remote-sheet=\"prompt\"] h2')", 3_000))) return 'Show the prompt did not show it as Markdown';

    const home = async () => {
      await js("history.replaceState({ kind: 'list' }, ''); location.reload()");
      return waitInPage(win, "document.querySelector('[data-remote-computer-title][data-remote-connection=\"connected\"]') && document.querySelector('[data-remote-menu-button]')", 15_000);
    };
    try {
      if (!(await home())) return 'the phone did not come back to Home';
      await js("document.querySelector('[data-remote-menu-button]').click()");
      if (!(await waitInPage(win, "document.querySelector('[data-remote-drawer=\"open\"] [data-remote-drawer-settings]')", 3_000))) return 'the drawer did not open';
      await js("document.querySelector('[data-remote-drawer-settings]').click()");
      const toggle = "document.querySelector('[data-remote-settings-switch=\"catch-up-first\"]')";
      if (!(await waitInPage(win, `${toggle}?.getAttribute('aria-checked') === 'false'`, 3_000))) return 'Settings has no Show catch-up first switch, off';
      await js(`${toggle}.click()`);
      if (!(await waitInPage(win, `${toggle}.getAttribute('aria-checked') === 'true'`, 2_000))) return 'Show catch-up first did not turn on';
      await js("document.querySelector('[data-remote-settings-back]').click()");
      if (!(await waitInPage(win, "!document.querySelector('[data-remote-settings]')", 3_000))) return 'Back did not leave Settings';
      // The choice is kept over a reload.
      if (!(await home())) return 'the phone did not come back to Home with Show catch-up first on';

      const on = await openFinished(js, win);
      if (on) return on;
      if (!(await waitInPage(win, `document.querySelector('${view} [data-remote-catchup-title]') && document.querySelector('${view} [data-remote-unfold]') && !document.querySelector('${view} [data-remote-catchup-strip]')`, 5_000))) return 'with Show catch-up first on, the session does not open on the card with the conversation folded';
      return `ok: "${line}" over the whole conversation at its end, and it opens the card "${title}", Show the prompt renders it; on, the card over the folded conversation`;
    } finally {
      // Back to the default for the steps after: off.
      await js("localStorage.removeItem('switchboard-remote:catch-up-first')");
      await home();
    }
  });
}

/** A session's header has no ? button: Ask about this session is the first row of its round ⋯. */
export function runPhoneSessionMoreStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    if (await js("Boolean(document.querySelector('[data-remote-session-view] [data-remote-ask]'))")) return 'the header still has the ? button';
    await js("document.querySelector('[data-remote-session-more]').click()");
    if (!(await waitInPage(win, "document.querySelector('[role=menu] [data-remote-menu-item]')", 3_000))) return '⋯ did not open';
    const items = (await js("[...document.querySelectorAll('[role=menu] [data-remote-menu-item]')].map((el) => el.dataset.remoteMenuItem).join(',')")) as string;
    if (!items.startsWith('ask,')) return `⋯ starts with ${items}, not Ask about this session`;
    await js("document.querySelector('[data-remote-session-more]').click()");
    return `ok: ⋯ has ${items.replaceAll(',', ', ')}`;
  });
}

/**
 * Quote on a phone, read-only: Quote under a finished reply, the Quote pill over selected text, and the pill in Read,
 * which closes the sheet. Each puts a Markdown quote in the message box, which is emptied again; nothing is sent.
 */
export function runPhoneQuoteStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const view = '[data-remote-session-view]';
    await js(`document.querySelector('${view} [data-remote-unfold]')?.click()`);
    if (!(await waitInPage(win, `document.querySelector('${view} [data-remote-quote]')`, 3_000))) return 'a finished reply has no Quote';
    const box = `${view} [data-remote-message]`;
    const empty = `(() => { const box = document.querySelector('${box}'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, ''); box.dispatchEvent(new Event('input', { bubbles: true })); box.blur(); })()`;
    const quoted = async (what: string) => {
      const ok = await waitInPage(win, `document.querySelector('${box}')?.value.startsWith('> ')`, 3_000);
      const value = (await js(`document.querySelector('${box}')?.value ?? ''`)) as string;
      await js(empty);
      return ok ? null : `${what} put no quote in the message box (${JSON.stringify(value.slice(0, 40))})`;
    };
    /** Selects the first paragraph with some text under `scope`, scrolled into view first. */
    const select = async (scope: string) => {
      const paragraph = `[...document.querySelectorAll('${scope} [data-quote-source] p')].find((p) => p.textContent.trim().length > 20)`;
      await js(`${paragraph}?.scrollIntoView({ block: 'center' })`);
      await settle(win);
      return js(`(() => { const p = ${paragraph}; if (!p) return false; const range = document.createRange(); range.selectNodeContents(p); const s = window.getSelection(); s.removeAllRanges(); s.addRange(range); return true; })()`);
    };
    const pill = "document.querySelector('[data-remote-quote-selection]')";
    try {
      await js(`[...document.querySelectorAll('${view} [data-remote-quote]')].at(-1).click()`);
      const fromButton = await quoted('Quote under a reply');
      if (fromButton) return fromButton;

      if (!(await select(view))) return 'the conversation has no paragraph to select';
      if (!(await waitInPage(win, `${pill} && getComputedStyle(${pill}).visibility !== 'hidden'`, 3_000))) return 'no Quote pill over the selection';
      await js(`${pill}.click()`);
      const fromSelection = await quoted('The Quote pill');
      if (fromSelection) return fromSelection;
      if (await js(`Boolean(${pill})`)) return 'the Quote pill stayed after quoting';

      await js(`[...document.querySelectorAll('${view} [data-remote-read]')].at(-1).click()`);
      if (!(await waitInPage(win, "document.querySelector('[data-remote-sheet=\"read\"] [data-quote-source]')", 3_000))) return 'Read did not open';
      if (!(await select('[data-remote-sheet="read"]'))) return 'Read has no paragraph to select';
      if (!(await waitInPage(win, `${pill} && getComputedStyle(${pill}).visibility !== 'hidden'`, 3_000))) return 'no Quote pill over a selection in Read';
      await js(`${pill}.click()`);
      if (!(await waitInPage(win, "!document.querySelector('[data-remote-sheet=\"read\"]')", 3_000))) return 'Quote in Read did not close the sheet';
      const fromRead = await quoted('The Quote pill in Read');
      if (fromRead) return fromRead;
      return 'ok: Quote under a reply, the pill over a selection, and the pill in Read (which closed) each quoted into the box';
    } finally {
      await js('window.getSelection().removeAllRanges()');
      await js(`document.querySelector('${box}') && ${empty}`).catch(() => {});
    }
  });
}

/**
 * A call Seshboard stopped (scripts in pages off, scripts/remote-demo.ts) has a card in the session: what the agent
 * wanted, what to turn on at the computer, and no switch, since a phone can't change the computer's settings.
 */
export function runPhoneBlockedStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const row = "[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes('Explain the tile renderer'))";
    if (!(await waitInPage(win, `Boolean(${row})`, 10_000))) return 'the session with the stopped call is not in the list';
    await js(`${row}.click()`);
    const card = "document.querySelector('[data-remote-session-view] [data-remote-blocked=\"scripts-off\"][data-blocked-state=\"open\"]')";
    if (!(await waitInPage(win, `Boolean(${card})`, 5_000))) return 'the stopped call has no card';
    await js(`${card}.scrollIntoView({ block: 'center' })`);
    const text = ((await js(`${card}.innerText`)) as string).replace(/\s+/g, ' ');
    if (!text.includes('Do this on the computer: turn on Settings › Browser › Allow scripts in pages.')) return `the card says "${text}"`;
    if (await js(`Boolean(${card}.querySelector('button, [role=switch]'))`)) return 'the card has a button, which a phone cannot back up';
    if (await js("document.querySelector('[data-remote-session-view]').innerText.includes('[seshboard:')")) return 'the marker shows in the conversation';
    await shot?.(win, 'phone-blocked.png');
    return `ok: "${text}"`;
  });
}

/**
 * A path in a finished reply to a file Claude wrote on the computer (scripts/remote-demo.ts writes `review.md`) is a
 * link: a tap opens the file in a sheet, read by the computer (`files.read`), and the back gesture closes it. So is a
 * relative path to a file of the session's project, and not one to its `.env`. The images in the reply (one in the
 * session's scratchpad there, one of its project) show in the text, and a tap opens them the same way.
 */
export function runPhoneFileStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const view = '[data-remote-session-view]';
    await js(`document.querySelector('${view} [data-remote-unfold]')?.click()`);
    const link = `[...document.querySelectorAll('${view} [data-remote-file-link]')].find((el) => el.dataset.remoteFileLink.endsWith('review.md'))`;
    if (!(await waitInPage(win, `Boolean(${link})`, 5_000))) return 'the path of the file Claude wrote is not a link';
    await js(`${link}.scrollIntoView({ block: 'center' }); ${link}.click()`);
    const sheet = '[data-remote-sheet="file"]';
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-file="markdown"]')?.innerText.includes('No changes needed')`, 10_000))) {
      return `the file did not open in a sheet: ${await js(`document.querySelector('${sheet}')?.innerText.replace(/\\s+/g, ' ').slice(0, 160) ?? 'no sheet'`)}`;
    }
    await js('history.back()');
    if (!(await waitInPage(win, `!document.querySelector('${sheet}')`, 3_000))) return 'the back gesture did not close the file';
    const image = `document.querySelector('${view} [data-remote-reply-image="loaded"] img')`;
    await js(`document.querySelector('${view} [data-remote-reply-image]')?.scrollIntoView({ block: 'center' })`);
    if (!(await waitInPage(win, `${image}?.naturalWidth === 960`, 10_000))) return `the image in the reply did not load: ${await js(`document.querySelector('${view} [data-remote-reply-image]')?.outerHTML.slice(0, 300) ?? 'no image'`)}`;
    const fits = (await js(`(() => { const r = ${image}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height > 40; })()`)) as boolean;
    if (!fits) return 'the image in the reply does not fit the screen';
    await shot?.(win, 'phone-reply-image.png');
    await js(`${image}.closest('button').click()`);
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-file="image"] img')`, 10_000))) return 'a tap on the image did not open it in a sheet';
    await js('history.back()');
    if (!(await waitInPage(win, `!document.querySelector('${sheet}')`, 3_000))) return 'the back gesture did not close the image';
    // And one of the session's project, by its path from there.
    const ofProject = `document.querySelector('${view} [data-remote-reply-image="loaded"] img[alt="The load test"]')`;
    await js(`document.querySelectorAll('${view} [data-remote-reply-image]')[1]?.scrollIntoView({ block: 'center' })`);
    if (!(await waitInPage(win, `${ofProject}?.naturalWidth === 960`, 10_000))) return 'the image of the project did not load';
    // Scrolling up from the end just as an image loads keeps your place: the scroll's own event comes a frame later.
    const scroller = `${ofProject}.closest('.overflow-y-auto')`;
    await js(`${scroller}.scrollTop = ${scroller}.scrollHeight; true`);
    await settle(win);
    const place = await js(`(() => { const s = ${scroller}, img = ${ofProject}; s.scrollTop = 0; img.dispatchEvent(new Event('load')); return s.scrollTop; })()`);
    if (place !== 0) return `an image that loads pulls the conversation back to the end (${String(place)}px)`;
    // A file of the project by its relative path, of a type the app doesn't know; the .env beside it stays text.
    const inProject = `document.querySelector('${view} [data-remote-file-link="load/peak.scn"]')`;
    if (!(await waitInPage(win, `Boolean(${inProject})`, 5_000))) return 'a relative path to a file in the project is not a link';
    if (await js(`Boolean(document.querySelector('${view} [data-remote-file-link$=".env"]'))`)) return 'the .env of the project is a link';
    await js(`${inProject}.scrollIntoView({ block: 'center' })`);
    await shot?.(win, 'phone-project-file-link.png');
    await js(`${inProject}.click()`);
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-file="text"]')?.innerText.includes('rate 120 per minute')`, 10_000))) {
      return `the project file did not open in a sheet: ${await js(`document.querySelector('${sheet}')?.innerText.replace(/\\s+/g, ' ').slice(0, 160) ?? 'no sheet'`)}`;
    }
    await settle(win);
    await shot?.(win, 'phone-project-file.png');
    await js('history.back()');
    if (!(await waitInPage(win, `!document.querySelector('${sheet}')`, 3_000))) return 'the back gesture did not close the project file';
    // The address in your own prompt is a link too, without its full stop, and opens outside the app.
    const issue = `document.querySelector('${view} [data-quote-source] a[data-text-link]')`;
    if (!(await waitInPage(win, `${issue}?.getAttribute('href') === 'https://github.com/acme/webhooks/issues/42' && ${issue}.target === '_blank'`, 3_000))) {
      return `the address in your prompt is not a link: ${await js(`document.querySelector('${view} [data-quote-source]')?.innerHTML.slice(0, 300) ?? 'no prompt'`)}`;
    }
    return 'ok: the path in the reply opened review.md in a sheet, read by the computer, a relative path opened a file of the project, the .env stayed text, and Back closed them; the images in the reply show, and one opened; the address in the prompt is a link';
  });
}

/**
 * Answer while working (#566, `SESHBOARD_DEMO_VISUAL`): the made-up computer gives its first prompt an answer, which is
 * under that prompt as text, and one to a message queued here, under its row in Up next until it is removed.
 */
export function runPhoneMidTurnReplyStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const view = '[data-remote-session-view]';
    const note = `document.querySelector('${view} [data-remote-mid-turn-reply][data-mid-turn-state="answered"]')`;
    if (!(await waitInPage(win, `${note}?.innerText.includes('<b>router.ts</b>')`, 5_000))) return 'the prompt has no answer under it, as text';
    await js(`${note}.scrollIntoView({ block: 'center' })`);
    await shot?.(win, 'phone-mid-turn.png');
    await js('history.back()');
    const row = "[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.dataset.remoteSession === 'a0000000-0000-4000-8000-000000000004')";
    if (!(await waitInPage(win, `Boolean(${row})`, 5_000))) return 'the working session is not in the list';
    await js(`${row}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('${view} textarea')`, 5_000))) return 'the working session did not open';
    await setFieldValue(win, `${view} textarea`, 'How far are you?');
    if (!(await waitInPage(win, `document.querySelector('${view} [data-remote-send]')?.dataset.remoteSend === 'ready'`, 2_000))) return 'Queue is not ready with a message';
    await js(`document.querySelector('${view} [data-remote-send]').click()`);
    const queued = `document.querySelector('${view} section[aria-label="Up next"] [data-remote-mid-turn-reply]')`;
    if (!(await waitInPage(win, `${queued}?.innerText.includes('Halfway.')`, 5_000))) return 'the queued message has no answer under it in Up next';
    await shot?.(win, 'phone-mid-turn-queued.png');
    await js(`document.querySelector('${view} section[aria-label="Up next"] button[aria-label="Remove from Up next"]').click()`);
    if (!(await waitInPage(win, `!${queued}`, 5_000))) return 'the answer stayed after its message was removed';
    return 'ok: the answer is under its prompt as text, and one to a queued message is in Up next until the message is removed';
  });
}

/**
 * The chart Claude drew on the made-up computer (`SESHBOARD_DEMO_VISUAL`) draws in the phone's conversation, in a frame
 * of its own that can't reach the app's storage; it is wider than the phone and scrolls inside that frame. Its button
 * writes in the message box, and Source shows its code.
 */
export function runPhoneVisualStep(shot?: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const view = "document.querySelector('[data-remote-session-view]')";
    await js(`${view}.querySelector('[data-remote-unfold]')?.click()`);
    const box = `${view}.querySelector('textarea')`;
    const wrong = await checkRemoteVisual(win, { root: view, box, hook: 'phone', shot: async () => shot?.(win, 'phone-visual.png') });
    if (wrong) return wrong;
    await setFieldValue(win, '[data-remote-session-view] textarea', '');
    await js(`${view}.querySelector('[data-remote-visual-view="source"]').click()`);
    if (!(await waitInPage(win, `${view}.querySelector('[data-remote-visual-source]')?.textContent.includes('sendPrompt')`, 3_000))) return 'Source did not show the chart’s code';
    return 'ok: the chart drew in a sandboxed frame, cut off from the app’s storage, scrolls sideways inside it, its button only wrote in the message box, and Source shows its code';
  });
}

/**
 * A canvas of a session (docs/canvases.md, On a phone): offered once its agent opened it, full screen when tapped, with
 * its data and an action from the computer. Its page has no origin of its own, so it can't read this app, and Back
 * returns to the chat.
 */
export function runPhoneCanvasStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    if (!(await waitInPage(win, "[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].some((r) => r.innerText.includes('Tidy up the release notes'))", 10_000))) return 'the list has no session with canvases';
    await js("[...document.querySelectorAll('[data-remote-list] [data-remote-session]')].find((r) => r.innerText.includes('Tidy up the release notes')).click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] [data-remote-canvases]')", 10_000))) return 'the session has no Canvases button';
    await setFieldValue(win, '[data-remote-session-view] textarea', 'Show me the week');
    await js("document.querySelector('[data-remote-send=ready]')?.click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-canvas-offer=this-week]')", 10_000))) return 'the canvas its agent opened is not offered';
    if (await js("!!document.querySelector('[data-remote-canvas]')")) return 'the canvas took the screen by itself';
    await js("document.querySelector('[data-remote-canvas-offer] button').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-canvas]')?.dataset.remoteCanvasState === 'shown'", 20_000))) return `the canvas did not open (${String(await js("document.querySelector('[data-remote-canvas]')?.innerText ?? 'no canvas'"))})`;
    const frame = () => win.webContents.mainFrame.framesInSubtree.filter((f) => f !== win.webContents.mainFrame).at(-1)!;
    const there = (code: string) => frame().executeJavaScript(code);
    const waitThere = async (code: string) => {
      for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) if (await there(code).catch(() => false)) return true;
      return false;
    };
    if (!(await waitThere("document.body?.dataset.ready === 'yes' && Number(document.getElementById('live').textContent) > 1"))) return 'its scripts, data or live updates did not come through';
    const before = Number(await there("document.getElementById('count').textContent"));
    await there("document.getElementById('add').click()");
    if (!(await waitThere(`Number(document.getElementById('count').textContent) === ${before + 1}`))) return 'its button changed nothing on the computer';
    // A long canvas scrolls in its own frame, under the header.
    const scrolled = Number(await there("(() => { const long = document.createElement('div'); long.style.height = '4000px'; document.body.append(long); window.scrollTo(0, 2000); const y = scrollY; long.remove(); window.scrollTo(0, 0); return y; })()"));
    if (scrolled < 1000) return `a long canvas scrolls to ${scrolled}px only`;
    const top = await topMoves(js, "document.querySelector('[data-remote-canvas] header')");
    if (top) return `the canvas: ${top}`;
    await shotBoth(win, 'phone-canvas');
    const inside = (await there(`(() => {
      const refused = (f) => { try { f(); return false; } catch { return true; } };
      return { origin: self.origin, parent: refused(() => parent.document), top: refused(() => top.localStorage), database: refused(() => top.indexedDB) };
    })()`)) as { origin: string; parent: boolean; top: boolean; database: boolean };
    if (inside.origin !== 'null' || !inside.parent || !inside.top || !inside.database) return `the canvas can reach the app: ${JSON.stringify(inside)}`;
    const forbidden = await forbiddenServer();
    try {
      const out = (await there(tryOut(forbidden.port))) as Record<string, string>;
      if (Object.values(out).some((how) => how !== 'refused') || forbidden.hits()) return `the canvas reached another server: ${JSON.stringify(out)}, ${forbidden.hits()} requests`;
    } finally {
      forbidden.close();
    }
    await js("document.querySelector('[data-remote-canvas-back]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-canvas]') && document.querySelector('[data-remote-session-view]')", 5_000))) return 'Back did not return to the chat';
    return 'ok: offered, full screen with its data, an action ran on the computer, it reaches neither the app nor another server, and Back returns to the chat';
  });
}

/**
 * A canvas that sends a message (`host.send`, docs/canvases.md), on the phone alone: a real tap on Save in Coach's
 * Training log, the question as a sheet with the text, Allow once, then the canvas's own link goes back to the chat,
 * where the message names the canvas and Coach answered.
 */
export function runPhoneCanvasSendStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  const coachFile = process.env.SESHBOARD_SMOKE_PHONE_LINK ? join(dirname(process.env.SESHBOARD_SMOKE_PHONE_LINK), 'simple-chat') : null;
  return onPhone(async (js, win) => {
    if (!coachFile) return 'ok: skipped, no made-up computer';
    // A window that was never on screen doesn't know where the canvas's page is, which has a process of its own: a tap there
    // would land on the app. It stays on screen for the phone steps after this one: hidden again, a Mac stops drawing it too.
    if (!win.isVisible()) {
      win.setAlwaysOnTop(true);
      win.showInactive();
    }
    const touch = await touchOn(win);
    writeFileSync(coachFile, '');
    try {
      const chip = `document.querySelector('[data-remote-companions="chips"] [data-remote-companion="Coach"]')`;
      if (!(await waitInPage(win, `Boolean(${chip})`, 5_000))) return 'Home has no Coach';
      await js(`${chip}.click()`);
      if (!(await waitInPage(win, "document.querySelector('[data-remote-session-view] [data-remote-canvases]')", 10_000))) return 'Coach’s chat has no Canvases button';
      await js("document.querySelector('[data-remote-canvases]').click()");
      if (!(await waitInPage(win, "document.querySelector('[data-remote-canvas-row=training-log]')", 5_000))) return 'Training log is not among the canvases';
      await js("document.querySelector('[data-remote-canvas-row=training-log]').click()");
      if (!(await waitInPage(win, "document.querySelector('[data-remote-canvas]')?.dataset.remoteCanvasState === 'shown'", 20_000))) return `the canvas did not open (${String(await js("document.querySelector('[data-remote-canvas]')?.innerText ?? 'no canvas'"))})`;
      const there = (code: string) => win.webContents.mainFrame.framesInSubtree.filter((f) => f !== win.webContents.mainFrame).at(-1)!.executeJavaScript(code);
      const waitThere = async (code: string) => {
        for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) if (await there(code).catch(() => false)) return true;
        return false;
      };
      if (!(await waitThere("document.body?.dataset.ready === 'yes'"))) return 'its page did not load';
      const status = () => there("document.getElementById('status').textContent").catch(() => 'no page') as Promise<string>;
      /** Where an element of the canvas is on the phone's screen, and a real tap on it. */
      const tapThere = async (id: string) => {
        const inside = (await there(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`)) as Point;
        const frame = (await js("(() => { const r = document.querySelector('[data-remote-canvas-frame]').getBoundingClientRect(); return { x: r.left, y: r.top }; })()")) as Point;
        await tapAt(win.webContents.debugger, { x: Math.round(frame.x + inside.x), y: Math.round(frame.y + inside.y) });
      };
      // The canvas's page loads before Chromium has a frame of it on screen, and until then a tap there goes to the app
      // around it. So first taps on its status line, which does nothing, until the page hears one.
      await there("addEventListener('click', () => (document.body.dataset.heard = 'yes'), { once: true, capture: true }); 0");
      let heard = false;
      for (const end = Date.now() + 10_000; !heard && Date.now() < end; heard = Boolean(await there("document.body.dataset.heard === 'yes'"))) {
        await tapThere('status');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!heard) return 'a tap on the canvas does not reach its page';
      await tapThere('save');
      const sheet = "document.querySelector('[data-remote-sheet=\"canvas-send\"]')";
      if (!(await waitInPage(win, `!!${sheet}`, 8_000))) return `a tap on Save did not ask on the phone: ${await status()}`;
      const asked = String(await js(`${sheet}.innerText`));
      if (!asked.includes('Send this to Coach?') || !asked.includes('Training log') || !asked.includes('Easy run, 8 km in 48 minutes.')) return `the question does not name the canvas, the companion and the text: ${asked}`;
      const once = `${sheet}?.querySelector('[data-canvas-send-answer="once"]')`;
      if (!(await waitInPage(win, `${once} && !${once}.disabled`, 3_000))) return 'the question has no Allow once';
      await shotBoth(win, 'phone-canvas-send-ask');
      await touch.tap(once);
      if (!(await waitThere("document.body.dataset.status === 'sent'"))) return `allowed, it did not go: ${await status()}`;
      if (!(await waitInPage(win, `!${sheet}`, 3_000))) return 'the question stayed after the answer';
      await shotBoth(win, 'phone-canvas-send-sent');
      await tapThere('reply');
      const view = "document.querySelector('[data-remote-session-view]')";
      if (!(await waitInPage(win, `!document.querySelector('[data-remote-canvas]') && !!${view}`, 8_000))) return 'the canvas’s link did not go to the chat';
      const bubble = `[...(${view}?.querySelectorAll('[data-simple-bubble="you"]') ?? [])].find((b) => b.querySelector('[data-canvas-from="training-log"]'))`;
      if (!(await waitInPage(win, `${bubble}?.innerText.includes('Easy run, 8 km')`, 5_000))) return 'the message does not show in the chat with its canvas';
      if (await js(`${view}.innerText.includes('Message from the canvas')`)) return 'the chat shows the marking itself';
      await shotBoth(win, 'phone-canvas-send-chat');
      await touch.tap(`${bubble}.querySelector('[data-canvas-from-open]')`);
      if (!(await waitInPage(win, "document.querySelector('[data-remote-canvas=training-log]')", 8_000))) return 'a tap on the canvas’s name did not open it';
      return 'ok: a tap on Save asked on the phone with the text, Allow once sent it, the canvas’s link went to the reply, and the message names the canvas and opens it';
    } finally {
      await js("document.querySelector('[data-remote-canvas-back]')?.click()").catch(() => {});
      await touch.off();
      rmSync(coachFile, { force: true });
    }
  });
}

/** The compaction at the top of the made-up session (`SESHBOARD_DEMO_VISUAL`): one quiet line, its summary behind a tap. */
export function runPhoneCompactedStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const view = "document.querySelector('[data-remote-session-view]')";
    await js(`${view}.querySelector('[data-remote-unfold]')?.click()`);
    const line = `${view}?.querySelector('[data-remote-compacted]')`;
    const toggle = `${line}?.querySelector('[data-remote-compacted-toggle]')`;
    if (!(await waitInPage(win, `${toggle}?.innerText.trim() === 'Conversation compacted' && ${toggle}.getAttribute('aria-expanded') === 'false'`, 5_000))) return 'no "Conversation compacted" line with its summary closed';
    if (await js(`${view}.innerText.includes('Primary request and intent')`)) return 'the summary shows before you open it';
    await js(`${toggle}.scrollIntoView({ block: 'center' }); ${toggle}.click()`);
    if (!(await waitInPage(win, `${line}?.querySelector('[data-remote-compacted-summary]')?.innerText.includes('Primary request and intent')`, 3_000))) return 'a tap on the line did not open the summary';
    if (await js(`!!${line}.closest('[data-remote-message-row], [data-quote-source]') || !!${line}.querySelector('[data-remote-copy], [data-remote-quote]')`)) return 'the summary has the look or the actions of a message';
    await shotBoth(win, 'phone-compacted');
    await js(`${toggle}.click()`);
    if (!(await waitInPage(win, `!${line}.querySelector('[data-remote-compacted-summary]')`, 3_000))) return 'a second tap did not close the summary';
    return 'ok: the compaction is one line, its summary opens and closes with a tap, and it has no actions of a message';
  });
}

/** In a session, the drawer's New session opens New session in the session's place: Back goes to the list, not the session. */
export function runPhoneDrawerNewStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    await js("document.querySelector('[data-remote-menu-button]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-drawer=\"open\"] [data-remote-drawer-new]')", 3_000))) return 'the drawer has no New session row';
    await js("document.querySelector('[data-remote-drawer-new]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-new-session]') && !document.querySelector('[data-remote-drawer]')", 5_000))) return 'New session did not open from the drawer';
    if ((await js('history.state?.kind')) !== 'new') return 'New session has no history entry';
    await js('history.back()');
    if (!(await waitInPage(win, "document.querySelector('[data-remote-computer-title]') && !document.querySelector('[data-remote-session-view], [data-remote-new-session]')", 3_000))) return 'Back from New session did not go to the list';
    return 'ok: New session from the drawer in a session, and Back went to the list';
  });
}

/** New session from Home's floating pill, with an empty box (a draft from before is cleared). */
async function openNewSession(js: (code: string) => Promise<unknown>, win: BrowserWindow): Promise<string | null> {
  await js("document.querySelector('[data-remote-new-float]').click()");
  if (!(await waitInPage(win, "document.querySelector('[data-remote-new-options]')", 10_000))) return 'New session has no Options row';
  await js(TYPE(''));
  return null;
}

/**
 * New session from a selection on a phone, read-only: the pill over selected text has New session, which opens the
 * phone's New session in the session's project with the text quoted and the session named under it. Nothing is sent;
 * the box is emptied and the session shown again.
 */
export function runPhoneNewFromSelectionStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const view = '[data-remote-session-view]';
    await js(`document.querySelector('${view} [data-remote-unfold]')?.click()`);
    const paragraph = `[...document.querySelectorAll('${view} [data-quote-source] p')].find((p) => p.textContent.trim().length > 20)`;
    await js(`${paragraph}?.scrollIntoView({ block: 'center' })`);
    await settle(win);
    const selected = await js(`(() => { const p = ${paragraph}; if (!p) return false; const range = document.createRange(); range.selectNodeContents(p); const s = window.getSelection(); s.removeAllRanges(); s.addRange(range); return true; })()`);
    if (!selected) return 'the conversation has no paragraph to select';
    const button = "document.querySelector('[data-remote-new-session-selection]')";
    try {
      if (!(await waitInPage(win, `${button} && getComputedStyle(${button}).visibility !== 'hidden'`, 3_000))) return 'no New session over the selection';
      await js(`${button}.click()`);
      if (!(await waitInPage(win, "document.querySelector('[data-remote-new-prompt]')?.value.startsWith('> ')", 5_000))) return 'New session did not open with the quote';
      const value = (await js("document.querySelector('[data-remote-new-prompt]').value")) as string;
      if (!/\n\nFrom the session “[^”]+”\n\n$/.test(value)) return `the session is not named under the quote (${JSON.stringify(value.slice(-60))})`;
      // The project's row fills in once the computer's projects are read.
      await waitInPage(win, "document.querySelector('[data-remote-new-project]')?.dataset.remoteNewProject", 5_000);
      const picked = (await js("document.querySelector('[data-remote-new-project]')?.dataset.remoteNewProject ?? ''")) as string;
      if (!picked) return 'New session has no project picked';
      return `ok: New session over the selection opened New session in ${picked} with the quote and the session named, nothing sent`;
    } finally {
      await js('window.getSelection().removeAllRanges()');
      if (await js("Boolean(document.querySelector('[data-remote-new-prompt]'))")) {
        await js(TYPE(''));
        await js('history.back()');
      }
    }
  });
}

/** Types into New session's box the way a person does, so React sees it. */
const TYPE = (text: string) => `(() => {
  const box = document.querySelector('[data-remote-new-prompt]');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, ${JSON.stringify(text)});
  box.dispatchEvent(new Event('input', { bubbles: true }));
})()`;

/** New session's Options: another model picked in its sheet shows in the summary, in the accent colour. */
export function runPhoneOptionsStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openNewSession(js, win);
    if (failed) return failed;
    if (await js("Boolean(document.querySelector('[data-remote-new-options] [data-remote-summary-changed]'))")) return 'the summary marks a change before anything was picked';
    await js("document.querySelector('[data-remote-new-options]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-sheet=\"options\"] [data-remote-choice=\"model\"]')", 3_000))) return 'the Options sheet has no Model row';
    await js("document.querySelector('[data-remote-sheet=\"options\"] [data-remote-choice=\"model\"]').click()");
    if (!(await waitInPage(win, "document.querySelector('[data-remote-sheet=\"choice-model\"] [role=option]')", 3_000))) return 'the Model row did not open its list';
    const picked = (await js(`(() => {
      const option = [...document.querySelectorAll('[data-remote-sheet="choice-model"] [role=option]')].find((o) => o.getAttribute('aria-selected') !== 'true' && !o.innerText.startsWith('Auto'));
      const name = option.innerText.split('\\n')[0];
      option.click();
      return name;
    })()`)) as string;
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-sheet=\"choice-model\"]')", 3_000))) return 'the model list did not close';
    await js("document.querySelector('[data-remote-sheet-done]').click()");
    if (!(await waitInPage(win, "!document.querySelector('[data-remote-sheet=\"options\"]')", 3_000))) return 'Done did not close Options';
    const changed = (await js("[...document.querySelectorAll('[data-remote-new-options] [data-remote-summary-changed]')].map((el) => el.textContent).join(', ')")) as string;
    if (!changed.includes(picked)) return `the summary doesn't mark ${picked} (marked: ${changed || 'nothing'})`;
    const accent = (await js(`(() => {
      const probe = document.createElement('span');
      probe.className = 'text-accent-ink';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(document.querySelector('[data-remote-new-options] [data-remote-summary-changed]')).color === color;
    })()`)) as boolean;
    if (!accent) return `${picked} is marked but not in the accent colour`;
    return `ok: ${picked} picked in Options shows in the accent colour`;
  });
}

/** Start session is the floating pill: dim with an empty box (still focusable, saying why), ready once there's a task. */
export function runPhoneStartStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openNewSession(js, win);
    if (failed) return failed;
    const empty = (await js("(() => { const b = document.querySelector('[data-remote-start]'); return { state: b.dataset.remoteStartState, disabled: b.disabled, label: b.getAttribute('aria-label') }; })()")) as { state: string; disabled: boolean; label: string };
    if (empty.state !== 'empty') return `Start is ${empty.state} with an empty box`;
    if (empty.disabled) return "Start is disabled, so it can't take the focus";
    if (!empty.label.includes('Type a message first')) return `Start says "${empty.label}" with an empty box`;
    await js(TYPE('Add a retry to the upload'));
    if (!(await waitInPage(win, "document.querySelector('[data-remote-start]').dataset.remoteStartState === 'ready'", 2_000))) return 'Start did not get ready with a task in the box';
    // Leave no draft behind for the next run.
    await js(TYPE(''));
    return 'ok: Start dim and saying "Type a message first" while empty, ready with a task';
  });
}

/**
 * New session with a provider profile (#199): picking the demo computer's Copilot profile in Options leaves Copilot's
 * models and modes (Auto mode), the box asks Copilot, Start gets ready with a task; its Codex profile (#276) leaves
 * Codex's (Plan mode, and an effort at the levels its model has), and the box asks Codex; its Vibe profile leaves Mistral Vibe's (Accept edits: the phone offers no
 * Bypass permissions), and the box asks Vibe. Reset goes back to the project's Claude Code profile. Nothing is started.
 */
export function runPhoneProviderStep(): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openNewSession(js, win);
    if (failed) return failed;
    const sheet = '[data-remote-sheet="options"]';
    await js("document.querySelector('[data-remote-new-options]').click()");
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-choice="profile"]')`, 3_000))) return 'the Options sheet has no Profile row';
    /** Picks an option in one of the sheet's rows by the start of its text. */
    const pick = async (row: string, text: string): Promise<string | null> => {
      await js(`document.querySelector('${sheet} [data-remote-choice="${row}"]').click()`);
      const option = `[...document.querySelectorAll('[data-remote-sheet="choice-${row}"] [role=option]')].find((o) => o.innerText.startsWith(${JSON.stringify(text)}))`;
      if (!(await waitInPage(win, option, 3_000))) return `the ${row} list has no ${text}`;
      await js(`${option}.click()`);
      return (await waitInPage(win, `!document.querySelector('[data-remote-sheet="choice-${row}"]')`, 3_000)) ? null : `the ${row} list did not close`;
    };
    const picked = await pick('profile', 'Copilot');
    if (picked) return picked;
    const rows = (await js(`[...document.querySelectorAll('${sheet} [data-remote-choice]')].map((el) => el.dataset.remoteChoice).join(',')`)) as string;
    // Run as stays with another agent, for Orchestrator (pipelines are Claude Code's).
    if (rows !== 'run-as,profile,model,mode') return `with the Copilot profile, Options has ${rows}`;
    const mode = await pick('mode', 'Auto mode');
    if (mode) return mode;
    await js("document.querySelector('[data-remote-sheet-done]').click()");
    if (!(await waitInPage(win, `!document.querySelector('${sheet}')`, 3_000))) return 'Done did not close Options';
    const summary = (await js("document.querySelector('[data-remote-new-options]').getAttribute('aria-label')")) as string;
    if (!summary.includes('GitHub Copilot') || !summary.includes('Auto mode')) return `the summary reads "${summary}"`;
    if ((await js("document.querySelector('[data-remote-new-prompt]').placeholder")) !== 'What should GitHub Copilot do?') return 'the box still asks Claude';
    await js(TYPE('Add a health check'));
    if (!(await waitInPage(win, "document.querySelector('[data-remote-start]').dataset.remoteStartState === 'ready'", 5_000))) return 'Start did not get ready with Copilot and a task';
    await js(TYPE(''));
    // The Codex profile (#276) the same way: Codex's models and modes, and a box that asks Codex.
    await js("document.querySelector('[data-remote-new-options]').click()");
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-choice="profile"]')`, 3_000))) return 'the Options sheet did not open again';
    const codex = await pick('profile', 'Codex');
    if (codex) return codex;
    const codexRows = (await js(`[...document.querySelectorAll('${sheet} [data-remote-choice]')].map((el) => el.dataset.remoteChoice).join(',')`)) as string;
    // Codex runs in a worktree or on a branch too (its `supports`), so those rows stay.
    if (codexRows !== 'run-as,profile,model,mode,worktree,branch') return `with the Codex profile, Options has ${codexRows}`;
    const codexModel = await pick('model', 'GPT-5.3 Codex Mini');
    if (codexModel) return codexModel;
    // The model takes an effort at the levels Codex lists for it (Medium and High here): an Effort row, with just those.
    const withEffort = (await js(`[...document.querySelectorAll('${sheet} [data-remote-choice]')].map((el) => el.dataset.remoteChoice).join(',')`)) as string;
    if (withEffort !== 'run-as,profile,model,effort,mode,worktree,branch') return `with a Codex model that takes an effort, Options has ${withEffort}`;
    const codexEffort = await pick('effort', 'High');
    if (codexEffort) return codexEffort;
    const codexMode = await pick('mode', 'Plan mode');
    if (codexMode) return codexMode;
    await js("document.querySelector('[data-remote-sheet-done]').click()");
    if (!(await waitInPage(win, `!document.querySelector('${sheet}')`, 3_000))) return 'Done did not close Options';
    const codexSummary = (await js("document.querySelector('[data-remote-new-options]').getAttribute('aria-label')")) as string;
    if (!codexSummary.includes('OpenAI Codex') || !codexSummary.includes('High') || !codexSummary.includes('Plan mode')) return `with Codex, the summary reads "${codexSummary}"`;
    if ((await js("document.querySelector('[data-remote-new-prompt]').placeholder")) !== 'What should OpenAI Codex do?') return "the box doesn't ask Codex";
    // The Vibe profile: Mistral Vibe's modes (Bypass permissions is beyond the phone's four, as the engine filters it),
    // worktree and branch rows like Codex's, and a box that asks Vibe.
    await js("document.querySelector('[data-remote-new-options]').click()");
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-choice=\"profile\"]')`, 3_000))) return 'the Options sheet did not open again';
    const vibe = await pick('profile', 'Vibe');
    if (vibe) return vibe;
    const vibeRows = (await js(`[...document.querySelectorAll('${sheet} [data-remote-choice]')].map((el) => el.dataset.remoteChoice).join(',')`)) as string;
    if (vibeRows !== 'run-as,profile,model,mode,worktree,branch') return `with the Vibe profile, Options has ${vibeRows}`;
    const vibeModel = await pick('model', 'Mistral Large');
    if (vibeModel) return vibeModel;
    const vibeMode = await pick('mode', 'Accept edits');
    if (vibeMode) return vibeMode;
    await js("document.querySelector('[data-remote-sheet-done]').click()");
    if (!(await waitInPage(win, `!document.querySelector('${sheet}')`, 3_000))) return 'Done did not close Options';
    const vibeSummary = (await js("document.querySelector('[data-remote-new-options]').getAttribute('aria-label')")) as string;
    if (!vibeSummary.includes('Mistral Vibe') || !vibeSummary.includes('Accept edits')) return `with Vibe, the summary reads \"${vibeSummary}\"`;
    if ((await js("document.querySelector('[data-remote-new-prompt]').placeholder")) !== 'What should Mistral Vibe do?') return "the box doesn't ask Vibe";
    // Back to Claude Code for the steps after this one.
    await js("document.querySelector('[data-remote-new-options]').click()");
    await waitInPage(win, `document.querySelector('${sheet} [data-remote-options-reset]')`, 3_000);
    await js(`document.querySelector('${sheet} [data-remote-options-reset]').click()`);
    if (!(await waitInPage(win, `document.querySelector('${sheet} [data-remote-choice="profile"], ${sheet} [data-remote-choice="effort"]')`, 3_000))) return "Reset didn't bring Claude Code's options back";
    await js("document.querySelector('[data-remote-sheet-done]').click()");
    return `ok: the Copilot profile left Copilot's models and modes ("${summary.replace('Options: ', '')}"), Start ready with a task; the Codex profile Codex's ("${codexSummary.replace('Options: ', '')}"); the Vibe profile Mistral Vibe's ("${vibeSummary.replace('Options: ', '')}"); Reset back to Claude Code`;
  });
}

/**
 * For a page: what is wrong with how Next step is drawn, on the phone and in the app, or null. Its label is in its own
 * colour and the text in the reply's, and a second line of text starts under the label, not in a column beside it.
 */
export const nextStepWrong = `const nextStepWrong = (el, plain) => {
  const colour = (node) => getComputedStyle(node).color;
  const label = el.querySelector('[data-next-label]');
  const text = el.querySelector('p');
  if (!label?.innerText.includes('Next:') || !label.querySelector('svg')) return 'Next step has no arrow and label';
  if (colour(text) !== colour(plain)) return 'the text of Next step is not in the text colour';
  if (colour(label) === colour(text)) return 'the label of Next step has no colour of its own';
  const lines = [...text.getClientRects()];
  if (lines.length < 2) return 'the text of Next step is on one line, so its wrapping can not be checked';
  if (Math.abs(lines[0].top - label.getClientRects()[0].top) > 4) return 'the text of Next step does not start beside its label';
  if (Math.abs(lines[1].left - el.getBoundingClientRect().left) > 1) return 'the text of Next step wraps in a column beside its label';
  return null;
};`;

/**
 * Highlights in replies on a phone (#535): the made-up finished reply (`SESHBOARD_DEMO_VISUAL`) draws its blocks with
 * their icons, titles and bars, no `[!…]` marker, one nobody defined as a plain note, What I changed with its file count
 * and the Decision's options as buttons. Next step is a line that wraps under its label, and names in code don't break. A tap on one sends it as your reply, once, and the options are a list again.
 */
export function runPhoneHighlightsStep(shotBoth: (win: BrowserWindow, name: string) => Promise<void>): Promise<string> {
  return onPhone(async (js, win) => {
    const failed = await openFinished(js, win);
    if (failed) return failed;
    const view = "document.querySelector('[data-remote-session-view]')";
    await js(`${view}.querySelector('[data-remote-unfold]')?.click()`);
    if (!(await waitInPage(win, `!!${view}?.querySelector('[data-alert=decision]')`, 5_000))) return 'the reply has no Decision block';
    const wrong = (await js(`(() => {
      const v = ${view};
      const titles = { changed: 'What I changed', deleted: 'Deleted', perf: 'Perf', decision: 'Decision' };
      for (const [kind, title] of Object.entries(titles)) {
        const el = v.querySelector('[data-alert=' + kind + ']');
        if (!el) return 'no ' + kind + ' block';
        const name = el.querySelector('[data-alert-title] > span')?.innerText.trim();
        if (name !== title) return kind + ' is titled ' + JSON.stringify(name);
        if (!el.querySelector('[data-alert-title] svg')) return kind + ' has no icon';
        if (parseFloat(getComputedStyle(el).borderLeftWidth) < 3) return kind + ' has no bar';
      }
      if (v.innerText.includes('[!')) return 'a marker shows';
      if (v.querySelector('[data-alert=changed] [data-alert-files]')?.innerText !== '1 file') return 'What I changed does not count its 1 file';
      const options = [...v.querySelectorAll('[data-alert=decision] [data-decision-option]')].map((b) => b.innerText.trim());
      if (JSON.stringify(options) !== JSON.stringify(['1 · In memory', '2 · In Redis'])) return 'the Decision has the buttons ' + JSON.stringify(options);
      if (v.querySelector('[data-alert=decision] li')) return 'the options are a list too';
      if (v.scrollWidth > v.clientWidth + 1) return 'the reply is wider than the phone';
      return null;
    })()`)) as string | null;
    if (wrong) return wrong;
    await js(`${view}.querySelector('[data-alert=changed]')?.scrollIntoView({ block: 'start' })`);
    await shotBoth(win, 'phone-highlights');
    await js(`${view}.querySelector('[data-alert=next]')?.scrollIntoView({ block: 'center' })`);
    await shotBoth(win, 'phone-next-step');
    const next = (await js(`(() => {
      const el = ${view}.querySelector('[data-alert=next]');
      if (!el) return 'no Next step';
      ${nextStepWrong}
      const wrong = nextStepWrong(el, ${view}.querySelector('[data-alert=perf] p:not([data-alert-title])'));
      if (wrong) return wrong;
      // At every width, a name that fits on a line stays in one piece; only the path, longer than a line, breaks.
      const codes = [...el.querySelectorAll('code')];
      const names = codes.filter((code) => /^[\\w.]+$/.test(code.innerText));
      if (names.length !== 3) return 'Next step has ' + names.length + ' names in code, not 3';
      try {
        for (let width = 200; width <= el.parentElement.clientWidth; width += 3) {
          el.style.width = width + 'px';
          const broken = names.find((code) => code.getClientRects().length > 1);
          if (broken) return broken.innerText + ' breaks in the middle at ' + width + 'px';
          if (el.scrollWidth > width + 1) return 'Next step is wider than its ' + width + 'px';
        }
      } finally {
        el.style.width = '';
      }
      if (codes.at(-1).getClientRects().length < 2) return 'the long path is on one line';
      if (${view}.scrollWidth > ${view}.clientWidth + 1) return 'the reply is wider than the phone';
      return null;
    })()`)) as string | null;
    if (next) return next;
    // Twice in a row, as an impatient finger does: one reply.
    await js(`(() => { const option = ${view}.querySelector('[data-decision-option="2"]'); option.click(); option.click(); })()`);
    const replies = `[...${view}.querySelectorAll('[data-remote-item]')].filter((el) => el.innerText.trim().startsWith('In Redis')).length`;
    if (!(await waitInPage(win, `${replies} > 0`, 5_000))) return 'a tap on In Redis sent nothing';
    if (!(await waitInPage(win, `!${view}.querySelector('[data-decision-option]') && ${view}.querySelectorAll('[data-alert=decision] li').length === 2`, 5_000))) return 'the answered Decision is not a list again';
    // A second reply would come a moment later.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const sent = Number(await js(replies));
    if (sent !== 1) return `two taps sent ${sent} replies`;
    return 'ok: What I changed (1 file), Deleted, Perf and Decision with their icons, titles and bars, no marker; Next step wraps under its label with its names in code whole; two taps on In Redis sent it once, and the options are a list again';
  });
}
