import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Simulator, SimulatorHelperState } from '@seshboard/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { SIMDECK_VERSION } from './helper.ts';
import { adbInputText, adbTextLines, parseWmSize, pngSize, shellQuote, SimulatorService, transientBootError, type RunResult, type SimulatorSystem } from './simulators.ts';

const FAKE_SIMDECK = fileURLToPath(new URL('./fakeSimdeck.mjs', import.meta.url));
const SDK = '/home/me/Library/Android/sdk';
const ADB = `${SDK}/platform-tools/adb`;
const EMULATOR = `${SDK}/emulator/emulator`;

const SIMCTL = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [
      { udid: 'IOS-1', name: 'iPhone 18 Pro', state: 'Booted', isAvailable: true },
      { udid: 'IOS-2', name: 'iPad Air', state: 'Shutdown', isAvailable: true },
    ],
  },
});

/** A fake simctl, emulator and adb: answers by the command line, records every call. */
function fakeSystem(state: { booted: Set<string>; running: Map<string, string>; logFails?: boolean }) {
  const calls: string[] = [];
  const spawned: string[][] = [];
  const system: SimulatorSystem = {
    run: async (file, args): Promise<RunResult> => {
      const line = [file, ...args].join(' ');
      calls.push(line);
      if (line === 'xcodebuild -version') return { code: 0, stdout: 'Xcode 27.2\nBuild version 27B52\n' };
      if (line.startsWith('xcrun simctl list')) {
        const json = JSON.parse(SIMCTL);
        for (const device of json.devices['com.apple.CoreSimulator.SimRuntime.iOS-27-2']) device.state = state.booted.has(device.udid) ? 'Booted' : 'Shutdown';
        return { code: 0, stdout: JSON.stringify(json) };
      }
      if (line.startsWith('xcrun simctl boot ')) {
        state.booted.add(args[2]!);
        return { code: 0, stdout: '' };
      }
      if (line.startsWith('xcrun simctl spawn') && state.logFails) return { code: 1, stdout: '', stderr: 'Invalid device state' };
      if (line.startsWith('xcrun simctl bootstatus')) return { code: 0, stdout: '' };
      if (line.startsWith('xcrun simctl shutdown ')) {
        state.booted.delete(args[2]!);
        return { code: 0, stdout: '' };
      }
      if (line === `${EMULATOR} -list-avds`) return { code: 0, stdout: 'Pixel_8\nTablet\n' };
      if (line === `${ADB} devices`) return { code: 0, stdout: `List of devices attached\n${[...state.running.values()].map((s) => `${s}\tdevice`).join('\n')}\n` };
      const emu = /^.* -s (emulator-\d+) emu avd name$/.exec(line);
      if (emu) return { code: 0, stdout: `${[...state.running].find(([, s]) => s === emu[1])?.[0] ?? ''}\nOK\n` };
      if (/ -s emulator-\d+ shell getprop sys.boot_completed$/.test(line)) return { code: 0, stdout: '1\n' };
      if (/ -s emulator-\d+ shell wm size$/.test(line)) return { code: 0, stdout: 'Physical size: 1080x2400\n' };
      if (/ -s emulator-\d+ emu kill$/.test(line)) {
        for (const [name, serial] of state.running) if (serial === args[1]) state.running.delete(name);
        return { code: 0, stdout: 'OK\n' };
      }
      return { code: 0, stdout: '' };
    },
    runBytes: async (file, args) => {
      calls.push([file, ...args].join(' '));
      return Buffer.from('89504e470d0a1a0a0000000d49484452000004380000096008060000', 'hex');
    },
    spawnDetached: (file, args) => {
      spawned.push([file, ...args]);
      const avd = args[args.indexOf('-avd') + 1]!;
      state.running.set(avd, `emulator-${args[args.indexOf('-ports') + 1]!.split(',')[0]}`);
    },
    exists: (path) => path === SDK || path.startsWith('/work/'),
    readText: (path) => (path.endsWith(join('Pixel_8.avd', 'config.ini')) ? 'image.sysdir.1=system-images/android-36/google_apis/arm64-v8a/\n' : null),
  };
  return { system, calls, spawned };
}

