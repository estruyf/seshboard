import type { BrowserWindow } from 'electron';
import type { RemoteContract, RemotePairContract } from '@seshboard/protocol';
import { companionRow, js, makePersonal, removeCompanion, type MadeCompanion } from './companionSmokeParts.ts';
import type { CompanionsSmoke } from './companionsSmoke.ts';
import { setFieldValue, waitInPage } from './pageDriver.ts';

/** Turns Remote on and off for the step, at an address that needs no tunnel; the port it has, or why not. */
export interface RemoteSwitch {
  on(): Promise<number | string>;
  off(): Promise<void>;
}

/**
 * companions: Use as an app on your phone (docs/remote-access.md, A companion as its own app). Its dialog asks the name,
 * shows the code, and asks to allow a test phone that opened the link. The phone gets the companion's chat and nothing
 * else, and Turn off in Settings › Companions disconnects it. On stand-ins, with the run's throwaway key.
 */
export async function runCompanionAppStep(win: BrowserWindow, deps: CompanionsSmoke, remote: RemoteSwitch): Promise<string> {
  if (!process.env.SESHBOARD_SMOKE_DEMO) return 'ok: skipped, it makes a companion in a listed project, so only in the demo home (npm run smoke:demo)';
  // Only when the step runs: the app's own start must not load the contract.
  const { REMOTE_APPS_PATH, generateKeyPair, pairingCode, parseRemoteLink, pskFromSecret } = await import('@seshboard/protocol');
  const phone = await import('../../../../packages/engine/src/remote/testPhone.ts');
  const made: MadeCompanion = { name: 'Trainer', ownId: '', ownFolder: '', root: '', canvasDir: '' };
  const dialog = "document.querySelector('[data-companion-app-dialog]')";
  const at = (state: string, ms = 5_000) => waitInPage(win, `${dialog}?.dataset.companionAppDialog === '${state}'`, ms);
  const click = (selector: string) => js(win, `document.querySelector(${JSON.stringify(selector)})?.click()`);
  const sockets: { close(): void }[] = [];
  try {
    const own = await makePersonal(win, deps, made);
    if (typeof own === 'string') return own;
    // Create opens its chat a moment later, over whatever is on screen by then: Settings, opened below, would close again.
    if (!(await waitInPage(win, `!!document.querySelector('[data-current-session="${made.ownId}"]')`, 8_000))) return 'Create did not open the companion’s chat';
    const menu = async () => {
      await js(win, `${companionRow(made.name)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 120 }))`);
      if (!(await waitInPage(win, "!!document.querySelector('[role=menu] [data-companion-phone-app]')", 3_000))) return false;
      await click('[role=menu] [data-companion-phone-app]');
      return at('name');
    };
    if (!(await menu())) return 'its menu did not open Use as an app on your phone';
    if (!(await waitInPage(win, "!!document.querySelector('[data-companion-app-remote]')", 2_000))) return 'with Remote off, the dialog does not say to turn it on';
    await js(win, `[...${dialog}.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Cancel').click()`);
    if (!(await waitInPage(win, `!${dialog}`, 3_000))) return 'Cancel did not close the dialog';

    const port = await remote.on();
    if (typeof port === 'string') return port;
    if (!(await menu())) return 'its menu did not open the dialog with Remote on';
    await setFieldValue(win, '[data-companion-app-name]', 'Training');
    if (!(await js(win, "document.querySelector('[data-companion-app-icon]')?.naturalWidth > 0"))) return 'the dialog shows no icon';
    await deps.shotBoth('companion-app-name');
    await click('[data-companion-app-start]');
    if (!(await at('code')) || !(await waitInPage(win, "document.querySelector('[data-remote-qr]')?.naturalWidth > 0", 3_000))) return 'the dialog shows no code to scan';
    await deps.shotBoth('companion-app-code');
    // Copy link, without the computer's clipboard.
    await js(win, "(window.__appLink = '', navigator.clipboard.writeText = async (text) => void (window.__appLink = text), true)");
    await click('[data-companion-app-dialog] [data-remote-copy-link]');
    const url = new URL((await js(win, 'window.__appLink')) as string);
    const link = parseRemoteLink(url.hash);
    if (url.pathname !== REMOTE_APPS_PATH || link?.kind !== 'app') return `the link does not open an app: ${url.origin}${url.pathname}`;
    if (link.app.name !== 'Training') return `the link is for "${link.app.name}"`;

    const keys = generateKeyPair();
    const pairing = await phone.handshake(port, 'pair', keys, link.enginePublicKey, pskFromSecret(link.secret), url.origin);
    if (!pairing.session) return `the test phone was refused (close code ${pairing.code})`;
    sockets.push(pairing.ws);
    const code = pairingCode(pairing.session.handshakeHash);
    const asking = phone.client<RemotePairContract>(pairing.frames, pairing.session);
    const paired = asking.call('pair.request', { name: 'Smoke iPhone' }, { timeoutMs: 20_000 }).then(() => true, () => false);
    if (!(await at('request'))) return 'the phone asked, and the dialog did not';
    const shown = ((await js(win, "document.querySelector('[data-companion-app-code]').innerText")) as string).trim();
    if (shown !== code) return `the dialog shows ${shown}, the phone ${code}`;
    await deps.shotBoth('companion-app-allow');
    await click('[data-companion-app-allow]');
    if (!(await paired)) return 'Allow did not pair the phone';
    if (!(await at('done'))) return 'the dialog did not say it is done';
    await deps.shotBoth('companion-app-done');
    asking.dispose();
    pairing.ws.close();
    await js(win, `[...${dialog}.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Done').click()`);
    if (!(await waitInPage(win, `!${dialog}`, 3_000))) return 'Done did not close the dialog';

    const socket = await phone.handshake(port, 'connect', keys, link.enginePublicKey, undefined, url.origin);
    if (!socket.session) return `the app could not connect (close code ${socket.code})`;
    sockets.push(socket.ws);
    const client = phone.client<RemoteContract>(socket.frames, socket.session);
    await client.call('hello', { client: { version: 'smoke' } });
    const list = await client.call('sessions.list', {});
    if (list.companions?.map((c) => c.name).join() !== made.name || list.sessions.some((s) => s.id !== made.ownId)) return `the app lists more than its companion: ${list.companions?.map((c) => c.name).join()}, ${list.sessions.length} sessions`;
    for (const [method, ask] of [['options.get', () => client.call('options.get', {})], ['theme.get', () => client.call('theme.get', {})], ['companion.notes', () => client.call('companion.notes', { id: list.companions![0]!.id })]] as const) {
      const answer = await ask().then(() => 'answered', (e: { code?: string }) => e.code);
      if (answer !== 'FORBIDDEN') return `${method} from the app was ${answer}, not refused`;
    }

    // Nobody else's canvases. What it does get of its own companion's is in the engine's tests: this one's chat never began.
    for (const ask of [() => client.call('canvases.list', { sessionId: 'a0000000-0000-4000-8000-000000000001' }), () => client.call('canvases.open', { sessionId: made.ownId, canvas: 'somebody-elses' })]) {
      if (await ask().then(() => true, () => false)) return 'the app reached a canvas that is not its companion’s';
    }

    // Turn off, from the same dialog's list: it asks, then the phone is out.
    if (!(await menu())) return 'the dialog did not open again';
    const item = "document.querySelector('[data-companion-app-dialog] [data-companion-app]')";
    if (!(await waitInPage(win, `${item}?.innerText.includes('Training on Smoke iPhone') && ${item}.innerText.includes('Connected now')`, 5_000))) return `the app is not listed as connected: ${String(await js(win, `${item}?.innerText ?? 'no row'`))}`;
    await deps.shotBoth('companion-app-list');
    await click('[data-companion-app-off]');
    if (!(await waitInPage(win, "!!document.querySelector('[data-companion-app-confirm]')", 3_000))) return 'Turn off did not ask first';
    await click('[data-companion-app-confirm] [data-confirm]');
    if (!(await Promise.race([socket.closed.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000))]))) return 'Turn off did not disconnect the phone';
    if (!(await waitInPage(win, `!${item}`, 5_000))) return 'the app stayed in the list';
    const again = await phone.handshake(port, 'connect', keys, link.enginePublicKey, undefined, url.origin);
    if (again.session) return 'the app got back in after Turn off';
    client.dispose();
    return 'ok: named, scanned, allowed with the same code; the phone gets its chat only, and Turn off ends it';
  } finally {
    for (const socket of sockets) socket.close();
    await js(win, `[...(${dialog}?.querySelectorAll('button') ?? [])].find((b) => ['Cancel', 'Done'].includes(b.innerText.trim()))?.click()`).catch(() => {});
    await removeCompanion(win, deps, made);
    await remote.off();
    await deps.home();
  }
}
