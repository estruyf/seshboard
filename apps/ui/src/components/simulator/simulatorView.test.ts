import { describe, expect, it } from 'vitest';
import type { Simulator, SimulatorHelperState, SimulatorSetup } from '@seshboard/protocol/client';
import { chooseSimulator, heldByOther, panelSetupRows, heldByPerson, helperProgressLine, noSimulatorsLine, panelBody, setupProblems, setupRows, simulatorLabel } from './simulatorView.ts';

const sim = (id: string, rest: Partial<Simulator> = {}): Simulator => ({ id, platform: 'ios', name: id, os: 'iOS 27.2', booted: false, busy: null, heldBy: null, ...rest });
const helper = (rest: Partial<SimulatorHelperState> = {}): SimulatorHelperState => ({ status: 'running', version: '0.2.1', progress: null, error: null, ...rest });
const setup = (rest: Partial<SimulatorSetup> = {}): SimulatorSetup => ({ xcode: '27.0', androidSdk: '/sdk', helper: helper(), ...rest });

describe('simulatorLabel', () => {
  it('adds the OS when it is known', () => {
    expect(simulatorLabel({ name: 'iPhone 17 Pro', os: 'iOS 27.2' })).toBe('iPhone 17 Pro · iOS 27.2');
    expect(simulatorLabel({ name: 'Pixel 8', os: '' })).toBe('Pixel 8');
  });
});

describe('chooseSimulator', () => {
  const list = [sim('a'), sim('b', { booted: true }), sim('c', { booted: true, heldBy: { sessionId: 's1', title: 'T' } })];

  it('keeps the simulator the session picked, booted or not', () => {
    expect(chooseSimulator(list, 'a', 's1')?.id).toBe('a');
  });

  it('prefers a booted simulator the session holds, then the first booted one', () => {
    expect(chooseSimulator(list, null, 's1')?.id).toBe('c');
    expect(chooseSimulator(list, null, 's2')?.id).toBe('b');
  });

  it('follows one that is booting, and forgets a pick that is gone', () => {
    expect(chooseSimulator([sim('a'), sim('b', { busy: 'booting' })], null, 's1')?.id).toBe('b');
    expect(chooseSimulator(list, 'gone', 's2')?.id).toBe('b');
  });

  it('is null when none is booted', () => {
    expect(chooseSimulator([sim('a')], null, 's1')).toBeNull();
    expect(chooseSimulator([], 'a', 's1')).toBeNull();
  });
});

describe('panelBody', () => {
  it('shows the screen of a booted simulator, the boot under way, or the list', () => {
    expect(panelBody(sim('a', { booted: true }))).toBe('screen');
    expect(panelBody(sim('a', { booted: true, busy: 'shutting-down' }))).toBe('screen');
    expect(panelBody(sim('a', { busy: 'booting' }))).toBe('booting');
    expect(panelBody(sim('a'))).toBe('choose');
    expect(panelBody(null)).toBe('choose');
  });
});

describe('heldByOther', () => {
  it('names another session that holds it, not this one', () => {
    const held = sim('a', { heldBy: { sessionId: 's1', title: 'Fix login' } });
    expect(heldByOther(held, 's2')).toEqual({ sessionId: 's1', title: 'Fix login' });
    expect(heldByOther(held, 's1')).toBeNull();
    expect(heldByOther(sim('a'), 's1')).toBeNull();
    expect(heldByOther(null, 's1')).toBeNull();
  });

  it('is not another session when you hold it yourself: agents wait', () => {
    const yours = sim('a', { heldBy: { sessionId: 'person', title: 'you, in the Simulator panel' } });
    expect(heldByPerson(yours)).toBe(true);
    expect(heldByOther(yours, 's1')).toBeNull();
    expect(heldByPerson(sim('a', { heldBy: { sessionId: 's1', title: 'T' } }))).toBe(false);
    expect(heldByPerson(null)).toBe(false);
  });
});

