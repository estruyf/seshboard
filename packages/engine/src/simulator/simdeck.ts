import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { SimulatorButton, SimulatorChrome, SimulatorElement, SimulatorKey, SimulatorPoint, SimulatorRotation } from '@seshboard/protocol';
import { hidUsage } from './sdk.ts';

/*
 * SimDeck run by the engine (docs/simulator.md): one `simdeck-bin service run` child on a free loopback port, with a
 * token of ours and its state in Seshboard's own folder (`SIMDECK_HOME`, NativeScript/SimDeck#97), never as the
 * user's LaunchAgent. Killing it leaves nothing running. Simulators are booted by Seshboard, not by SimDeck, so they
 * outlive it. `SimdeckClient` speaks its REST API, written for SimDeck 0.2.1 (`SIMDECK_VERSION`).
 */

/**
 * The environment SimDeck gets: what it needs to find Xcode, the Android SDK and its own folders, never the rest of
 * the user's shell environment (API keys and tokens live there).
 */
export function simdeckEnv(env: Record<string, string | undefined>): Record<string, string> {
  const keep = /^(PATH|Path|HOME|USER|LOGNAME|SHELL|TMPDIR|TMP|TEMP|LANG|LC_[A-Z]+|DEVELOPER_DIR|ANDROID_[A-Z_]+|JAVA_HOME|XDG_[A-Z_]+|SystemRoot|SYSTEMROOT|windir|WINDIR|ComSpec|COMSPEC|PATHEXT|USERPROFILE|LOCALAPPDATA|APPDATA|ProgramData|PROGRAMDATA|ProgramFiles|PROGRAMFILES)$/;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined && keep.test(key)) out[key] = value;
  return out;
}

/**
 * SimDeck's ICE server. Left empty, SimDeck asks Google's STUN server for every stream. The live view only ever runs
 * over loopback, which needs no STUN: a closed port on this computer keeps every lookup here, and SimDeck answers with
 * its host candidates (it waits at most 250 ms for more when the offer has host candidates, as the renderer's does).
 */
export const LOCAL_ICE_SERVER = 'stun:127.0.0.1:9';

/** What the live view asks SimDeck for. */
export interface StreamConfig {
  fps: number;
  /** SimDeck's quality profile: `balanced` sends at most 1280 px on the long edge on iOS (960 on Android), `full` the screen's own size. */
  profile: 'balanced' | 'full';
  /**
   * Always `auto`: SimDeck's default, which uses the hardware encoder when it can and falls back to software. `hardware`
   * has no fallback, so an Intel Mac without a T2 chip or a virtual Mac would get no stream at all.
   */
  videoCodec: 'auto';
}

/**
 * The stream for a screen box `width` × `height` CSS pixels: below 640 on the long edge (about 1280 device pixels on a
 * Retina screen) SimDeck's balanced size is all the box can show, so the full one would only cost encoding time.
 */
export function streamConfig(width: number, height: number): StreamConfig {
  return { fps: 60, profile: Math.max(width, height) < 640 ? 'balanced' : 'full', videoCodec: 'auto' };
}

/** A free TCP port on 127.0.0.1. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('No port'))));
    });
  });
}

export interface SimdeckProcessOptions {
  binary: string;
  /** Arguments before SimDeck's own (tests run a fake SimDeck as a Node script). */
  prefixArgs?: string[];
  /** SimDeck's state folder (its `SIMDECK_HOME`). */
  home: string;
  /** The environment it runs with: the user's shell environment, for `xcrun`, `adb` and `ANDROID_HOME`. */
  env: Record<string, string | undefined>;
  log: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** Called when it exits by itself (not through `stop`), with its last output. */
  onExit?: (code: number | null, output: string) => void;
  /** How long to wait for it to answer (tests shorten it). */
  readyMs?: number;
}

