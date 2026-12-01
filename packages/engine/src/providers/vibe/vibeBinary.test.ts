import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appServerCandidates, findVibe, parseVibeVersion, vibeCandidates } from './vibeBinary.ts';

describe('parseVibeVersion', () => {
  it('reads the version vibe --version prints', () => {
    expect(parseVibeVersion('vibe 3.2.0\n')).toBe('3.2.0');
    expect(parseVibeVersion('3.3.0-beta.1')).toBe('3.3.0-beta.1');
    expect(parseVibeVersion('something else')).toBeNull();
  });
});

describe('vibeCandidates', () => {
  it('looks on PATH first, then ~/.local/bin, where uv tool install puts it', () => {
    expect(vibeCandidates({ PATH: '/usr/bin:/home/me/.local/bin' }, '/home/me', 'darwin')).toEqual(['/usr/bin/vibe', '/home/me/.local/bin/vibe']);
  });

  it('looks for vibe.exe on Windows', () => {
    expect(vibeCandidates({ PATH: 'C:\\Windows;C:\\Tools' }, 'C:\\Users\\me', 'win32')).toEqual(['C:\\Windows\\vibe.exe', 'C:\\Tools\\vibe.exe', 'C:\\Users\\me\\.local\\bin\\vibe.exe']);
  });
});

describe('appServerCandidates', () => {
  it('looks beside the vibe it found first, then on PATH and in ~/.local/bin', () => {
    expect(appServerCandidates({ PATH: '/usr/bin' }, '/home/me', '/home/me/.local/bin/vibe', 'darwin')).toEqual([
      '/home/me/.local/bin/vibe-app-server',
      '/usr/bin/vibe-app-server',
    ]);
  });

  it('looks on its own when no vibe was found', () => {
    expect(appServerCandidates({ PATH: '/usr/bin' }, '/home/me', null, 'darwin')).toEqual(['/usr/bin/vibe-app-server', '/home/me/.local/bin/vibe-app-server']);
  });
});

describe('findVibe', () => {
  it('finds an executable vibe and the app-server beside it, with its version', async () => {
    if (process.platform === 'win32') return; // chmod's exec bit is POSIX's; the Windows spelling is covered by the candidates.
    const home = join(tmpdir(), `vibe-binary-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const bin = join(home, '.local', 'bin');
    mkdirSync(bin, { recursive: true });
    const vibe = join(bin, 'vibe');
    writeFileSync(vibe, '#!/bin/sh\necho "vibe 3.2.0"\n');
    chmodSync(vibe, 0o755);
    writeFileSync(join(bin, 'vibe-app-server'), '#!/bin/sh\n');
    chmodSync(join(bin, 'vibe-app-server'), 0o755);
    try {
      const found = await findVibe({ PATH: '/usr/bin:/bin' }, home, 'darwin');
      expect(found).toEqual({ path: vibe, version: '3.2.0', appServer: join(bin, 'vibe-app-server') });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('is null when vibe is not installed', async () => {
    const home = join(tmpdir(), `vibe-binary-none-${Date.now()}`);
    try {
      expect(await findVibe({ PATH: '' }, home, 'darwin')).toBeNull();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
