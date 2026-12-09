import { appendFileSync } from 'node:fs';
import { join, posix, win32 } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { SimulatorServiceDeps, SimulatorSystem } from './simulators.ts';

/*
 * A made-up Android emulator for the smoke test and the screenshots (`SESHBOARD_STUB_SIMULATOR`): the Simulator panel
 * and the agent tools run against it, so a scripted run never boots a real simulator, never runs the user's `adb` and
 * never downloads SimDeck. It answers the few `emulator` and `adb` commands the service runs, draws a screen whose
 * colour changes with each input (so a step can see the picture refresh), and writes every input to `log` for the
 * step to read.
 */

export const DEMO_AVD = 'Demo_Pixel';
const DEMO_HOME = '/seshboard-demo-simulator-home';

/** A plain PNG of one colour. */
export function solidPng(width: number, height: number, [r, g, b]: [number, number, number]): Uint8Array {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (data: Buffer) => {
    let c = 0xffffffff;
    for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const COLOURS: Array<[number, number, number]> = [
  [52, 86, 139],
  [44, 122, 96],
  [148, 92, 46],
  [110, 66, 140],
];

/**
 * The engine's `simulator` option for a scripted run: the made-up emulator, and no SimDeck. It brings its own empty
 * environment: the real one's `ANDROID_HOME`, `ANDROID_SDK_ROOT` or `LOCALAPPDATA` (always set on Windows) would point
 * the SDK lookup at a real folder instead of the made-up one, and the emulator would never be listed.
 */
export function demoSimulatorOptions(platform: NodeJS.Platform, log: string | undefined): Pick<SimulatorServiceDeps, 'system' | 'home' | 'noHelper' | 'env'> {
  const path = platform === 'win32' ? win32 : posix;
  const home = platform === 'win32' ? 'C:\\seshboard-demo-simulator-home' : DEMO_HOME;
  const sdk = platform === 'darwin' ? path.join(home, 'Library', 'Android', 'sdk') : platform === 'win32' ? path.join(home, 'AppData', 'Local', 'Android', 'Sdk') : path.join(home, 'Android', 'Sdk');
  let booted = false;
  let inputs = 0;
  const record = (line: string) => {
    inputs++;
    if (log) appendFileSync(log, `${line}\n`);
  };
  const system: SimulatorSystem = {
    run: async (file, args) => {
      const tool = path.basename(file).replace(/\.exe$/, '');
      const line = args.join(' ');
      if (tool === 'xcodebuild' || tool === 'xcrun') return { code: 1, stdout: '', stderr: 'not in a demo run' };
      if (tool === 'emulator' && line === '-list-avds') return { code: 0, stdout: `${DEMO_AVD}\n` };
      if (tool !== 'adb') return { code: 0, stdout: '' };
      if (line === 'devices') return { code: 0, stdout: `List of devices attached\n${booted ? 'emulator-5554\tdevice\n' : ''}` };
      if (line.endsWith('emu avd name')) return { code: 0, stdout: `${DEMO_AVD}\nOK\n` };
      if (line.endsWith('getprop sys.boot_completed')) return { code: 0, stdout: booted ? '1\n' : '' };
      if (line.endsWith('wm size')) return { code: 0, stdout: 'Physical size: 1080x2400\n' };
      if (line.endsWith('emu kill')) {
        booted = false;
        record('emu kill');
        return { code: 0, stdout: 'OK\n' };
      }
      const input = /shell (input .*|am start .*|monkey .*)$/.exec(line)?.[1];
      if (input) record(input);
      return { code: 0, stdout: '' };
    },
    // The screen: its colour moves on with each input.
    runBytes: async () => solidPng(108, 240, COLOURS[inputs % COLOURS.length]!),
    spawnDetached: (file, args) => {
      if (path.basename(file).replace(/\.exe$/, '') === 'emulator' && args.includes(DEMO_AVD)) {
        booted = true;
        record('boot');
      }
    },
    exists: (candidate) => candidate === sdk,
    readText: (file) => (file === join(home, '.android', 'avd', `${DEMO_AVD}.avd`, 'config.ini') ? 'image.sysdir.1=system-images/android-36/google_apis/x86_64/\n' : null),
  };
  return { system, home, noHelper: 'SimDeck is off in scripted runs.', env: async () => ({}) };
}
