import { describe, expect, it } from 'vitest';
import { deviceProfileRef, isProfileRef, oldProfileRef, parseProfileRef, sharedProfileRef } from './profileRef.ts';

const DEVICE = 'a2b1c3d4-0000-4000-8000-123456789abc';

describe('profile references', () => {
  it('name a shared profile, and read back', () => {
    const ref = sharedProfileRef('claude', 'work / été');
    expect(ref).toBe('seshboard-profile:claude/work%20%2F%20%C3%A9t%C3%A9');
    expect(parseProfileRef(ref)).toEqual({ kind: 'shared', tool: 'claude', sharedId: 'work / été', hashed: false });
  });

  it('name a profile of one device, and an old id, with the device or without', () => {
    expect(parseProfileRef(deviceProfileRef(DEVICE, 'default'))).toEqual({ kind: 'device', deviceId: DEVICE, profileId: 'default' });
    expect(parseProfileRef(oldProfileRef(DEVICE, 'default'))).toEqual({ kind: 'old', deviceId: DEVICE, profileId: 'default' });
    expect(parseProfileRef(oldProfileRef(null, 'default'))).toEqual({ kind: 'old', deviceId: null, profileId: 'default' });
  });

  it('always fit a profileId field, also for long names, and stay apart', () => {
    const long = sharedProfileRef('copilot', '日本語のとても長いプロフィール名'.repeat(3));
    expect(long.length).toBeLessThanOrEqual(100);
    expect(parseProfileRef(long)).toMatchObject({ kind: 'shared', tool: 'copilot', hashed: true });
    expect(long).not.toBe(sharedProfileRef('copilot', '日本語のとても長いプロフィール名'.repeat(2)));
    expect(deviceProfileRef(DEVICE, DEVICE).length).toBeLessThanOrEqual(100);
  });

  it('leave a plain profile id alone', () => {
    for (const id of ['default', DEVICE, '', null, undefined]) {
      expect(isProfileRef(id)).toBe(false);
      expect(parseProfileRef(id)).toBeNull();
    }
    expect(parseProfileRef('seshboard-profile:claude')).toBeNull();
    expect(parseProfileRef('seshboard-profile:claude/%E0%A4')).toBeNull();
  });
});