const dirs: string[] = [];
const services: SimulatorService[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.dispose();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function make(options: { platform?: NodeJS.Platform; arch?: string; simdeck?: boolean } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'sb-simulators-'));
  dirs.push(dataDir);
  const state: { booted: Set<string>; running: Map<string, string>; logFails?: boolean } = { booted: new Set(['IOS-1']), running: new Map([['Pixel_8', 'emulator-5554']]) };
  const fake = fakeSystem(state);
  const changes: Array<{ simulators: Simulator[]; screen: string | null }> = [];
  const helpers: SimulatorHelperState[] = [];
  const service = new SimulatorService({
    dataDir,
    platform: options.platform ?? 'darwin',
    arch: options.arch ?? 'arm64',
    home: '/home/me',
    env: async () => ({ ...process.env, ANDROID_HOME: SDK }),
    log: () => {},
    onChange: (simulators, screen) => changes.push({ simulators, screen }),
    onHelper: (helper) => helpers.push(helper),
    system: fake.system,
    simdeck: options.simdeck === false ? undefined : { binary: process.execPath, prefixArgs: [FAKE_SIMDECK] },
    download: async () => Promise.reject(new Error('no network in tests')),
    bootTimeoutMs: 2000,
    bootRetryMs: 10,
  });
  services.push(service);
  return { service, state, changes, helpers, dataDir, ...fake };
}

