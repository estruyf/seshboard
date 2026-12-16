import { describe, expect, it } from 'vitest';
import { RemoteAutomation, type Trigger } from '@seshboard/protocol';
import { phoneMayResume, remoteAutomation, scrubPaths } from './remoteAutomation.ts';

const HOME = '/Users/elio';
const WIN_HOME = 'C:\\Users\\Elio';

describe('taking folders out of what goes to the phone', () => {
  it('replaces the home folder and every absolute path', () => {
    expect(scrubPaths("ENOENT: no such file or directory, open '/Users/elio/work/web/.git/config'", HOME)).toBe("ENOENT: no such file or directory, open '<path>'");
    expect(scrubPaths('git failed in /srv/builds/web/app and /tmp/x.', HOME)).toBe('git failed in <path> and <path>.');
    expect(scrubPaths('cannot read ~/.config/gh/hosts.yml', HOME)).toBe('cannot read <path>');
    // The home folder, even where it has a space in it.
    expect(scrubPaths('open /Users/Elio Struyf/x/y failed', '/Users/Elio Struyf')).toBe('open <path> failed');
  });

  it('does it for Windows paths too, with either slash', () => {
    expect(scrubPaths('open C:\\Users\\Elio\\work\\web failed', WIN_HOME)).toBe('open <path> failed');
    expect(scrubPaths('open c:/users/elio/work/web failed', WIN_HOME)).toBe('open <path> failed');
    expect(scrubPaths('open D:\\builds\\web\\a.txt failed', WIN_HOME)).toBe('open <path> failed');
    expect(scrubPaths('open \\\\fileserver\\share\\web failed', WIN_HOME)).toBe('open <path> failed');
  });

  it('leaves words, URLs and other users\' names alone', () => {
    expect(scrubPaths('gh: HTTP 403 for https://api.github.com/repos/a/b, try and/or again', HOME)).toBe('gh: HTTP 403 for https://api.github.com/repos/a/b, try and/or again');
    expect(scrubPaths('GraphQL: Could not resolve to a Repository', HOME)).toBe('GraphQL: Could not resolve to a Repository');
    expect(scrubPaths('/Users/elio2/x is not yours', HOME)).toBe('<path> is not yours');
  });

  it('reads a ~ without a slash after it as a word, not the home folder', () => {
    expect(scrubPaths('GitHub asked to slow down, retry in ~60s', HOME)).toBe('GitHub asked to slow down, retry in ~60s');
    expect(scrubPaths('about ~ 3 minutes', HOME)).toBe('about ~ 3 minutes');
    expect(scrubPaths('cannot read ~\\AppData\\gh', WIN_HOME)).toBe('cannot read <path>');
  });

  it('takes only full paths out of a name', () => {
    expect(scrubPaths('Run /deploy on failure', HOME, { name: true })).toBe('Run /deploy on failure');
    expect(scrubPaths('Fix CI ~2x a day', HOME, { name: true })).toBe('Fix CI ~2x a day');
    expect(scrubPaths('Build /Users/elio/work/web', HOME, { name: true })).toBe('Build <path>');
    expect(scrubPaths('Build /srv/web/app', HOME, { name: true })).toBe('Build <path>');
    expect(scrubPaths('Build C:\\work\\web', WIN_HOME, { name: true })).toBe('Build <path>');
  });
});

const trigger = (over: Partial<Trigger> = {}): Trigger =>
  ({
    id: 't1',
    projectRoot: '/Users/elio/work/web',
    name: 'CI fails on main',
    source: { kind: 'ci', branch: null, workflows: [] },
    paused: false,
    pausedReason: null,
    failures: 0,
    lastError: null,
    blockedUntil: null,
    lastCheckedAt: 5,
    ...over,
  }) as Trigger;
const ON = { on: true, offSince: null, offUntil: null };
const input = (triggers: Trigger[], over: Partial<Parameters<typeof remoteAutomation>[0]> = {}) => ({ triggers, settings: { switch: ON }, projectSwitches: [], schedulesSwitch: ON, schedules: 2, projectName: () => 'Web', home: HOME, ...over });

describe("the phone's triggers", () => {
  it('names the project, never its folder, and takes paths out of the failure and the pause', () => {
    const list = remoteAutomation(input([trigger({ failures: 2, lastError: "open '/Users/elio/work/web/.git/config': permission denied", paused: true, pausedReason: 'gh broke in /Users/elio/work/web' })]));
    expect(list.triggers[0]).toMatchObject({ project: 'Web', lastError: "open '<path>': permission denied", pausedReason: 'gh broke in <path>' });
    const json = JSON.stringify(list);
    expect(json).not.toContain('/Users');
    expect(json).not.toContain('work/web');
    // What changes with every check stays out: the phone sends nothing new when only a check ran.
    expect(json).not.toContain('lastCheckedAt');
  });

  it('keeps a name as you typed it, and takes out only a full path', () => {
    const list = remoteAutomation(input([trigger({ name: 'Retry in ~60s: /deploy' }), trigger({ id: 't2', name: 'Watch /Users/elio/work/web' })]));
    expect(list.triggers.map((t) => t.name)).toEqual(['Retry in ~60s: /deploy', 'Watch <path>']);
  });

  it('says which switch holds a trigger, all triggers first', () => {
    const projectSwitches = [{ root: '/Users/elio/work/web', switch: { on: false, offSince: 1, offUntil: null } }];
    expect(remoteAutomation(input([trigger()], { projectSwitches })).triggers[0]!.held).toBe('project');
    expect(remoteAutomation(input([trigger()], { projectSwitches, settings: { switch: { on: false, offSince: 1, offUntil: null } } })).triggers[0]!.held).toBe('all');
    expect(remoteAutomation(input([trigger()])).triggers[0]!.held).toBeNull();
    // Outside its own active hours (tomorrow's weekday, all day): when it checks again.
    const now = Date.parse('2026-10-20T10:00:00');
    const tomorrow = { days: [(new Date(now).getDay() + 1) % 7], from: '00:00', to: '00:00' };
    expect(remoteAutomation({ ...input([trigger({ activeHours: tomorrow })]), now }).triggers[0]!.quietUntil).toBe(Date.parse('2026-10-21T00:00:00'));
    expect(remoteAutomation({ ...input([trigger()]), now }).triggers[0]!.quietUntil).toBeNull();
    // Its own hours go along, for the phone to show.
    expect(remoteAutomation(input([trigger({ activeHours: tomorrow })])).triggers[0]!.activeHours).toEqual(tomorrow);
    expect(remoteAutomation(input([trigger()])).triggers[0]!.activeHours).toBeNull();
  });

  it('always fits the contract: a long name is cut and a long list is capped', () => {
    const long = 'x'.repeat(5_000);
    const many = Array.from({ length: 700 }, (_, i) => trigger({ id: `t${i}`, name: long, lastError: long, pausedReason: long, failures: 1, paused: true }));
    const list = remoteAutomation(input(many, { projectName: () => long }));
    expect(list.triggers).toHaveLength(500);
    expect(RemoteAutomation.safeParse(list).success).toBe(true);
    expect(list.triggers[0]!.project.endsWith('…')).toBe(true);
    expect(list.triggers[0]!.project.length).toBe(200);
  });

  it("doesn't let the phone resume what an import paused", () => {
    expect(phoneMayResume({ paused: true, pausedReason: 'Imported. Check it, then resume' })).toBe(false);
    expect(phoneMayResume({ paused: true, pausedReason: null })).toBe(true);
    expect(phoneMayResume({ paused: true, pausedReason: 'gh is signed out' })).toBe(true);
  });
});
