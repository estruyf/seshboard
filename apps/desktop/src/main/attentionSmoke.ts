import { ATTENTION_PRESETS, preferencesFromDisk, withAttentionChannel, withAttentionMode, type AttentionPrefs, type AttentionState, type Preferences, type PreferencesPatch, type SessionAttention } from '@seshboard/protocol/bridge';
import type { BrowserWindow } from 'electron';
import type { RecordedAlert } from './notifier.ts';
import { settle, waitInPage } from './pageDriver.ts';
import type { AttentionEvent } from './attention.ts';
import { MOD_KEY_PROPERTY } from './smokeKeys.ts';

// The smoke steps for attention modes (Settings › Attention): the preferences, what reaches you outside the list, the
// list's colours and timers, the title bar's chip, Settings, Activity › Waiting and the first launch setup. They only
// change the throwaway profile's preferences and put them back; the made-up waits never reach a real session.

export interface AttentionSmokeDeps {
  preferences(): Preferences;
  setPreferences(patch: PreferencesPatch): void;
  /** What the notifier recorded instead of showing (smoke runs record every event). */
  recorded: RecordedAlert[];
  notifier: {
    smokeHandle(events: AttentionEvent[]): void;
    smokeSetWaits(waits: Map<string, SessionAttention>): void;
    smokeBadge(): number;
  };
  shot(name: string): Promise<void>;
  /** One picture as the window is now (`name` without `.png`). */
  shotNow(name: string): Promise<void>;
  setScheme(scheme: 'light' | 'dark'): Promise<boolean>;
  /** Made-up waits and check-ins in the engine (`smokeAttentionWaits`), or null to take exactly those away. */
  seedWaits(seed: { waits: Array<{ sessionId: string; state: AttentionState; startedAt: number; endedAt: number }>; checkIns: number[] } | null): void;
}

/** `attention: chip`: the title bar's chip names the mode, and its menu switches it (Pull, then back). */
export async function runAttentionChipStep(win: BrowserWindow, deps: AttentionSmokeDeps): Promise<string> {
  const before = deps.preferences().attention;
  const chip = "document.querySelector('[data-title-bar] [data-title-attention]')";
  try {
    deps.setPreferences({ attention: withAttentionMode(before, 'all') });
    if (!(await waitInPage(win, `${chip}?.dataset.titleAttention === 'all' && ${chip}.textContent.includes('All')`, 3_000))) return `the chip does not say All: "${await js(win, `${chip}?.textContent ?? 'no chip'`)}"`;
    await js(win, `${chip}.click()`);
    if (!(await waitInPage(win, "document.querySelectorAll('[data-title-attention-mode]').length === 4 && !!document.querySelector('[data-title-attention-settings]')", 3_000))) return 'the chip did not open its menu with four modes and Attention settings…';
    await deps.shotNow('attention-chip-menu');
    await js(win, "document.querySelector('[data-title-attention-mode=\"pull\"]').click()");
    if (!(await waitInPage(win, `${chip}?.dataset.titleAttention === 'pull' && ${chip}.textContent.includes('Pull')`, 3_000))) return 'picking Pull in the menu did not switch the chip';
    const saved = deps.preferences().attention;
    if (saved.mode !== 'pull' || JSON.stringify(saved.byState) !== JSON.stringify(ATTENTION_PRESETS.pull)) return `picking Pull saved ${JSON.stringify(saved)}`;
    // Custom: a ticked Custom item comes first and takes the focus, so no mode looks picked; each mode has its icon.
    deps.setPreferences({ attention: withAttentionChannel(saved, 'question', 'sound', true) });
    if (!(await waitInPage(win, `${chip}?.dataset.titleAttention === 'custom'`, 3_000))) return 'a changed box did not make the chip Custom';
    await js(win, `${chip}.click()`);
    const customMenu = "(() => { const items = [...document.querySelectorAll('[data-title-attention-mode]')]; const custom = document.querySelector('[data-title-attention-mode=\"custom\"]'); return items.length === 5 && items[0] === custom && custom.getAttribute('aria-checked') === 'true' && document.activeElement === custom && items.slice(1).every((i) => i.getAttribute('aria-checked') !== 'true' && i.querySelector('svg')); })()";
    if (!(await waitInPage(win, customMenu, 3_000))) return 'in Custom, the menu did not open on a ticked Custom item, or a mode had no icon or looked picked';
    await js(win, "document.querySelector('[data-title-attention-mode=\"custom\"]').click()");
    if (!(await waitInPage(win, "!!document.querySelector('[data-attention-settings=\"custom\"] [data-attention-custom]') && !document.querySelector('[data-attention-mode-card][aria-checked=\"true\"]')", 3_000))) return 'Custom in the menu did not open Settings › Attention saying it is custom, with no mode card picked';
    await js(win, "document.querySelector('[data-close-settings]')?.click()");
    return 'ok: the chip says All, its menu lists the four modes with icons and Attention settings…, Pull switches it, Custom opens on its own item and Settings says so';
  } finally {
    deps.setPreferences({ attention: before });
  }
}

