import { describe, expect, it } from 'vitest';
import { androidKeyCode, androidOsFromConfig, androidSdkPath, androidTools, emulatorArgs, freeConsolePort, hidUsage, parseAdbEmulators, parseAvdList, parseAvdName, parseSimctlDevices, parseXcodeVersion } from './sdk.ts';

describe('androidSdkPath', () => {
  const only = (...paths: string[]) => (path: string) => paths.includes(path);

  it('takes ANDROID_HOME, then ANDROID_SDK_ROOT', () => {
    expect(androidSdkPath({ ANDROID_HOME: '/sdk/a', ANDROID_SDK_ROOT: '/sdk/b' }, 'linux', '/home/me', only('/sdk/a', '/sdk/b'))).toBe('/sdk/a');
    expect(androidSdkPath({ ANDROID_HOME: '/gone', ANDROID_SDK_ROOT: '/sdk/b' }, 'linux', '/home/me', only('/sdk/b'))).toBe('/sdk/b');
  });

  it('falls back to where Android Studio puts it on each platform', () => {
    expect(androidSdkPath({}, 'darwin', '/Users/me', only('/Users/me/Library/Android/sdk'))).toBe('/Users/me/Library/Android/sdk');
    expect(androidSdkPath({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, 'win32', 'C:\\Users\\me', only('C:\\Users\\me\\AppData\\Local\\Android\\Sdk'))).toBe('C:\\Users\\me\\AppData\\Local\\Android\\Sdk');
    expect(androidSdkPath({}, 'linux', '/home/me', only('/home/me/Android/Sdk'))).toBe('/home/me/Android/Sdk');
  });

  it('is null when there is none', () => {
    expect(androidSdkPath({}, 'darwin', '/Users/me', () => false)).toBeNull();
  });
});

describe('androidTools', () => {
  it('names the Windows tools with .exe', () => {
    expect(androidTools('C:\\sdk', 'win32')).toEqual({ adb: 'C:\\sdk\\platform-tools\\adb.exe', emulator: 'C:\\sdk\\emulator\\emulator.exe' });
    expect(androidTools('/sdk', 'darwin')).toEqual({ adb: '/sdk/platform-tools/adb', emulator: '/sdk/emulator/emulator' });
  });
});

describe('parseSimctlDevices', () => {
  const json = JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [
        { udid: 'A', name: 'iPhone 18 Pro', state: 'Booted', isAvailable: true },
        { udid: 'B', name: 'iPad Air', state: 'Shutdown', isAvailable: true },
        { udid: 'C', name: 'Broken', state: 'Shutdown', isAvailable: false },
      ],
      // A runtime for one device type, as Xcode 27 lists for the iPhone Duo.
      'com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4': [{ udid: 'D', name: 'iPhone Duo', state: 'Shutdown', isAvailable: true }],
      'com.apple.CoreSimulator.SimRuntime.watchOS-12-0': [{ udid: 'E', name: 'Apple Watch', state: 'Shutdown', isAvailable: true }],
    },
  });

  it('lists iPhones and iPads with their OS, booted or not', () => {
    expect(parseSimctlDevices(json)).toEqual([
      { id: 'A', platform: 'ios', name: 'iPhone 18 Pro', os: 'iOS 27.2', booted: true },
      { id: 'B', platform: 'ios', name: 'iPad Air', os: 'iOS 27.2', booted: false },
      { id: 'D', platform: 'ios', name: 'iPhone Duo', os: 'iOS 27.2', booted: false },
    ]);
  });

  it('gives nothing for output it can’t read', () => {
    expect(parseSimctlDevices('xcrun: error')).toEqual([]);
  });
});

describe('Android output', () => {
  it('reads emulator names, skipping log lines', () => {
    expect(parseAvdList('INFO    | Storing crashdata\nseshboard_spike\nPixel_8_API_36\n')).toEqual(['seshboard_spike', 'Pixel_8_API_36']);
  });

  it('reads the online emulators from adb devices', () => {
    expect(parseAdbEmulators('List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\nR58M\tdevice\n')).toEqual(['emulator-5554']);
  });

  it('reads an emulator’s name', () => {
    expect(parseAvdName('seshboard_spike\r\nOK\r\n')).toBe('seshboard_spike');
    expect(parseAvdName('KO: unknown command\n')).toBeNull();
  });

  it('reads the API level from config.ini', () => {
    expect(androidOsFromConfig('hw.lcd.width=1080\nimage.sysdir.1=system-images/android-36/google_apis/arm64-v8a/\n')).toBe('Android API 36');
    expect(androidOsFromConfig('image.sysdir.1=system-images\\android-36.1\\google_apis\\x86_64\\')).toBe('Android API 36.1');
    expect(androidOsFromConfig('')).toBe('');
  });

  it('boots without a window, with gRPC on the port SimDeck expects', () => {
    expect(emulatorArgs('seshboard_spike', 5556, 'darwin')).toEqual(['-avd', 'seshboard_spike', '-ports', '5556,5557', '-grpc', '8556', '-share-vid', '-qt-hide-window', '-no-audio', '-gpu', 'host']);
    expect(emulatorArgs('a', 5554, 'win32')).toContain('-no-window');
  });

  it('picks a console port no emulator uses', () => {
    expect(freeConsolePort([])).toBe(5554);
    expect(freeConsolePort(['emulator-5554', 'emulator-5556'])).toBe(5558);
  });
});

describe('parseXcodeVersion', () => {
  it('reads Xcode’s version', () => {
    expect(parseXcodeVersion('Xcode 27.2\nBuild version 27B52\n')).toBe('Xcode 27.2');
    expect(parseXcodeVersion('xcode-select: error: tool xcodebuild requires Xcode')).toBeNull();
  });
});

describe('keys', () => {
  const KEYS = ['backspace', 'delete', 'enter', 'tab', 'escape', 'left', 'right', 'up', 'down'] as const;

  it('maps each key to its USB HID usage, for SimDeck', () => {
    expect(KEYS.map(hidUsage)).toEqual([42, 76, 40, 43, 41, 80, 79, 82, 81]);
  });

  it('maps each key to its Android key code, for adb', () => {
    expect(KEYS.map(androidKeyCode)).toEqual([67, 112, 66, 61, 111, 21, 22, 19, 20]);
  });
});
