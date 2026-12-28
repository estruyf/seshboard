/*
 * Can a browser page that nobody sees be drawn, streamed and clicked? (docs/browser.md, Watching a page that isn't on
 * screen.) Run it in Electron, on the computer you want to know it of, and again after an Electron upgrade:
 *
 *   npx electron scripts/offscreen-page-probe.mjs [--wait=30]
 *
 * --wait gives you time to lock the screen first. It opens a small window without taking the keyboard, with a fresh
 * `<webview>` for each case, and prints one line per case. About a minute; nothing leaves this computer.
 */
import { app, BrowserWindow, nativeImage, powerMonitor } from 'electron';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Out of git, and emptied by each smoke run.
const profile = join(dirname(fileURLToPath(import.meta.url)), '../apps/desktop/.smoke/probe');
rmSync(profile, { recursive: true, force: true });
app.setPath('userData', profile);

/** Where the page is: as the app parks it now, or inside the window but too faint to see. */
const PLACES = { parked: 'left: -100000px', faint: 'left: 0; opacity: 0.001; pointer-events: none' };
const COLOURS = { white: [255, 255, 255], green: [0, 128, 0], yellow: [255, 255, 0], black: [0, 0, 0], red: [255, 0, 0], blue: [0, 0, 255] };
const PAGE = `<!doctype html><body style="margin: 0"><button style="position: absolute; left: 20px; top: 20px; width: 100px; height: 40px" onclick="clicks++">Go</button><input style="position: absolute; left: 20px; top: 80px">
<script>
  var clicks = 0, changes = 0, timer;
  const run = () => { changes = 0; timer = setInterval(() => { document.body.style.background = ++changes % 2 ? 'red' : 'blue'; }, 50); };
</script>`;
const HOST = '<!doctype html><body style="margin: 0"><div style="position: fixed; inset: 0; background: #ddd"></div>';

const dataUrl = (html) => `data:text/html,${encodeURIComponent(html)}`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const within = (promise, ms) => Promise.race([promise, wait(ms).then(() => Promise.reject(new Error('timeout')))]);
const until = async (test, ms) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (test()) return Date.now() - start;
    await wait(4);
  }
  return null;
};

/** The named colour nearest to a point low on the right of a picture: colour profiles and JPEG shift it a little. */
function colourOf(data) {
  const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
  const { width, height } = image.getSize();
  const at = (Math.floor(height * 0.75) * width + Math.floor(width * 0.75)) * 4;
  const [b, g, r] = image.toBitmap().subarray(at, at + 3);
  const off = ([, colour]) => Math.abs(colour[0] - r) + Math.abs(colour[1] - g) + Math.abs(colour[2] - b);
  return Object.entries(COLOURS).sort((x, y) => off(x) - off(y))[0][0];
}

