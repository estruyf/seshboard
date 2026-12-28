import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REMOTE_FEATURE_TERMINALS, type TerminalInfo } from '@seshboard/protocol/client';

vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));
vi.mock('../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connecting' }) }));

const { followTerminalsThere, forgetRefused, openTerminal, restartTerminal, terminalOwnerThere, typedElsewhere, useTerminals, waitForExit, waitForListed } = await import('./terminalsStore.ts');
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
    useTerminals.setState({ terminals: new Map(), runs: new Map(), loadedThere: new Set(), openFor: new Set(), active: new Map(), keysFor: null });
    useComputers.setState({ lists: new Map([['pc', { sessions: [{ id: 's1' }, { id: 's2' }], companions: [{ sessionId: 's2' }] } as never]]) });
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
    expect(terminalOwnerThere('remote:pc:s2')).toBeNull();
  });

  it('a run’s row there, or a session that left its list, has none: their panes have no panel', () => {
    expect(terminalOwnerThere('remote:pc:run-1')).toBeNull();
    expect(terminalOwnerThere('remote:pc:gone')).toBeNull();
  });

  it('go with their computer, also one whose id holds a colon', () => {
    const { setTerminalsThere } = useTerminals.getState();
    setTerminalsThere('pc', [THERE, terminal('remote:pc:a:b', 'remote:pc:s1')]);
    setTerminalsThere('pc', null);
    expect(ids()).toEqual([OTHER.id, HERE.id].sort());
  });

  it('close when their computer says no or is removed, not while it is away', () => {
    const computer = (id: string, over: object) => ({ id, name: id, state: 'connected', access: 'full', features: [REMOTE_FEATURE_TERMINALS], ...over }) as never;
    forgetRefused([computer('pc', { state: 'offline', access: null, features: [] }), computer('mac', {})]);
    expect([...useTerminals.getState().loadedThere]).toEqual(['pc', 'mac']);
    forgetRefused([computer('pc', { access: 'sessions' }), computer('mac', {})]);
    expect([...useTerminals.getState().loadedThere]).toEqual(['mac']);
    forgetRefused([]);
    expect(ids()).toEqual([HERE.id]);
  });

  it('keep when an action ended while other lists change', () => {
    const { setTerminals, setTerminalsThere } = useTerminals.getState();
    setTerminalsThere('mac', [{ ...OTHER, exitCode: 0 }]);
    const run = useTerminals.getState().runs.get(OTHER.id)!;
    expect(run.endedAt).not.toBeNull();
    setTerminals([]);
    setTerminalsThere('pc', []);
    expect(useTerminals.getState().runs.get(OTHER.id)).toEqual(run);
  });

  it('one that is opened there never comes in front of the one an open panel shows', () => {
    const { setTerminalsThere, togglePanel, setActive } = useTerminals.getState();
    const newer = { ...terminal('remote:pc:t2', 'remote:pc:s1'), startedAt: 9 };
    // Closed, the panel has no tab to keep: it opens on the newest.
    setTerminalsThere('pc', [THERE]);
    expect(useTerminals.getState().active.has('remote:pc:s1')).toBe(false);
    togglePanel('remote:pc:s1', true);
    setTerminalsThere('pc', [THERE, newer]);
    expect(useTerminals.getState().active.get('remote:pc:s1')).toBe(THERE.id);
    // One you opened is picked before the list that has it arrives, and stays.
    setTerminalsThere('pc', [THERE]);
    setActive('remote:pc:s1', newer.id);
    setTerminalsThere('pc', [THERE, newer]);
    expect(useTerminals.getState().active.get('remote:pc:s1')).toBe(newer.id);
    // Nor does another take its place.
    setTerminalsThere('pc', [THERE, newer, { ...newer, id: 'remote:pc:t3', startedAt: 12 }]);
    expect(useTerminals.getState().active.get('remote:pc:s1')).toBe(newer.id);
  });

  it('take the keys only for a panel you open or a tab you pick', () => {
    const { setTerminalsThere, togglePanel, setActive, giveKeys } = useTerminals.getState();
    const keysFor = () => useTerminals.getState().keysFor;
    togglePanel('remote:pc:s1', true);
    setTerminalsThere('pc', [THERE, terminal('remote:pc:t2', 'remote:pc:s1')]);
    expect(keysFor()).toBeNull();
    togglePanel('remote:pc:s1', false);
    togglePanel('remote:pc:s1');
    expect(keysFor()).toBe('remote:pc:s1');
    togglePanel('remote:pc:s1');
    expect(keysFor()).toBeNull();
    // A tab you open or pick takes them itself: the one it replaces is still in front until the list has the new one.
    setActive('remote:pc:s1', 'remote:pc:t9');
    expect(keysFor()).toBe('remote:pc:t9');
    togglePanel('remote:pc:s1', true);
    togglePanel('remote:pc:s1', false);
    expect(keysFor()).toBeNull();
    giveKeys('remote:pc:s1');
    expect(keysFor()).toBe('remote:pc:s1');
  });

  it('take no keys once you typed somewhere else', async () => {
    const { togglePanel, giveKeys } = useTerminals.getState();
    // The panel opened while its computer was away: no shell opens by itself later either.
    togglePanel('remote:pc:s1');
    typedElsewhere();
    expect([useTerminals.getState().keysFor, useTerminals.getState().shellWanted]).toEqual([null, null]);
    // While a shell is on its way.
    giveKeys('remote:pc:s1');
    const opening = openTerminal({ call: async () => ({ id: 'remote:pc:t5' }) } as never, 'remote:pc:s1', null, 'shell');
    typedElsewhere();
    await opening;
    expect([useTerminals.getState().keysFor, useTerminals.getState().active.get('remote:pc:s1')]).toEqual([null, 'remote:pc:t5']);
    // Without typing the new one gets them.
    await openTerminal({ call: async () => ({ id: 'remote:pc:t6' }) } as never, 'remote:pc:s1', null, 'shell');
    expect(useTerminals.getState().keysFor).toBe('remote:pc:t6');
    // A shell of a session here opens as before.
    togglePanel('s1');
    typedElsewhere();
    expect(useTerminals.getState().shellWanted).toBe('s1');
  });

  it('take no keys later when the terminal you asked for could not open', async () => {
    useTerminals.getState().togglePanel('remote:pc:s1');
    await openTerminal({ call: () => Promise.reject(new Error('no folder')) } as never, 'remote:pc:s1', null, 'shell');
    expect(useTerminals.getState().keysFor).toBeNull();
  });
});

