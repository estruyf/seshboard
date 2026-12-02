import type { BrowserWindow } from 'electron';
import { preferencesFromDisk, type Preferences } from '@seshboard/protocol/bridge';
import { until, waitInPage } from './pageDriver.ts';

// The smoke steps of the first launch setup (apps/ui/src/components/setup/). They open it through the smoke build's
// handle (`window.__smoke.setup`, apps/ui/src/state/setupStore.ts), change only the throwaway profile's preferences
// and put each one back, and remove any profile they add.

const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);
const S = 'window.__smoke.setup';

/** What the steps need from main. */
export interface SetupSmoke {
  shot(name: string): Promise<void>;
  prefs(): Preferences;
  update(patch: Record<string, unknown>): void;
  /** A stand-in session in a temp folder (the engine's `smokeQueueHost`). */
  host(sessionId: string, cwd: string, state: 'running' | 'needs-you' | 'closed'): void;
  tempFolder(): { path: string; remove(): void };
  /** The session the window shows, as it reported it. */
  focused(): string | null;
}

const open = async (win: BrowserWindow, step: number, fresh = false) => {
  await js(win, `${S}.open(${step}, ${fresh})`);
  return waitInPage(win, `!!document.querySelector('[data-setup][data-setup-step="${step}"]')`, 3_000);
};
const close = (win: BrowserWindow) => js(win, `${S}?.close()`).catch(() => {});

/** A key as the keyboard sends it. */
function press(win: BrowserWindow, keyCode: string): void {
  win.focus();
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
}

/** Escape, then Leave setup in the dialog it opens. */
async function leave(win: BrowserWindow): Promise<string | null> {
  press(win, 'Escape');
  if (!(await waitInPage(win, `!!document.querySelector('[data-setup-leave]')`, 3_000))) return 'Escape did not ask to leave the setup';
  const text = (await js(win, `document.querySelector('[data-setup-leave]').textContent`)) as string;
  if (!text.includes('Leave setup?') || !text.includes('What you picked is kept.') || !text.includes('Keep going')) return `the leave dialog reads ${JSON.stringify(text)}`;
  await js(win, `document.querySelector('[data-setup-leave-confirm]').click()`);
  if (!(await waitInPage(win, `!document.querySelector('[data-setup]')`, 3_000))) return 'Leave setup did not close it';
  return null;
}

/**
 * setup: shell. Saved preferences without the mark never open the setup; a fresh install (the mark null) opens it on
 * Welcome, in the whole window; Set up goes to step 1 with its heading in focus; the list does not jump ahead;
 * Escape, then Leave setup, closes it and sets the mark.
 */
export async function runSetupShellStep(win: BrowserWindow, deps: SetupSmoke): Promise<string> {
  const was = deps.prefs().setupCompletedAt;
  if (preferencesFromDisk({ minimalMode: false }).setupCompletedAt !== 0) return 'preferences saved before the setup did not get setupCompletedAt 0';
  if (preferencesFromDisk(undefined).setupCompletedAt !== undefined) return 'a fresh install did not keep setupCompletedAt at its default (null)';
  if (was === null) return 'the smoke profile starts with the setup not finished (it should be 0)';
  if (await js(win, `!!document.querySelector('[data-setup]')`)) return 'the setup shows although it was finished';
  try {
    deps.update({ setupCompletedAt: null });
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup-welcome]')`, 3_000))) return 'with setupCompletedAt null the setup did not open on Welcome';
    if (await js(win, `!!document.querySelector('[data-title-bar], [data-session-list], [data-settings]')`)) return 'the title bar or the sidebar still show behind the setup';
    await deps.shot('setup-welcome.png');
    const welcome = (await js(win, `document.querySelector('[data-setup-welcome]').innerText`)) as string;
    if (!welcome.includes('Always know which one needs you.') || !welcome.includes("I'll set it up myself")) return `Welcome reads ${JSON.stringify(welcome.slice(0, 160))}`;
    await js(win, `document.querySelector('[data-setup-begin]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup-nav-step="1"][aria-current="step"]') && document.activeElement?.matches('[data-setup-heading]')`, 3_000))) return 'Set up in two minutes did not open step 1 with its heading in focus';
    // The list jumps only to a step reached, or the next one.
    await js(win, `document.querySelector('[data-setup-nav-step="3"]').click()`);
    if (!(await js(win, `!!document.querySelector('[data-setup-step="1"]')`))) return 'the list jumped to step 3 before step 2';
    await js(win, `document.querySelector('[data-setup-nav-step="2"]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup-step="2"]') && document.querySelector('[data-setup-nav-step="1"]')?.dataset.setupNavState === 'done'`, 3_000))) return 'the list did not go to step 2 with step 1 ticked';
    const left = await leave(win);
    if (left) return left;
    if (!(await until(() => (deps.prefs().setupCompletedAt ?? 0) > Date.now() - 60_000))) return `leaving did not set setupCompletedAt (${String(deps.prefs().setupCompletedAt)})`;
    return 'ok: saved preferences never open it, a fresh install opens Welcome in the whole window, steps jump only ahead by one, Escape then Leave setup closes it and sets the mark';
  } finally {
    await close(win);
    deps.update({ setupCompletedAt: was });
  }
}

