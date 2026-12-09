import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/*
 * SimDeck (github.com/NativeScript/SimDeck, MIT), the helper the Simulator panel runs: it reads a simulator's screen,
 * sends taps and keys and reads its accessibility tree (docs/simulator.md). Seshboard downloads one pinned version on
 * first use, checks it against the checksum written here and never runs anything else. A new version means new
 * checksums in this file.
 *
 * For now the binaries come from our fork's release (github.com/DmitriyVdE/SimDeck, the `seshboard` branch): SimDeck
 * 0.2.1 with fixes still open upstream (NativeScript/SimDeck#95 Android stream lag, #96 binaries for every platform,
 * #97 `SIMDECK_HOME`, #98 taps on a turned Android emulator). Its macOS binary is universal and ad-hoc signed, not
 * signed by nStudio; downloaded by the engine it carries no quarantine flag, so macOS runs it. Back to NativeScript's
 * releases once those are merged and released.
 */

export const SIMDECK_VERSION = '0.2.1-seshboard.3';

/** The release the binaries come from. */
const RELEASE = 'https://github.com/DmitriyVdE/SimDeck/releases/download/seshboard-v0.2.1-3';

/** A file to download as it is, with its checksum. */
export interface HelperAsset {
  url: string;
  sha256: string;
  /** Its name on disk. */
  name: string;
}

/** No download is bigger than this (the binaries are 30 to 60 MB): a bad mirror can't fill the engine's memory. */
export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

/** The binary for this platform and processor, or null where SimDeck has none (Linux on ARM, Windows on ARM). */
export function helperAsset(platform: NodeJS.Platform, arch: string): HelperAsset | null {
  if (platform === 'darwin') return { url: `${RELEASE}/simdeck-bin`, sha256: 'cd89f8630582b785f2890397d8d28f340686f947694b327ff444eac5316f5145', name: 'simdeck-bin' };
  if (platform === 'linux' && arch === 'x64') return { url: `${RELEASE}/simdeck-bin-linux-x64`, sha256: '14234ed1091428ed955879aa7e24ad6706b9724f4fd2beb3436474e2758cd8c0', name: 'simdeck-bin' };
  if (platform === 'win32' && arch === 'x64') return { url: `${RELEASE}/simdeck-bin-win32-x64.exe`, sha256: 'af6d0da5af9f88a8e113eb1e643a5b77d98221c55889aafc5bd02d4c60b2f794', name: 'simdeck-bin.exe' };
  return null;
}

/** Why there is no helper here, for the panel and Settings. */
export function unsupportedReason(platform: NodeJS.Platform, arch: string): string {
  return `SimDeck has no build for ${platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux'} on ${arch} yet.`;
}

export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** A download that doesn't match its pinned checksum: never run, and not downloaded again until the app restarts. */
export class ChecksumError extends Error {
  constructor() {
    super(`The SimDeck ${SIMDECK_VERSION} download doesn't match its checksum, so Seshboard won't run it.`);
  }
}

export interface InstallDeps {
  /** Downloads a URL's bytes; `progress` gets 0 to 1 when the size is known. */
  download(url: string, progress: (done: number) => void): Promise<Uint8Array>;
}

/** Where the pinned binary lives: `<dataDir>/simulator/simdeck/<version>/<name>`. */
export function helperPath(dataDir: string, asset: HelperAsset): string {
  return join(dataDir, 'simulator', 'simdeck', SIMDECK_VERSION, asset.name);
}

/** The binary's path when it is there and matches its checksum, else null. A wrong file is removed. */
export function installedHelper(dataDir: string, asset: HelperAsset): string | null {
  const path = helperPath(dataDir, asset);
  if (!existsSync(path)) return null;
  if (sha256(readFileSync(path)) === asset.sha256) return path;
  rmSync(path, { force: true });
  return null;
}

/** Downloads, checks and installs the binary; its path. Throws with a sentence for a person when it can't. */
export async function installHelper(dataDir: string, asset: HelperAsset, deps: InstallDeps, progress: (done: number) => void = () => {}): Promise<string> {
  const ready = installedHelper(dataDir, asset);
  if (ready) return ready;
  let bytes: Uint8Array;
  try {
    bytes = await deps.download(asset.url, progress);
  } catch (error) {
    throw new Error(`Couldn't download SimDeck ${SIMDECK_VERSION}: ${(error as Error).message}`);
  }
  if (sha256(bytes) !== asset.sha256) throw new ChecksumError();
  const path = helperPath(dataDir, asset);
  mkdirSync(dirname(path), { recursive: true });
  // Written next to it and renamed, so a half-written file never has the binary's name.
  const partial = `${path}.partial`;
  writeFileSync(partial, bytes);
  chmodSync(partial, 0o755);
  renameSync(partial, path);
  return path;
}

/**
 * `fetch` with progress, for `InstallDeps.download`. Gives up when nothing arrives for `stallMs` (a stalled
 * connection would otherwise hold every simulator call), and past `MAX_DOWNLOAD_BYTES`.
 */
export async function fetchBytes(url: string, progress: (done: number) => void, stallMs = 30_000): Promise<Uint8Array> {
  const controller = new AbortController();
  let stall = setTimeout(() => controller.abort(), stallMs);
  const alive = () => {
    clearTimeout(stall);
    stall = setTimeout(() => controller.abort(), stallMs);
  };
  try {
    const response = await fetch(url, { redirect: 'follow', signal: controller.signal });
    if (!response.ok || !response.body) throw new Error(`${response.status} ${response.statusText}`.trim());
    const total = Number(response.headers.get('content-length')) || 0;
    if (total > MAX_DOWNLOAD_BYTES) throw new Error('The download is larger than expected.');
    const chunks: Uint8Array[] = [];
    let received = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      received += value.length;
      if (received > MAX_DOWNLOAD_BYTES) throw new Error('The download is larger than expected.');
      chunks.push(value);
      if (total) progress(Math.min(1, received / total));
    }
    return Buffer.concat(chunks);
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The download stalled.');
    throw error;
  } finally {
    clearTimeout(stall);
  }
}
