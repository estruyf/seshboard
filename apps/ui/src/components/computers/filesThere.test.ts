import { beforeEach, describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT, REMOTE_FEATURE_TERMINALS, type Computer, type ComputersStatus, type RemoteSessions } from '@seshboard/protocol/client';
import { useComputers } from '../../state/computersStore.ts';
import { insideFolder } from '../files/touchedFiles.ts';
import { filesThereOf, givesFiles, nextReading, pathThere } from './filesThere.ts';

const computer = (over: Partial<Computer> = {}) => ({ id: 'pc', name: 'Studio Mac', state: 'connected', access: 'full', features: [REMOTE_FEATURE_TERMINALS, REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT], ...over }) as Computer;
const show = (over: Partial<Computer> = {}) =>
  useComputers.setState({ status: { computers: [computer(over)] } as unknown as ComputersStatus, lists: new Map([['pc', { sessions: [{ id: 's1' }, { id: 'old', readOnly: { resumeCommand: null } }] } as unknown as RemoteSessions]]) });

describe('the files of another computer', () => {
  beforeEach(() => show());

  it('are browsed only while it is connected and gives Full access', () => {
    expect(givesFiles(computer())).toBe(true);
    for (const over of [{ access: 'sessions' }, { access: null }, { features: [] }, { state: 'offline' }] as Array<Partial<Computer>>) expect(givesFiles(computer(over))).toBe(false);
  });

  it('are read again when a turn ends and when it is back, also while a turn runs', () => {
    const at = (ready: boolean, working: boolean) => ({ ready, working, version: 3 });
    expect(nextReading(at(true, true), true, false).version).toBe(4);
    expect(nextReading(at(false, true), true, true).version).toBe(4);
    expect(nextReading(at(false, false), true, false).version).toBe(4);
    for (const [ready, working] of [[true, true], [false, false], [false, true]] as const) expect(nextReading(at(true, false), ready, working).version).toBe(3);
    // Nothing changed: the same object, so the view doesn't draw again.
    const same = at(true, true);
    expect(nextReading(same, true, true)).toBe(same);
  });

  it('are asked for by a path from the session’s folder', () => {
    expect(pathThere('/src/a.ts')).toBe('src/a.ts');
    // A folder of the project called `~`, never the home folder there.
    expect(pathThere('/~/a.ts')).toBe('./~/a.ts');
    expect(pathThere('/src/~/a.ts')).toBe('src/~/a.ts');
    // What the panel shows as its folder is empty.
    expect(insideFolder('/src/a.ts', '')).toBe('src/a.ts');
  });

  it('belong to a remote row, with its message box, or say why not', () => {
    expect(filesThereOf('s1')).toBeNull();
    expect(filesThereOf('remote:pc:s1')).toEqual({ there: { computerId: 'pc', sessionId: 's1', draftKey: 'pc:session:s1' } });
    expect(filesThereOf('remote:pc:old')).toMatchObject({ there: { draftKey: null } });
    show({ access: 'sessions' });
    expect(filesThereOf('remote:pc:s1')).toMatchObject({ why: expect.stringContaining('Full access on Studio Mac') });
    expect(filesThereOf('remote:gone:s1')).toMatchObject({ why: expect.any(String) });
  });
});
