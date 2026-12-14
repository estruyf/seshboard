import { describe, expect, it } from 'vitest';
import { namedProfile } from './namedProfile.ts';

describe('namedProfile', () => {
  const win = { scripted: true, appData: 'C:\\Users\\me\\AppData\\Roaming', platform: 'win32' };
  const mac = { scripted: true, appData: '/Users/me/Library/Application Support', platform: 'darwin' };

  it('takes the folder a scripted run named, outside the app data folder', () => {
    expect(namedProfile({ ...win, named: 'C:\\Users\\me\\AppData\\Local\\Temp\\seshboard-smoke-profile-abc' })).toBe('C:\\Users\\me\\AppData\\Local\\Temp\\seshboard-smoke-profile-abc');
    expect(namedProfile({ ...mac, named: '/tmp/seshboard-smoke-profile-abc' })).toBe('/tmp/seshboard-smoke-profile-abc');
  });

  it('is only for a scripted run', () => {
    expect(namedProfile({ ...mac, scripted: false, named: '/tmp/seshboard-smoke-profile-abc' })).toBeNull();
  });

  it('refuses a relative folder, and none named', () => {
    expect(namedProfile({ ...mac, named: 'profile' })).toBeNull();
    expect(namedProfile({ ...win, named: '\\Temp\\profile' })).toBeNull();
    expect(namedProfile({ ...mac, named: undefined })).toBeNull();
  });

  it('never points into the app data folder, whatever the case or slashes on Windows', () => {
    expect(namedProfile({ ...win, named: 'C:\\Users\\me\\AppData\\Roaming\\Seshboard' })).toBeNull();
    expect(namedProfile({ ...win, named: 'c:/users/ME/appdata/roaming/seshboard' })).toBeNull();
    expect(namedProfile({ ...win, named: 'C:\\Users\\me\\AppData\\Roaming' })).toBeNull();
    expect(namedProfile({ ...mac, named: '/Users/me/Library/Application Support/Seshboard' })).toBeNull();
  });

  it('refuses any folder when the app data folder is unknown', () => {
    expect(namedProfile({ ...win, appData: undefined, named: 'C:\\Temp\\seshboard-smoke-profile-abc' })).toBeNull();
    expect(namedProfile({ ...win, appData: '', named: 'C:\\Temp\\seshboard-smoke-profile-abc' })).toBeNull();
  });
});
