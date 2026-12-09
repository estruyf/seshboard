import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Simulator, SimulatorButton, SimulatorChrome, SimulatorElement, SimulatorHelperState, SimulatorHolder, SimulatorKey, SimulatorPoint, SimulatorRotation, SimulatorSetup } from '@seshboard/protocol';
import { ChecksumError, fetchBytes, helperAsset, installHelper, SIMDECK_VERSION, unsupportedReason, type InstallDeps } from './helper.ts';
import { SimulatorLeases } from './leases.ts';
import { androidKeyCode, androidOsFromConfig, androidSdkPath, androidTools, emulatorArgs, freeConsolePort, parseAdbEmulators, parseAvdList, parseAvdName, parseSimctlDevices, parseXcodeVersion, type FoundSimulator } from './sdk.ts';
import { flattenTree, SimdeckClient, SimdeckProcess, streamConfig } from './simdeck.ts';

/*
 * The simulators on this computer for the Simulator panel and the agent's `simulator` tools (docs/simulator.md).
 * Seshboard lists, boots and shuts them down itself (`simctl`, the Android SDK's `emulator` and `adb`), so they
 * outlive SimDeck and nothing boots one twice at once: a double boot crashed the iOS Simulator's home screen in our
 * tests. Screen, tree and input go through SimDeck, started on first use. Without SimDeck (no build for this
 * computer, or it failed) Android still works through adb, slower and without the tree; iOS gives screenshots only.
 */

export interface RunResult {
  code: number;
  stdout: string;
  /** For error messages: simctl and adb say what went wrong there. */
  stderr?: string;
}

/** The commands the service runs; tests pass fakes. */
export interface SimulatorSystem {
  /** Runs a program and answers with its exit code and output; never throws for a non-zero exit. */
  run(file: string, args: string[], timeoutMs?: number): Promise<RunResult>;
  /** Runs a program and answers with its raw output (screenshots). */
  runBytes(file: string, args: string[]): Promise<Uint8Array>;
  /** Starts a program that outlives the engine (an Android emulator). */
  spawnDetached(file: string, args: string[]): void;
  exists(path: string): boolean;
  readText(path: string): string | null;
}

export function nodeSystem(env: () => Promise<Record<string, string | undefined>>): SimulatorSystem {
  return {
    run: async (file, args, timeoutMs = 60_000) => {
      const e = await env();
      return new Promise((resolve) => {
        execFile(file, args, { env: e as NodeJS.ProcessEnv, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
          const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : 1) : 0;
          resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
        });
      });
    },
    runBytes: async (file, args) => {
      const e = await env();
      return new Promise((resolve, reject) => {
        execFile(file, args, { env: e as NodeJS.ProcessEnv, encoding: 'buffer', timeout: 30_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(new Uint8Array(stdout))));
      });
    },
    spawnDetached: (file, args) => {
      void env().then((e) => {
        const child = spawn(file, args, { env: e as NodeJS.ProcessEnv, detached: true, stdio: 'ignore', windowsHide: true });
        child.on('error', () => {});
        child.unref();
      });
    },
    exists: existsSync,
    readText: (path) => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return null;
      }
    },
  };
}

export interface SimulatorServiceDeps {
  /** The app's data folder: SimDeck is installed under it, and its state kept there. */
  dataDir: string;
  platform: NodeJS.Platform;
  arch: string;
  home: string;
  /** The user's shell environment (for `xcrun`, `ANDROID_HOME` and PATH). */
  env: () => Promise<Record<string, string | undefined>>;
  log: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** The list changed; `screen` names a simulator whose screen changed after input. */
  onChange: (simulators: Simulator[], screen: string | null) => void;
  onHelper: (helper: SimulatorHelperState) => void;
  system?: SimulatorSystem;
  download?: InstallDeps['download'];
  /** Tests: run this as SimDeck instead of downloading one. */
  simdeck?: { binary: string; prefixArgs?: string[] };
  /**
   * Never SimDeck, and why, in a sentence for the panel and Settings: the smoke test's made-up emulator
   * (`demoSimulator.ts`), or SimDeck switched off. Android goes through `adb` only, iOS gives screenshots only.
   */
  noHelper?: string;
  /** How long a boot may take before it is given up (tests shorten it). */
  bootTimeoutMs?: number;
  /** How long to wait before trying an iOS boot again after a transient error (tests shorten it). */
  bootRetryMs?: number;
}

