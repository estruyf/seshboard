import type { BrowserWindow } from 'electron';
import { js, makePersonal, removeCompanion, type MadeCompanion } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { waitInPage } from './pageDriver.ts';

// The smoke step of the companions' own order in the sidebar (#424). Two throwaway companions here and, in the demo,
// the two of the second computer. The companions' sessions are the engine's stand-ins, so no prompt reaches an agent.

/** What the step needs from main, besides what every companions step does. */
export interface CompanionOrderSmoke extends CompanionsSmoke {
  /** Pairs the demo's second computer: its id, null without one, or what went wrong. */
  pair(): Promise<{ id: string } | string | null>;
  /** Removes every computer the step paired. */
  forget(): Promise<void>;
  /** The whole app in a second window, on the same engine and preferences. */
  secondWindow(): BrowserWindow;
  reload(): void;
  /** The saved order: this computer's preference. */
  order(): string[];
  clearOrder(): void;
}

const SECTION = "document.querySelector('[data-sidebar-companions]')";
const KEYS = "[...document.querySelectorAll('[data-sidebar-companions] [data-companion-key]')].map((row) => row.dataset.companionKey)";
const rowOf = (key: string) => `[...document.querySelectorAll('[data-sidebar-companions] [data-companion-key]')].find((row) => row.dataset.companionKey === ${JSON.stringify(key)})`;
const shows = (keys: string[]) => `JSON.stringify(${KEYS}) === ${JSON.stringify(JSON.stringify(keys))}`;

/**
 * Your own order of the companions: a drag puts the last one (another computer's, in the demo) first, with the line
 * where it lands; Move up in a row's menu and ⌥↑ move one place; a click still opens the chat; one that needs you stays
 * where it is; a second window follows; a reload finds the order again; Use the default order takes it back.
 */
