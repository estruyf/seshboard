import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { ChecksumError, fetchBytes, fileFromTarball, helperAsset, helperPath, installedHelper, installHelper, sha256, type HelperAsset } from './helper.ts';

/** A ustar archive, as npm packs, with these files. */
function tarball(files: Record<string, string>): Uint8Array {
  const blocks: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const header = Buffer.alloc(512);
    const long = name.length > 100;
    header.write(long ? name.slice(name.lastIndexOf('/') + 1) : name, 0);
    header.write('0000644\0', 100);
    header.write(content.length.toString(8).padStart(11, '0') + '\0', 124);
    header.write('0', 156);
    header.write('ustar\0', 257);
    if (long) header.write(name.slice(0, name.lastIndexOf('/')), 345);
    header.write('        ', 148);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(header, Buffer.from(content), Buffer.alloc((512 - (content.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-simdeck-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('helperAsset', () => {
  it('takes the signed release binary on macOS, for both processors', () => {
    expect(helperAsset('darwin', 'arm64')).toMatchObject({ kind: 'file', name: 'simdeck-bin' });
    expect(helperAsset('darwin', 'x64')).toMatchObject({ kind: 'file' });
  });

  it('takes the npm package’s binary on Windows and Linux', () => {
    expect(helperAsset('win32', 'x64')).toMatchObject({ kind: 'tarball', entry: 'package/build/simdeck-bin-win32-x64.exe', name: 'simdeck-bin.exe' });
    expect(helperAsset('linux', 'x64')).toMatchObject({ kind: 'tarball', entry: 'package/build/simdeck-bin-linux-x64' });
  });

  it('has none where SimDeck has no build', () => {
    expect(helperAsset('linux', 'arm64')).toBeNull();
    expect(helperAsset('win32', 'arm64')).toBeNull();
  });
});

describe('fileFromTarball', () => {
  it('finds a file by its path, also one longer than 100 characters', () => {
    const long = `package/${'deep/'.repeat(22)}simdeck-bin`;
    const tgz = tarball({ 'package/package.json': '{}', 'package/build/simdeck-bin-linux-x64': 'linux binary', [long]: 'long one' });
    expect(Buffer.from(fileFromTarball(tgz, 'package/build/simdeck-bin-linux-x64')!).toString()).toBe('linux binary');
    expect(Buffer.from(fileFromTarball(tgz, long)!).toString()).toBe('long one');
    expect(fileFromTarball(tgz, 'package/build/missing')).toBeNull();
  });
});

describe('installHelper', () => {
  const content = 'a simdeck binary';
  const fileAsset: HelperAsset = { kind: 'file', url: 'https://example.test/simdeck-bin', sha256: sha256(Buffer.from(content)), name: 'simdeck-bin' };

  it('downloads, checks and installs it, runnable, then uses the installed one', async () => {
    const dataDir = tempDir();
    let downloads = 0;
    const deps = { download: async () => (downloads++, Buffer.from(content)) };
    const path = await installHelper(dataDir, fileAsset, deps);
    expect(path).toBe(helperPath(dataDir, fileAsset));
    expect(readFileSync(path, 'utf8')).toBe(content);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o111).not.toBe(0);
    await installHelper(dataDir, fileAsset, deps);
    expect(downloads).toBe(1);
  });

  it('takes the file out of a tarball whose own checksum matches', async () => {
    const dataDir = tempDir();
    const tgz = tarball({ 'package/build/simdeck-bin-linux-x64': content });
    const asset: HelperAsset = { kind: 'tarball', url: 'https://example.test/simdeck.tgz', tarballSha256: sha256(tgz), entry: 'package/build/simdeck-bin-linux-x64', sha256: sha256(Buffer.from(content)), name: 'simdeck-bin' };
    const path = await installHelper(dataDir, asset, { download: async () => tgz });
    expect(readFileSync(path, 'utf8')).toBe(content);
  });

  it('checks the tarball before unpacking anything', async () => {
    const asset: HelperAsset = { kind: 'tarball', url: 'https://example.test/simdeck.tgz', tarballSha256: '0'.repeat(64), entry: 'x', sha256: '0'.repeat(64), name: 'simdeck-bin' };
    // Not even gzip: unpacking it would throw something else than the checksum error.
    await expect(installHelper(tempDir(), asset, { download: async () => Buffer.from('not a tarball') })).rejects.toBeInstanceOf(ChecksumError);
  });

  it('refuses a download that doesn’t match the checksum, and leaves nothing behind', async () => {
    const dataDir = tempDir();
    await expect(installHelper(dataDir, fileAsset, { download: async () => Buffer.from('something else') })).rejects.toBeInstanceOf(ChecksumError);
    expect(existsSync(helperPath(dataDir, fileAsset))).toBe(false);
  });

  it('says so when the download fails', async () => {
    await expect(installHelper(tempDir(), fileAsset, { download: async () => Promise.reject(new Error('offline')) })).rejects.toThrow(/Couldn't download SimDeck .*offline/);
  });

  it('removes an installed file that changed', () => {
    const dataDir = tempDir();
    const path = helperPath(dataDir, fileAsset);
    return installHelper(dataDir, fileAsset, { download: async () => Buffer.from(content) }).then(() => {
      writeFileSync(path, 'tampered');
      expect(installedHelper(dataDir, fileAsset)).toBeNull();
      expect(existsSync(path)).toBe(false);
    });
  });
});

describe('fetchBytes', () => {
  it('gives up on a download that stalls', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Length': '1000' });
      res.write('a few bytes');
      // …and nothing more.
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    try {
      await expect(fetchBytes(`http://127.0.0.1:${port}/simdeck-bin`, () => {}, 300)).rejects.toThrow(/stalled/);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