/** One running SimDeck. `start` answers once it serves its API. */
export class SimdeckProcess {
  private child: ChildProcess | null = null;
  private stopping = false;
  private output = '';
  readonly token = randomBytes(24).toString('hex');
  port = 0;

  constructor(private readonly options: SimdeckProcessOptions) {}

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get running(): boolean {
    return this.child !== null && this.child.exitCode === null;
  }

  async start(): Promise<void> {
    const { binary, home, env, log } = this.options;
    mkdirSync(home, { recursive: true });
    this.port = await freePort();
    this.stopping = false;
    this.output = '';
    const args = ['service', 'run', '--port', String(this.port), '--bind', '127.0.0.1', '--access-token', this.token, '--metadata-path', join(home, 'service.json')];
    const child = spawn(binary, [...(this.options.prefixArgs ?? []), ...args], {
      env: { ...simdeckEnv(env), SIMDECK_HOME: home, NO_COLOR: '1', SIMDECK_WEBRTC_ICE_SERVERS: LOCAL_ICE_SERVER } as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    // Its log says the token at info level: keep the output in memory for errors, never in Seshboard's log.
    const keep = (chunk: Buffer) => {
      this.output = (this.output + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('exit', (code) => {
      if (this.child === child) this.child = null;
      if (!this.stopping) {
        log('warn', `SimDeck stopped by itself (exit code ${code ?? 'none'})`);
        this.options.onExit?.(code, this.output.replaceAll(this.token, '…'));
      }
    });
    const failed = new Promise<never>((_, reject) => {
      child.once('error', (error) => reject(new Error(`Couldn't start SimDeck: ${error.message}`)));
      child.once('exit', (code) => reject(new Error(`SimDeck stopped while starting (exit code ${code ?? 'none'}).`)));
    });
    try {
      await Promise.race([this.waitReady(), failed]);
    } catch (error) {
      // Never leave a SimDeck that didn't answer running: the next try starts another.
      await this.stop();
      throw error;
    }
    log('info', `SimDeck is running on port ${this.port}`);
  }

  private async waitReady(): Promise<void> {
    const until = Date.now() + (this.options.readyMs ?? 15_000);
    while (Date.now() < until) {
      try {
        const response = await fetch(`${this.url}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (response.ok) return;
      } catch {
        // Not listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error('SimDeck did not answer in time.');
  }

  /** Stops it; answers once it has exited. */
  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.stopping = true;
    // One that never started (no such binary) or already ended gets no exit event to wait for.
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
      this.child = null;
      return;
    }
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill();
    const forced = setTimeout(() => child.kill('SIGKILL'), 3000);
    await exited;
    clearTimeout(forced);
  }
}

/** A simulator as SimDeck lists it (the fields Seshboard reads). */
export interface SimdeckSimulator {
  id: string;
  booted: boolean;
}

export class SimdeckError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** SimDeck's REST API, with the token. Each method throws `SimdeckError` with SimDeck's own message. */
export class SimdeckClient {
  constructor(
    private readonly url: () => string,
    private readonly token: () => string,
  ) {}

  private async call(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<Response> {
    const response = await fetch(`${this.url()}${path}`, {
      ...init,
      headers: { 'X-SimDeck-Token': this.token(), ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      let message = `${response.status} ${response.statusText}`;
      try {
        const body = (await response.json()) as { error?: string; message?: string };
        message = body.error ?? body.message ?? message;
      } catch {
        // Not JSON: keep the status.
      }
      throw new SimdeckError(message, response.status);
    }
    return response;
  }

  private action(id: string, body: Record<string, unknown>, timeoutMs?: number): Promise<Response> {
    return this.call(`/api/simulators/${encodeURIComponent(id)}/action`, { method: 'POST', body: JSON.stringify(body) }, timeoutMs);
  }

  async list(): Promise<SimdeckSimulator[]> {
    const body = (await (await this.call('/api/simulators')).json()) as { simulators?: Array<{ udid?: string; id?: string; isBooted?: boolean }> };
    return (body.simulators ?? []).map((s) => ({ id: s.id ?? s.udid ?? '', booted: !!s.isBooted })).filter((s) => s.id);
  }

  async screenshot(id: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.call(`/api/simulators/${encodeURIComponent(id)}/screenshot.png`)).arrayBuffer());
  }

  /** The tree as SimDeck gives it; `flattenTree` reads it. Android trees are deep, so the depth is generous. */
  async tree(id: string): Promise<unknown> {
    return (await this.call(`/api/simulators/${encodeURIComponent(id)}/accessibility-tree?maxDepth=60`)).json();
  }

  async tap(id: string, at: SimulatorPoint): Promise<void> {
    await this.action(id, { action: 'tap', x: at.x, y: at.y, normalized: true });
  }

  async swipe(id: string, from: SimulatorPoint, to: SimulatorPoint, durationMs: number): Promise<void> {
    await this.action(id, { action: 'swipe', startX: from.x, startY: from.y, endX: to.x, endY: to.y, durationMs });
  }

  async type(id: string, text: string): Promise<void> {
    await this.action(id, { action: 'type', text }, 60_000);
  }

  /** Installs an app from a path on this computer: an .app or .ipa on iOS, an .apk on Android. */
  async install(id: string, appPath: string): Promise<void> {
    await this.call(`/api/simulators/${encodeURIComponent(id)}/install`, { method: 'POST', body: JSON.stringify({ appPath }) }, 120_000);
  }

  async launch(id: string, bundleId: string): Promise<void> {
    await this.action(id, { action: 'launch', bundleId }, 60_000);
  }

  async openUrl(id: string, url: string): Promise<void> {
    await this.action(id, { action: 'openUrl', url });
  }

  /**
   * Recent log lines, oldest first. iOS keeps no history of its own, so `backfill` asks for the last `seconds`; Android
   * answers from logcat and ignores both. Each entry is `{ timestamp, level, process, message }`.
   */
  async logs(id: string, lines: number, seconds = 120): Promise<string[]> {
    const response = await this.call(`/api/simulators/${encodeURIComponent(id)}/logs?backfill=true&seconds=${seconds}&limit=${lines}`, {}, 60_000);
    const body = (await response.json()) as { entries?: Array<{ timestamp?: string; level?: string; process?: string; message?: string }> };
    return (body.entries ?? []).map((e) => [e.timestamp, e.level, e.process ? `${e.process}:` : '', e.message].filter((part) => part).join(' '));
  }

  /** Hands SimDeck a WebRTC offer and answers with its answer and the video's size. */
  async offer(id: string, sdp: string, config: StreamConfig, clientId: string): Promise<{ sdp: string; width: number; height: number }> {
    // SimDeck ends an earlier stream with the same client id, so a screen that offers again doesn't leave one running.
    const body = JSON.stringify({ clientId: `seshboard-${clientId}`, type: 'offer', sdp, streamConfig: config });
    // SimDeck waits for the first keyframe (up to a few seconds after a boot) before it answers.
    const response = await this.call(`/api/simulators/${encodeURIComponent(id)}/webrtc/offer`, { method: 'POST', body }, 20_000);
    const answer = (await response.json()) as { sdp?: string; video?: { width?: number; height?: number } };
    if (typeof answer.sdp !== 'string' || !answer.sdp) throw new SimdeckError('SimDeck gave no answer to the stream offer.', 502);
    return { sdp: answer.sdp, width: Math.round(answer.video?.width ?? 0), height: Math.round(answer.video?.height ?? 0) };
  }

  /** The bezel around an iOS Simulator's screen; null for Android, which has none. */
  async chrome(id: string): Promise<SimulatorChrome | null> {
    const path = `/api/simulators/${encodeURIComponent(id)}`;
    const profile = chromeProfile(await (await this.call(`${path}/chrome-profile`)).json());
    if (!profile) return null;
    try {
      const png = new Uint8Array(await (await this.call(`${path}/chrome.png`)).arrayBuffer());
      return { ...profile, png: Buffer.from(png).toString('base64') };
    } catch (error) {
      if (error instanceof SimdeckError && error.status === 404) return null;
      throw error;
    }
  }

  async rotate(id: string, direction: SimulatorRotation): Promise<void> {
    await this.action(id, { action: direction === 'left' ? 'rotateLeft' : 'rotateRight' });
  }

  async key(id: string, key: SimulatorKey): Promise<void> {
    await this.action(id, { action: 'key', keyCode: hidUsage(key) });
  }

  async press(id: string, button: SimulatorButton): Promise<void> {
    if (button === 'home') await this.action(id, { action: 'home' });
    else if (button === 'back') await this.action(id, { action: 'back' });
    else await this.action(id, { action: 'button', button: 'lock' });
  }
}

/** SimDeck's chrome profile as the frame's size and where the screen sits in it; null when it isn't one. */
export function chromeProfile(value: unknown): Omit<SimulatorChrome, 'png'> | null {
  const p = (value ?? {}) as Record<string, unknown>;
  const n = (key: string) => (typeof p[key] === 'number' && Number.isFinite(p[key]) ? (p[key] as number) : null);
  const width = n('totalWidth');
  const height = n('totalHeight');
  const x = n('screenX');
  const y = n('screenY');
  const sw = n('screenWidth');
  const sh = n('screenHeight');
  if (width === null || height === null || x === null || y === null || sw === null || sh === null) return null;
  if (width <= 0 || height <= 0 || sw <= 0 || sh <= 0) return null;
  return { width, height, screen: { x, y, width: sw, height: sh, radius: Math.max(0, n('cornerRadius') ?? 0) } };
}

type TreeNode = {
  type?: string;
  role?: string;
  AXLabel?: string | null;
  text?: string | null;
  title?: string | null;
  placeholder?: string | null;
  AXUniqueId?: string | null;
  AXIdentifier?: string | null;
  AXValue?: string | null;
  frame?: { x?: number; y?: number; width?: number; height?: number };
  children?: TreeNode[];
};

const text = (...values: Array<string | null | undefined>) => values.find((value) => typeof value === 'string' && value.trim() !== '')?.trim() ?? '';

/**
 * SimDeck's tree (iOS's accessibility nodes or Android's UIAutomator ones) as a flat list in reading order, with the
 * screen's size from what its roots cover. Every node is kept with its depth, so the agent server can show the
 * structure and leave out the ones that say nothing.
 */
export function flattenTree(tree: unknown): { elements: SimulatorElement[]; screen: { width: number; height: number } | null } {
  const roots = ((tree as { roots?: TreeNode[] } | null)?.roots ?? []).filter((node) => node && typeof node === 'object');
  const elements: SimulatorElement[] = [];
  const visit = (node: TreeNode, depth: number) => {
    const f = node.frame ?? {};
    elements.push({
      depth,
      role: text(node.type, node.role) || 'Element',
      label: text(node.AXLabel, node.text, node.title, node.placeholder).slice(0, 2000),
      identifier: text(node.AXUniqueId, node.AXIdentifier).slice(0, 500),
      value: text(node.AXValue).slice(0, 2000),
      frame: [f.x ?? 0, f.y ?? 0, f.width ?? 0, f.height ?? 0],
    });
    for (const child of node.children ?? []) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  // The screen is what all roots cover together: iOS can list a widget or a sheet before the app.
  let width = 0;
  let height = 0;
  for (const root of roots) {
    const f = root.frame ?? {};
    width = Math.max(width, (f.x ?? 0) + (f.width ?? 0));
    height = Math.max(height, (f.y ?? 0) + (f.height ?? 0));
  }
  return { elements, screen: width && height ? { width, height } : null };
}
