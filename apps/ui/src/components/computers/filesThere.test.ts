import { beforeEach, describe, expect, it } from 'vitest';
import { REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT, REMOTE_FEATURE_TERMINALS, type Computer, type ComputersStatus, type RemoteSessions } from '@seshboard/protocol/client';
import { useComputers } from '../../state/computersStore.ts';
import { insideFolder } from '../files/touchedFiles.ts';
import { filesThereOf, givesFiles, pathThere } from './filesThere.ts';

const computer = (over: Partial<Computer> = {}) => ({ id: 'pc', name: 'Studio Mac', state: 'connected', access: 'full', features: [REMOTE_FEATURE_TERMINALS, REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT], ...over }) as Computer;
const show = (over: Partial<Computer> = {}) =>
  useComputers.setState({ status: { computers: [computer(over)] } as unknown as ComputersStatus, lists: new Map([['pc', { sessions: [{ id: 's1' }, { id: 'old', readOnly: { resumeCommand: null } }] } as unknown as RemoteSessions]]) });

describe('the files of another computer', () => {
  beforeEach(() => show());

  it('are browsed only while it is connected and gives Full access', () => {
    expect(givesFiles(computer())).toBe(true);
    for (const over of [{ access: 'sessions' }, { access: null }, { features: [] }, { state: 'offline' }] as Array<Partial<Computer>>) expect(givesFiles(computer(over))).toBe(false);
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