const ANDROID = 'android:';
const isAndroid = (id: string) => id.startsWith(ANDROID);

/** simctl's answers to a boot that work a few seconds later: right after a shutdown, or while one finishes. */
export function transientBootError(output: string): boolean {
  return /NSPOSIXErrorDomain, code=22|Invalid argument|current state: Shutting Down/i.test(output);
}

/** Width and height from a PNG's header; zero for anything that isn't a PNG. */
export function pngSize(png: Uint8Array): { width: number; height: number } {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 24 || signature.some((byte, i) => png[i] !== byte)) return { width: 0, height: 0 };
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** `wm size`'s answer as pixels: the override when there is one, else the physical size. */
export function parseWmSize(text: string): { width: number; height: number } | null {
  const match = /Override size:\s*(\d+)x(\d+)/.exec(text) ?? /Physical size:\s*(\d+)x(\d+)/.exec(text);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

/**
 * Text for `adb shell input text`, one line at a time: spaces as %s and the shell's special characters escaped,
 * because `adb shell` hands the line to the emulator's `sh`. A newline or another control character would end the
 * command there and run what follows, so lines are split first (`adbTextLines`) and control characters dropped.
 */
export function adbInputText(line: string): string {
  return line
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\'"`$&|;<>()*?!#~[\]{}%]/g, (c) => `\\${c}`)
    .replace(/ /g, '%s');
}

/** Typed text as lines: each is sent with `input text`, and Enter (`keyevent 66`) goes between them. */
export function adbTextLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n');
}

/** What a command said, on stderr and stdout: adb and simctl put their errors on either. */
const why = (result: RunResult): string => [result.stderr ?? '', result.stdout].map((part) => part.trim()).filter(Boolean).join('\n');

