import type { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { setFieldValue, until, waitInPage } from './pageDriver.ts';

// What the steps of a companion's two chat styles share: making the companion, switching its style, writing what its
// agent would have written, and taking it away again.

export const js = (win: BrowserWindow, code: string) => win.webContents.executeJavaScript(code);

export const lines = <T>(file: string): T[] => {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T);
  } catch {
    return [];
  }
};

export type Started = { kind: string; sessionId: string; cwd: string; appendSystem?: string; text?: string };
export type Answered = { sessionId: string; tool: string; result: { text: string; error?: boolean } };

/** The companion a step made. Filled as it goes, so the cleanup knows how far it came. */
export interface MadeCompanion {
  name: string;
  ownId: string;
  ownFolder: string;
  /** Its one project, the last the picker lists. */
  root: string;
  /** The folder of the canvas put in that project. */
  canvasDir: string;
}

export const companionRow = (name: string) => `document.querySelector('[data-sidebar-companions] [data-companion-row="${name}"]')`;

/**
 * New companion › Personal, with one project, that project's reading list as its canvas, and Starting sessions without
 * a card, so its jobs run by themselves. Answers what its session started with, or what went wrong.
 */
export async function makePersonal(win: BrowserWindow, deps: CompanionsSmoke, made: MadeCompanion): Promise<Started | string> {
  const row = companionRow(made.name);
  const name = made.name;
  const dialog = `document.querySelector('[data-companion-dialog]')`;
  const beforeStarts = lines(deps.logs.starts).length;
  const starts = () => lines<Started>(deps.logs.starts).slice(beforeStarts);
  // Personal, its name, its project and the rest as it comes. Starting sessions needs no card, so the jobs run by themselves.
  if (!(await deps.paletteCommand('New companion', 'new-companion'))) return 'the palette did not run New companion…';
  if (!(await waitInPage(win, `!!${dialog}?.querySelector('[data-companion-purpose="personal"]')`, 3_000))) return 'New companion did not ask what it is for';
  await js(win, `${dialog}.querySelector('[data-companion-purpose="personal"]').click()`);
  const next = async (step: number) => {
    await js(win, `${dialog}.querySelector('[data-companion-next]').click()`);
    return waitInPage(win, `${dialog}?.dataset.companionStep === '${step}'`, 3_000);
  };
  if (!(await next(2))) return 'Next did not go to its name';
  await setFieldValue(win, '[data-companion-dialog] [data-companion-name]', name);
  if (!(await next(3))) return 'Next did not go to its projects';
  await js(win, `${dialog}.querySelector('[data-companion-project-picker]').click()`);
  const option = `[...document.querySelectorAll('[data-prompt-project]')].at(-1)`;
  if (!(await waitInPage(win, `!!${option}`, 3_000))) return 'the project picker lists no projects';
  const root = (await js(win, `${option}.dataset.promptProject`)) as string;
  // The project's canvas is there before the project is picked: that is when the wizard reads the list.
  const fixture = process.env.SESHBOARD_SMOKE_LIST_CANVAS;
  if (!fixture || !existsSync(fixture)) return 'the list canvas of the smoke run is missing';
  made.canvasDir = join(root, '.seshboard', 'canvases', 'reading-list');
  mkdirSync(made.canvasDir, { recursive: true });
  copyFileSync(fixture, join(made.canvasDir, 'canvas.mjs'));
  made.root = root;
  await js(win, `${option}.click()`);
  await js(win, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitInPage(win, `!document.querySelector('[data-project-multi-search]')`, 2_000);
  // Its canvas: the project's, offered once the project is picked; Open it with the chat is on.
  if (!(await waitInPage(win, `!!${dialog}.querySelector('[data-companion-canvas-select]:not(:disabled)')`, 3_000))) return 'New companion has no field for its canvas';
  const select = `${dialog}.querySelector('[data-companion-canvas-select]')`;
  const listed = `[...document.querySelectorAll('[data-select-list] [data-option-value]')].find((o) => /reading-list/.test(o.dataset.optionValue))`;
  await js(win, `${select}.click()`);
  if (!(await waitInPage(win, `!!${listed}`, 5_000))) return 'New companion does not offer the project’s canvas';
  await js(win, `${listed}.click()`);
  if (!(await waitInPage(win, `${dialog}.querySelector('[data-companion-canvas]').dataset.companionCanvas === 'reading-list' && !!${dialog}.querySelector('[data-companion-canvas-open]')`, 2_000))) return 'picking its canvas did not take, with Open it with the chat';
  await deps.shotBoth('companion-new-canvas');
  if (!(await next(4)) || !(await next(5))) return 'Next did not go to how much it does on its own';
  await js(win, `${dialog}.querySelector('[data-companion-preset="sessions"]').click()`);
  if (!(await next(6))) return 'Next did not go to how it works for you';
  await js(win, `${dialog}.querySelector('[data-companion-wizard-mode="on-demand"]').click()`);
  await js(win, `${dialog}.querySelector('[data-companion-save]').click()`);
  // An earlier step can leave the Companions section folded ("archived dock" ⌥-clicks every section closed, and with no
  // companion this one is not on screen to open again). Only you open a section, so its row would not show.
  if (!(await waitInPage(win, `!${dialog} && !!document.querySelector('[data-sidebar-companions]')`, 8_000))) return 'Create did not show Companions in the sidebar';
  await js(win, `document.querySelector('[data-sidebar-companions] [data-companions-toggle][aria-expanded="false"]')?.click()`);
  if (!(await waitInPage(win, `!!${row}`, 3_000))) return 'Create did not show the companion in the sidebar';
  if (!(await until(() => starts().some((l) => l.kind === 'companion'), 5_000))) return 'the companion’s session did not start';
  const own = starts().find((l) => l.kind === 'companion')!;
  made.ownId = own.sessionId;
  made.ownFolder = own.cwd;
  return own;
}

/** Its chat style, saved in Settings › Companions; null once its chat shows it. */
export async function setChatStyle(win: BrowserWindow, deps: CompanionsSmoke, made: MadeCompanion, value: 'simple' | 'detailed', shoot = false): Promise<string | null> {
  const row = companionRow(made.name);
  await js(win, `${row}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
  if (!(await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-edit]')`, 2_000))) return 'its row has no Edit…';
  await js(win, `document.querySelector('[role=menu] [data-companion-edit]').click()`);
  const card = `document.querySelector('[data-settings-page="companions"] [data-companion-settings]')`;
  const choice = `${card}?.querySelector('[data-companion-chat-style="${value}"]')`;
  if (!(await waitInPage(win, `!!${choice}`, 5_000))) return 'Settings › Companions has no Chat style';
  await js(win, `${choice}.click()`);
  const save = `document.querySelector('[data-companion-settings-save]')`;
  if (!(await waitInPage(win, `!!${save} && !${save}.disabled`, 3_000))) return 'Chat style offers no Save';
  await js(win, `${choice}.scrollIntoView({ block: 'center' })`);
  if (shoot) await deps.shotBoth('companion-settings-chat-style');
  await js(win, `${save}.click()`);
  await waitInPage(win, `!${save} || ${save}.disabled`, 5_000);
  await js(win, "document.querySelector('[data-close-settings]').click()");
  await waitInPage(win, "!document.querySelector('[data-settings]')", 3_000);
  return (await waitInPage(win, `!!document.querySelector('[data-current-session="${made.ownId}"] [data-transcript][data-chat-style="${value}"]')`, 5_000)) ? null : `saving ${value} in Settings did not change its chat`;
}

