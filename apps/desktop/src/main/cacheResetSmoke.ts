import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { setFieldValue, settle, waitInPage } from './pageDriver.ts';

/** What the step needs from main. */
export interface CacheResetSmoke {
  shot(name: string): Promise<void>;
  /** Writes a key of the engine's app state, as a rescue leaves its notice there. */
  setAppState(key: string, value: unknown): void;
  /** Reloads the window (its ready report is expected). */
  reload(): void;
  /** The session the steps work in; nothing runs in it. */
  sessionId: string | null;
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
    const trust = await askedInSession(win, deps);
    if (trust) return trust;
    return 'ok: it names what is gone, what is off and the old file, and stays away after Dismiss; a message in a session asks the trust question again';
  } finally {
    deps.setAppState('cache.reset', null);
  }
}

/**
 * With the list of clones gone too, a message to a session whose project brings a hook asks the trust question; Cancel
 * sends nothing and keeps the message. Only in the demo home, as it writes the hook there. What went wrong, or null.
 */
async function askedInSession(win: BrowserWindow, deps: CacheResetSmoke): Promise<string | null> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return null;
  const view = `[data-current-session="${deps.sessionId}"][data-project-root]`;
  await js(win, `document.querySelector('[data-session-list] [data-session-id="${deps.sessionId}"]').click()`);
  if (!(await waitInPage(win, `document.querySelector('${view} [data-composer]')`, 5_000))) return 'the session did not open again';
  const root = String(await js(win, `document.querySelector('${view}').dataset.projectRoot`));
  const settings = join(root, '.claude', 'settings.local.json');
  if (existsSync(settings)) return `${settings} is there already`;
  const [box, dialog] = [`document.querySelector('${view} [data-composer]')`, "document.querySelector('[data-clone-trust]')"];
  mkdirSync(join(root, '.claude'), { recursive: true });
  writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo smoke' }] }] } }));
  deps.setAppState('clone.askTrust', []);
  try {
    await setFieldValue(win, `${view} [data-composer]`, 'Smoke: never sent');
    await js(win, `document.querySelector('${view} [data-composer-submit]').click()`);
    if (!(await waitInPage(win, `${dialog}?.innerText.includes('echo smoke')`, 5_000))) return 'a message in a session did not ask about the hook its project brings';
    await js(win, "document.querySelector('[data-clone-trust-cancel]').click()");
    if (!(await waitInPage(win, `!${dialog} && ${box}.value === 'Smoke: never sent'`, 3_000))) return 'Cancel lost the message';
    return null;
  } finally {
    await setFieldValue(win, `${view} [data-composer]`, '');
    deps.setAppState('clone.askTrust', null);
    rmSync(settings);
  }
}
