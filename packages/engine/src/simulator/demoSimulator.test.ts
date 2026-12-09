import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEMO_AVD, demoSimulatorOptions, solidPng } from './demoSimulator.ts';
import { pngSize, SimulatorService } from './simulators.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('solidPng', () => {
  it('is a PNG of the asked size', () => {
    expect(pngSize(solidPng(108, 240, [1, 2, 3]))).toEqual({ width: 108, height: 240 });
  });
});

describe('the made-up emulator', () => {
  for (const platform of ['darwin', 'win32', 'linux'] as const) {
    it(`lists, boots, takes input and shuts down without SimDeck (${platform})`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'sb-demo-sim-'));
      dirs.push(dir);
      const log = join(dir, 'inputs.log');
      // The real environment, as the engine gives it: the demo's own empty one must win over its SDK variables.
      const real = { ANDROID_HOME: '/real/sdk', ANDROID_SDK_ROOT: '/real/sdk', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' };
      const demo = demoSimulatorOptions(platform, log);
      const service = new SimulatorService({ dataDir: dir, platform, arch: 'x64', log: () => {}, onChange: () => {}, onHelper: () => {}, ...{ env: async () => real }, ...demo, home: demo.home! });
      expect(service.helperState()).toMatchObject({ status: 'unsupported', error: 'SimDeck is off in scripted runs.' });
      expect(await service.list()).toEqual([{ id: `android:${DEMO_AVD}`, platform: 'android', name: 'Demo Pixel', os: 'Android API 36', booted: false, busy: null, heldBy: null }]);
      expect((await service.boot(`android:${DEMO_AVD}`)).booted).toBe(true);
      const first = await service.screenshot(`android:${DEMO_AVD}`);
      await service.tap(`android:${DEMO_AVD}`, { x: 0.5, y: 0.5 });
      expect((await service.screenshot(`android:${DEMO_AVD}`)).png).not.toBe(first.png);
      await service.type(`android:${DEMO_AVD}`, 'hi');
      await service.shutdown(`android:${DEMO_AVD}`);
      expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['boot', 'input tap 540 1200', 'input text hi', 'emu kill']);
      await service.dispose();
    });
  }
});
