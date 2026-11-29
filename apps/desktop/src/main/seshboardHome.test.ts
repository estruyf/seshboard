import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { seshboardHome } from './seshboardHome.ts';

describe('seshboardHome', () => {
  const home = join('/', 'Users', 'me');
  it('is ~/.seshboard for the installed app and ~/.seshboard-dev for a development build', () => {
    expect(seshboardHome({ home, packaged: true, env: {}, scriptedProfile: null })).toBe(join(home, '.seshboard'));
    expect(seshboardHome({ home, packaged: false, env: {}, scriptedProfile: null })).toBe(join(home, '.seshboard-dev'));
  });

  it('stays in the throwaway profile of a scripted run, never the real home folder', () => {
    const profile = join('/', 'tmp', 'seshboard-smoke-abc');
    expect(seshboardHome({ home, packaged: true, env: {}, scriptedProfile: profile })).toBe(join(profile, '.seshboard'));
  });

  it('takes SESHBOARD_HOME over everything, but only an absolute path', () => {
    expect(seshboardHome({ home, packaged: true, env: { SESHBOARD_HOME: '/srv/seshboard' }, scriptedProfile: '/tmp/p', platform: 'darwin' })).toBe('/srv/seshboard');
    expect(seshboardHome({ home, packaged: true, env: { SESHBOARD_HOME: 'D:\\seshboard' }, scriptedProfile: null, platform: 'win32' })).toBe('D:\\seshboard');
    expect(seshboardHome({ home, packaged: true, env: { SESHBOARD_HOME: 'relative/folder' }, scriptedProfile: null, platform: 'darwin' })).toBe(join(home, '.seshboard'));
  });
});
