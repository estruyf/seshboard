import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { chromeProfile, flattenTree, LOCAL_ICE_SERVER, SimdeckClient, SimdeckError, SimdeckProcess, simdeckEnv, streamConfig } from './simdeck.ts';

const FAKE = fileURLToPath(new URL('./fakeSimdeck.mjs', import.meta.url));
const running: SimdeckProcess[] = [];
const dirs: string[] = [];

/** The fake SimDeck, started the way the engine starts the real one. */
async function startFake(onExit?: (code: number | null, output: string) => void) {
  const home = mkdtempSync(join(tmpdir(), 'sb-simdeck-home-'));
  dirs.push(home);
  const logs: string[] = [];
  const process_ = new SimdeckProcess({ binary: process.execPath, prefixArgs: [FAKE], home, env: process.env, log: (_level, message) => logs.push(message), onExit });
  running.push(process_);
  await process_.start();
  return { process: process_, home, logs, client: new SimdeckClient(() => process_.url, () => process_.token) };
}

afterEach(async () => {
  for (const p of running.splice(0)) await p.stop();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const actions = (home: string) =>
  readFileSync(join(home, 'actions.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

describe('SimdeckProcess', () => {
  it('runs `service run` on loopback with its own token and state folder', async () => {
    const { process: p, home, logs } = await startFake();
    const argv = JSON.parse(readFileSync(join(home, 'argv.json'), 'utf8')) as string[];
    expect(argv.slice(0, 2)).toEqual(['service', 'run']);
    expect(argv[argv.indexOf('--bind') + 1]).toBe('127.0.0.1');
    expect(argv[argv.indexOf('--port') + 1]).toBe(String(p.port));
    expect(argv[argv.indexOf('--access-token') + 1]).toBe(p.token);
    expect(argv[argv.indexOf('--metadata-path') + 1]).toBe(join(home, 'service.json'));
    expect(logs.join('\n')).not.toContain(p.token);
  });

  it('stops without calling onExit, and leaves nothing running', async () => {
    let exits = 0;
    const { process: p } = await startFake(() => exits++);
    expect(p.running).toBe(true);
    await p.stop();
    expect(p.running).toBe(false);
    expect(exits).toBe(0);
  });

  it('says when it can’t start', async () => {
    const home = mkdtempSync(join(tmpdir(), 'sb-simdeck-home-'));
    dirs.push(home);
    const p = new SimdeckProcess({ binary: join(home, 'no-such-binary'), home, env: process.env, log: () => {} });
    await expect(p.start()).rejects.toThrow(/Couldn't start SimDeck|stopped while starting/);
  });
});

describe('a SimDeck that never answers', () => {
  it('is stopped, not left running', async () => {
    const home = mkdtempSync(join(tmpdir(), 'sb-simdeck-home-'));
    dirs.push(home);
    const p = new SimdeckProcess({ binary: process.execPath, prefixArgs: [FAKE, '--silent'], home, env: process.env, log: () => {}, readyMs: 800 });
    await expect(p.start()).rejects.toThrow(/did not answer/);
    const pid = Number(readFileSync(join(home, 'pid'), 'utf8'));
    expect(p.running).toBe(false);
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

describe('simdeckEnv', () => {
  it('keeps what SimDeck needs and drops the rest, API keys included', () => {
    expect(simdeckEnv({ PATH: '/usr/bin', HOME: '/Users/me', DEVELOPER_DIR: '/x', ANDROID_HOME: '/sdk', ANTHROPIC_API_KEY: 'secret', GITHUB_TOKEN: 'secret', AWS_SECRET_ACCESS_KEY: 'secret' })).toEqual({
      PATH: '/usr/bin',
      HOME: '/Users/me',
      DEVELOPER_DIR: '/x',
      ANDROID_HOME: '/sdk',
    });
  });

  it('keeps WebRTC on this computer: no public STUN server', async () => {
    const { home } = await startFake();
    expect(readFileSync(join(home, 'ice.txt'), 'utf8')).toBe(LOCAL_ICE_SERVER);
    expect(LOCAL_ICE_SERVER).toMatch(/^stun:127\.0\.0\.1:/);
  });

  it('is what the real child gets', async () => {
    const { home } = await startFake();
    const keys = JSON.parse(readFileSync(join(home, 'env.json'), 'utf8')) as string[];
    expect(keys).toContain('SIMDECK_HOME');
    expect(keys.some((key) => /TOKEN|API_KEY|SECRET/.test(key))).toBe(false);
  });
});

describe('SimdeckClient', () => {
  it('lists, screenshots and reads the tree', async () => {
    const { client } = await startFake();
    expect(await client.list()).toEqual([
      { id: 'IOS-1', booted: true },
      { id: 'android:pixel', booted: false },
    ]);
    const png = await client.screenshot('IOS-1');
    expect(Buffer.from(png.subarray(1, 4)).toString()).toBe('PNG');
    expect(flattenTree(await client.tree('IOS-1')).elements.map((e) => e.label)).toEqual(['Settings', 'General']);
  });

  it('sends taps, swipes, typing and buttons as SimDeck’s actions', async () => {
    const { client, home } = await startFake();
    await client.tap('IOS-1', { x: 0.5, y: 0.25 });
    await client.swipe('android:pixel', { x: 0.5, y: 0.8 }, { x: 0.5, y: 0.2 }, 300);
    await client.type('IOS-1', 'hello');
    await client.press('IOS-1', 'home');
    await client.press('android:pixel', 'back');
    await client.press('IOS-1', 'lock');
    expect(actions(home)).toEqual([
      { id: 'IOS-1', action: 'tap', x: 0.5, y: 0.25, normalized: true },
      { id: 'android:pixel', action: 'swipe', startX: 0.5, startY: 0.8, endX: 0.5, endY: 0.2, durationMs: 300 },
      { id: 'IOS-1', action: 'type', text: 'hello' },
      { id: 'IOS-1', action: 'home' },
      { id: 'android:pixel', action: 'back' },
      { id: 'IOS-1', action: 'button', button: 'lock' },
    ]);
  });

  it('hands SimDeck the stream offer with its settings, and gives back the answer and the video size', async () => {
    const { client, home } = await startFake();
    expect(await client.offer('IOS-1', 'v=0 offer', streamConfig(400, 'darwin'))).toEqual({ sdp: expect.stringContaining('fake answer'), width: 1206, height: 2622 });
    const [offer] = readFileSync(join(home, 'offers.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(offer).toMatchObject({ id: 'IOS-1', type: 'offer', sdp: 'v=0 offer', streamConfig: { fps: 60, profile: 'balanced', videoCodec: 'hardware' } });
    expect(offer.clientId).toMatch(/^seshboard-[0-9a-f]{12}$/);
  });

  it('reads the bezel for iOS, and none for Android', async () => {
    const { client } = await startFake();
    expect(await client.chrome('IOS-1')).toEqual({ width: 500, height: 1000, screen: { x: 40, y: 50, width: 420, height: 900, radius: 55 }, png: expect.any(String) });
    expect(await client.chrome('android:pixel')).toBeNull();
  });

  it('rotates with SimDeck’s actions', async () => {
    const { client, home } = await startFake();
    await client.rotate('IOS-1', 'left');
    await client.rotate('IOS-1', 'right');
    expect(actions(home)).toEqual([
      { id: 'IOS-1', action: 'rotateLeft' },
      { id: 'IOS-1', action: 'rotateRight' },
    ]);
  });

  it('throws SimDeck’s own message', async () => {
    const { client } = await startFake();
    await expect(client.tap('missing', { x: 0, y: 0 })).rejects.toThrow(new SimdeckError('Simulator missing was not found.', 404));
  });

  it('is refused without the token', async () => {
    const { process: p } = await startFake();
    const wrong = new SimdeckClient(() => p.url, () => 'wrong');
    await expect(wrong.list()).rejects.toMatchObject({ status: 401 });
  });
});

describe('streamConfig', () => {
  it('sends the balanced size to a narrow panel and the full one to a wide one', () => {
    expect(streamConfig(599, 'darwin').profile).toBe('balanced');
    expect(streamConfig(600, 'darwin').profile).toBe('full');
  });

  it('encodes in hardware on a Mac and lets SimDeck pick elsewhere, at 60 fps', () => {
    expect(streamConfig(800, 'darwin')).toEqual({ fps: 60, profile: 'full', videoCodec: 'hardware' });
    expect(streamConfig(800, 'linux').videoCodec).toBe('auto');
    expect(streamConfig(800, 'win32').videoCodec).toBe('auto');
  });
});

describe('chromeProfile', () => {
  it('reads the frame and where the screen sits in it', () => {
    expect(chromeProfile({ totalWidth: 10, totalHeight: 20, screenX: 1, screenY: 2, screenWidth: 8, screenHeight: 16, cornerRadius: 3 })).toEqual({ width: 10, height: 20, screen: { x: 1, y: 2, width: 8, height: 16, radius: 3 } });
  });

  it('gives null for something that is not a profile', () => {
    expect(chromeProfile(null)).toBeNull();
    expect(chromeProfile({ totalWidth: 10 })).toBeNull();
    expect(chromeProfile({ totalWidth: 0, totalHeight: 20, screenX: 1, screenY: 2, screenWidth: 8, screenHeight: 16 })).toBeNull();
  });
});

describe('flattenTree', () => {
  it('reads iOS nodes: label, unique id, value, frame, and the screen size', () => {
    const tree = {
      roots: [
        {
          type: 'Application',
          AXLabel: 'Settings',
          frame: { x: 0, y: 0, width: 402, height: 874 },
          children: [
            { type: 'TextField', AXLabel: null, AXValue: 'Search', placeholder: 'Search', frame: { x: 28, y: 808, width: 346, height: 28 } },
            { type: 'Button', AXLabel: 'General', AXUniqueId: 'com.apple.settings.general', frame: { x: 16, y: 380.3, width: 370, height: 52 } },
          ],
        },
      ],
    };
    expect(flattenTree(tree)).toEqual({
      screen: { width: 402, height: 874 },
      elements: [
        { depth: 0, role: 'Application', label: 'Settings', identifier: '', value: '', frame: [0, 0, 402, 874] },
        { depth: 1, role: 'TextField', label: 'Search', identifier: '', value: 'Search', frame: [28, 808, 346, 28] },
        { depth: 1, role: 'Button', label: 'General', identifier: 'com.apple.settings.general', value: '', frame: [16, 380.3, 370, 52] },
      ],
    });
  });

  it('reads Android nodes: text, resource id, pixels', () => {
    const tree = { roots: [{ type: 'FrameLayout', AXLabel: '', text: '', AXIdentifier: '', frame: { x: 0, y: 0, width: 1080, height: 2400 }, children: [{ type: 'TextView', AXLabel: '', text: 'Network & internet', AXIdentifier: 'android:id/title', frame: { x: 210, y: 674, width: 436, height: 71 } }] }] };
    const { elements, screen } = flattenTree(tree);
    expect(screen).toEqual({ width: 1080, height: 2400 });
    expect(elements[1]).toEqual({ depth: 1, role: 'TextView', label: 'Network & internet', identifier: 'android:id/title', value: '', frame: [210, 674, 436, 71] });
  });

  it('takes the screen from what all roots cover, when a smaller one comes first', () => {
    const tree = { roots: [{ type: 'Widget', frame: { x: 24, y: 88, width: 325, height: 477 } }, { type: 'Application', frame: { x: 0, y: 0, width: 402, height: 874 } }] };
    expect(flattenTree(tree).screen).toEqual({ width: 402, height: 874 });
  });

  it('gives nothing for an empty or odd answer', () => {
    expect(flattenTree({ roots: [], fallbackReason: 'Native accessibility snapshot timed out after 8000ms.' })).toEqual({ elements: [], screen: null });
    expect(flattenTree(null)).toEqual({ elements: [], screen: null });
    expect(existsSync(FAKE)).toBe(true);
  });
});
