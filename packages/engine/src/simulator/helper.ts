import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

/*
 * SimDeck (github.com/NativeScript/SimDeck, MIT), the helper the Simulator panel runs: it reads a simulator's screen,
 * sends taps and keys and reads its accessibility tree (docs/simulator.md). Seshboard downloads one pinned version on
 * first use, checks it against the checksum written here and never runs anything else. A new version means new
 * checksums in this file.
 *
 * macOS gets the universal binary from SimDeck's GitHub release, which nStudio signs and notarizes. Windows and Linux
 * get theirs out of the npm package until the releases carry them (NativeScript/SimDeck#96).
 */

export const SIMDECK_VERSION = '0.2.1';

export type HelperAsset =
  /** A file to download as it is. */
  | { kind: 'file'; url: string; sha256: string; name: string }
  /**
   * One file out of a gzipped tarball (an npm package). `tarballSha256` is checked before anything is unpacked,
   * `sha256` is the file's.
   */
  | { kind: 'tarball'; url: string; tarballSha256: string; entry: string; sha256: string; name: string };

const NPM_TARBALL = `https://registry.npmjs.org/simdeck/-/simdeck-${SIMDECK_VERSION}.tgz`;
const NPM_TARBALL_SHA256 = 'ed3e7dd48ae597dd6ffa1f7656e4e94e4af72157eae1586587d858110f587efb';
/** No download is bigger than this (the npm package is 60 MB): a bad mirror can't fill the engine's memory. */
export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

/** The binary for this platform and processor, or null where SimDeck has none (Linux on ARM, Windows on ARM). */
export function helperAsset(platform: NodeJS.Platform, arch: string): HelperAsset | null {
  if (platform === 'darwin') {
    return {
      kind: 'file',
      url: `https://github.com/NativeScript/SimDeck/releases/download/simdeck-v${SIMDECK_VERSION}/simdeck-bin`,
      sha256: '940a4560d0b46b0b09d06d0d993e0a9faa3cbb29bc70e572afbcc7955e469274',
      name: 'simdeck-bin',
    };
  }
  if (platform === 'linux' && arch === 'x64') {
    return { kind: 'tarball', url: NPM_TARBALL, tarballSha256: NPM_TARBALL_SHA256, entry: 'package/build/simdeck-bin-linux-x64', sha256: 'ec7b98e38b7ca1aad981a25bcd2332fe5a9b769982ce32efb161b8098eec530e', name: 'simdeck-bin' };
  }
  if (platform === 'win32' && arch === 'x64') {
    return { kind: 'tarball', url: NPM_TARBALL, tarballSha256: NPM_TARBALL_SHA256, entry: 'package/build/simdeck-bin-win32-x64.exe', sha256: '25fbe08a92643cb4e0cc089b2365da030abf6e537bfccaedf787535580033f95', name: 'simdeck-bin.exe' };
  }
  return null;
}

/** Why there is no helper here, for the panel and Settings. */
export function unsupportedReason(platform: NodeJS.Platform, arch: string): string {
  return `SimDeck has no build for ${platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux'} on ${arch} yet.`;
}

export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/**
 * One file's bytes out of a gzipped tar (ustar, as npm packs), or null when it isn't there. Enough tar for npm
 * packages: regular files with names up to 255 characters (the ustar prefix), and GNU long names.
 */
export function fileFromTarball(tgz: Uint8Array, entry: string): Uint8Array | null {
  const tar = gunzipSync(tgz, { maxOutputLength: MAX_DOWNLOAD_BYTES });
  let offset = 0;
  let longName: string | null = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) return null;
    const text = (from: number, length: number) => header.subarray(from, from + length).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(text(124, 12).trim() || '0', 8);
    const type = text(156, 1);
    const prefix = text(345, 155);
    const name = longName ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
    longName = null;
    const start = offset + 512;
    const body = tar.subarray(start, start + size);
    if (type === 'L') longName = body.toString('utf8').replace(/\0.*$/s, '');
    else if ((type === '0' || type === '') && name === entry) return new Uint8Array(body);
    offset = start + Math.ceil(size / 512) * 512;
  }
  return null;
}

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
  if (asset.kind === 'tarball' && sha256(bytes) !== asset.tarballSha256) throw new ChecksumError();
  const file = asset.kind === 'file' ? bytes : fileFromTarball(bytes, asset.entry);
  if (!file) throw new Error(`SimDeck ${SIMDECK_VERSION}'s package has no ${asset.kind === 'tarball' ? asset.entry : asset.name}.`);
  if (sha256(file) !== asset.sha256) throw new ChecksumError();
  const path = helperPath(dataDir, asset);
  mkdirSync(dirname(path), { recursive: true });
  // Written next to it and renamed, so a half-written file never has the binary's name.
  const partial = `${path}.partial`;
  writeFileSync(partial, file);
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
