import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalInfo } from '@seshboard/protocol/client';

vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));
vi.mock('../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connecting' }) }));

const { terminalOwnerThere, useTerminals, waitForExit, waitForListed } = await import('./terminalsStore.ts');
const { useComputers } = await import('./computersStore.ts');

const terminal = (id: string, sessionId: string, exitCode: number | null = null) => ({ id, sessionId, kind: 'shell', title: 'zsh', cwd: '/w', pid: 1, cols: 80, rows: 24, exitCode, startedAt: 5 }) as TerminalInfo;
const HERE = terminal('t1', 's1');
const THERE = terminal('remote:pc:t1', 'remote:pc:s1');
const OTHER = terminal('remote:mac:t1', 'remote:mac:s1');
const ids = () => [...useTerminals.getState().terminals.keys()].sort();

describe('waiting for a terminal', () => {
  it('that was just started on another computer lasts until it is listed', async () => {
    const id = 'remote:pc:new';
    useTerminals.setState({ terminals: new Map() });
    expect(await waitForListed(id, 5)).toBe(false);
    const listed = waitForListed(id, 5_000);
    const info = { id, sessionId: 'remote:pc:s1', exitCode: null } as TerminalInfo;
    useTerminals.setState({ terminals: new Map([[id, info]]) });
    expect(await listed).toBe(true);
    const ended = waitForExit(id, 5_000);
    useTerminals.setState({ terminals: new Map([[id, { ...info, exitCode: 0 }]]) });
    expect(await ended).toBe(true);
  });
});

describe('the terminals of other computers in the store', () => {
  beforeEach(() => {
    useTerminals.setState({ terminals: new Map(), runs: new Map(), loadedThere: new Set() });
    const { setTerminals, setTerminalsThere } = useTerminals.getState();
    setTerminals([HERE]);
    setTerminalsThere('pc', [THERE]);
    setTerminalsThere('mac', [OTHER]);
  });

  it('each list replaces only its own computer’s, and keeps the others and their run times', () => {
    const { setTerminals, setTerminalsThere } = useTerminals.getState();
    expect(ids()).toEqual([OTHER.id, THERE.id, HERE.id].sort());
    setTerminals([]);
    expect(ids()).toEqual([OTHER.id, THERE.id].sort());
    setTerminalsThere('pc', []);
    expect(ids()).toEqual([OTHER.id]);
    expect(useTerminals.getState().runs.get(OTHER.id)).toEqual({ startedAt: 5, endedAt: null });
  });

  it('a session there has a panel once its computer’s list arrived, until it is refused', () => {
    expect(terminalOwnerThere('remote:pc:s1')).toBe('remote:pc:s1');
    expect(terminalOwnerThere('remote:new:s1')).toBeNull();
    expect(terminalOwnerThere('s1')).toBeNull();
    useTerminals.getState().setTerminalsThere('pc', null);
    expect(terminalOwnerThere('remote:pc:s1')).toBeNull();
    expect(ids()).toEqual([OTHER.id, HERE.id].sort());
  });

  it('a companion’s chat there has none', () => {
    useComputers.setState({ lists: new Map([['pc', { companions: [{ sessionId: 's1' }] } as never]]) });
    expect(terminalOwnerThere('remote:pc:s1')).toBeNull();
    expect(terminalOwnerThere('remote:pc:s2')).toBe('remote:pc:s2');
    useComputers.setState({ lists: new Map() });
  });
});
