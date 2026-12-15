import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import type { BrowserWindow } from 'electron';
import { until, waitInPage } from './pageDriver.ts';
import { SIMULATOR_TOOLS } from '@seshboard/protocol/bridge';

/** The made-up emulator's name (the engine's `DEMO_AVD`). */
const DEMO_AVD = 'Demo_Pixel';

/**
 * Simulator server: the `simulator` MCP server agents start runs as this app (Node mode), lists its tools, and answers a
 * call with a clear error when it has no Seshboard to reach (started outside a session).
 */
export async function runSimulatorServerStep(server: { command: string; args: string[]; env: Record<string, string> }): Promise<string> {
  const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const answers = new Map<number, Record<string, unknown>>();
  let buffered = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffered += chunk;
    for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
      const line = buffered.slice(0, at);
      buffered = buffered.slice(at + 1);
      try {
        const message = JSON.parse(line) as { id?: number };
        if (typeof message.id === 'number') answers.set(message.id, message as Record<string, unknown>);
      } catch {
        // Not JSON-RPC: the check below reports the missing answer.
      }
    }
  });
  let next = 0;
  const ask = async (method: string, params: object) => {
    const id = ++next;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const started = performance.now();
    while (!answers.has(id) && performance.now() - started < 10_000) await new Promise((resolve) => setTimeout(resolve, 20));
    return answers.get(id)?.result as Record<string, unknown> | undefined;
  };
  try {
    const init = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    if ((init?.serverInfo as { name?: string } | undefined)?.name !== 'seshboard-simulator') return `the server did not start (${JSON.stringify(init ?? null)})`;
    const tools = ((await ask('tools/list', {}))?.tools as Array<{ name: string }> | undefined)?.map((t) => t.name) ?? [];
    if (tools.join() !== SIMULATOR_TOOLS.join()) return `the server lists ${JSON.stringify(tools)}`;
    const call = await ask('tools/call', { name: 'list', arguments: {} });
    const text = (call?.content as Array<{ text: string }> | undefined)?.[0]?.text ?? '';
    if (call?.isError !== true || !text.includes('not reachable')) return `outside a session, a call answered ${JSON.stringify(call ?? null)}`;
    return `ok: runs as this app, lists ${tools.length} tools, and says it can't reach Seshboard outside a session`;
  } finally {
    child.kill();
  }
}

/**
 * Simulator panel: against the made-up Android emulator of scripted runs (`SESHBOARD_STUB_SIMULATOR`, the engine's
 * `demoSimulator.ts`), the rail opens the panel, Boot starts the emulator and the screen shows, a click is a tap, Home
 * and typing (with Backspace) reach it in order, and Shut down stops it. Each input the emulator gets is in `log`.
 * Read-only on real data: no real simulator, adb or SimDeck is used.
 */
export async function runSimulatorPanelStep(win: BrowserWindow, log: string | undefined): Promise<string> {
  if (!log) return 'no SESHBOARD_SIMULATOR_LOG: the made-up emulator is off';
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const S = '[data-current-session]';
  const panel = `document.querySelector('${S} [data-simulator-panel]')`;
  const inputs = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  const logged = (line: string) => until(() => inputs().includes(line), 5_000);
  const before = inputs().length;
  const opened = (await js(`(() => { const b = document.querySelector('${S} [data-rail-button][aria-label^="Simulator"]'); b?.click(); return !!b; })()`)) as boolean;
  if (!opened) return 'the rail has no Simulator';
  if (!(await waitInPage(win, panel, 3_000))) return 'Simulator did not open from the rail';
  const row = `${panel}.querySelector('[data-simulator-row="android:${DEMO_AVD}"]')`;
  if (!(await waitInPage(win, row, 10_000))) return `the panel did not list the made-up emulator (${String(await js(`${panel}.innerText`)).slice(0, 300)})`;
  await js(`${panel}.querySelector('[data-simulator-boot="android:${DEMO_AVD}"], [data-simulator-show="android:${DEMO_AVD}"]').click()`);
  const picture = `${panel}.querySelector('[data-simulator-picture] img, img[data-simulator-picture]')`;
  if (!(await waitInPage(win, `${picture}?.complete && ${picture}.naturalWidth > 0`, 10_000))) return `Boot did not show the screen (${String(await js(`${panel}.innerText`)).slice(0, 300)})`;
  if (!inputs().slice(before).includes('boot')) return 'the emulator was shown without a boot';
  // The made-up emulator never has SimDeck: the screen stays still pictures, and the header says so.
  const mode = (await js(`${panel}.querySelector('[data-simulator-mode]')?.dataset.simulatorMode ?? null`)) as string | null;
  if (mode !== 'pictures') return `without SimDeck the header's mark is ${mode ?? 'missing'}, not pictures`;
  if (await js(`!!${panel}.querySelector('[data-simulator-video]')`)) return 'without SimDeck the screen started a live video';
  const first = (await js(`${picture}.src`)) as string;
  // A click in the middle of the screen is a tap at the middle of its 1080 × 2400 pixels.
  const centre = (await js(`(() => { const r = ${picture}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`)) as { x: number; y: number };
  win.webContents.sendInputEvent({ type: 'mouseDown', x: centre.x, y: centre.y, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: centre.x, y: centre.y, button: 'left', clickCount: 1 });
  if (!(await until(() => inputs().some((line) => /^input tap 5\d\d 1\d\d\d$/.test(line)), 5_000))) return `a click on the screen sent no tap near its middle (${inputs().slice(before).join(' | ')})`;
  if (!(await waitInPage(win, `${picture}?.src !== ${JSON.stringify(first)}`, 5_000))) return 'the screen did not refresh after the tap';
  await js(`${panel}.querySelector('[data-simulator-home]').click()`);
  if (!(await logged('input keyevent 3'))) return 'Home sent no home key';
  await js(`${panel}.querySelector('[data-simulator-screen]').focus()`);
  for (const key of ['h', 'i']) {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: key });
    win.webContents.sendInputEvent({ type: 'char', keyCode: key });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: key });
  }
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
  if (!(await until(() => inputs().slice(before).join('\n').includes('input text hi\ninput keyevent 67'), 5_000))) return `typing "hi" and Backspace did not reach the emulator in order (${inputs().slice(before).join(' | ')})`;
  await js(`${panel}.querySelector('[data-simulator-menu]').click()`);
  if (!(await waitInPage(win, "document.querySelector('[data-simulator-shutdown]')", 3_000))) return 'the ⋯ menu has no Shut down';
  await js("document.querySelector('[data-simulator-shutdown]').click()");
  if (!(await logged('emu kill'))) return 'Shut down did not stop the emulator';
  if (!(await waitInPage(win, `!${picture} && ${row}`, 5_000))) return 'after Shut down the panel still shows the screen';
  await js(`${panel}.querySelector('[data-simulator-close]')?.click()`);
  return 'ok: the rail opens Simulator, Boot shows the screen (still pictures, no SimDeck), a click taps its middle and the screen refreshes, Home and typing with Backspace arrive in order, Shut down stops it';
}