const simdeckActions = (dataDir: string) =>
  readFileSync(join(dataDir, 'simulator', 'simdeck-home', 'actions.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

describe('SimulatorService.list', () => {
  it('lists iPhones and Android emulators, booted or not', async () => {
    const { service } = make();
    expect(await service.list()).toEqual([
      { id: 'IOS-1', platform: 'ios', name: 'iPhone 18 Pro', os: 'iOS 27.2', booted: true, busy: null, heldBy: null },
      { id: 'IOS-2', platform: 'ios', name: 'iPad Air', os: 'iOS 27.2', booted: false, busy: null, heldBy: null },
      { id: 'android:Pixel_8', platform: 'android', name: 'Pixel 8', os: 'Android API 36', booted: true, busy: null, heldBy: null },
      { id: 'android:Tablet', platform: 'android', name: 'Tablet', os: '', booted: false, busy: null, heldBy: null },
    ]);
  });

  it('lists no iOS Simulators away from a Mac', async () => {
    const { service, calls } = make({ platform: 'linux', arch: 'x64' });
    expect((await service.list()).map((s) => s.id)).toEqual(['android:Pixel_8', 'android:Tablet']);
    expect(calls.some((c) => c.startsWith('xcrun'))).toBe(false);
  });

  it('says what the computer has', async () => {
    const { service } = make();
    expect(await service.setup()).toMatchObject({ xcode: 'Xcode 27.2', androidSdk: SDK, helper: { status: 'missing', version: SIMDECK_VERSION } });
  });
});

describe('SimulatorService.boot', () => {
  it('boots an iPhone once, even when asked twice at the same time, and shows it booting', async () => {
    const { service, calls, changes } = make();
    const [a, b] = await Promise.all([service.boot('IOS-2'), service.boot('IOS-2')]);
    expect(a.booted && b.booted).toBe(true);
    expect(calls.filter((c) => c === 'xcrun simctl boot IOS-2')).toHaveLength(1);
    expect(calls).toContain('xcrun simctl bootstatus IOS-2 -b');
    expect(changes.some((c) => c.simulators.find((s) => s.id === 'IOS-2')?.busy === 'booting')).toBe(true);
    expect(changes.at(-1)!.simulators.find((s) => s.id === 'IOS-2')).toMatchObject({ booted: true, busy: null });
  });

  it('tries an iPhone boot again after CoreSimulator’s transient “Invalid argument”', async () => {
    const { service, system, calls } = make();
    const run = system.run;
    let refusals = 1;
    system.run = async (file, args, timeoutMs) => {
      if (args[1] === 'boot' && refusals-- > 0) {
        calls.push([file, ...args].join(' '));
        return { code: 1, stdout: '', stderr: 'An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=22):\nInvalid argument' };
      }
      return run(file, args, timeoutMs);
    };
    expect((await service.boot('IOS-2')).booted).toBe(true);
    expect(calls.filter((c) => c === 'xcrun simctl boot IOS-2')).toHaveLength(2);
  });

  it('says a failed boot is over, so the panel stops showing Booting…', async () => {
    const { service, system, changes } = make();
    const run = system.run;
    system.run = async (file, args, timeoutMs) => (args[1] === 'boot' ? { code: 1, stdout: '', stderr: 'Unable to boot: the disk is full' } : run(file, args, timeoutMs));
    await expect(service.boot('IOS-2')).rejects.toThrow(/disk is full/);
    expect(changes.at(-1)!.simulators.find((s) => s.id === 'IOS-2')).toMatchObject({ booted: false, busy: null });
  });

  it('leaves a booted simulator alone', async () => {
    const { service, calls } = make();
    await service.boot('IOS-1');
    expect(calls.some((c) => c.startsWith('xcrun simctl boot'))).toBe(false);
  });

  it('boots an Android emulator detached, without a window, on a free port', async () => {
    const { service, spawned } = make();
    const booted = await service.boot('android:Tablet');
    expect(booted.booted).toBe(true);
    expect(spawned).toEqual([[EMULATOR, '-avd', 'Tablet', '-ports', '5556,5557', '-grpc', '8556', '-share-vid', '-qt-hide-window', '-no-audio', '-gpu', 'host']]);
  });

  it('boots two Android emulators at once on different ports', async () => {
    const { service, spawned, state } = make();
    state.running.clear();
    await Promise.all([service.boot('android:Tablet'), service.boot('android:Pixel_8')]);
    const ports = spawned.map((args) => args[args.indexOf('-ports') + 1]);
    expect(new Set(ports).size).toBe(2);
  });

  it('says so for a simulator that isn’t there', async () => {
    const { service } = make();
    await expect(service.boot('NOPE')).rejects.toThrow(/no simulator NOPE/);
  });
});

describe('SimulatorService.shutdown', () => {
  it('refuses an id that isn’t a simulator here, never running simctl shutdown all', async () => {
    const { service, calls } = make();
    await expect(service.shutdown('all')).rejects.toThrow(/no simulator all/);
    expect(calls.some((c) => c.startsWith('xcrun simctl shutdown'))).toBe(false);
  });

  it('runs a shutdown asked for during a boot after the boot', async () => {
    const { service, calls } = make();
    await Promise.all([service.boot('IOS-2'), service.shutdown('IOS-2')]);
    const boot = calls.indexOf('xcrun simctl boot IOS-2');
    const shutdown = calls.indexOf('xcrun simctl shutdown IOS-2');
    expect(boot).toBeGreaterThan(-1);
    expect(shutdown).toBeGreaterThan(boot);
    expect((await service.list()).find((s) => s.id === 'IOS-2')!.booted).toBe(false);
  });


  it('shuts an emulator down through adb and frees it', async () => {
    const { service, calls } = make();
    await service.list();
    service.take('android:Pixel_8', { sessionId: 's1', title: 'Fix login' });
    await service.shutdown('android:Pixel_8');
    expect(calls).toContain(`${ADB} -s emulator-5554 emu kill`);
    expect((await service.list()).find((s) => s.id === 'android:Pixel_8')).toMatchObject({ booted: false, heldBy: null });
  });
});

describe('SimulatorService with SimDeck', () => {
  it('starts SimDeck on first use, sends input through it and says the screen changed', async () => {
    const { service, changes, helpers, dataDir } = make();
    await service.list();
    await service.tap('IOS-1', { x: 0.5, y: 0.4 });
    await service.press('IOS-1', 'home');
    await service.key('IOS-1', 'backspace');
    expect(simdeckActions(dataDir)).toEqual([
      { id: 'IOS-1', action: 'tap', x: 0.5, y: 0.4, normalized: true },
      { id: 'IOS-1', action: 'home' },
      { id: 'IOS-1', action: 'key', keyCode: 42 },
    ]);
    expect(helpers.map((h) => h.status)).toEqual(['starting', 'running']);
    expect(changes.at(-1)!.screen).toBe('IOS-1');
  });

  it('reads the tree and the screenshot', async () => {
    const { service } = make();
    const tree = await service.tree('IOS-1');
    expect(tree.screen).toEqual({ width: 402, height: 874 });
    expect(tree.elements.map((e) => e.label)).toEqual(['Settings', 'General']);
    expect(await service.screenshot('IOS-1')).toMatchObject({ width: 1, height: 1 });
  });

  it('hands the live view’s offer to SimDeck with the stream that fits the panel', async () => {
    const { service, dataDir } = make();
    expect(await service.streamOffer('IOS-1', 'v=0 offer', { width: 500, height: 900 }, 'screen-1')).toMatchObject({ width: 1206, height: 2622 });
    const offers = readFileSync(join(dataDir, 'simulator', 'simdeck-home', 'offers.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(offers).toEqual([expect.objectContaining({ id: 'IOS-1', sdp: 'v=0 offer', clientId: 'seshboard-screen-1', streamConfig: { fps: 60, profile: 'full', videoCodec: 'auto' } })]);
  });

  it('reads the bezel and rotates, saying the screen changed', async () => {
    const { service, changes, dataDir } = make();
    expect(await service.chrome('IOS-1')).toMatchObject({ width: 500, screen: { radius: 55 } });
    expect(await service.chrome('android:Pixel_8')).toBeNull();
    // A profile SimDeck can't read is no frame, not an error.
    expect(await service.chrome('IOS-BROKEN')).toBeNull();
    await service.rotate('IOS-1', 'right');
    expect(simdeckActions(dataDir)).toEqual([{ id: 'IOS-1', action: 'rotateRight' }]);
    expect(changes.at(-1)!.screen).toBe('IOS-1');
  });
});

describe('SimulatorService apps and logs', () => {
  it('installs, launches and opens a link through SimDeck, and reads the logs', async () => {
    const { service, dataDir, changes } = make();
    await service.list();
    await service.install('IOS-1', '/work/build/App.app');
    await service.launch('IOS-1', 'com.example.app');
    await service.openUrl('IOS-1', 'myapp://item/3');
    expect(simdeckActions(dataDir)).toEqual([
      { id: 'IOS-1', action: 'install', appPath: '/work/build/App.app' },
      { id: 'IOS-1', action: 'launch', bundleId: 'com.example.app' },
      { id: 'IOS-1', action: 'openUrl', url: 'myapp://item/3' },
    ]);
    expect(changes.at(-1)!.screen).toBe('IOS-1');
    expect(await service.logs('IOS-1', 2)).toEqual(['12:00:01 Info App: two', '12:00:02 Info App: three']);
  });

  it('refuses an install from a path that is not there', async () => {
    const { service } = make();
    await expect(service.install('IOS-1', '/nowhere/App.app')).rejects.toThrow('There is nothing at /nowhere/App.app.');
  });

  it('uses simctl for iOS without SimDeck, and refuses an .ipa there', async () => {
    const { service, calls } = make({ simdeck: false });
    await service.list();
    await service.install('IOS-1', '/work/App.app');
    await service.launch('IOS-1', 'com.example.app');
    await service.openUrl('IOS-1', 'https://example.com');
    await service.logs('IOS-1', 50);
    expect(calls).toContain('xcrun simctl install IOS-1 /work/App.app');
    expect(calls).toContain('xcrun simctl launch IOS-1 com.example.app');
    expect(calls).toContain('xcrun simctl openurl IOS-1 https://example.com');
    expect(calls).toContain('xcrun simctl spawn IOS-1 log show --last 2m --style compact');
    await expect(service.install('IOS-1', '/work/App.ipa')).rejects.toThrow(/needs SimDeck/);
  });

  it('says why the iOS logs could not be read, instead of an empty list', async () => {
    const { service, state } = make({ simdeck: false });
    state.logFails = true;
    await service.list();
    await expect(service.logs('IOS-1', 50)).rejects.toThrow("Couldn't read the logs: Invalid device state");
  });

  it('uses adb for Android without SimDeck', async () => {
    const { service, calls } = make({ platform: 'linux', arch: 'arm64', simdeck: false });
    await service.list();
    await service.install('android:Pixel_8', '/work/app.apk');
    await service.launch('android:Pixel_8', 'com.example.app');
    await service.openUrl('android:Pixel_8', 'myapp://item/3');
    await service.logs('android:Pixel_8', 200);
    expect(calls).toContain(`${ADB} -s emulator-5554 install -r /work/app.apk`);
    expect(calls).toContain(`${ADB} -s emulator-5554 shell monkey -p com.example.app -c android.intent.category.LAUNCHER 1`);
    expect(calls).toContain(`${ADB} -s emulator-5554 shell am start -W -a android.intent.action.VIEW -d 'myapp://item/3'`);
    expect(calls).toContain(`${ADB} -s emulator-5554 logcat -d -t 200`);
  });
});

describe('SimulatorService leases', () => {
  it('takes a simulator back for the person, keeps the hold while the panel is used, and tells the panel', async () => {
    const { service, changes } = make();
    await service.list();
    service.take('IOS-1', { sessionId: 's1', title: 'Fix login' });
    service.takeBack('IOS-1');
    expect(service.take('IOS-1', { sessionId: 's1', title: 'Fix login' })).toEqual({ ok: false, heldBy: { sessionId: 'person', title: 'you, in the Simulator panel' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(changes.at(-1)!.simulators.find((s) => s.id === 'IOS-1')!.heldBy).toMatchObject({ sessionId: 'person' });
    service.panelInput('IOS-1');
    expect(service.leases.holder('IOS-1')).toMatchObject({ sessionId: 'person' });
  });

  it('moves a session’s lease to its new id', async () => {
    const { service } = make();
    await service.list();
    service.take('IOS-1', { sessionId: 's1', title: 'Fix login' });
    service.moveSession('s1', 's2');
    expect(service.leases.holder('IOS-1')).toMatchObject({ sessionId: 's2' });
    service.releaseSession('s2');
    expect(service.leases.holder('IOS-1')).toBeNull();
  });
});

describe('SimulatorService open_url on Android', () => {
  it('never sends an address to SimDeck, which would hand it to the device’s shell unquoted', async () => {
    const { service, calls, dataDir } = make();
    await service.list();
    await service.openUrl('android:Pixel_8', 'https://x.com/?a=1&b=2');
    expect(calls).toContain(`${ADB} -s emulator-5554 shell am start -W -a android.intent.action.VIEW -d 'https://x.com/?a=1&b=2'`);
    // SimDeck may not even have started: if it has, it was never sent the address.
    let actions: Array<{ action: string }> = [];
    try {
      actions = simdeckActions(dataDir);
    } catch {
      // No action reached SimDeck at all.
    }
    expect(actions.filter((a) => a.action === 'openUrl')).toEqual([]);
    await service.openUrl('IOS-1', 'myapp://x');
    expect(simdeckActions(dataDir).filter((a) => a.action === 'openUrl')).toEqual([{ id: 'IOS-1', action: 'openUrl', url: 'myapp://x' }]);
  });
});

describe('SimulatorService without SimDeck', () => {
  it('has none where SimDeck has no build, and drives Android through adb', async () => {
    const { service, calls, helpers } = make({ platform: 'linux', arch: 'arm64', simdeck: false });
    expect(service.helperState()).toMatchObject({ status: 'unsupported' });
    await service.list();
    await service.tap('android:Pixel_8', { x: 0.5, y: 0.25 });
    await service.press('android:Pixel_8', 'back');
    await service.type('android:Pixel_8', 'hi there');
    await service.key('android:Pixel_8', 'backspace');
    expect(calls).toContain(`${ADB} -s emulator-5554 shell input tap 540 600`);
    expect(calls).toContain(`${ADB} -s emulator-5554 shell input keyevent 4`);
    expect(calls).toContain(`${ADB} -s emulator-5554 shell input text hi%sthere`);
    expect(calls).toContain(`${ADB} -s emulator-5554 shell input keyevent 67`);
    expect(await service.screenshot('android:Pixel_8')).toMatchObject({ width: 1080, height: 2400 });
    expect(await service.tree('android:Pixel_8')).toEqual({ elements: [], screen: null });
    expect(helpers).toEqual([]);
  });

  it('refuses iOS input without SimDeck, and says why', async () => {
    const { service } = make({ platform: 'darwin', simdeck: false });
    await service.ensureHelper();
    await expect(service.tap('IOS-1', { x: 0.5, y: 0.5 })).rejects.toThrow(/needs SimDeck.*Couldn't download SimDeck/);
    expect(service.helperState()).toMatchObject({ status: 'failed' });
  });

  it('never downloads or starts SimDeck while it is switched off, and says why', async () => {
    let downloads = 0;
    const { service, helpers } = make({ platform: 'darwin', simdeck: false });
    const deps = (service as unknown as { deps: { download: () => Promise<never>; noHelper?: string } }).deps;
    // A service made switched off, as the engine makes it without SESHBOARD_SIMDECK.
    const off = new SimulatorService({ ...deps, noHelper: 'SimDeck is off in this version of Seshboard.', download: async () => (downloads++, Promise.reject(new Error('no'))) } as never);
    services.push(off);
    expect(off.helperState()).toMatchObject({ status: 'unsupported', error: 'SimDeck is off in this version of Seshboard.' });
    expect(await off.ensureHelper()).toBeNull();
    await expect(off.tap('IOS-1', { x: 0.5, y: 0.5 })).rejects.toThrow(/off in this version/);
    expect(downloads).toBe(0);
    expect(helpers).toEqual([]);
  });

  it('has no live view, bezel or rotation without SimDeck, so the panel keeps to pictures', async () => {
    const { service } = make({ platform: 'linux', arch: 'arm64', simdeck: false });
    await expect(service.streamOffer('android:Pixel_8', 'v=0', { width: 400, height: 700 }, 'screen-1')).rejects.toThrow(/needs SimDeck/);
    await expect(service.rotate('android:Pixel_8', 'left')).rejects.toThrow(/needs SimDeck/);
    expect(await service.chrome('android:Pixel_8')).toBeNull();
  });

  it('doesn’t try a failed SimDeck again within a minute', async () => {
    let downloads = 0;
    const { service } = make({ platform: 'darwin', simdeck: false });
    (service as unknown as { deps: { download: () => Promise<never> } }).deps.download = async () => (downloads++, Promise.reject(new Error('offline')));
    await service.ensureHelper();
    await service.ensureHelper();
    expect(downloads).toBe(1);
  });
});

describe('SimulatorService and SimDeck’s life', () => {
  it('stops SimDeck when the engine stops while it starts', async () => {
    const { service } = make();
    const starting = service.ensureHelper();
    await service.dispose();
    expect(await starting).toBeNull();
    expect(await service.ensureHelper()).toBeNull();
  });

  it('never downloads again after a checksum mismatch', async () => {
    let downloads = 0;
    const { service } = make({ platform: 'darwin', simdeck: false });
    (service as unknown as { deps: { download: () => Promise<Uint8Array> } }).deps.download = async () => (downloads++, Buffer.from('not simdeck'));
    await service.ensureHelper();
    (service as unknown as { failedAt: number }).failedAt = 0;
    await service.ensureHelper();
    expect(downloads).toBe(1);
    expect(service.helperState().error).toMatch(/checksum/);
  });

  it('doesn’t make Android input wait for a download in progress', async () => {
    const { service, calls } = make({ platform: 'darwin', simdeck: false });
    (service as unknown as { deps: { download: () => Promise<never> } }).deps.download = () => new Promise<never>(() => {});
    await service.list();
    await service.tap('android:Pixel_8', { x: 0.5, y: 0.5 });
    expect(service.helperState().status).toBe('downloading');
    expect(calls.some((c) => c.includes('shell input tap'))).toBe(true);
    await expect(service.tap('IOS-1', { x: 0.5, y: 0.5 })).rejects.toThrow(/still downloading/);
  });

  it('types a newline as Enter on Android, never into the shell', async () => {
    const { service, calls } = make({ platform: 'linux', arch: 'arm64', simdeck: false });
    await service.list();
    await service.type('android:Pixel_8', 'a\nreboot');
    const typed = calls.filter((c) => c.includes(' shell input '));
    expect(typed).toEqual([`${ADB} -s emulator-5554 shell input text a`, `${ADB} -s emulator-5554 shell input keyevent 66`, `${ADB} -s emulator-5554 shell input text reboot`]);
  });
});

describe('helpers', () => {
  it('reads a PNG’s size', () => {
    expect(pngSize(Buffer.from('89504e470d0a1a0a0000000d49484452000004380000096008060000', 'hex'))).toEqual({ width: 1080, height: 2400 });
    expect(pngSize(new Uint8Array(4))).toEqual({ width: 0, height: 0 });
  });

  it('knows which boot errors pass by themselves', () => {
    expect(transientBootError('(domain=NSPOSIXErrorDomain, code=22):\nInvalid argument')).toBe(true);
    expect(transientBootError('Unable to boot device in current state: Shutting Down')).toBe(true);
    expect(transientBootError('Unable to boot: the disk is full')).toBe(false);
  });

  it('reads wm size, the override first', () => {
    expect(parseWmSize('Physical size: 1080x2400\nOverride size: 720x1600\n')).toEqual({ width: 720, height: 1600 });
    expect(parseWmSize('Physical size: 1080x2400\n')).toEqual({ width: 1080, height: 2400 });
    expect(parseWmSize('error')).toBeNull();
  });

  it('quotes an address for the device’s shell', () => {
    expect(shellQuote('https://x.com/?a=1&b=2;reboot')).toBe("'https://x.com/?a=1&b=2;reboot'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });

  it('launches only what an app id is made of', async () => {
    const { service } = make();
    await expect(service.launch('IOS-1', 'com.x; reboot')).rejects.toThrow('is not a bundle id or package name');
  });

  it('escapes text for adb, and drops control characters', () => {
    expect(adbInputText("it's a (test) & 100%")).toBe("it\\'s%sa%s\\(test\\)%s\\&%s100\\%");
    expect(adbInputText('a\u0000b\tc')).toBe('abc');
  });

  it('splits typed text into lines, so a newline never reaches the emulator’s shell', () => {
    expect(adbTextLines('a\r\nreboot\nb')).toEqual(['a', 'reboot', 'b']);
  });

  it('reads no size from something that isn’t a PNG', () => {
    expect(pngSize(Buffer.from('000000000000000000000000000004380000096008060000', 'hex'))).toEqual({ width: 0, height: 0 });
  });
});