/**
 * `attention: settings`: Attention settings… from the chip opens Settings › Attention on Pull; clearing a colour box
 * makes it Custom, and Pull turns the nudge off.
 */
export async function runAttentionSettingsStep(win: BrowserWindow, deps: AttentionSmokeDeps): Promise<string> {
  const before = deps.preferences().attention;
  const page = "document.querySelector('[data-attention-settings]')";
  try {
    deps.setPreferences({ attention: withAttentionMode(before, 'pull') });
    await js(win, "document.querySelector('[data-title-bar] [data-title-attention]').click()");
    if (!(await waitInPage(win, "!!document.querySelector('[data-title-attention-settings]')", 3_000))) return 'the chip has no Attention settings…';
    await js(win, "document.querySelector('[data-title-attention-settings]').click()");
    if (!(await waitInPage(win, `${page}?.dataset.attentionSettings === 'pull'`, 5_000))) return `Settings › Attention did not open on Pull (${await js(win, `${page}?.dataset.attentionSettings ?? 'no page'`)})`;
    const nav = await js<string>(win, "document.querySelector('[aria-current=\"page\"][data-settings-section], [data-settings-nav] [aria-current]')?.textContent ?? ''");
    const help = await js<string>(win, "document.querySelector('[data-attention-help]')?.textContent ?? ''");
    if (!help.startsWith('Pull keeps everything in the list')) return `the help line under Pull reads "${help}"`;
    await deps.shot('attention-settings');
    const colours = await js<string[]>(win, "[...document.querySelectorAll('[data-attention-box$=\":colour\"]')].map((b) => b.getAttribute('aria-checked'))");
    if (colours.length !== 4 || colours.some((c) => c !== 'true')) return `Pull's colour boxes are not all on: ${colours.join(', ')}`;
    const label = await js<string>(win, "document.querySelector('[data-attention-box=\"question:colour\"]')?.getAttribute('aria-label') ?? ''");
    if (label !== 'Question: colour in the list') return `the question's colour box is named "${label}"`;
    await js(win, "document.querySelector('[data-attention-box=\"question:colour\"]').click()");
    if (!(await waitInPage(win, `${page}?.dataset.attentionSettings === 'custom'`, 3_000))) return 'clearing a colour box did not make Pull Custom';
    if (deps.preferences().attention.mode !== 'custom' || deps.preferences().attention.byState.question.colour) return `the box saved ${JSON.stringify(deps.preferences().attention)}`;
    await js(win, "document.querySelector('[data-attention-mode-card=\"pull\"]').click()");
    if (!(await waitInPage(win, `${page}?.dataset.attentionSettings === 'pull' && document.querySelector('[data-attention-nudge]')?.disabled === true`, 3_000))) return 'Pull did not turn the nudge off';
    const nudgeLine = await js<string>(win, "document.querySelector('[data-attention-nudge-row]')?.textContent ?? ''");
    if (!nudgeLine.includes('Off in Pull')) return `the nudge row does not say it is off in Pull: "${nudgeLine}"`;
    return `ok: Settings › Attention on Pull${nav ? ` (${nav.trim()})` : ''}, a cleared colour box makes it Custom, the nudge off in Pull`;
  } finally {
    deps.setPreferences({ attention: before });
    await js(win, "document.querySelector('[data-close-settings]')?.click()");
  }
}