/** What an agent would have written, one after the other in time. `from`: where the next records start. */
export function transcriptWriter() {
  let at = Date.now();
  const record = (type: 'user' | 'assistant', content: unknown) => ({ type, uuid: randomUUID(), content, timestamp: new Date((at += 20_000)).toISOString() });
  const call = (tool: string, input: unknown, result: string, error = false) => {
    const id = `toolu_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
    return [record('assistant', [{ type: 'tool_use', id, name: tool, input }]), record('user', [{ type: 'tool_result', tool_use_id: id, content: result, ...(error ? { is_error: true } : {}) }])];
  };
  const say = (text: string) => record('assistant', [{ type: 'text', text }]);
  return { record, call, say, from: (ago: number) => void (at = Date.now() - ago) };
}

/** Takes the companion away again, with its canvas and whatever dialog a failed step left open. */
export async function removeCompanion(win: BrowserWindow, deps: CompanionsSmoke, made: MadeCompanion): Promise<void> {
  const row = companionRow(made.name);
  const { ownId, ownFolder } = made;
  if (made.canvasDir) rmSync(made.canvasDir, { recursive: true, force: true });
  await js(win, `[...document.querySelectorAll('[data-companion-dialog] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()`).catch(() => {});
  if (ownId) {
    await js(win, `${row}?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
    if (await waitInPage(win, `!!document.querySelector('[role=menu] [data-companion-delete]')`, 2_000)) {
      await js(win, `document.querySelector('[role=menu] [data-companion-delete]').click()`);
      if (await waitInPage(win, `!!document.querySelector('[data-companion-delete-confirm]')`, 2_000)) await js(win, `document.querySelector('[data-companion-delete-confirm] [data-confirm]').click()`);
      await waitInPage(win, `!${row}`, 5_000);
    }
    deps.host(ownId, ownFolder, 'closed');
  }
}

/** A page expression that scrolls a companion's chat to its top or its end: the list renders only what is near its view. */
// A wheel turn first, as you would scroll: the conversation follows its end until you scroll away from it.
export const scrollExpr = (chat: string, where: 'top' | 'end') => `(() => { const el = ${chat}?.querySelector('[data-transcript]'); if (!el) return; el.dispatchEvent(new WheelEvent('wheel', { deltaY: ${where === 'top' ? -120 : 120}, bubbles: true })); el.scrollTop = ${where === 'top' ? '0' : 'el.scrollHeight'}; })()`;

/**
 * With the real pointer on each message of `within` that has a toolbar: the toolbar shows, everything else that shows
 * with it stays clear of what the message says and of its "Ran …" line, and nothing moves. Returns what went wrong, or
 * null; the pointer is left on the last message.
 */
export async function hoverStaysClear(win: BrowserWindow, within: string): Promise<string | null> {
  const frames = `[...(${within}?.querySelectorAll('[data-message-frame]:has(> [data-message-toolbar])') ?? [])]`;
  const count = (await js(win, `${frames}.length`)) as number;
  if (!count) return 'no message has a toolbar';
  for (let i = 0; i < count; i++) {
    const frame = `${frames}[${i}]`;
    await js(win, `${frame}.scrollIntoView({ block: 'center' })`);
    const look = `(() => {
      const frame = ${frame};
      const edges = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
      const line = frame.querySelector('[data-message-byline]');
      const bar = frame.querySelector('[data-message-toolbar]');
      const took = frame.querySelector('[data-turn-took]');
      const shows = (e) => e.offsetWidth > 0 && getComputedStyle(e).opacity !== '0';
      const words = [...frame.querySelectorAll('.markdown > *, [data-message-steps] [data-activity] > button > span'), ...(line ? [...line.children].filter((e) => e !== took) : [])];
      const over = [bar, ...[...frame.querySelectorAll('[data-reply-row] > *')].filter((e) => !e.closest('[data-message-steps]') && shows(e)), ...(took && shows(took) ? [...took.querySelectorAll('[data-turn-duration], [data-turn-tokens]')] : [])].filter((e) => e.offsetWidth > 0);
      const meets = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
      const hits = over.flatMap((a) => [...words, ...over.filter((b) => b !== a)].filter((b) => meets(edges(a), edges(b))).map((b) => [a.innerText || a.getAttribute('aria-label'), edges(a), b.innerText.slice(0, 60), edges(b)]));
      return { shown: shows(bar), rows: [...frame.querySelectorAll('[data-reply-row]')].filter((e) => !e.closest('[data-message-steps]')).length, hits, places: JSON.stringify(words.map(edges)) };
    })()`;
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
    if (!(await waitInPage(win, `!(${look}).shown`, 2_000))) return `without the pointer on it, message ${i + 1} shows its toolbar`;
    const before = (await js(win, look)) as { places: string };
    const at = (await js(win, `(() => { const r = (${frame}.querySelector('.markdown > *') ?? ${frame}.querySelector('[data-message-byline]') ?? ${frame}).getBoundingClientRect(); return { x: Math.round(r.left + 8), y: Math.round(r.top + r.height / 2) }; })()`)) as { x: number; y: number };
    win.webContents.sendInputEvent({ type: 'mouseMove', ...at });
    if (!(await waitInPage(win, `(${look}).shown`, 2_000))) return `with the pointer on it at ${at.x},${at.y}, message ${i + 1} shows no toolbar; there is ${String(await js(win, `(() => { const e = document.elementFromPoint(${at.x}, ${at.y}); return e ? e.outerHTML.slice(0, 200) : 'nothing'; })()`))}`;
    const after = (await js(win, look)) as { rows: number; hits: unknown[]; places: string };
    if (after.hits.length) return `on hover, the actions of message ${i + 1} are over its words: ${JSON.stringify(after.hits)}`;
    if (after.rows) return `message ${i + 1} has a second row of actions under its text`;
    if (after.places !== before.places) return `hovering message ${i + 1} moves its words from ${before.places} to ${after.places}`;
  }
  return null;
}

/**
 * In Simple chat, a long message and a long question of the companion's are as wide as each other, and what is beside
 * or under them stays in the chat. `message` and `question` are words in each. Null when so, else what is wrong.
 */
export async function sameBubbleWidth(win: BrowserWindow, chat: string, message: string, question: string): Promise<string | null> {
  const at = (await js(win, `(() => {
    const bubbles = [...${chat}.querySelectorAll('[data-simple-bubble="companion"]')];
    const wide = (text) => bubbles.find((b) => b.innerText.includes(text))?.getBoundingClientRect().width ?? 0;
    const list = ${chat}.closest('[data-transcript]') ?? ${chat}.querySelector('[data-transcript]') ?? ${chat};
    return { message: wide(${JSON.stringify(message)}), question: wide(${JSON.stringify(question)}), over: list.scrollWidth - list.clientWidth };
  })()`)) as { message: number; question: number; over: number };
  if (!at.message || Math.abs(at.message - at.question) > 1) return `a long message is ${Math.round(at.message)}px wide and a long question ${Math.round(at.question)}px, at ${win.getContentSize()[0]}px`;
  return at.over > 1 ? `the chat runs ${at.over}px past its side at ${win.getContentSize()[0]}px` : null;
}