const detection = (id: string, over: Record<string, unknown>) => ({ id, installed: true, version: '1.0.0', folder: `/tmp/seshboard-smoke-${id}`, folderExists: true, sessions: 2, signedIn: true, login: 'demo', ...over });
const providerProfiles = async (win: BrowserWindow, provider: string) => ((await js(win, `${S}.profiles().filter((p) => p.provider === '${provider}').length`)) as number);

/** Waits for an answer from the page. */
async function untilAsync(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * setup: agents. With stand-in detections, the rows say found, signed out and missing; with the demo's Copilot, its
 * switch adds exactly one profile and takes it away again; with Claude Code missing, Continue waits and says why.
 */
export async function runSetupAgentsStep(win: BrowserWindow, deps: Pick<SetupSmoke, 'shot'>): Promise<string> {
  const row = (id: string) => `document.querySelector('[data-setup-agent="${id}"]')`;
  const done: string[] = [];
  let claude: string | null = null;
  try {
    if (!(await open(win, 1))) return 'the setup did not open on step 1';
    if (!(await waitInPage(win, `!!${row('claude')}`, 3_000))) return 'no Claude Code row';
    await js(win, `${S}.detections(${JSON.stringify([detection('copilot', {}), detection('codex', { signedIn: false, login: null }), detection('antigravity', { installed: false, version: null, sessions: 0, signedIn: false, login: null })])})`);
    const states = `['copilot', 'codex', 'antigravity'].map((id) => document.querySelector('[data-setup-agent="' + id + '"]')?.dataset.setupAgentState).join(',')`;
    if (!(await waitInPage(win, `${states} === 'ready,signin,missing'`, 3_000))) return `the rows are ${String(await js(win, states))}, not ready, signin, missing`;
    const lines = (await js(win, `JSON.stringify(['copilot', 'codex', 'antigravity'].map((id) => document.querySelector('[data-setup-agent="' + id + '"] [data-setup-agent-line]').textContent))`)) as string;
    const [ready, signin, missing] = JSON.parse(lines) as string[];
    if (ready !== 'Version 1.0.0 · signed in · 2 sessions found' || signin !== 'Installed, not signed in' || !/^Not found on this (Mac|PC)\. Install it, then press Check again\.$/.test(missing!)) return `the rows read ${lines}`;
    await deps.shot('setup-agents.png');
    if (!(await js(win, `!!${row('codex')}.querySelector('[data-setup-sign-in="codex"]') && !!${row('antigravity')}.querySelector('[data-setup-check-again="antigravity"]') && ${row('antigravity')}.querySelector('[data-setup-agent-switch]').disabled`))) return 'signed out has no Sign in, or missing has no Check again or a switch that works';
    done.push('rows');

    // The demo's own Copilot: installed and signed in.
    await js(win, `${S}.detections(null)`);
    if (await waitInPage(win, `${row('copilot')}?.dataset.setupAgentState === 'ready' && !!${S}.detected()`, 15_000)) {
      if ((await providerProfiles(win, 'copilot')) > 0) done.push('copilot skipped, a Copilot profile is there already');
      else {
        const toggle = `${row('copilot')}.querySelector('[data-setup-agent-switch]')`;
        if ((await js(win, `${toggle}.getAttribute('aria-checked')`)) !== 'false') return 'Run setup again shows Copilot on without a profile';
        await js(win, `${toggle}.click()`);
        if (!(await untilAsync(async () => (await providerProfiles(win, 'copilot')) === 1, 10_000))) return `turning Copilot on made ${await providerProfiles(win, 'copilot')} profiles`;
        if (!(await waitInPage(win, `${toggle}.getAttribute('aria-checked') === 'true' && !${toggle}.disabled`, 5_000))) return 'the Copilot switch is not on after adding its profile';
        await js(win, `${toggle}.click()`);
        if (!(await untilAsync(async () => (await providerProfiles(win, 'copilot')) === 0, 10_000))) return 'turning Copilot off did not remove the profile it added';
        done.push('copilot on and off');
      }
    } else done.push('copilot skipped, not found here');

    // Claude Code missing: Continue waits.
    claude = (await js(win, `JSON.stringify(${S}.claudeState())`)) as string;
    await js(win, `${S}.claude({ ...(${S}.claudeState() ?? {}), status: 'missing' })`);
    if (!(await waitInPage(win, `document.querySelector('[data-setup-continue]')?.disabled && !!document.querySelector('[data-setup-blocked]') && ${row('claude')}?.dataset.setupAgentState === 'missing'`, 3_000))) return 'with Claude Code missing, Continue still works';
    done.push('Continue waits for Claude Code');
    return `ok: ${done.join(', ')}`;
  } finally {
    if (claude) await js(win, `${S}.claude(${claude})`).catch(() => {});
    await js(win, `${S}?.detections(null)`).catch(() => {});
    await close(win);
  }
}

/**
 * setup: sessions. The heading counts the projects listed (all of them, after "+ N more"); a project's box adds it
 * and unchecking removes it again; the switch for other apps' sessions writes the sidebar's scope.
 */
export async function runSetupSessionsStep(win: BrowserWindow, deps: SetupSmoke): Promise<string> {
  const scope = deps.prefs().sessionScope;
  const isAdded = (root: string) => `${S}.addedProjects().includes(${JSON.stringify(root)})`;
  let picked: string | null = null;
  try {
    if (!(await open(win, 2))) return 'the setup did not open on step 2';
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup-sessions]')`, 3_000))) return 'no projects step';
    if (await js(win, `!!document.querySelector('[data-setup-sessions-empty]')`)) return process.env.SESHBOARD_SMOKE_DEMO ? 'the demo has sessions, but the step says there are no projects' : 'ok: skipped, no sessions here';
    await deps.shot('setup-sessions.png');
    await js(win, `document.querySelector('[data-setup-more]')?.click()`);
    const facts = JSON.parse(
      (await js(win, `JSON.stringify({ heading: document.querySelector('[data-setup-heading]').textContent, rows: document.querySelectorAll('[data-setup-project]').length, count: document.querySelector('[data-setup-added-count]').textContent })`)) as string,
    ) as { heading: string; rows: number; count: string };
    const match = /^Seshboard found (\d+) projects?$/.exec(facts.heading);
    if (!match) return `the heading reads ${JSON.stringify(facts.heading)}`;
    if (Number(match[1]) !== facts.rows || !facts.count.endsWith(`of ${facts.rows} added`)) return `the heading says ${facts.heading}, the list has ${facts.rows} projects (${facts.count})`;
    // A project's box adds it to Seshboard, and unchecking it takes it off again.
    picked = (await js(win, `[...document.querySelectorAll('[data-setup-project-box]')].find((el) => el.getAttribute('aria-checked') === 'false')?.getAttribute('data-setup-project-box') ?? null`)) as string | null;
    if (picked) {
      const box = `document.querySelector('[data-setup-project-box="' + ${JSON.stringify(picked)} + '"]')`;
      await js(win, `${box}.click()`);
      if (!(await waitInPage(win, isAdded(picked), 3_000))) return `checking ${picked} did not add it`;
      if (!(await waitInPage(win, `${box}.getAttribute('aria-checked') === 'true'`, 3_000))) return 'the box did not show the project as added';
      await js(win, `${box}.click()`);
      if (!(await waitInPage(win, `!${isAdded(picked)}`, 3_000))) return `unchecking ${picked} did not remove it`;
      picked = null;
    }
    // The switch for other apps' sessions is the sidebar's scope.
    if (await js(win, `!!document.querySelector('[data-setup-scope]')`)) {
      const want = scope === 'all' ? 'switchboard' : 'all';
      await js(win, `document.querySelector('[data-setup-scope]').click()`);
      if (!(await until(() => deps.prefs().sessionScope === want))) return `the switch did not set sessionScope to ${want}`;
      await js(win, `document.querySelector('[data-setup-scope]').click()`);
      if (!(await until(() => deps.prefs().sessionScope === scope))) return 'the switch did not set sessionScope back';
    }
    return `ok: ${facts.heading}, a box adds and removes a project, the switch sets the sidebar's scope`;
  } finally {
    // A project the step added and could not remove above: one more try.
    if (picked && (await js(win, isAdded(picked)).catch(() => false))) await js(win, `document.querySelector('[data-setup-project-box="' + ${JSON.stringify(picked)} + '"]')?.click()`).catch(() => {});
    await close(win);
    deps.update({ sessionScope: scope });
  }
}

