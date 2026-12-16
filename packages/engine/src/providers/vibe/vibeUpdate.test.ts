import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { posix, win32 } from 'node:path';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderUpdateState } from '@seshboard/protocol';
import { appStateFake } from '../../system/testing.ts';
import { detectVibeInstall, uvCandidates, vibeUpdater, type VibeUpdaterOptions } from './vibeUpdate.ts';

describe('uvCandidates', () => {
  it('looks on the PATH first, then ~/.local/bin, in this platform shape', () => {
    expect(uvCandidates({ PATH: '/usr/local/bin:/usr/bin' }, '/Users/me', 'darwin')).toEqual(['/usr/local/bin/uv', '/usr/bin/uv', '/Users/me/.local/bin/uv']);
    expect(uvCandidates({ Path: 'C:\\Program Files\\uv;C:\\Windows' }, 'C:\\Users\\me', 'win32')).toEqual(['C:\\Program Files\\uv\\uv.exe', 'C:\\Windows\\uv.exe', 'C:\\Users\\me\\.local\\bin\\uv.exe']);
    // A PATH entry that is there twice, or empty, still leaves ~/.local/bin.
    expect(uvCandidates({ PATH: '/usr/bin:/usr/bin' }, '/Users/me', 'darwin')).toEqual(['/usr/bin/uv', '/Users/me/.local/bin/uv']);
    expect(uvCandidates({ PATH: '' }, '/Users/me', 'darwin')).toEqual(['/Users/me/.local/bin/uv']);
  });
});

describe('detectVibeInstall', () => {
  /**
   * An executable `uv` (or `uv.exe`) where the detector looks for it. On a machine of the other platform the made-up
   * path keeps its own separators, so the file is created at exactly the path `win32.join` (or `posix.join`) builds.
   */
  function uvIn(home: string, subdir: string[], platform: NodeJS.Platform): string {
    const { join: joinPath } = platform === 'win32' ? win32 : posix;
    mkdirSync(joinPath(home, ...subdir), { recursive: true });
    const exe = joinPath(home, ...subdir, platform === 'win32' ? 'uv.exe' : 'uv');
    writeFileSync(exe, '#!/bin/sh\n');
    // macOS and Linux check the mode for X_OK, even for a Windows name in a made-up folder.
    chmodSync(exe, 0o755);
    return exe;
  }

  it('updates with uv tool upgrade mistral-vibe, through the uv it finds on the PATH', () => {
    const dir = join(tmpdir(), `seshboard-vibe-update-${Math.floor(Math.random() * 1e9)}`);
    const exe = uvIn(dir, [], process.platform);
    expect(detectVibeInstall({ PATH: dir }, '/Users/me', process.platform)).toEqual({ method: 'native', cask: null, command: 'uv tool upgrade mistral-vibe', run: { file: exe, args: ['tool', 'upgrade', 'mistral-vibe'] } });
  });

  it("finds uv in ~/.local/bin, where uv tool install puts it, and the engine's PATH may not have it", () => {
    const home = join(tmpdir(), `seshboard-vibe-update-home-${Math.floor(Math.random() * 1e9)}`);
    const exe = uvIn(home, ['.local', 'bin'], process.platform);
    expect(detectVibeInstall({ PATH: '' }, home, process.platform)).toEqual({ method: 'native', cask: null, command: 'uv tool upgrade mistral-vibe', run: { file: exe, args: ['tool', 'upgrade', 'mistral-vibe'] } });
  });

  it('without a uv to run, on any platform, shows the command and says what to add', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      const info = detectVibeInstall({ PATH: join(tmpdir(), `seshboard-vibe-empty-${Math.floor(Math.random() * 1e9)}`) }, join(tmpdir(), `seshboard-vibe-nohome-${Math.floor(Math.random() * 1e9)}`), platform);
      expect(info).toMatchObject({ method: 'native', command: 'uv tool upgrade mistral-vibe', run: null });
      expect(info.failureHint).toContain('uv');
    }
  });
});

describe('vibeUpdater', () => {
  /** A `vibe` at `installed`, updated by the `uv` in the made-up home's ~/.local/bin, whose newest is `latest` on PyPI. */
  function setup(installed: string, latest: string, extra: Partial<VibeUpdaterOptions> = {}) {
    let version = installed;
    const states: ProviderUpdateState[] = [];
    const ran: string[] = [];
    const asked: string[] = [];
    const home = join(tmpdir(), `seshboard-vibe-updater-${Math.floor(Math.random() * 1e9)}`);
    const bin = join(home, '.local', 'bin');
    mkdirSync(bin, { recursive: true });
    // The updater looks for uv.exe on Windows (uvCandidates), so the fake one takes this platform's name.
    const uv = join(bin, process.platform === 'win32' ? 'uv.exe' : 'uv');
    writeFileSync(uv, '#!/bin/sh\n');
    chmodSync(uv, 0o755);
    const updater = vibeUpdater({
      store: appStateFake(),
      binary: async () => ({ path: '/Users/me/.local/bin/vibe', version, appServer: null }),
      home,
      env: async () => ({ PATH: '' }),
      ready: Promise.resolve(),
      onChange: (state) => states.push(state),
      log: () => {},
      latest: async (method) => (asked.push(method), latest),
      run: async (file, args, _env, onOutput) => {
        ran.push([file, ...args].join(' '));
        onOutput('Updated mistral-vibe\n');
        version = latest;
        return { exitCode: 0 };
      },
      ...extra,
    });
    return { updater, ran, asked, uv };
  }

  it('finds a newer version on PyPI and updates with uv tool upgrade, in the profile', async () => {
    const { updater, ran, asked, uv } = setup('3.2.0', '3.2.4');
    await updater.check();
    expect(updater.state).toMatchObject({ provider: 'vibe', name: 'Mistral Vibe', status: 'available', method: 'native', command: 'uv tool upgrade mistral-vibe', installedVersion: '3.2.0', latestVersion: '3.2.4', canUpdate: true });
    expect(asked).toEqual(['native']);
    await updater.update();
    expect(ran).toEqual([`${uv} tool upgrade mistral-vibe`]);
    expect(updater.state).toMatchObject({ status: 'updated', installedVersion: '3.2.4', updatedTo: '3.2.4' });
  });

  it('is up to date when nothing is newer and missing without vibe', async () => {
    const current = setup('3.2.4', '3.2.4');
    await current.updater.check();
    expect(current.updater.state).toMatchObject({ status: 'up-to-date', latestVersion: '3.2.4' });
    const missing = setup('3.2.4', '3.2.4', { binary: async () => null });
    await missing.updater.check();
    expect(missing.updater.state.status).toBe('missing');
  });
});
