import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { ChecksumError, fetchBytes, helperAsset, helperPath, installedHelper, installHelper, sha256, type HelperAsset } from './helper.ts';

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
  it('takes the fork release’s universal binary on macOS, for both processors', () => {
    expect(helperAsset('darwin', 'arm64')).toMatchObject({ url: expect.stringMatching(/DmitriyVdE\/SimDeck\/releases\/download\/.+\/simdeck-bin$/), name: 'simdeck-bin' });
    expect(helperAsset('darwin', 'x64')).toEqual(helperAsset('darwin', 'arm64'));
  });

  it('takes its own binary on Windows and Linux', () => {
    expect(helperAsset('win32', 'x64')).toMatchObject({ url: expect.stringMatching(/simdeck-bin-win32-x64\.exe$/), name: 'simdeck-bin.exe' });
    expect(helperAsset('linux', 'x64')).toMatchObject({ url: expect.stringMatching(/simdeck-bin-linux-x64$/), name: 'simdeck-bin' });
  });

  it('pins a checksum for each', () => {
    for (const [platform, arch] of [['darwin', 'arm64'], ['linux', 'x64'], ['win32', 'x64']] as const) expect(helperAsset(platform, arch)!.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('has none where SimDeck has no build', () => {
    expect(helperAsset('linux', 'arm64')).toBeNull();
    expect(helperAsset('win32', 'arm64')).toBeNull();
  });
});

describe('installHelper', () => {
  const content = 'a simdeck binary';
  const fileAsset: HelperAsset = { url: 'https://example.test/simdeck-bin', sha256: sha256(Buffer.from(content)), name: 'simdeck-bin' };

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
