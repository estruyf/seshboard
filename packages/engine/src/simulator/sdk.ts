import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import type { SimulatorKey } from '@seshboard/protocol';

/*
 * Finding the simulators on this computer without SimDeck: Xcode's `simctl` for iOS (macOS only) and the Android SDK's
 * `emulator` and `adb`. Seshboard boots and lists through these itself, so a simulator outlives SimDeck, and the
 * panel still lists what is there when SimDeck is missing. Pure parsers take the tools' output; the platform is a
 * parameter so the tests run anywhere.
 */

const pathFor = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix);

/**
 * The Android SDK folder: `ANDROID_HOME`, then `ANDROID_SDK_ROOT`, then where Android Studio puts it on this platform.
 * Null when none of them is a folder.
 */
export function androidSdkPath(env: Record<string, string | undefined>, platform: NodeJS.Platform, home: string, exists: (path: string) => boolean = existsSync): string | null {
  const path = pathFor(platform);
  const candidates = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT];
  if (platform === 'darwin') candidates.push(path.join(home, 'Library', 'Android', 'sdk'));
  else if (platform === 'win32') candidates.push(env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk') : path.join(home, 'AppData', 'Local', 'Android', 'Sdk'));
  else candidates.push(path.join(home, 'Android', 'Sdk'));
  return candidates.find((candidate): candidate is string => !!candidate && exists(candidate)) ?? null;
}

/** `adb` and `emulator` in an SDK folder. */
export function androidTools(sdk: string, platform: NodeJS.Platform): { adb: string; emulator: string } {
  const path = pathFor(platform);
  const exe = platform === 'win32' ? '.exe' : '';
  return { adb: path.join(sdk, 'platform-tools', `adb${exe}`), emulator: path.join(sdk, 'emulator', `emulator${exe}`) };
}

export interface FoundSimulator {
  id: string;
  platform: 'ios' | 'android';
  name: string;
  os: string;
  booted: boolean;
}

/**
 * The iPhones and iPads in `xcrun simctl list devices available --json`. Apple Watch, Apple TV and Vision Pro
 * simulators are left out: the panel is for phones and tablets.
 */
export function parseSimctlDevices(json: string): FoundSimulator[] {
  let parsed: { devices?: Record<string, Array<{ udid?: string; name?: string; state?: string; isAvailable?: boolean }>> };
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  const out: FoundSimulator[] = [];
  for (const [runtime, devices] of Object.entries(parsed.devices ?? {})) {
    const match = /SimRuntime\.iOS-(\d+)-(\d+)(?:-(\d+))?(?=-|$)/.exec(runtime);
    if (!match) continue;
    const os = `iOS ${match[1]}.${match[2]}${match[3] ? `.${match[3]}` : ''}`;
    for (const device of devices) {
      if (!device.udid || !device.name || device.isAvailable === false) continue;
      out.push({ id: device.udid, platform: 'ios', name: device.name, os, booted: device.state === 'Booted' });
    }
  }
  return out;
}

/** The emulator names in `emulator -list-avds`, without the log lines it sometimes prints first. */
export function parseAvdList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[A-Za-z0-9._-]+$/.test(line) && !/^(INFO|WARNING|ERROR)\b/.test(line));
}

/** The emulators `adb devices` lists as online: their serials (`emulator-5554`). */
export function parseAdbEmulators(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => /^(emulator-\d+)\s+device\b/.exec(line.trim())?.[1])
    .filter((serial): serial is string => !!serial);
}

/** The emulator's name from `adb -s <serial> emu avd name`, whose first line is the name and the second `OK`. */
export function parseAvdName(text: string): string | null {
  const first = text.split(/\r?\n/).map((line) => line.trim()).find((line) => line && line !== 'OK');
  return first && /^[A-Za-z0-9._-]+$/.test(first) ? first : null;
}

/** "Android 16" style text from an emulator's `config.ini` (its system image's API level), or '' when unknown. */
export function androidOsFromConfig(configIni: string): string {
  const api = /^image\.sysdir\.1\s*=\s*system-images[\\/]android-(\d+(?:\.\d+)?)/m.exec(configIni)?.[1];
  return api ? `Android API ${api}` : '';
}

/** "Xcode 27.2" from `xcodebuild -version`, or null. */
export function parseXcodeVersion(text: string): string | null {
  return /^Xcode\s+([\d.]+)/m.exec(text)?.[0] ?? null;
}

/**
 * The emulator flags Seshboard boots with: no window (the panel shows the screen), gRPC on for SimDeck's video, shared
 * video memory as SimDeck's fallback, no audio. These are the flags SimDeck uses for its own boots, so it attaches the
 * same way. The console port picks the gRPC port (5554 → 8554), as SimDeck expects.
 */
export function emulatorArgs(avd: string, consolePort: number, platform: NodeJS.Platform): string[] {
  const grpc = consolePort + 3000;
  return ['-avd', avd, '-ports', `${consolePort},${consolePort + 1}`, '-grpc', String(grpc), '-share-vid', platform === 'darwin' ? '-qt-hide-window' : '-no-window', '-no-audio', '-gpu', 'host'];
}

/** The first free console port (even, 5554 to 5682) that no running emulator uses. */
export function freeConsolePort(running: string[]): number | null {
  const used = new Set(running.map((serial) => Number(/^emulator-(\d+)$/.exec(serial)?.[1])));
  for (let port = 5554; port <= 5682; port += 2) if (!used.has(port)) return port;
  return null;
}

/** The USB HID keyboard usage SimDeck's `key` action takes for each key. SimDeck maps these to Android's key codes itself. */
const HID_USAGE: Record<SimulatorKey, number> = { backspace: 42, delete: 76, enter: 40, tab: 43, escape: 41, left: 80, right: 79, up: 82, down: 81 };
export const hidUsage = (key: SimulatorKey): number => HID_USAGE[key];

/** The Android key code `adb shell input keyevent` takes for each key, for when SimDeck isn't running. */
const ANDROID_KEY: Record<SimulatorKey, number> = { backspace: 67, delete: 112, enter: 66, tab: 61, escape: 111, left: 21, right: 22, up: 19, down: 20 };
export const androidKeyCode = (key: SimulatorKey): number => ANDROID_KEY[key];