/** One argument for the device's shell, which adb runs the arguments through: `&` and `;` in an address must not run anything. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export class SimulatorService {
  readonly leases = new SimulatorLeases();
  private readonly system: SimulatorSystem;
  private helper: SimulatorHelperState;
  private helperReady: Promise<SimdeckClient | null> | null = null;
  private process: SimdeckProcess | null = null;
  private client: SimdeckClient | null = null;
  private readonly busy = new Map<string, 'booting' | 'shutting-down'>();
  /** Each simulator's running boot or shutdown, and what it is: a second call of the same kind shares it. */
  private readonly pending = new Map<string, { op: 'boot' | 'shutdown'; promise: Promise<unknown> }>();
  /** Android boots one at a time, so two never pick the same console port. */
  private androidBoots: Promise<unknown> = Promise.resolve();
  /** The last list, so input doesn't run simctl again. */
  private last: Simulator[] = [];
  /** Android serials by emulator name, from the last list. */
  private serials = new Map<string, string>();
  /**
   * When SimDeck last failed, and how often in a row: it is tried again after a minute, then two, four… up to half an
   * hour, so one that keeps crashing doesn't loop or download again and again.
   */
  private failedAt = 0;
  private failures = 0;
  /** A download that didn't match its checksum: not tried again until the app restarts. */
  private blocked = false;
  private disposed = false;

  constructor(private readonly deps: SimulatorServiceDeps) {
    this.system = deps.system ?? nodeSystem(deps.env);
    const supported = !deps.noHelper && (!!deps.simdeck || !!helperAsset(deps.platform, deps.arch));
    this.helper = {
      status: supported ? 'missing' : 'unsupported',
      version: SIMDECK_VERSION,
      progress: null,
      error: supported ? null : (deps.noHelper ?? unsupportedReason(deps.platform, deps.arch)),
    };
  }

  helperState(): SimulatorHelperState {
    return this.helper;
  }

  private setHelper(patch: Partial<SimulatorHelperState>): void {
    this.helper = { ...this.helper, ...patch };
    this.deps.onHelper(this.helper);
  }

  private async sdk(): Promise<string | null> {
    return androidSdkPath(await this.deps.env(), this.deps.platform, this.deps.home, this.system.exists);
  }

  async setup(): Promise<SimulatorSetup> {
    let xcode: string | null = null;
    if (this.deps.platform === 'darwin') {
      const result = await this.system.run('xcodebuild', ['-version'], 10_000);
      xcode = result.code === 0 ? parseXcodeVersion(result.stdout) : null;
    }
    return { xcode, androidSdk: await this.sdk(), helper: this.helper };
  }

  private async findIos(): Promise<FoundSimulator[]> {
    if (this.deps.platform !== 'darwin') return [];
    const result = await this.system.run('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], 30_000);
    return result.code === 0 ? parseSimctlDevices(result.stdout) : [];
  }

  private async findAndroid(): Promise<FoundSimulator[]> {
    const sdk = await this.sdk();
    if (!sdk) return [];
    const tools = androidTools(sdk, this.deps.platform);
    const [avds, devices] = await Promise.all([this.system.run(tools.emulator, ['-list-avds'], 20_000), this.system.run(tools.adb, ['devices'], 20_000)]);
    const serials = new Map<string, string>();
    for (const serial of parseAdbEmulators(devices.stdout)) {
      const name = parseAvdName((await this.system.run(tools.adb, ['-s', serial, 'emu', 'avd', 'name'], 10_000)).stdout);
      if (name) serials.set(name, serial);
    }
    this.serials = serials;
    return parseAvdList(avds.stdout).map((name) => ({
      id: `${ANDROID}${name}`,
      platform: 'android' as const,
      name: name.replace(/_/g, ' '),
      os: androidOsFromConfig(this.system.readText(join(this.deps.home, '.android', 'avd', `${name}.avd`, 'config.ini')) ?? ''),
      booted: serials.has(name),
    }));
  }

  private decorate(found: FoundSimulator[]): Simulator[] {
    return found.map((s) => ({ ...s, busy: this.busy.get(s.id) ?? null, heldBy: this.leases.holder(s.id) }));
  }

  async list(): Promise<Simulator[]> {
    const [ios, android] = await Promise.all([this.findIos(), this.findAndroid()]);
    this.last = this.decorate([...ios, ...android]);
    return this.last;
  }

  private async changed(screen: string | null = null, relist = true): Promise<void> {
    const simulators = relist ? await this.list() : (this.last = this.decorate(this.last));
    this.deps.onChange(simulators, screen);
  }

  /**
   * One boot or shutdown at a time per simulator. A second call of the same kind shares the running one; a call of
   * the other kind waits for it to end and then runs (a shutdown during a boot shuts it down after the boot).
   */
  private serial<T>(id: string, op: 'boot' | 'shutdown', work: () => Promise<T>): Promise<T> {
    const running = this.pending.get(id);
    if (running?.op === op) return running.promise as Promise<T>;
    const promise = (running?.promise ?? Promise.resolve()).catch(() => {}).then(work);
    const entry = { op, promise };
    this.pending.set(id, entry);
    void promise.catch(() => {}).finally(() => {
      if (this.pending.get(id) === entry) this.pending.delete(id);
    });
    return promise;
  }

  private async find(id: string): Promise<Simulator> {
    const simulator = (await this.list()).find((s) => s.id === id);
    if (!simulator) throw new Error(`There is no simulator ${id} on this computer.`);
    return simulator;
  }

  boot(id: string): Promise<Simulator> {
    return this.serial(id, 'boot', async () => {
      const simulator = await this.find(id);
      if (simulator.booted) return simulator;
      this.busy.set(id, 'booting');
      await this.changed();
      try {
        if (isAndroid(id)) {
          const turn = this.androidBoots.catch(() => {}).then(() => this.bootAndroid(id.slice(ANDROID.length)));
          this.androidBoots = turn;
          await turn;
        } else await this.bootIos(id);
      } finally {
        this.busy.delete(id);
        // After a failed boot too: the panel would show "Booting…" until something else changed.
        await this.changed().catch(() => {});
      }
      return this.find(id);
    });
  }

  private async bootIos(udid: string): Promise<void> {
    let boot = await this.system.run('xcrun', ['simctl', 'boot', udid], 120_000);
    // Soon after a shutdown, CoreSimulator can refuse a boot with "Invalid argument" (NSPOSIXErrorDomain code 22) or
    // while the device still shuts down; a few seconds later the same boot works.
    for (let attempt = 1; attempt < 4 && boot.code !== 0 && boot.code !== 149 && transientBootError(`${boot.stderr ?? ''}${boot.stdout}`); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, this.deps.bootRetryMs ?? 3000));
      boot = await this.system.run('xcrun', ['simctl', 'boot', udid], 120_000);
    }
    // 149: it was booted already (by Xcode, or another tool).
    if (boot.code !== 0 && boot.code !== 149) throw new Error(`Couldn't boot the simulator: ${(boot.stderr ?? '').trim() || boot.stdout.trim() || `simctl exit code ${boot.code}`}`);
    const ready = await this.system.run('xcrun', ['simctl', 'bootstatus', udid, '-b'], this.deps.bootTimeoutMs ?? 300_000);
    if (ready.code !== 0) throw new Error('The simulator did not finish booting.');
  }

  private async bootAndroid(avd: string): Promise<void> {
    const sdk = await this.sdk();
    if (!sdk) throw new Error('Seshboard found no Android SDK. Set ANDROID_HOME, or install Android Studio.');
    const tools = androidTools(sdk, this.deps.platform);
    const port = freeConsolePort(parseAdbEmulators((await this.system.run(tools.adb, ['devices'], 20_000)).stdout));
    if (port === null) throw new Error('Too many Android emulators are running.');
    this.system.spawnDetached(tools.emulator, emulatorArgs(avd, port, this.deps.platform));
    const serial = `emulator-${port}`;
    const until = Date.now() + (this.deps.bootTimeoutMs ?? 300_000);
    while (Date.now() < until) {
      const result = await this.system.run(tools.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], 10_000);
      if (result.stdout.trim() === '1') return;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error('The Android emulator did not finish booting.');
  }

  shutdown(id: string): Promise<void> {
    return this.serial(id, 'shutdown', async () => {
      // Only a simulator that is there: never `simctl shutdown all`, or an id read as an option.
      await this.find(id);
      this.busy.set(id, 'shutting-down');
      await this.changed();
      try {
        if (isAndroid(id)) {
          const serial = this.serials.get(id.slice(ANDROID.length));
          const sdk = await this.sdk();
          if (serial && sdk) await this.system.run(androidTools(sdk, this.deps.platform).adb, ['-s', serial, 'emu', 'kill'], 30_000);
        } else {
          await this.system.run('xcrun', ['simctl', 'shutdown', id], 60_000);
        }
      } finally {
        this.busy.delete(id);
        this.leases.release(id);
      }
      await this.changed();
    });
  }

  /** Downloads and starts SimDeck once; later calls share it. Null when it can't run here. */
  ensureHelper(): Promise<SimdeckClient | null> {
    if (this.disposed) return Promise.resolve(null);
    if (this.client && this.process?.running) return Promise.resolve(this.client);
    if (this.helperReady) return this.helperReady;
    this.helperReady = this.startHelper().finally(() => (this.helperReady = null));
    return this.helperReady;
  }

  private async startHelper(): Promise<SimdeckClient | null> {
    if (this.helper.status === 'unsupported' || this.blocked) return null;
    const wait = Math.min(60_000 * 2 ** Math.max(0, this.failures - 1), 30 * 60_000);
    if (this.helper.status === 'failed' && Date.now() - this.failedAt < wait) return null;
    try {
      let binary = this.deps.simdeck?.binary;
      if (!binary) {
        const asset = helperAsset(this.deps.platform, this.deps.arch)!;
        this.setHelper({ status: 'downloading', progress: 0, error: null });
        // Progress in whole percents: a chunk-by-chunk update would send thousands of events.
        let shown = 0;
        binary = await installHelper(this.deps.dataDir, asset, { download: this.deps.download ?? fetchBytes }, (progress) => {
          const rounded = Math.floor(progress * 100) / 100;
          if (rounded > shown) this.setHelper({ progress: (shown = rounded) });
        });
      }
      this.setHelper({ status: 'starting', progress: null, error: null });
      const process_ = new SimdeckProcess({
        binary,
        prefixArgs: this.deps.simdeck?.prefixArgs,
        home: join(this.deps.dataDir, 'simulator', 'simdeck-home'),
        env: await this.deps.env(),
        log: this.deps.log,
        onExit: (_code, output) => {
          this.client = null;
          this.failedAt = Date.now();
          this.failures++;
          this.setHelper({ status: 'failed', error: `SimDeck stopped. ${output.trim().split('\n').slice(-2).join(' ')}`.trim() });
        },
      });
      await process_.start();
      if (this.disposed) {
        // The engine stopped while SimDeck was starting: it must not outlive it.
        await process_.stop();
        return null;
      }
      this.process = process_;
      this.failures = 0;
      this.client = new SimdeckClient(() => process_.url, () => process_.token);
      this.setHelper({ status: 'running', error: null });
      return this.client;
    } catch (error) {
      this.deps.log('error', `SimDeck: ${(error as Error).message}`);
      this.failedAt = Date.now();
      this.failures++;
      if (error instanceof ChecksumError) this.blocked = true;
      this.setHelper({ status: 'failed', progress: null, error: (error as Error).message });
      return null;
    }
  }

  /** Downloads SimDeck now (Settings › Simulator). */
  async installHelper(): Promise<SimulatorHelperState> {
    await this.ensureHelper();
    return this.helper;
  }

  private async android(id: string): Promise<{ adb: string; serial: string }> {
    const name = id.slice(ANDROID.length);
    if (!this.serials.has(name)) await this.list();
    const serial = this.serials.get(name);
    const sdk = await this.sdk();
    if (!serial || !sdk) throw new Error(`${name.replace(/_/g, ' ')} isn't running. Boot it first.`);
    return { adb: androidTools(sdk, this.deps.platform).adb, serial };
  }

  /**
   * SimDeck when it runs. A download in progress isn't waited for: Android carries on through adb meanwhile, and
   * iOS says to try again (`noHelper`).
   */
  private async helperNow(): Promise<SimdeckClient | null> {
    if (this.client && this.process?.running) return this.client;
    const starting = this.ensureHelper();
    if (this.helper.status === 'downloading') return null;
    return starting;
  }

  private noHelper(): Error {
    if (this.helper.status === 'downloading') return new Error(`SimDeck is still downloading (${Math.round((this.helper.progress ?? 0) * 100)}%). Try again in a moment.`);
    return new Error(`This needs SimDeck, which isn't running: ${this.helper.error ?? 'it is not installed yet'}.`);
  }

  async screenshot(id: string): Promise<{ png: string; width: number; height: number }> {
    const client = await this.helperNow();
    let png: Uint8Array;
    if (client) png = await client.screenshot(id);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      png = await this.system.runBytes(adb, ['-s', serial, 'exec-out', 'screencap', '-p']);
    } else png = await this.system.runBytes('xcrun', ['simctl', 'io', id, 'screenshot', '--type=png', '-']);
    return { png: Buffer.from(png).toString('base64'), ...pngSize(png) };
  }

  async tree(id: string): Promise<{ elements: SimulatorElement[]; screen: { width: number; height: number } | null }> {
    const client = await this.helperNow();
    if (!client) return { elements: [], screen: null };
    // iOS's first snapshot after an app starts can time out inside SimDeck; the second one works.
    const first = flattenTree(await client.tree(id));
    return first.elements.length ? first : flattenTree(await client.tree(id));
  }

  private async androidPixels(adb: string, serial: string, at: SimulatorPoint): Promise<[number, number]> {
    const size = parseWmSize((await this.system.run(adb, ['-s', serial, 'shell', 'wm', 'size'], 10_000)).stdout);
    if (!size) throw new Error("Couldn't read the emulator's screen size.");
    return [Math.round(at.x * (size.width - 1)), Math.round(at.y * (size.height - 1))];
  }

  async tap(id: string, at: SimulatorPoint): Promise<void> {
    const client = await this.helperNow();
    if (client) await client.tap(id, at);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      await this.system.run(adb, ['-s', serial, 'shell', 'input', 'tap', ...(await this.androidPixels(adb, serial, at)).map(String)]);
    } else throw this.noHelper();
    await this.changed(id, false);
  }

  async swipe(id: string, from: SimulatorPoint, to: SimulatorPoint, durationMs: number): Promise<void> {
    const client = await this.helperNow();
    if (client) await client.swipe(id, from, to, durationMs);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      const [a, b] = [await this.androidPixels(adb, serial, from), await this.androidPixels(adb, serial, to)];
      await this.system.run(adb, ['-s', serial, 'shell', 'input', 'swipe', ...[...a, ...b, durationMs].map(String)]);
    } else throw this.noHelper();
    await this.changed(id, false);
  }

  async type(id: string, text: string): Promise<void> {
    const client = await this.helperNow();
    if (client) await client.type(id, text);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      const lines = adbTextLines(text);
      for (const [index, line] of lines.entries()) {
        if (index > 0) await this.system.run(adb, ['-s', serial, 'shell', 'input', 'keyevent', '66']);
        const escaped = adbInputText(line);
        if (escaped) await this.system.run(adb, ['-s', serial, 'shell', 'input', 'text', escaped]);
      }
    } else throw this.noHelper();
    await this.changed(id, false);
  }

  async key(id: string, key: SimulatorKey): Promise<void> {
    const client = await this.helperNow();
    if (client) await client.key(id, key);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      await this.system.run(adb, ['-s', serial, 'shell', 'input', 'keyevent', String(androidKeyCode(key))]);
    } else throw this.noHelper();
    await this.changed(id, false);
  }

  async press(id: string, button: SimulatorButton): Promise<void> {
    const client = await this.helperNow();
    if (client) await client.press(id, button);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      await this.system.run(adb, ['-s', serial, 'shell', 'input', 'keyevent', { home: '3', back: '4', lock: '26' }[button]]);
    } else throw this.noHelper();
    await this.changed(id, false);
  }

  /**
   * The panel's live view: hands the renderer's WebRTC offer to SimDeck and answers with SimDeck's answer. Only with
   * SimDeck: without it the panel keeps to still pictures.
   */
  async streamOffer(id: string, sdp: string, size: { width: number; height: number }, clientId: string): Promise<{ sdp: string; width: number; height: number }> {
    const client = await this.helperNow();
    if (!client) throw this.noHelper();
    return client.offer(id, sdp, streamConfig(size.width, size.height), clientId);
  }

  /**
   * The device's bezel for the live view; null without SimDeck, for Android (SimDeck has no picture for it), or when
   * SimDeck can't read the profile: the panel then shows the screen without a frame.
   */
  async chrome(id: string): Promise<SimulatorChrome | null> {
    if (isAndroid(id)) return null;
    const client = await this.helperNow();
    if (!client) return null;
    try {
      return await client.chrome(id);
    } catch (error) {
      this.deps.log('warn', `SimDeck couldn't give the device frame: ${(error as Error).message}`);
      return null;
    }
  }

  async rotate(id: string, direction: SimulatorRotation): Promise<void> {
    const client = await this.helperNow();
    if (!client) throw this.noHelper();
    await client.rotate(id, direction);
    await this.changed(id, false);
  }

  /** Installs an app: an .app or .ipa on iOS, an .apk on Android. The path is on this computer. */
  async install(id: string, appPath: string): Promise<void> {
    if (!this.system.exists(appPath)) throw new Error(`There is nothing at ${appPath}.`);
    const client = await this.helperNow();
    if (client) await client.install(id, appPath);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      const result = await this.system.run(adb, ['-s', serial, 'install', '-r', appPath], 180_000);
      if (result.code !== 0 || /Failure/.test(why(result))) throw new Error(`The install failed: ${why(result).split('\n').slice(-2).join(' ') || `adb exit code ${result.code}`}`);
    } else {
      if (/\.ipa$/i.test(appPath)) throw this.noHelper();
      const result = await this.system.run('xcrun', ['simctl', 'install', id, appPath], 180_000);
      if (result.code !== 0) throw new Error(`The install failed: ${why(result) || `simctl exit code ${result.code}`}`);
    }
    await this.changed(id, false);
  }

  /** Launches an installed app: a bundle id on iOS, a package name on Android. */
  async launch(id: string, app: string): Promise<void> {
    // adb hands the arguments to the device's shell as one line: only what an app id is made of goes through.
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(app)) throw new Error(`${app.slice(0, 80)} is not a bundle id or package name.`);
    const client = await this.helperNow();
    if (client) await client.launch(id, app);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      const result = await this.system.run(adb, ['-s', serial, 'shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1'], 30_000);
      // monkey exits 0 for a package that isn't there, and says so in its output.
      if (result.code !== 0 || /monkey aborted|No activities found/.test(why(result))) throw new Error(`Couldn't launch ${app}: is it installed?`);
    } else {
      const result = await this.system.run('xcrun', ['simctl', 'launch', id, app], 60_000);
      if (result.code !== 0) throw new Error(`Couldn't launch ${app}: ${why(result) || `simctl exit code ${result.code}`}`);
    }
    await this.changed(id, false);
  }

  /** Opens a deep link or a web address. */
  async openUrl(id: string, url: string): Promise<void> {
    // Android never goes through SimDeck: it passes the address to the device's shell as it is (SimDeck 0.2.1), and a
    // `&` or `;` in it would run as a command. adb with our quoting is safe.
    const client = isAndroid(id) ? null : await this.helperNow();
    if (client) await client.openUrl(id, url);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      const result = await this.system.run(adb, ['-s', serial, 'shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', shellQuote(url)], 30_000);
      if (result.code !== 0 || /^Error/m.test(why(result))) throw new Error(`Couldn't open ${url}: ${why(result).split('\n').find((line) => /^Error/.test(line)) ?? `adb exit code ${result.code}`}`);
    } else {
      const result = await this.system.run('xcrun', ['simctl', 'openurl', id, url], 30_000);
      if (result.code !== 0) throw new Error(`Couldn't open ${url}: ${why(result) || `simctl exit code ${result.code}`}`);
    }
    await this.changed(id, false);
  }

  /** The last `lines` log lines, newest last. */
  async logs(id: string, lines: number): Promise<string[]> {
    const client = await this.helperNow();
    let all: string[];
    if (client) all = await client.logs(id, lines);
    else if (isAndroid(id)) {
      const { adb, serial } = await this.android(id);
      const result = await this.system.run(adb, ['-s', serial, 'logcat', '-d', '-t', String(lines)], 30_000);
      if (result.code !== 0) throw new Error(`Couldn't read the logs: ${why(result) || `adb exit code ${result.code}`}`);
      all = result.stdout.split('\n');
    } else {
      // `log show` prints oldest first, and a busy simulator can print a lot: the newest lines are the ones kept.
      const result = await this.system.run('xcrun', ['simctl', 'spawn', id, 'log', 'show', '--last', '2m', '--style', 'compact'], 60_000);
      if (result.code !== 0) throw new Error(`Couldn't read the logs: ${why(result) || `simctl exit code ${result.code}`}`);
      all = result.stdout.split('\n');
    }
    return all.filter((line) => line.trim() !== '').slice(-lines);
  }

  /** A session takes a simulator (`simulator` tools); refused while another holds it. */
  take(id: string, holder: SimulatorHolder): { ok: true } | { ok: false; heldBy: SimulatorHolder } {
    const result = this.leases.take(id, holder);
    if (result.ok && this.last.find((s) => s.id === id)?.heldBy?.sessionId !== holder.sessionId) void this.changed(null, false);
    return result;
  }

  /**
   * The person takes it back in the panel: the session's lease goes to a hold of theirs, so its next call is refused
   * and doesn't take the simulator again. Panel input renews the hold; five minutes without ends it.
   */
  takeBack(id: string): void {
    this.leases.takeBack(id);
    void this.changed(null, false);
  }

  /** Input from the panel: keeps the person's hold, when they have one. */
  panelInput(id: string): void {
    this.leases.renewPerson(id);
  }

  /** A session's id changed in place: what it held follows it. */
  moveSession(from: string, to: string): void {
    if (this.leases.rename(from, to).length) void this.changed(null, false);
  }

  /** Lets go of a simulator, whoever holds it (a session that moved on to another one). */
  release(id: string): void {
    if (this.leases.release(id)) void this.changed(null, false);
  }

  /** A session ended: it lets go of everything it held. */
  releaseSession(sessionId: string): void {
    if (this.leases.releaseSession(sessionId).length) void this.changed(null, false);
  }

  /** Stops SimDeck. Simulators keep running: they belong to the person, not to the engine. */
  async dispose(): Promise<void> {
    this.disposed = true;
    await this.process?.stop();
    this.process = null;
    this.client = null;
  }
}
