import type { BrowserWindow } from 'electron';
import { settle, waitInPage } from './pageDriver.ts';

/** What the step needs from main. */
export interface CacheResetSmoke {
  shot(name: string): Promise<void>;
  /** Writes a key of the engine's app state, as a rescue leaves its notice there. */
  setAppState(key: string, value: unknown): void;
  /** Reloads the window (its ready report is expected). */
  reload(): void;
}

const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);
const NOTICE = "document.querySelector('[data-cache-reset]')";

/** cache reset: the notice a damaged cache leaves says what didn't come back and where the old file is, and stays away once dismissed. */
export async function runCacheResetStep(win: BrowserWindow, deps: CacheResetSmoke): Promise<string> {
  const loaded = () => waitInPage(win, "document.querySelector('[data-session-list] [data-session-id]')", 15_000);
  const file = '/smoke/cache.sqlite.broken-1';
  deps.setAppState('cache.reset', { file, kept: true, lost: ['profiles', 'triggers'], off: ['triggers', 'schedules'] });
  try {
    deps.reload();
    if (!(await waitInPage(win, NOTICE, 15_000))) return 'the notice did not show';
    if (!(await loaded())) return 'the sessions did not load';
    const text = String(await js(win, `${NOTICE}.innerText`));
    if (!text.includes('profiles, triggers') || !text.includes('triggers (Settings › Triggers), schedules') || !text.includes(file)) return `the notice says ${JSON.stringify(text)}`;
    await settle(win);
    await deps.shot('cache-reset.png');
    await js(win, `${NOTICE}.querySelector('[aria-label="Dismiss"]').click()`);
    if (!(await waitInPage(win, `!${NOTICE}`, 3_000))) return 'Dismiss did not close the notice';
    deps.reload();
    await waitInPage(win, `!${NOTICE} && document.readyState !== 'complete'`, 1_000);
    if (!(await loaded())) return 'the sessions did not load again';
    await settle(win);
    if (await js(win, `Boolean(${NOTICE})`)) return 'the notice came back after Dismiss';
    return 'ok: it names what is gone, what is off and the old file, and stays away after Dismiss';
  } finally {
    deps.setAppState('cache.reset', null);
  }
}
