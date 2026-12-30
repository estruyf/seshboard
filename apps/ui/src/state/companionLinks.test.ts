import { describe, expect, it } from 'vitest';
import { resolveCompanion, type CompanionQuery, type LinkComputer } from './companionLinks.ts';
import type { RemoteCompanionEntry } from './remoteCompanions.ts';

const local = [
  { id: 'nova-id', name: 'Nova', sessionId: 's-nova' },
  { id: 'innie-here', name: 'Innie', sessionId: null },
];
const entry = (id: string, name: string, computerId: string, computerName: string, offline = false): RemoteCompanionEntry => ({
  key: `${computerId}:${id}`,
  id,
  name,
  computerId,
  computerName,
  mentionComputer: computerName,
  offline,
  paused: false,
  look: { name, appearance: 'initial', body: 'blob', color: 'violet' },
  rowId: `remote:${computerId}:chat-${id}`,
  own: null,
  started: [],
  waits: 0,
});
const remote = [entry('innie-id', 'Innie', 'm1', 'involv-elio'), entry('mark-id', 'Mark', 'm1', 'involv-elio'), entry('mark-old', 'Mark', 'm2', 'old-mac', true), entry('zed-id', 'Zed', 'm2', 'old-mac', true)];
const computers: LinkComputer[] = [
  { id: 'm1', name: 'involv-elio', connected: true },
  { id: 'm2', name: 'old-mac', connected: false },
];
const find = (query: Partial<CompanionQuery>) => resolveCompanion({ id: null, name: null, computer: null, ...query }, local, remote, computers);

describe('resolveCompanion', () => {
  it('finds one here by name, ignoring case, or by id', () => {
    expect(find({ name: 'nova' })).toMatchObject({ kind: 'local', companion: { id: 'nova-id' } });
    expect(find({ id: 'nova-id' })).toMatchObject({ kind: 'local', companion: { id: 'nova-id' } });
    // The id wins over a name that no longer matches; a name matches when the id doesn't (made again).
    expect(find({ id: 'nova-id', name: 'Renamed' })).toMatchObject({ kind: 'local', companion: { name: 'Nova' } });
    expect(find({ id: 'gone', name: 'Nova' })).toMatchObject({ kind: 'local', companion: { id: 'nova-id' } });
  });

  it('prefers the one here when a name is on both', () => {
    expect(find({ name: 'Innie' })).toMatchObject({ kind: 'local', companion: { id: 'innie-here' } });
  });

  it('finds another computer’s by name, by computer name or id, and by id', () => {
    expect(find({ name: 'INNIE', computer: 'Involv-Elio' })).toMatchObject({ kind: 'remote', entry: { key: 'm1:innie-id' } });
    expect(find({ name: 'Innie', computer: 'm1' })).toMatchObject({ kind: 'remote', entry: { key: 'm1:innie-id' } });
    expect(find({ id: 'innie-id', computer: 'm1' })).toMatchObject({ kind: 'remote', entry: { key: 'm1:innie-id' } });
    expect(find({ id: 'innie-id' })).toMatchObject({ kind: 'remote', entry: { key: 'm1:innie-id' } });
  });

  it('takes an id before a name, and never one of two computers with the same name', () => {
    const more = [{ id: 'm9', name: 'm1', connected: true }, ...computers, { id: 'm8', name: 'Involv-Elio', connected: true }];
    const among = (computer: string) => resolveCompanion({ id: null, name: 'Innie', computer }, local, remote, more);
    expect(among('m1')).toMatchObject({ kind: 'remote', entry: { key: 'm1:innie-id' } });
    expect(among('involv-elio')).toEqual({ kind: 'error', message: 'More than one paired computer is called "involv-elio". Give one another name in Settings › Remote.' });
  });

  it('takes a connected computer’s over an offline one’s when only the name is given', () => {
    expect(find({ name: 'Mark' })).toMatchObject({ kind: 'remote', entry: { computerId: 'm1' } });
  });

  it('says why when nothing opens', () => {
    expect(find({ name: 'Nobody' })).toEqual({ kind: 'error', message: 'None of your companions is called "Nobody".' });
    expect(find({ id: 'nope' })).toEqual({ kind: 'error', message: 'No companion has the id nope.' });
    expect(find({ name: 'Nova', computer: 'laptop' })).toEqual({ kind: 'error', message: 'No paired computer is called "laptop". Pair it in Settings › Remote.' });
    expect(find({ name: 'Nobody', computer: 'involv-elio' })).toEqual({ kind: 'error', message: 'involv-elio has no companion called "Nobody".' });
    expect(find({ name: 'Mark', computer: 'old-mac' })).toEqual({ kind: 'error', message: 'old-mac is offline. Open Mark once it is back.' });
    expect(find({ name: 'Zed' })).toEqual({ kind: 'error', message: 'old-mac is offline. Open Zed once it is back.' });
  });
});