/** setup: look. Minimal mode, Black and white and Dark apply to the whole window at once, and the preview says so. */
export async function runSetupLookStep(win: BrowserWindow, deps: SetupSmoke): Promise<string> {
  const was = { minimalMode: deps.prefs().minimalMode, themeId: deps.prefs().themeId, colorScheme: deps.prefs().colorScheme };
  const caption = `document.querySelector('[data-setup-preview-caption]')?.textContent ?? ''`;
  try {
    deps.update({ minimalMode: false });
    if (!(await open(win, 3))) return 'the setup did not open on step 3';
    if (!(await waitInPage(win, `!document.documentElement.hasAttribute('data-minimal') && (${caption}).includes('Minimal mode off')`, 3_000))) return 'Minimal mode did not show as off';
    await js(win, `document.querySelector('[data-setup-minimal]').click()`);
    if (!(await waitInPage(win, `document.documentElement.getAttribute('data-minimal') === 'true' && (${caption}).includes('Minimal mode on')`, 3_000))) return 'Minimal mode did not turn on in the window';
    if (!deps.prefs().minimalMode) return 'Minimal mode was not saved';
    await js(win, `document.querySelector('[data-setup-look] [data-appearance-card="bw-light"]').click()`);
    if (!(await waitInPage(win, `document.documentElement.hasAttribute('data-monochrome') && (${caption}).includes('Black and white')`, 3_000))) return 'Black and white did not apply to the window';
    if (deps.prefs().themeId !== 'black-and-white') return `Black and white saved ${deps.prefs().themeId}`;
    await js(win, `document.querySelector('[data-setup-scheme="dark"]').click()`);
    if (!(await until(() => deps.prefs().colorScheme === 'dark'))) return 'Dark was not saved';
    if (!(await waitInPage(win, `(${caption}).endsWith('dark.')`, 3_000))) return `the preview says ${String(await js(win, caption))}`;
    await deps.shot('setup-look.png');
    return `ok: ${String(await js(win, caption))}`;
  } finally {
    await close(win);
    deps.update(was);
  }
}

