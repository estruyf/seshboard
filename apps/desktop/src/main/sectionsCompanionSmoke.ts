import type { BrowserWindow } from 'electron';
import { companionRow, js, makePersonal, removeCompanion, type MadeCompanion } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { settle, waitInPage } from './pageDriver.ts';

// The smoke step for closed sections and companions: only you open or close a section. Going to a companion, going Back
// and Forward, or opening a session as a notification does leaves every closed section closed, and a session opened in
// a closed section shows under its header. A throwaway companion, its session the engine's stand-in, so no prompt
// reaches an agent.

/** What the step needs from main, besides what every companions step does. */
export interface SectionsCompanionSmoke extends CompanionsSmoke {
  /** Opens a session as a notification or the Dock menu does (main's `selectSession`). */
  openSession(sessionId: string): void;
}

const TOGGLE = (group: string) => `document.querySelector('[data-session-list] [data-section-toggle="${group}"]')`;
const CURRENT = "document.querySelector('[data-current-session]')?.dataset.currentSession ?? null";
/** The session rows under a section's header, up to the next header. */
const rowsUnder = (group: string) =>
  `(() => { const rows = [...document.querySelectorAll('[data-session-list] [data-list-row]')]; const at = rows.findIndex((r) => r.querySelector('[data-section-toggle="${group}"]')); if (at < 0) return []; const out = []; for (const r of rows.slice(at + 1)) { if (r.querySelector('[data-section-toggle], [data-session-group], [data-archived-toggle]')) break; const s = r.querySelector('[data-session-id]'); if (s) out.push(s.dataset.sessionId); } return out; })()`;