/** `awake`: what runs at full speed while it isn't seen, nothing, the page, or the page and the window around it. */
async function probe(win, place, awake) {
  const created = new Promise((resolve) => app.once('web-contents-created', (_event, contents) => resolve(contents)));
  await win.webContents.executeJavaScript(`{
    document.querySelector('webview')?.remove();
    const page = document.createElement('webview');
    page.src = ${JSON.stringify(dataUrl(PAGE))};
    page.style.cssText = 'position: fixed; top: 0; width: 800px; height: 600px; background: white; ${PLACES[place]}';
    document.body.append(page);
  }`);
  const page = await within(created, 5_000);
  await within(new Promise((resolve) => page.once('did-finish-load', resolve)), 5_000);
  // As the app does for a page an agent works in (agentPages.ts).
  win.webContents.setBackgroundThrottling(awake !== 'window');
  page.setBackgroundThrottling(awake === 'nothing');
  const js = (code) => within(page.executeJavaScript(code, true), 2_000);
  const paint = (colour) => js(`document.body.style.background = '${colour}'; 0`);

  let frames = [];
  page.debugger.attach('1.3');
  const cdp = (method, params) => page.debugger.sendCommand(method, params);
  page.debugger.on('message', (_event, method, frame) => {
    if (method !== 'Page.screencastFrame') return;
    frames.push(frame.data);
    cdp('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
  });

  // A page that stands still: one picture of it. It sets no background, which a stream draws black unless told otherwise.
  // Only before the page is first drawn, so a slow computer can still say black here. That is no failure.
  await cdp('Emulation.setDefaultBackgroundColorOverride', { color: { r: 255, g: 255, b: 255, a: 1 } });
  const start = Date.now();
  // Said apart from "none": a stream that didn't start is not a page that isn't drawn.
  const refused = await within(cdp('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1280, maxHeight: 1280 }), 1_500).then(() => null, (error) => error.message);
  const drawn = (await until(() => frames.length, 3_000)) !== null;
  const first = drawn ? `${colourOf(frames[0])} ${Date.now() - start}ms` : (refused ?? 'none');

  // Whether the pages of a slow start go on at full speed after it.
  if (drawn && Date.now() - start > 200) await wait(1_000);

  // One that changes 20 times a second, then how long one change takes to arrive.
  frames = [];
  await js('run(); 0');
  await wait(900);
  const stream = `${frames.length}/${await js('changes')}`;
  await js('clearInterval(timer); 0');
  await wait(80);
  const delays = [];
  for (const colour of drawn ? ['yellow', 'black', 'green'] : []) {
    frames = [];
    await paint(colour);
    delays.push((await until(() => frames.some((frame) => colourOf(frame) === colour), 600)) ?? 'late');
  }
  await within(cdp('Page.stopScreencast'), 1_000).catch(() => {});
  await paint('blue');
  const single = await within(cdp('Page.captureScreenshot', { format: 'png' }), 1_000).then(({ data }) => colourOf(data), (error) => error.message);
  page.debugger.detach();

  const at = { x: 60, y: 40, button: 'left', clickCount: 1 };
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) page.sendInputEvent({ type, ...at });
  await wait(100);
  await js("document.querySelector('input').focus(); 0");
  for (const type of ['keyDown', 'char', 'keyUp']) page.sendInputEvent({ type, keyCode: 'a' });
  await wait(80);
  const [clicked, typed] = await js("[clicks === 1, document.querySelector('input').value === 'a']");
  // "visible" while the window isn't awake: Chromium doesn't slow it, so the case says nothing about a slowed one.
  const host = await win.webContents.executeJavaScript('document.visibilityState');
  return { place, awake, host, first, stream, delays: delays.join(','), single, clicked, typed, tookFocus: win.isFocused() };
}

async function main() {
  await wait(Number(process.argv.find((arg) => arg.startsWith('--wait='))?.slice(7) ?? 0) * 1_000);
  console.log(`PROBE ${JSON.stringify({ platform: process.platform, electron: process.versions.electron, screen: powerMonitor.getSystemIdleState(1) })}`);
  for (const state of ['shown', 'covered', 'minimised', 'hidden']) {
    const win = new BrowserWindow({ width: 900, height: 700, show: false, webPreferences: { webviewTag: true, sandbox: true } });
    await win.loadURL(dataUrl(HOST));
    win.showInactive();
    await wait(300);
    let cover = null;
    if (state === 'covered') {
      cover = new BrowserWindow({ ...win.getBounds(), show: false, alwaysOnTop: true });
      await cover.loadURL('data:text/html,<body style="background: gray">');
      cover.showInactive();
    }
    if (state === 'minimised') win.minimize();
    if (state === 'hidden') win.hide();
    await wait(600);
    for (const [place, awake] of [['parked', 'window'], ['faint', 'nothing'], ['faint', 'page'], ['faint', 'window']]) {
      const result = await probe(win, place, awake).catch((error) => ({ place, awake, error: error.message }));
      console.log(`PROBE ${JSON.stringify({ state, ...result })}`);
    }
    cover?.destroy();
    win.destroy();
  }
}

// The windows close between two cases.
app.on('window-all-closed', () => {});
app.whenReady().then(main).then(() => app.quit(), (error) => {
  console.error(error);
  app.exit(1);
});