/** `attention: wizard`: the first launch setup's step 4 starts on the mode set (Push by default), and picking Pull sets it. */
export async function runAttentionWizardStep(win: BrowserWindow, deps: AttentionSmokeDeps): Promise<string> {
  const before = deps.preferences().attention;
  const radio = (mode: string) => `document.querySelector('[data-setup-attention="${mode}"]')`;
  try {
    deps.setPreferences({ attention: withAttentionMode(before, 'push') });
    await js(win, 'window.__smoke.setup.open(4)');
    if (!(await waitInPage(win, `!!${radio('pull')}`, 3_000))) return 'the setup did not open on its attention step';
    const title = await js<string>(win, "document.querySelector('[data-setup-notify] h1, [data-setup-notify] h2')?.textContent ?? ''");
    if (!title.includes('When a session waits, how should we tell you?')) return `step 4 is titled "${title}"`;
    if ((await js(win, `${radio('push')}.getAttribute('aria-checked')`)) !== 'true') return 'Push is not picked by default';
    await js(win, `${radio('pull')}.click()`);
    if (!(await waitInPage(win, `${radio('pull')}.getAttribute('aria-checked') === 'true'`, 3_000))) return 'Pull did not get picked';
    const saved = deps.preferences().attention;
    if (saved.mode !== 'pull' || JSON.stringify(saved.byState) !== JSON.stringify(ATTENTION_PRESETS.pull)) return `picking Pull saved ${JSON.stringify(saved)}`;
    await deps.shot('attention-wizard');
    return 'ok: step 4 asks how to tell you, starts on Push, and Pull sets the mode';
  } finally {
    await js(win, 'window.__smoke.setup.close()');
    deps.setPreferences({ attention: before });
  }
}

/**
 * `attention: waiting`: waits and check-ins seeded through the engine, two days ago, show in Activity › Waiting over the
 * last seven days: the longest wait in its card and first in Longest waits, a bar in each state's colour, the check-ins.
 */