/** Pins or unpins a session from its row's menu; true once the menu ran it. */
async function pinRow(win: BrowserWindow, sessionId: string, label: 'Pin' | 'Unpin'): Promise<boolean> {
  await js(win, `document.querySelector('[data-session-list] [data-session-id="${sessionId}"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 200 }))`);
  const item = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((el) => el.innerText.trim().split('\\n')[0] === '${label}')`;
  if (!(await waitInPage(win, `!!${item}`, 2_000))) {
    await js(win, "document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    return false;
  }
  await js(win, `${item}.click()`);
  return waitInPage(win, "!document.querySelector('[role=menu]')", 2_000);
}

/**
 * Close Open and Pinned, pick a companion (its row, then Back, Forward and as a notification would): both stay closed.
 * Then open a session that is in closed Open: Open stays closed and shows that session's row under its header.
 */
export async function runSectionsCompanionStep(win: BrowserWindow, deps: SectionsCompanionSmoke): Promise<string> {
  const made: MadeCompanion = { name: 'Hazel', ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const quiet = { ...deps, shotBoth: async () => {} };
  const closedHere: string[] = [];
  let pinnedHere: string | null = null;
  try {
    const started = await makePersonal(win, quiet, made);
    if (typeof started === 'string') return started;
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${made.ownId}"]')`, 8_000))) return 'Create did not open the companion’s chat';
    await deps.home();
    await js(win, "document.querySelector('[data-sidebar-companions] [data-companions-toggle][aria-expanded=\"false\"]')?.click()");
    if (!(await waitInPage(win, `!!${companionRow(made.name)}`, 3_000))) return 'the companion is not in the sidebar';

    // A session in Open other than the one the next steps use, to open while Open is closed.
    const home = (await js(win, CURRENT)) as string | null;
    const others = ((await js(win, rowsUnder('open'))) as string[]).filter((id) => id !== home && id !== made.ownId);
    const inOpen = others[0] ?? null;
    // The demo pins nothing: one more session of Open is pinned for the step, so there is a Pinned to close.
    if (!(await js(win, `!!${TOGGLE('pinned')}`)) && others[1]) {
      if (!(await pinRow(win, others[1], 'Pin'))) return 'could not pin a session for a Pinned section';
      pinnedHere = others[1];
      if (!(await waitInPage(win, `${rowsUnder('pinned')}.includes(${JSON.stringify(pinnedHere)})`, 3_000))) return 'the pinned session did not move to Pinned';
    }
    for (const group of ['open', 'pinned']) {
      if (!(await js(win, `${TOGGLE(group)}?.dataset.open === 'true'`))) continue;
      await js(win, `${TOGGLE(group)}.click()`);
      if (!(await waitInPage(win, `${TOGGLE(group)}.dataset.open === 'false'`, 2_000))) return `could not close ${group}`;
      closedHere.push(group);
    }
    if (!closedHere.length) return 'ok: skipped, neither Open nor Pinned to close';
    /** The sections closed here that are open now: empty while they all stay closed. */
    const opened = async () => ((await js(win, `${JSON.stringify(closedHere)}.filter((g) => document.querySelector('[data-session-list] [data-section-toggle="' + g + '"]')?.dataset.open !== 'false')`)) as string[]);
    /** Checks, once the view shows `id` and the app has settled, that every closed section stayed closed. */
    const stillClosed = async (id: string, how: string): Promise<string | null> => {
      if (!(await waitInPage(win, `${CURRENT} === ${JSON.stringify(id)}`, 5_000))) return `${how} did not open ${id === made.ownId ? 'the companion' : 'the session'}`;
      // Nothing should change: wait for the app to settle, then look.
      await settle(win);
      const open = await opened();
      return open.length ? `${how} opened ${open.join(' and ')}` : null;
    };

    // 1. Its row in Companions.
    await js(win, `${companionRow(made.name)}.click()`);
    let wrong = await stillClosed(made.ownId, 'picking the companion');
    if (wrong) return wrong;
    // 2. Back to the session before, then Forward to the companion again.
    if (home) {
      await js(win, "document.querySelector('[data-title-back]').click()");
      wrong = await stillClosed(home, 'Back');
      if (wrong) return wrong;
      await js(win, "document.querySelector('[data-title-forward]').click()");
      wrong = await stillClosed(made.ownId, 'Forward');
      if (wrong) return wrong;
    }
    // 3. As a notification opens it, from another session.
    if (home) {
      deps.openSession(home);
      wrong = await stillClosed(home, 'opening the session before as a notification does');
      if (wrong) return wrong;
    }
    deps.openSession(made.ownId);
    wrong = await stillClosed(made.ownId, 'opening the companion as a notification does');
    if (wrong) return wrong;

    // 4. A session in closed Open: it shows under the header, which stays closed.
    if (!inOpen || !closedHere.includes('open')) return `ok: ${closedHere.join(' and ')} stayed closed through the companion's row, Back, Forward and a notification (no other session in Open to open)`;
    deps.openSession(inOpen);
    wrong = await stillClosed(inOpen, 'opening a session in closed Open');
    if (wrong) return wrong;
    const under = (await js(win, rowsUnder('open'))) as string[];
    if (under.length !== 1 || under[0] !== inOpen) return `closed Open shows ${JSON.stringify(under)} under its header, not the open session`;
    if (!(await js(win, `!!document.querySelector('[data-session-list] [data-session-id="${inOpen}"][aria-current="true"]')`))) return 'the open session’s row under closed Open is not marked as the current one';
    return `ok: ${closedHere.join(' and ')} stayed closed through the companion's row, Back, Forward and a notification, and a session opened in closed Open showed under its header`;
  } finally {
    for (const group of closedHere) await js(win, `${TOGGLE(group)}?.dataset.open === 'false' && ${TOGGLE(group)}.click()`);
    if (pinnedHere) {
      await waitInPage(win, `${TOGGLE('pinned')}?.dataset.open !== 'false'`, 2_000);
      await pinRow(win, pinnedHere, 'Unpin');
    }
    await removeCompanion(win, deps, made);
    await deps.home();
  }
}