/** setup: notify. The sound and Dock switches write their preferences; focus mode starts off and sets the limit. */
export async function runSetupNotifyStep(win: BrowserWindow, deps: SetupSmoke): Promise<string> {
  const before = deps.prefs();
  const was = { sounds: { enabled: before.sounds.enabled }, dockActivity: before.dockActivity, focusLimit: before.focusLimit };
  // The stepper remembers the limit it ends on (the page's localStorage), which a later step would find as its default.
  const rememberedKey = 'focus.lastLimit';
  const remembered = (await js(win, `localStorage.getItem('${rememberedKey}')`)) as string | null;
  try {
    deps.update({ focusLimit: null });
    if (!(await open(win, 4))) return 'the setup did not open on step 4';
    await js(win, `document.querySelector('[data-setup-sound]').click()`);
    if (!(await until(() => deps.prefs().sounds.enabled === !was.sounds.enabled))) return 'the sound switch did not write sounds.enabled';
    if (process.platform === 'darwin') {
      const dockOn = deps.prefs().dockActivity !== 'off';
      await js(win, `document.querySelector('[data-setup-dock]').click()`);
      if (!(await until(() => (deps.prefs().dockActivity !== 'off') === !dockOn))) return 'the Dock switch did not write dockActivity';
    } else if (await js(win, `!!document.querySelector('[data-setup-dock-row]')`)) return 'the Dock row shows outside macOS';
    const toggle = `document.querySelector('[data-setup-focus-switch]')`;
    if ((await js(win, `${toggle}.getAttribute('aria-checked')`)) !== 'false' || (await js(win, `!!document.querySelector('[data-setup-focus-limit]')`))) return 'focus mode does not start off';
    if (deps.prefs().focusLimit !== null) return 'focus mode off has a limit';
    await js(win, `${toggle}.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup-focus-stepper]')`, 3_000))) return 'turning focus mode on did not show the limit';
    if (!(await until(() => deps.prefs().focusLimit !== null))) return 'turning focus mode on did not set a limit';
    for (let i = 0; i < 10 && deps.prefs().focusLimit !== 4; i++) {
      const limit = deps.prefs().focusLimit!;
      await js(win, `document.querySelector('[data-setup-focus-stepper-${limit < 4 ? 'more' : 'less'}]').click()`);
      await until(() => deps.prefs().focusLimit !== limit);
    }
    await deps.shot('setup-notify.png');
    if (!(await until(() => deps.prefs().focusLimit === 4))) return `the stepper set the limit to ${String(deps.prefs().focusLimit)}, not 4`;
    return 'ok: the sound and Dock switches are saved, focus mode starts off and sets the limit to 4';
  } finally {
    await close(win);
    deps.update(was);
    await js(win, remembered === null ? `localStorage.removeItem('${rememberedKey}')` : `localStorage.setItem('${rememberedKey}', ${JSON.stringify(remembered)})`);
  }
}

