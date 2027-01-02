import { webContents, type BrowserWindow } from 'electron';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { js, lines, makePersonal, removeCompanion, setChatStyle, transcriptWriter, type MadeCompanion } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { until, waitInPage } from './pageDriver.ts';

/**
 * companions: a canvas sends a message (`host.send`, docs/canvases.md). A project's canvas has the companions of its
 * project; without a click in it nothing goes; the first message asks, with its text; Always allow sends it, marked, to
 * the companion's chat, where it shows with the canvas's name in Simple chat and Detailed, and a click there opens the
 * canvas. Configure lists the permission and takes it back. A second save within the minute is refused, in words.
 */
export async function runCanvasSendStep(win: BrowserWindow, deps: CompanionsSmoke): Promise<string> {
  const fixture = process.env.SESHBOARD_SMOKE_SEND_CANVAS;
  if (!process.env.SESHBOARD_SMOKE_DEMO || !fixture || !existsSync(fixture)) return 'ok: skipped, it writes a canvas into a listed project, so only in the demo home (npm run smoke:demo)';
  const { CANVAS_MESSAGE_PREFIX, parseCanvasMessage } = await import('@seshboard/protocol');
  const made: MadeCompanion = { name: 'Coach', ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const [width, height] = win.getContentSize() as [number, number];
  let dir = '';
  try {
    const own = await makePersonal(win, deps, made);
    if (typeof own === 'string') return own;
    win.setContentSize(1500, height);
    const { ownId } = made;
    const chat = `document.querySelector('[data-current-session="${ownId}"]')`;
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-chat-style="simple"]')`, 8_000))) return 'the companion\u2019s chat did not open';
    dir = join(made.root, '.seshboard', 'canvases', 'training-log');
    mkdirSync(dir, { recursive: true });
    copyFileSync(fixture, join(dir, 'canvas.mjs'));
    await js(win, "window.dispatchEvent(new Event('focus'))");
    const button = `${chat}?.querySelector('[data-rail-tool="canvas:training-log"]')`;
    const panel = `${chat}?.querySelector('[data-canvas-panel="training-log"]')`;
    if (!(await waitInPage(win, `!!${button}`, 8_000))) return 'the project\u2019s canvas has no button beside the chat';
    await js(win, `${button}.click()`);
    if (!(await waitInPage(win, `!!${panel}?.querySelector('[data-canvas-trust]')`, 5_000))) return 'the canvas did not ask for trust';
    await js(win, `${panel}.querySelector('[data-canvas-trust]').click()`);
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'page'`, 20_000))) return 'the canvas did not start';
    const page = () => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.hostWebContents === win.webContents && c.getTitle() === 'Training log');
    const there = <T>(code: string) => page()!.executeJavaScript(code) as Promise<T>;
    const waitThere = async (code: string, ms = 8_000) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) if (page() && (await there<boolean>(code).catch(() => false))) return true;
      return false;
    };
    if (!(await waitThere("document.body?.dataset.ready === 'yes'"))) return 'the canvas\u2019s page did not load';
    const status = () => there<string>("document.getElementById('status').textContent").catch(() => 'no page');

    // A script's click is nobody's tap: it is refused before anyone is asked.
    await there("document.getElementById('save').click()");
    if (!(await waitThere("document.body.dataset.code === 'no-tap'"))) return `without a click of yours the canvas was not refused: ${await status()}`;
    if (await js(win, "!!document.querySelector('[data-canvas-send-ask]')")) return 'without a click of yours it asked';

    // Whom it may write to: the companions of its project, before anyone picked any.
    const configure = async () => {
      await js(win, `${panel}.querySelector('[data-canvas-configure]').click()`);
      return waitInPage(win, "!!document.querySelector('[data-canvas-configure-dialog] [data-canvas-companions-scope=\"project\"][aria-checked=\"true\"]')", 5_000);
    };
    const closeDialog = async () => {
      await js(win, "[...document.querySelectorAll('[data-canvas-configure-dialog] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()");
      return waitInPage(win, "!document.querySelector('[data-canvas-configure-dialog]')", 3_000);
    };
    if (!(await configure())) return 'a project\u2019s canvas has no Configure with its companions';
    if (!(await js(win, "!!document.querySelector('[data-canvas-allows-none]')"))) return 'it may already send to somebody';
    await closeDialog();

    // The real pointer on Save, then the question.
    const pointer = async (id: 'save' | 'status', types: readonly ('mouseDown' | 'mouseUp')[]) => {
      const at = await there<{ x: number; y: number }>(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      for (const type of types) page()!.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
    };
    const pressSave = () => pointer('save', ['mouseDown', 'mouseUp']);
    // A canvas that just opened can miss the pointer on a slow computer, though its scripts ran. So first the button's
    // release alone on its status line, until the page hears one. That is no click of yours to Seshboard (`TOUCHES`,
    // webPreview.ts), so a click on Save that the page hears and Seshboard doesn't still fails the step.
    const hearsPointer = async () => {
      await there("addEventListener('mouseup', () => (document.body.dataset.heard = 'yes'), { once: true, capture: true }); 0");
      for (const end = Date.now() + 10_000; Date.now() < end; ) {
        await pointer('status', ['mouseUp']);
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (await there<boolean>("document.body.dataset.heard === 'yes'")) return true;
      }
      return false;
    };
    const sends = () => lines<{ kind: string; sessionId: string; text: string }>(deps.logs.starts).filter((l) => l.kind === 'send' && l.sessionId === ownId && l.text.startsWith(CANVAS_MESSAGE_PREFIX));
    if (!(await hearsPointer())) return 'the pointer on the canvas does not reach its page';
    await there("document.getElementById('save').addEventListener('click', () => (document.body.dataset.clicked = 'yes'), { once: true }); 0");
    await pressSave();
    const ask = "document.querySelector('[data-canvas-send-ask]')";
    if (!(await waitInPage(win, `!!${ask}`, 8_000))) return `a click on Save did not ask you (${(await there<boolean>("document.body.dataset.clicked === 'yes'").catch(() => false)) ? 'the page heard it' : 'the page did not hear it'}): ${await status()}`;
    const asked = String(await js(win, `${ask}.innerText`));
    if (!asked.includes('Send this to Coach?') || !asked.includes('Training log') || !asked.includes('Easy run, 8 km in 48 minutes.')) return `the question does not name the canvas, the companion and the text: ${asked}`;
    if (sends().length) return 'the message went before you answered';
    await deps.shotBoth('canvas-send-ask');
    const always = `${ask}?.querySelector('[data-canvas-send-answer="always"]')`;
    if (!(await waitInPage(win, `${always} && !${always}.disabled`, 3_000))) return 'the question has no Always allow';
    await js(win, `${always}.click()`);
    if (!(await waitThere("document.body.dataset.status === 'sent'"))) return `allowed, it did not go: ${await status()}`;
    if (!(await until(() => sends().length === 1, 3_000))) return `${sends().length} messages reached the companion`;
    const sent = sends()[0]!.text;
    const read = parseCanvasMessage(sent);
    if (read?.canvas !== 'training-log' || !read.text.startsWith('Easy run, 8 km')) return `the message is not marked as the canvas\u2019s: ${sent}`;

    // In the chat, as its transcript has it, with the answer.
    const { record, say } = transcriptWriter();
    deps.live(ownId, [record('user', sent), say('Noted: 8 km easy at 6:00 per km. Tomorrow is a rest day.')]);
    const bubble = `[...(${chat}?.querySelectorAll('[data-simple-bubble="you"]') ?? [])].find((b) => b.querySelector('[data-canvas-from="training-log"]'))`;
    if (!(await waitInPage(win, `${bubble}?.innerText.includes('Easy run, 8 km')`, 8_000))) return 'the message does not show in Simple chat with its canvas';
    if (await js(win, `${chat}.innerText.includes('${CANVAS_MESSAGE_PREFIX}')`)) return 'the chat shows the marking itself';
    await deps.shotBoth('canvas-send-chat');
    const closed = page()?.id;
    await js(win, `${panel}.querySelector('[data-canvas-close]').click()`);
    if (!(await waitInPage(win, `!${panel}`, 3_000))) return 'the canvas did not close';
    await js(win, `${bubble}.querySelector('[data-canvas-from-open]').click()`);
    if (!(await waitInPage(win, `${panel}?.dataset.canvasView === 'page'`, 8_000))) return 'the canvas\u2019s name over the message did not open it';

    // Opened again it is a new page: the closed one can still be there for a moment on a slow computer.
    if (!(await until(() => !!page() && page()!.id !== closed, 8_000)) || !(await waitThere("document.body?.dataset.ready === 'yes'"))) return 'opened again, its page did not load';
    if (!(await hearsPointer())) return 'opened again, the pointer on the canvas does not reach its page';

    // Again at once: the limit, in words; still one message.
    await there("document.getElementById('note').value = 'And a second one'");
    await pressSave();
    if (!(await waitThere("document.body.dataset.code === 'too-many'"))) return `a second message within the minute was not refused: ${await status()}`;
    if (sends().length !== 1) return 'a second message went within the minute';

    // The permission, listed and taken back.
    if (!(await configure())) return 'Configure did not open again';
    const allow = "document.querySelector('[data-canvas-allow]')";
    if (!(await waitInPage(win, `${allow}?.innerText.includes('Coach')`, 3_000))) return 'Always allow is not in the canvas\u2019s settings';
    await deps.shotBoth('canvas-send-configure');
    await js(win, `${allow}.querySelector('[data-canvas-allow-take-back]').click()`);
    if (!(await waitInPage(win, "!!document.querySelector('[data-canvas-allows-none]')", 5_000))) return 'Take back did not take it back';
    await closeDialog();

    const failed = await setChatStyle(win, deps, made, 'detailed');
    if (failed) return failed;
    if (!(await waitInPage(win, `!!${chat}?.querySelector('[data-prompt-bubble] [data-canvas-from="training-log"]')`, 5_000))) return 'Detailed does not show the canvas over the message';
    await deps.shotBoth('canvas-send-detailed');
    return 'ok: refused without a click, asked with the text, Always allow sent it once and marked, the chat names the canvas and opens it, a second one was refused, and the permission was taken back';
  } finally {
    await js(win, "document.querySelector('[data-canvas-send-answer=\"no\"]')?.click()").catch(() => {});
    if (dir) rmSync(dir, { recursive: true, force: true });
    await removeCompanion(win, deps, made);
    win.setContentSize(width, height);
    await deps.home();
  }
}