describe('setupRows', () => {
  it('has a row for Xcode on a Mac only', () => {
    expect(setupRows(setup(), 'darwin').map((r) => r.id)).toEqual(['xcode', 'android', 'helper']);
    expect(setupRows(setup({ xcode: null }), 'win32').map((r) => r.id)).toEqual(['android', 'helper']);
  });

  it('says what each one is and has nothing to fix when all is there', () => {
    const rows = setupRows(setup(), 'darwin');
    expect(rows.map((r) => r.state)).toEqual(['27.0', '/sdk', 'Ready 0.2.1']);
    expect(setupProblems(rows)).toEqual([]);
  });

  it('shows the version without repeating the name Xcode', () => {
    expect(setupRows(setup({ xcode: 'Xcode 27.0' }), 'darwin')[0]!.state).toBe('27.0');
  });

  it('says how to fix a missing Xcode and Android SDK', () => {
    const problems = setupProblems(setupRows(setup({ xcode: null, androidSdk: null }), 'darwin'));
    expect(problems.map((r) => [r.id, r.state])).toEqual([['xcode', 'Not installed'], ['android', 'Not found']]);
    expect(problems[0]!.fix).toMatch(/App Store/);
    expect(problems[1]!.fix).toMatch(/ANDROID_HOME/);
  });

  it('shows the download with its progress, as something under way and not a problem', () => {
    const rows = setupRows(setup({ helper: helper({ status: 'downloading', progress: 0.42 }) }), 'darwin');
    expect(rows.at(-1)).toMatchObject({ id: 'helper', ok: true, busy: true, state: 'Downloading 0.2.1… 42%', action: null });
    expect(setupProblems(rows).map((r) => r.id)).toEqual(['helper']);
    expect(setupRows(setup({ helper: helper({ status: 'starting' }) }), 'darwin').at(-1)).toMatchObject({ ok: true, busy: true, state: 'Starting…' });
  });

  it('offers the download for SimDeck that is missing', () => {
    expect(setupRows(setup({ helper: helper({ status: 'missing' }) }), 'darwin').at(-1)).toMatchObject({ ok: false, state: 'Not downloaded 0.2.1', action: 'download' });
  });

  it('shows why SimDeck failed, with a way to try again', () => {
    expect(setupRows(setup({ helper: helper({ status: 'failed', error: 'The download did not match its checksum.' }) }), 'darwin').at(-1)).toMatchObject({ ok: false, state: 'Failed', fix: 'The download did not match its checksum.', action: 'retry' });
    expect(setupRows(setup({ helper: helper({ status: 'failed', error: null }) }), 'darwin').at(-1)!.fix).toMatch(/didn't start/);
  });

  it('says SimDeck is not available where it cannot run', () => {
    expect(setupRows(setup({ helper: helper({ status: 'unsupported', error: 'No build for this CPU.' }) }), 'linux').at(-1)).toMatchObject({ ok: false, state: 'Not available here', fix: 'No build for this CPU.', action: null });
  });
});

describe('helperProgressLine', () => {
  it('says what SimDeck is doing while it is the reason for the wait', () => {
    expect(helperProgressLine(helper({ status: 'downloading', progress: 0.5 }))).toBe('Downloading SimDeck… 50%');
    expect(helperProgressLine(helper({ status: 'downloading', progress: null }))).toBe('Downloading SimDeck…');
    expect(helperProgressLine(helper({ status: 'starting' }))).toBe('Starting SimDeck…');
    expect(helperProgressLine(helper({ status: 'running' }))).toBeNull();
    expect(helperProgressLine(helper({ status: 'failed' }))).toBeNull();
    expect(helperProgressLine(undefined)).toBeNull();
  });
});

describe('noSimulatorsLine', () => {
  it('mentions Xcode on a Mac only', () => {
    expect(noSimulatorsLine('darwin')).toMatch(/Xcode/);
    expect(noSimulatorsLine('win32')).not.toMatch(/Xcode/);
  });
});

describe('panelSetupRows', () => {
  const missing = setupRows(setup({ xcode: null, androidSdk: null, helper: helper({ status: 'missing' }) }), 'darwin');
  const ids = (rows: ReturnType<typeof panelSetupRows>) => rows.map((r) => r.id);

  it('shows every missing piece when there are no simulators at all', () => {
    expect(ids(panelSetupRows(missing, []))).toEqual(['xcode', 'android', 'helper']);
  });

  it('leaves out the Android SDK where iOS simulators are listed, and Xcode where Android ones are', () => {
    expect(ids(panelSetupRows(missing, [{ platform: 'ios' }]))).toEqual(['xcode', 'helper']);
    expect(ids(panelSetupRows(missing, [{ platform: 'android' }]))).toEqual(['android', 'helper']);
    expect(ids(panelSetupRows(missing, [{ platform: 'ios' }, { platform: 'android' }]))).toEqual(['helper']);
  });
});