describe('restartTerminal', () => {
  it('doesn’t stop what can’t start again from here', async () => {
    const call = vi.fn();
    const cli = { ...terminal('remote:pc:t1', 'remote:pc:s1'), kind: 'action' } as TerminalInfo;
    await expect(restartTerminal({ call } as never, cli)).rejects.toThrow('starts again from another computer');
    expect(call).not.toHaveBeenCalled();
  });
});

describe('followTerminalsThere', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useTerminals.setState({ terminals: new Map(), runs: new Map(), loadedThere: new Set(), openFor: new Set(), active: new Map() });
  });
  afterEach(() => void vi.useRealTimers());

  /** A client whose reads are answered by hand. */
  function setup() {
    const asked: Array<{ id: string; answer(terminals: TerminalInfo[]): void; fail(): void }> = [];
    let listener: ((event: { computerId: string; terminals: TerminalInfo[] }) => void) | null = null;
    const client = {
      call: (_method: string, { computerId }: { computerId: string }) => new Promise((resolve, reject) => asked.push({ id: computerId, answer: (terminals) => resolve({ terminals }), fail: () => reject(new Error('no')) })),
      on: (_name: string, fn: typeof listener) => ((listener = fn), () => (listener = null)),
    };
    return { asked, client: client as never, tell: (computerId: string, terminals: TerminalInfo[]) => listener?.({ computerId, terminals }) };
  }
  const settled = () => vi.advanceTimersByTimeAsync(0);

  it('reads each list, again while that fails, and follows the events of those computers only', async () => {
    const { asked, client, tell } = setup();
    const stop = followTerminalsThere(client, ['pc', 'mac']);
    expect(asked.map((a) => a.id)).toEqual(['pc', 'mac']);
    asked[0]!.answer([THERE]);
    asked[1]!.fail();
    await settled();
    expect([...useTerminals.getState().loadedThere]).toEqual(['pc']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked.map((a) => a.id)).toEqual(['pc', 'mac', 'mac']);
    asked[2]!.answer([OTHER]);
    await settled();
    expect(ids()).toEqual([OTHER.id, THERE.id].sort());
    tell('new', [terminal('remote:new:t1', 'remote:new:s1')]);
    tell('pc', []);
    expect(ids()).toEqual([OTHER.id]);
    stop();
  });

  it('keeps what an event said over an answer that was asked for before it', async () => {
    const { asked, client, tell } = setup();
    const stop = followTerminalsThere(client, ['pc']);
    tell('pc', [THERE]);
    asked[0]!.answer([]);
    await settled();
    expect(ids()).toEqual([THERE.id]);
    stop();
  });

  it('takes nothing in once it stopped, and doesn’t ask again', async () => {
    const { asked, client } = setup();
    followTerminalsThere(client, ['pc', 'mac'])();
    asked[0]!.answer([THERE]);
    asked[1]!.fail();
    await vi.advanceTimersByTimeAsync(6_000);
    expect([ids(), asked.length]).toEqual([[], 2]);
    const again = setup();
    const stop = followTerminalsThere(again.client, ['pc']);
    again.asked[0]!.fail();
    await settled();
    stop();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(again.asked).toHaveLength(1);
  });
});
