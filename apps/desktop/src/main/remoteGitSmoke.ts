import type { BrowserWindow } from 'electron';
import { setFieldValue, waitInPage } from './pageDriver.ts';

const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);

/**
 * The git button of a session on another computer (part of the other computers step, on the demo's finished session,
 * `root` in the page): Pull and Push in a terminal there, a pull request with its progress, its checks, and a failing
 * one's log in the message box. The demo's git is made up, so nothing reaches GitHub.
 */
export async function remoteGit(win: BrowserWindow, root: string, shot: (name: string) => Promise<void>): Promise<string | null> {
  const button = `${root} [data-git-button]`;
  const menu = '[role="menu"][aria-label="Git"]';
  const dialog = '[data-pr-dialog]';
  const box = `${root} [data-remote-composer] textarea`;
  const click = (selector: string) => js(win, `document.querySelector(${JSON.stringify(selector)})?.click()`);
  const step = async (name: string) => {
    await click(`${root} [data-git-menu]`);
    if (!(await waitInPage(win, `document.querySelector('${menu} [data-git-step="${name}"]:not([disabled])')`, 5_000))) return `the git menu of a remote session does not offer ${name} (${await js(win, `document.querySelector('${menu}')?.innerText.replace(/\\s+/g, ' ') ?? 'no menu'`)})`;
    await click(`${menu} [data-git-step="${name}"]`);
    return null;
  };
  const tabs = `document.querySelectorAll('${root} [data-terminal-tab="action"]')`;

  if (!(await waitInPage(win, `document.querySelector('${button}')?.dataset.gitButton === 'pull'`, 5_000))) return `the git button of a remote session does not offer Pull (${await js(win, `document.querySelector('${button}')?.dataset.gitButton ?? 'no button'`)})`;
  await click(`${button} button`);
  if (!(await waitInPage(win, `${tabs}.length === 1 && document.querySelector('${button}')?.dataset.gitButton === 'commit'`, 8_000))) return 'Pull there opened no terminal tab, or the button still offers it';
  const pushed = await step('push');
  if (pushed) return pushed;
  if (!(await waitInPage(win, `${tabs}.length === 2`, 5_000))) return 'Push there opened no terminal tab';
  await click(`${root} [data-git-menu]`);
  if (!(await waitInPage(win, `document.querySelector('${menu} [data-git-step="push"][disabled]')`, 5_000))) return 'Push is still offered after the push there';
  if (await js(win, `Boolean(document.querySelector('${menu} [data-git-step="switch"], ${menu} [data-git-step^="worktree"]'))`)) return 'the git menu of a remote session offers branches or worktrees, which are about folders here';
  await click(`${root} [data-git-menu]`);

  const opened = await step('pr');
  if (opened) return opened;
  if (!(await waitInPage(win, `document.querySelector('${dialog} [data-pr-title]') && document.querySelector('${dialog} [data-computer-chip]')?.innerText.includes('Smoke Mac')`, 5_000))) return 'Create pull request for a remote session did not read the branch, or does not say where it runs';
  await setFieldValue(win, `${dialog} [data-pr-title]`, 'Smoke: limit webhook calls');
  await shot('computers-pull-request.png');
  await click(`${dialog} [data-pr-submit]`);
  if (!(await waitInPage(win, "!document.querySelector('[data-pr-dialog]') && document.querySelector('[data-pr-toast=\"214\"]')", 8_000))) return `the pull request there was not created (${await js(win, `document.querySelector('${dialog}')?.innerText.slice(-300) ?? 'no dialog'`)})`;

  await click(`${root} [data-git-menu]`);
  if (!(await waitInPage(win, `document.querySelector('${menu} [data-git-step="view-pr"]') && document.querySelector('${menu} [data-check="fail"]') && document.querySelector('${menu} [data-git-step="fix-checks"]')`, 5_000))) return 'the git menu shows no pull request or no checks from the other computer';
  await shot('computers-checks.png');
  await click(`${menu} [data-git-step="fix-checks"]`);
  if (!(await waitInPage(win, `(() => { const text = document.querySelector('${box}')?.value ?? ''; return text.includes('failed on PR #214') && text.includes('expected 429, got 200'); })()`, 5_000))) return `Fix failing checks put no log in the remote message box ("${await js(win, `document.querySelector('${box}')?.value.slice(0, 200)`)}")`;
  await setFieldValue(win, box, '');
  for (let left = 2; left > 0; left--) {
    await click(`${root} [data-terminal-tab="action"] [data-terminal-tab-close]`);
    if (!(await waitInPage(win, `${tabs}.length === ${left - 1}`, 5_000))) return 'a finished git tab of the other computer did not close';
  }
  return null;
}