/**
 * setup: ready. With a stand-in waiting for you, the first card names it and opens it; leaving through it sets the
 * mark to now.
 */
export async function runSetupReadyStep(win: BrowserWindow, deps: SetupSmoke): Promise<string> {
  const was = deps.prefs().setupCompletedAt;
  const folder = deps.tempFolder();
  const id = `smoke-setup-wait-${Date.now()}`;
  const card = `document.querySelector('[data-setup-card="needs-you"]')`;
  try {
    deps.host(id, folder.path, 'needs-you');
    deps.update({ setupCompletedAt: null });
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup]')`, 3_000))) return 'the setup did not open';
    if (!(await open(win, 5, true))) return 'the setup did not open on Ready';
    if (!(await waitInPage(win, `${card}?.dataset.setupCardSession === '${id}'`, 8_000))) return `the first card is ${String(await js(win, `${card}?.dataset.setupCardSession ?? document.querySelector('[data-setup-card]')?.dataset.setupCard`))}, not the waiting stand-in`;
    const facts = JSON.parse((await js(win, `JSON.stringify({ first: document.querySelector('[data-setup-card]').dataset.setupCard, text: ${card}.textContent, intro: document.querySelector('[data-setup-intro]').textContent, keys: document.querySelectorAll('[data-setup-keys] kbd').length })`)) as string) as { first: string; text: string; intro: string; keys: number };
    if (facts.first !== 'needs-you' || !facts.text.startsWith('Open the session that needs you')) return `the cards start with ${JSON.stringify(facts)}`;
    if (!facts.intro.includes('One of them is waiting for you.')) return `the intro reads ${JSON.stringify(facts.intro)}`;
    if (facts.keys !== 3) return `${facts.keys} keys under Three keys worth knowing`;
    if (await js(win, `!!document.querySelector('[data-setup-card] kbd')`)) return 'a card shows its keys on its face';
    await deps.shot('setup-ready.png');
    await js(win, `${card}.click()`);
    if (!(await waitInPage(win, `!document.querySelector('[data-setup]')`, 3_000))) return 'the card did not close the setup';
    if (!(await until(() => deps.focused() === id, 5_000))) return `the card opened ${String(deps.focused())}, not the waiting session`;
    const mark = deps.prefs().setupCompletedAt ?? 0;
    if (mark < Date.now() - 60_000) return `setupCompletedAt is ${String(mark)}, not a time just now`;
    return 'ok: the first card names the waiting session and opens it, and setupCompletedAt is now';
  } finally {
    await close(win);
    deps.host(id, folder.path, 'closed');
    folder.remove();
    deps.update({ setupCompletedAt: was });
  }
}

/** setup: again. Settings › General's Run setup again opens step 1; leaving keeps the mark it had. */
export async function runSetupAgainStep(win: BrowserWindow, deps: SetupSmoke): Promise<string> {
  const was = deps.prefs().setupCompletedAt;
  const mark = 1_700_000_000_000;
  try {
    deps.update({ setupCompletedAt: mark });
    if (!(await js(win, `!!document.querySelector('[data-settings]')`))) await js(win, `document.querySelector('[data-open-settings]')?.click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-settings-section="general"]')`, 3_000))) return 'Settings did not open';
    await js(win, `document.querySelector('[data-settings-section="general"]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup-again]')`, 3_000))) return 'Settings › General has no Run setup again';
    await js(win, `document.querySelector('[data-setup-again]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('[data-setup-nav-step="1"][aria-current="step"]')`, 3_000))) return 'Run setup again did not open step 1';
    const left = await leave(win);
    if (left) return left;
    if (deps.prefs().setupCompletedAt !== mark) return `leaving changed setupCompletedAt to ${String(deps.prefs().setupCompletedAt)}`;
    return 'ok: Run setup again opens step 1, and leaving keeps setupCompletedAt';
  } finally {
    await close(win);
    await js(win, `document.querySelector('[data-close-settings]')?.click()`).catch(() => {});
    deps.update({ setupCompletedAt: was });
  }
}