export async function runAttentionWaitingStep(win: BrowserWindow, deps: AttentionSmokeDeps): Promise<string> {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
  const at = (h: number, m = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
  // An indexed session: Activity names it by its transcript's title (a pipeline's run row, say, it calls Untitled session).
  const id = await js<string | null>(win, "document.querySelector('[data-session-list] [data-session-id][data-indexed=\"true\"]:not([data-remote-row])')?.dataset.sessionId ?? null");
  if (!id) return 'no session in the list to give the waits a title';
  const title = await js<string>(win, `document.querySelector('[data-session-list] [data-session-id="${id}"] [data-row-title], [data-session-list] [data-session-id="${id}"] .truncate')?.textContent ?? ''`);
  const waits = [
    { sessionId: 'smoke-attention-a', state: 'question' as const, startedAt: at(9, 10), endedAt: at(9, 41) },
    // The longest by far, across two hours: it is split between 12 and 13.
    { sessionId: id, state: 'permission' as const, startedAt: at(12, 0), endedAt: at(14, 5) },
    { sessionId: 'smoke-attention-b', state: 'review' as const, startedAt: at(15, 0), endedAt: at(15, 7) },
    { sessionId: 'smoke-attention-c', state: 'error' as const, startedAt: at(16, 0), endedAt: at(16, 12) },
  ];
  const checkIns = [at(9, 41), at(14, 5), at(16, 12)];
  const view = '[data-activity]';
  deps.seedWaits({ waits, checkIns });
  try {
    await js(win, "document.querySelector('[data-activity-nav]').click()");
    if (!(await waitInPage(win, `!!document.querySelector('${view}')`, 3_000))) return 'Activity did not open';
    await js(win, `document.querySelector('${view} [data-activity-page="waiting"]').click()`);
    await js(win, `document.querySelector('${view} [data-activity-span="range"]').click()`);
    if (!(await waitInPage(win, `!!document.querySelector('${view} [data-waiting]')`, 5_000))) return `Waiting shows nothing: ${await js(win, `document.querySelector('${view} [data-waiting-empty]')?.textContent ?? 'no page'`)}`;
    const read = (hook: string) => js<string>(win, `document.querySelector('${view} [data-waiting-stat="${hook}"]')?.textContent ?? ''`);
    // The page can show before the seeded waits reach it: wait for the longest of them.
    await waitInPage(win, `(document.querySelector('${view} [data-waiting-stat="longest"]')?.textContent ?? '').includes('2h 05m')`, 5_000);
    const longest = await read('longest');
    if (!longest.includes('2h 05m') || (title && !longest.includes(title))) return `the Longest wait card reads "${longest}", not 2h 05m on "${title}"`;
    const total = await read('total');
    if (!/waited for you/.test(total) || !/across \d+ waits/.test(total)) return `the total card reads "${total}"`;
    const checks = await read('check-ins');
    if (!/\d+×/.test(checks)) return `the check-ins card reads "${checks}"`;
    const firstLongest = await js<number>(win, `Number(document.querySelector('${view} [data-waiting-longest-ms]')?.dataset.waitingLongestMs ?? 0)`);
    if (firstLongest !== 125 * 60_000) return `Longest waits does not start with the 2h 05m wait (${firstLongest})`;
    const segments = await js<string[]>(win, `[...new Set([...document.querySelectorAll('${view} [data-waiting-segment]')].map((s) => s.dataset.waitingSegment))]`);
    if (!STATES.every((s) => segments.includes(s))) return `the bars have no part for ${STATES.filter((s) => !segments.includes(s)).join(', ')}`;
    const twelve = await js<number>(win, `Number(document.querySelector('${view} [data-waiting-hour="12"]')?.dataset.waitingHourMs ?? 0)`);
    const thirteen = await js<number>(win, `Number(document.querySelector('${view} [data-waiting-hour="13"]')?.dataset.waitingHourMs ?? 0)`);
    if (twelve < 60 * 60_000 || thirteen < 60 * 60_000) return `the wait across 12 and 13 is not split between them (${twelve}, ${thirteen})`;
    if (!(await js<boolean>(win, `!!document.querySelector('${view} [data-waiting-bars][role="img"]')?.getAttribute('aria-label')`))) return 'the chart has no summary for a screen reader';
    await deps.shotNow('attention-waiting');
    return `ok: the longest wait (2h 05m) in its card and first in the list, ${segments.length} states in the bars, the wait split over 12 and 13, "${checks.trim()}"`;
  } finally {
    deps.seedWaits(null);
    await js(win, `document.querySelector('${view} [data-activity-page="sessions"]')?.click()`);
  }
}

const STATES: readonly AttentionState[] = ['question', 'permission', 'review', 'error'];
const js = <T = unknown>(win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code) as Promise<T>;

/** The waiting rows in the sidebar's list, in order: their state, wait (ms), word line, and whether each has its square and tint. */
const WAITING_ROWS = `[...document.querySelectorAll('[data-session-list] [data-list-row]')].sort((a, b) => Number(a.dataset.listRow) - Number(b.dataset.listRow)).flatMap((r) => { const b = r.querySelector('[data-attention]'); return b ? [{ id: b.dataset.sessionId, state: b.dataset.attention, wait: Number(b.querySelector('[data-row-wait]')?.dataset.rowWait ?? -1), line: b.querySelector('[data-row-attention]')?.textContent ?? '', square: !!b.querySelector('[data-state-square]'), tint: /bg-state-[a-z]+-tint/.test(b.className), minimal: b.hasAttribute('data-row-minimal'), label: b.getAttribute('aria-label') ?? '' }] : []; })`;
interface WaitingRowInfo {
  id: string;
  state: string;
  wait: number;
  line: string;
  square: boolean;
  tint: boolean;
  minimal: boolean;
  label: string;
}
const WORD: Record<AttentionState, string> = { question: 'Question', permission: 'Needs OK', review: 'To review', error: 'Error' };

/**
 * `attention: list`: four listed sessions made to wait in this window (a question, an OK, an error, a review) show
 * their state's word, square and timer, longest wait first under Waiting for you with the total; with the colour
 * off (Push) they keep the timer without the tint; Minimal mode keeps the timer and drops the tint. Pictures in light
 * and in Black and white.
 */
export async function runAttentionListStep(win: BrowserWindow, deps: AttentionSmokeDeps): Promise<string> {
  const before = deps.preferences();
  const stopPicking = () => js(win, "document.querySelector('[data-pick-box]') && document.querySelector('[data-session-list] [data-session-id]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  const restore = async () => {
    await stopPicking();
    // A double-click on the edge puts the sidebar back at its default width.
    await js(win, "document.querySelector('[data-sidebar-resize]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))");
    await js(win, 'window.__smoke?.attention?.clear()');
    deps.setPreferences({ minimalMode: before.minimalMode, themeId: before.themeId, attention: before.attention });
    await deps.setScheme(before.colorScheme === 'dark' ? 'dark' : 'light');
  };
  try {
    deps.setPreferences({ minimalMode: false, attention: { ...withAttentionMode(before.attention, 'all'), showWaiting: true } });
    if (!(await waitInPage(win, "!!document.querySelector('[data-sidebar-open]') && document.querySelectorAll('[data-session-list] [data-session-id]').length >= 4", 5_000))) return 'the sidebar does not list four sessions';
    // Four listed sessions that are idle here and not on screen (the one on screen would be read at once), and none a
    // companion started (it owns their attention: never to review here) or a pipeline's run row.
    const ids = await js<string[]>(win, "[...document.querySelectorAll('[data-session-list] [data-session-id]')].filter((b) => b.dataset.indexed === 'true' && !b.dataset.remoteRow && !b.dataset.companionStarted && !b.closest('[data-session-group=\"working\"]') && b.getAttribute('aria-current') !== 'true').map((b) => b.dataset.sessionId).slice(0, 4)");
    if (ids.length < 4) return `only ${ids.length} sessions to make wait`;
    const [question, permission, error, review] = ids as [string, string, string, string];
    await js(win, `window.__smoke.attention.seed(${JSON.stringify({ question, permission, error, review })})`);
    if (!(await waitInPage(win, `(${WAITING_ROWS}).length >= 4`, 5_000))) {
      const shown = await js<WaitingRowInfo[]>(win, WAITING_ROWS);
      const want = Object.entries({ question, permission, error, review }).filter(([, id]) => !shown.some((r) => r.id === id));
      const missing = await js<string[]>(win, `${JSON.stringify(want)}.map(([state, id]) => state + ': ' + (document.querySelector('[data-session-list] [data-session-id="' + id + '"]')?.getAttribute('aria-label') ?? 'no row'))`);
      return `the list shows ${shown.length} waiting rows, not four (missing ${missing.join('; ')})`;
    }
    const rows = await js<WaitingRowInfo[]>(win, WAITING_ROWS);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const want: Record<string, AttentionState> = { [question]: 'question', [permission]: 'permission', [error]: 'error', [review]: 'review' };
    for (const [id, state] of Object.entries(want)) {
      const row = byId.get(id);
      if (!row) return `the ${state} row is not marked`;
      if (row.state !== state) return `the ${state} row says ${row.state}`;
      if (!row.line.startsWith(WORD[state])) return `the ${state} row's line reads "${row.line}"`;
      if (!row.square || !row.tint) return `the ${state} row has no ${row.square ? 'tint' : 'icon square'}`;
      if (row.wait < 0) return `the ${state} row has no timer`;
      if (!row.label.includes(`, ${WORD[state].charAt(0).toLowerCase()}${WORD[state].slice(1)}, waiting `)) return `the ${state} row's label does not say why and how long: "${row.label}"`;
    }
    if (!byId.get(question)!.line.includes('Push to #2502')) return `the question's line has no question: "${byId.get(question)!.line}"`;
    if (!byId.get(error)!.line.includes('Tests failed, 3 of 48') || byId.get(error)!.line.includes('worklog.test')) return `the error's line is not its first line: "${byId.get(error)!.line}"`;
    const waits = rows.map((r) => r.wait);
    if (waits.some((w, i) => i > 0 && w > waits[i - 1]!)) return `the waiting rows are not longest first: ${waits.join(', ')}`;
    const total = await js<number>(win, "Number(document.querySelector('[data-session-group=\"needs-you\"] [data-waiting-total]')?.dataset.waitingTotal ?? -1)");
    const sum = waits.reduce((a, b) => a + b, 0);
    if (total < 0) return 'the Waiting for you header has no total';
    if (Math.abs(total - sum) > 120_000) return `the header's total (${total}) is not the rows' waits added up (${sum})`;
    const header = await js<string>(win, "document.querySelector('[data-session-group=\"needs-you\"]')?.textContent ?? ''");
    if (!header.includes('Waiting for you') || !header.includes('in total')) return `the header reads "${header}"`;
    // The header stays on one line with nothing overlapping, also at the narrowest width and while picking, when Select all takes the total's place.
    const headerFit = () =>
      js<string>(win, `(() => {
        const h = document.querySelector('[data-session-group="needs-you"]');
        const button = h.querySelector('[data-select-group]');
        const parts = [...h.querySelector('[role="heading"]').children].filter((c) => !c.classList.contains('sr-only')).concat(button ?? []).map((c) => c.getBoundingClientRect());
        if (button && h.querySelector('[data-waiting-total]')) return 'shows the total beside Select all';
        if (parts.some((r) => r.height > 24)) return 'wraps';
        if (parts.some((r, i) => i > 0 && r.left < parts[i - 1].right)) return 'has parts that overlap';
        return parts.at(-1).right > h.getBoundingClientRect().right + 1 ? 'is wider than the list' : '';
      })()`);
    const pick = (id: string) => js(win, `document.querySelector('[data-session-list] [data-session-id="${id}"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, ${MOD_KEY_PROPERTY}: true }))`);
    const selectAll = "document.querySelector('[data-select-group=\"needs-you\"]')";
    await pick(question);
    await pick(permission);
    if (!(await waitInPage(win, `!!${selectAll}`, 3_000))) return 'picking waiting rows showed no Select all on their header';
    await deps.shotNow('attention-list-picking');
    const picking = await headerFit();
    if (picking) return `the header ${picking} while picking`;
    // ← on the edge narrows the sidebar a step at a time and stops at 240px (one more would close it).
    for (let i = 0; i < 5; i++) await js(win, "document.querySelector('[data-sidebar-resize]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))");
    if (!(await waitInPage(win, "document.querySelector('[data-sidebar]').offsetWidth === 240", 3_000))) return 'the sidebar did not narrow to 240px';
    await js(win, `${selectAll}.click()`);
    if (!(await waitInPage(win, `${selectAll}?.textContent === 'Deselect all'`, 3_000))) return 'Select all did not turn into Deselect all';
    await deps.shotNow('attention-list-picking-narrow');
    const narrowPicking = await headerFit();
    if (narrowPicking) return `the header ${narrowPicking} at 240px while picking`;
    await stopPicking();
    if (!(await waitInPage(win, "!document.querySelector('[data-pick-box]')", 3_000))) return 'Escape did not stop picking';
    await deps.shotNow('attention-list-narrow');
    const narrow = await headerFit();
    if (narrow) return `the header ${narrow} at 240px`;
    await js(win, "document.querySelector('[data-sidebar-resize]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))");
    await deps.setScheme('light');
    await deps.shotNow('attention-list-light');
    deps.setPreferences({ themeId: 'black-and-white' });
    await settle(win);
    await deps.shotNow('attention-list-black-and-white');
    deps.setPreferences({ themeId: before.themeId });
    // Push has no colours: the rows look as before, with the timer.
    deps.setPreferences({ attention: { ...withAttentionMode(before.attention, 'push'), showWaiting: true } });
    if (!(await waitInPage(win, `(${WAITING_ROWS}).every((r) => !r.tint && !r.square && !r.line)`, 3_000))) return 'a waiting row keeps its colours in Push';
    if ((await js<WaitingRowInfo[]>(win, WAITING_ROWS)).filter((r) => r.wait >= 0).length < 4) return 'a waiting row lost its timer in Push';
    await deps.shotNow('attention-list-push');
    deps.setPreferences({ attention: { ...withAttentionMode(before.attention, 'all'), showWaiting: true } });
    // Minimal mode: one line, no tint, the timer stays and the word is in the label.
    deps.setPreferences({ minimalMode: true });
    if (!(await waitInPage(win, `(${WAITING_ROWS}).filter((r) => r.minimal).length >= 4`, 3_000))) return 'Minimal mode did not show the waiting rows on one line';
    const minimal = (await js<WaitingRowInfo[]>(win, WAITING_ROWS)).filter((r) => r.minimal);
    if (minimal.some((r) => r.tint)) return 'a waiting row keeps its tint in Minimal mode';
    if (minimal.some((r) => r.wait < 0)) return 'a waiting row lost its timer in Minimal mode';
    await deps.shotNow('attention-list-minimal');
    return `ok: four waiting rows (${rows.map((r) => `${r.state} ${Math.round(r.wait / 60_000)}m`).join(', ')}), longest first, the header's total, Push and Minimal keep the timers without the tint`;
  } finally {
    await restore();
  }
}

/**
 * `attention: prefs`: preferences saved before attention modes load as today's behaviour (notifications and every
 * sound on: Push; sounds off: Custom), and picking All writes All's table.
 */
export async function runAttentionPrefsStep(deps: AttentionSmokeDeps, pickMode: (mode: 'all') => Promise<boolean>): Promise<string> {
  const before = deps.preferences().attention;
  try {
    const sounds = { enabled: true, byEvent: { needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' }, volume: 0.5, revision: 2 };
    const pushed = preferencesFromDisk({ notifications: { enabled: true, reminders: true, badgeReminders: false }, sounds }).attention;
    if (pushed?.mode !== 'push') return `old preferences with notifications and sounds on loaded as ${pushed?.mode}, not Push`;
    const quiet = preferencesFromDisk({ notifications: { enabled: true, reminders: true, badgeReminders: false }, sounds: { ...sounds, enabled: false } }).attention;
    if (quiet?.mode !== 'custom') return `old preferences with sounds off loaded as ${quiet?.mode}, not Custom`;
    if (STATES.some((state) => quiet.byState[state].sound || !quiet.byState[state].banner || !quiet.byState[state].badge)) return `sounds off did not keep the banners and the count: ${JSON.stringify(quiet.byState)}`;
    deps.setPreferences({ attention: withAttentionMode(before, 'push') });
    if (!(await pickMode('all'))) return 'picking All did not set the mode';
    const now = deps.preferences().attention;
    if (now.mode !== 'all' || JSON.stringify(now.byState) !== JSON.stringify(ATTENTION_PRESETS.all)) return `picking All wrote ${JSON.stringify(now)}`;
    return 'ok: old preferences load as Push (all on) and Custom (sounds off), All writes its table';
  } finally {
    deps.setPreferences({ attention: before });
  }
}

/**
 * `attention: push`: a session event in each state. Push shows four banners and counts four; Pull shows none and the
 * Dock says nothing; Quiet shows none and counts four.
 */
export async function runAttentionPushStep(deps: AttentionSmokeDeps): Promise<string> {
  const before = { attention: deps.preferences().attention, notifications: deps.preferences().notifications, sounds: deps.preferences().sounds, notificationsPausedUntil: deps.preferences().notificationsPausedUntil, badgeReminders: deps.preferences().notifications.badgeReminders };
  const at = Date.now() - 20 * 60_000;
  const id = (state: AttentionState) => `smoke-attention-${state}`;
  const waits = new Map<string, SessionAttention>(STATES.map((state) => [id(state), { state, since: at }]));
  const events: AttentionEvent[] = [
    { kind: 'needs-you', attention: 'question', sessionId: id('question'), title: 'Claude has a question', body: 'Smoke: attention' },
    { kind: 'needs-you', attention: 'permission', sessionId: id('permission'), title: 'Claude wants to use Bash', body: 'Smoke: attention' },
    { kind: 'finished', sessionId: id('review'), title: 'Claude finished', body: 'Smoke: attention' },
    { kind: 'failed', sessionId: id('error'), title: 'Claude Code stopped with an error', body: 'Smoke: attention' },
  ];
  /** The banners an event of each state gave, under a mode, and the badge with the four waits. */
  const run = (attention: AttentionPrefs) => {
    deps.setPreferences({ attention });
    // The badge counts the real waiting sessions too: the made-up ones are what changes it.
    deps.notifier.smokeSetWaits(new Map());
    const real = deps.notifier.smokeBadge();
    deps.notifier.smokeSetWaits(waits);
    const badge = deps.notifier.smokeBadge() - real;
    const from = deps.recorded.length;
    deps.notifier.smokeHandle(events);
    const banners = deps.recorded.slice(from).filter((n) => n.sessionId.startsWith('smoke-attention-') && n.notify && !n.suppressed).map((n) => n.sessionId.slice('smoke-attention-'.length));
    return { banners, badge, total: deps.notifier.smokeBadge(), real };
  };
  try {
    deps.setPreferences({ notifications: { ...before.notifications, enabled: true, badgeReminders: false }, notificationsPausedUntil: null });
    const push = run(withAttentionMode(before.attention, 'push'));
    if (push.banners.length !== 4) return `Push gave ${push.banners.length} banners (${push.banners.join(', ')}), not four`;
    if (push.badge !== 4) return `Push counted ${push.badge} of the four waits in the Dock`;
    const pull = run(withAttentionMode(before.attention, 'pull'));
    if (pull.banners.length) return `Pull gave banners: ${pull.banners.join(', ')}`;
    if (pull.total !== 0) return `the Dock says ${pull.total} in Pull`;
    const quiet = run(withAttentionMode(before.attention, 'quiet'));
    if (quiet.banners.length) return `Quiet gave banners: ${quiet.banners.join(', ')}`;
    if (quiet.badge !== 4) return `Quiet counted ${quiet.badge} of the four waits in the Dock`;
    return `ok: Push 4 banners and 4 counted, Pull none and the Dock at 0, Quiet none and 4 counted`;
  } finally {
    deps.notifier.smokeSetWaits(new Map());
    deps.setPreferences({ attention: before.attention, notifications: before.notifications, notificationsPausedUntil: before.notificationsPausedUntil });
  }
}