export async function runCompanionOrderStep(win: BrowserWindow, deps: CompanionOrderSmoke): Promise<string> {
  const made: MadeCompanion[] = ['Juniper', 'Rowan'].map((name) => ({ name, ownId: '', ownFolder: '', root: '', canvasDir: '' }));
  const quiet = { ...deps, shotBoth: async () => {} };
  let second: BrowserWindow | null = null;
  try {
    for (const one of made) {
      const started = await makePersonal(win, quiet, one);
      if (typeof started === 'string') return `${one.name}: ${started}`;
      // Create opens its chat a moment later, which would close the Settings the pairing opens.
      if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${one.ownId}"]')`, 8_000))) return `Create did not open ${one.name}’s chat`;
    }
    const paired = await deps.pair();
    if (typeof paired === 'string') return paired;
    await js(win, `${SECTION}?.querySelector('[data-companions-toggle][aria-expanded="false"]')?.click()`);
    const count = paired ? 4 : 2;
    if (!(await waitInPage(win, `${KEYS}.length === ${count}`, 15_000))) return `the section does not list ${count} companions: ${String(await js(win, `JSON.stringify(${KEYS})`))}`;
    const usual = (await js(win, KEYS)) as string[];
    const names = new Map((await js(win, `[...document.querySelectorAll('[data-sidebar-companions] [data-companion-key]')].map((row) => [row.dataset.companionKey, row.dataset.companionRow ?? row.dataset.companionRemoteRow])`)) as Array<[string, string]>);
    const seen = async () => ((await js(win, KEYS)) as string[]).map((key) => names.get(key)).join(', ');

    /** Opens a row's menu from its ⋯. */
    const menu = async (key: string) => {
      await js(win, `${rowOf(key)}.closest('li').querySelector('[data-companion-menu], [data-companion-remote-menu]').click()`);
      return waitInPage(win, "!!document.querySelector('[role=menu] [data-companion-move=\"up\"]')", 2_000);
    };
    const closeMenu = async () => {
      await js(win, "document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
      return waitInPage(win, "!document.querySelector('[role=menu]')", 2_000);
    };
    const RESET = "document.querySelector('[role=menu] [data-companion-order-reset]')";

    // 1. Without an order of your own there is none to give up, and the first has nowhere up to go.
    if (deps.order().length) return `there is an order before anything moved: ${deps.order().join(', ')}`;
    if (!(await menu(usual[0]!))) return 'a companion’s menu has no Move up';
    if (await js(win, `!!${RESET}`)) return 'Use the default order shows without an order of your own';
    if (!(await js(win, "document.querySelector('[role=menu] [data-companion-move=\"up\"]').matches(':disabled, [aria-disabled=true]')"))) return 'Move up is offered on the first companion';
    if (!(await closeMenu())) return 'Esc did not close the menu';

    second = deps.secondWindow();
    if (!(await waitInPage(second, shows(usual), 20_000))) return `a second window does not list the same companions: ${String(await js(second, `JSON.stringify(${KEYS})`))}`;
    /** What the second window lists, once it shows `keys`; null when it does. */
    const elsewhere = async (keys: string[]) => ((await waitInPage(second!, shows(keys), 5_000)) ? null : `the second window lists ${((await js(second!, KEYS)) as string[]).map((key) => names.get(key)).join(', ')}, not ${keys.map((key) => names.get(key)).join(', ')}`);

    // 2. Drag the last over the first's upper half: the line shows above it, and the drop puts it there.
    const last = usual.at(-1)!;
    await js(win, `(() => {
      const source = ${rowOf(last)}.closest('li'), target = ${rowOf(usual[0]!)}.closest('li');
      const r = target.getBoundingClientRect();
      const data = new DataTransfer();
      const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: r.left + 40, clientY: r.top + 6 };
      window.__companionDrag = { drop: () => { target.dispatchEvent(new DragEvent('drop', at)); source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data })); } };
      source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data }));
      requestAnimationFrame(() => target.dispatchEvent(new DragEvent('dragover', at)));
    })()`);
    if (!(await waitInPage(win, `!!${rowOf(usual[0]!)}.closest('li').querySelector('[data-companion-drop="before"]')`, 2_000))) return 'no line shows where the dragged companion would land';
    await deps.shotBoth('companion-order-drag');
    await js(win, 'window.__companionDrag.drop()');
    let want = [last, ...usual.slice(0, -1)];
    if (!(await waitInPage(win, shows(want), 3_000))) return `dragging ${names.get(last)} to the top gave ${await seen()}`;
    if (await js(win, "!!document.querySelector('[data-companion-drop]')")) return 'the line stayed after the drop';
    if (!(await waitInPage(win, `document.querySelector('[data-companions-announcement]').textContent === ${JSON.stringify(`${names.get(last)} moved to position 1 of ${count}`)}`, 2_000))) return 'the move is not announced';

    // 3. Move up in the menu of the last, then ⌥↑ on its row, which keeps the focus.
    const lifted = want.at(-1)!;
    if (!(await menu(lifted))) return 'the last companion’s menu has no Move up';
    await deps.shotBoth('companion-order-menu');
    await js(win, "document.querySelector('[role=menu] [data-companion-move=\"up\"]').click()");
    const up = (keys: string[], key: string) => {
      const at = keys.indexOf(key);
      return keys.map((k, i) => (i === at - 1 ? key : i === at ? keys[at - 1]! : k));
    };
    want = up(want, lifted);
    if (!(await waitInPage(win, shows(want), 3_000))) return `Move up on ${names.get(lifted)} gave ${await seen()}`;
    await js(win, `(() => { const row = ${rowOf(lifted)}; row.focus(); row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', altKey: true, bubbles: true, cancelable: true })); })()`);
    if (want.indexOf(lifted) > 0) want = up(want, lifted);
    if (!(await waitInPage(win, `${shows(want)} && document.activeElement?.dataset.companionKey === ${JSON.stringify(lifted)}`, 3_000))) return `⌥↑ on ${names.get(lifted)} gave ${await seen()}, or lost the focus`;

    // 4. The second window, open since before the moves, shows the same order.
    const apart = await elsewhere(want);
    if (apart) return apart;

    // 5. A click still opens the chat, and one that needs you stays where it is.
    const rowan = made[1]!;
    const juniper = made[0]!;
    const rowanKey = [...names].find(([, name]) => name === rowan.name)![0];
    const juniperKey = [...names].find(([, name]) => name === juniper.name)![0];
    for (const [key, one] of [[juniperKey, juniper], [rowanKey, rowan]] as const) {
      await js(win, `${rowOf(key)}.click()`);
      if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${one.ownId}"]')`, 5_000))) return `a click on ${one.name} did not open its chat`;
    }
    deps.host(juniper.ownId, juniper.ownFolder, 'needs-you', 'Which list first?');
    if (!(await waitInPage(win, `${rowOf(juniperKey)}.dataset.companionState === 'needs-you'`, 5_000))) return 'the companion does not show it needs you';
    if (!(await js(win, shows(want)))) return `a companion that needs you moved: ${await seen()}`;
    await deps.shotBoth('companion-order');

    // 6. The order is there again after a reload.
    deps.reload();
    if (!(await waitInPage(win, `!window.__companionDrag && ${shows(want)}`, 20_000))) return `after a reload the companions are ${await seen()}, not ${want.map((key) => names.get(key)).join(', ')}`;

    // 7. Back to the usual order, from any row's menu.
    if (!(await menu(want[0]!)) || !(await js(win, `!!${RESET}`))) return 'the menu has no Use the default order';
    await js(win, `${RESET}.click()`);
    if (!(await waitInPage(win, shows(usual), 3_000)) || deps.order().length) return `Use the default order gave ${await seen()}`;
    const stale = await elsewhere(usual);
    if (stale) return stale;
    return `ok: a drag put ${names.get(last)} first${paired ? ', from another computer' : ' (no second computer)'}, Move up and ⌥↑ moved ${names.get(lifted)}, a second window followed, a click opened the chat, a reload kept the order, the default came back`;
  } finally {
    if (second && !second.isDestroyed()) second.destroy();
    deps.clearOrder();
    await deps.forget();
    for (const one of made) await removeCompanion(win, deps, one);
    await deps.home();
  }
}
