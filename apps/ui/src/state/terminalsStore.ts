import { useEffect } from 'react';
import { create } from 'zustand';
import type { Computer, TerminalInfo, TerminalKind } from '@seshboard/protocol/client';
import type { EngineClient } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { clampPanelHeight, clampPanelWidth, PANEL_DEFAULT_HEIGHT, PANEL_DEFAULT_WIDTH, parseDock, type TerminalDock } from '../components/terminal/terminalLayout.ts';
import { trackRuns, type RunTimes } from '../components/terminal/terminalStatus.ts';
import { ownerSession } from '../components/terminal/appTerminal.ts';
import { ENGINE_RESTARTED_MESSAGE, panelsWithLostTerminals } from '../components/terminal/lostTerminals.ts';
import { runOnce } from '../lib/inFlight.ts';
import { passFocusGate } from './focusGate.ts';
import { secondaryWindow } from './popoutsStore.ts';
import { useComputers } from './computersStore.ts';
import { isRemoteRowId, parseRemoteRowId, remoteRowId } from './remoteSelection.ts';
import { givesTerminals, refusesTerminals, startsAgain } from '../components/computers/terminalThere.ts';

const PANEL_KEY = 'ui.terminalPanel';

/** The code of the notice that says an engine restart closed a panel's terminals (not one of the engine's). */
export const ENGINE_RESTARTED = 'ENGINE_RESTARTED';

/**
 * Why a terminal didn't open (or went away), shown in the panel. `code` is the engine's (e.g. SESSION_RUNNING_HERE), so
 * the panel can offer a way out, or `ENGINE_RESTARTED`.
 */
export interface TerminalNotice {
  code: string | null;
  message: string;
}

/**
 * Panels are keyed by their owner: a session's id, or `APP_TERMINAL` for the window's own terminal (outside
 * sessions). Everything kept per panel below uses that key.
 */
interface TerminalsState {
  /** This computer's terminals, and those of the computers in `loadedThere` (their ids and sessions start with `remote:`). */
  terminals: Map<string, TerminalInfo>;
  /** The engine's list has arrived, so "no terminals" really means none. */
  loaded: boolean;
  /** The other computers whose list has arrived (#551): their sessions have a terminal here, also while that computer is away. */
  loadedThere: Set<string>;
  /** Panels that are shown: each session view has its own, so it stays with the view it was opened in, and the other views share the window's. */
  openFor: Set<string>;
  /** The panel the user just opened (Terminal button, ⌘J): it starts a shell when it has no terminals. */
  shellWanted: string | null;
  /** Docked below: its height. */
  panelHeight: number;
  /** Docked right: its width. */
  panelWidth: number;
  /** Where the user wants the panel. It still docks below while the Changes panel is on the right (`effectiveDock`). */
  dock: TerminalDock;
  /** Panels that take the whole view, hiding the conversation or view under them (⌘⇧J; Esc or ⌘⇧J restores it). */
  maximizedFor: Set<string>;
  /** When each terminal's current run started and ended, for the run strip's elapsed time. */
  runs: Map<string, RunTimes>;
  /** Selected tab per panel. */
  active: Map<string, string>;
  /**
   * What takes the keys once it shows: a panel you opened (its owner), or a tab you opened or picked (its terminal, which
   * can be picked before the list has it). Only read for a session on another computer, where a terminal can also show by itself (someone there opened it, or its computer is back) while you type elsewhere.
   */
  keysFor: string | null;
  /** Per panel. */
  notices: Map<string, TerminalNotice>;
  setTerminals(list: TerminalInfo[]): void;
  /** The terminals of another computer; null when they can't be used from here any more. */
  setTerminalsThere(computerId: string, list: TerminalInfo[] | null): void;
  /** A panel. No `open`: the user toggles it, and opening asks for a shell. `true`/`false`: show or hide what's there (an action's tab). */
  togglePanel(sessionId: string, open?: boolean): void;
  /** Restores the sessions whose panel was open when the app last closed. */
  restoreOpen(sessionIds: string[]): void;
  /** The panel has started its shell (or didn't need one). */
  clearShellWanted(): void;
  setNotice(sessionId: string, notice: TerminalNotice | null): void;
  setPanelHeight(height: number): void;
  setPanelWidth(width: number): void;
  setDock(dock: TerminalDock): void;
  /** No `maximized`: toggle. */
  setMaximized(sessionId: string, maximized?: boolean): void;
  setActive(sessionId: string, terminalId: string): void;
  /** See `keysFor`; null once a terminal took them. */
  giveKeys(to: string | null): void;
}

export const useTerminals = create<TerminalsState>()((set) => ({
  terminals: new Map(),
  loaded: false,
  loadedThere: new Set(),
  openFor: new Set(),
  shellWanted: null,
  panelHeight: PANEL_DEFAULT_HEIGHT,
  panelWidth: PANEL_DEFAULT_WIDTH,
  dock: 'bottom',
  maximizedFor: new Set(),
  runs: new Map(),
  active: new Map(),
  keysFor: null,
  notices: new Map(),
  setTerminals: (list) => set((s) => ({ ...withList(s, list, (t) => !isRemoteRowId(t.id)), loaded: true })),
  setTerminalsThere: (computerId, list) =>
    set((s) => {
      const loadedThere = new Set(s.loadedThere);
      if (list) loadedThere.add(computerId);
      else loadedThere.delete(computerId);
      // By what its ids start with: an id from there can hold a colon, which `parseRemoteRowId` reads as another computer.
      const its = remoteRowId({ computerId, sessionId: '' });
      return { ...withList(s, list ?? [], (t) => t.id.startsWith(its)), active: keptTabs(s, its, list ?? []), loadedThere };
    }),
  // Hiding the panel also ends a maximized view, so the conversation is back the next time.
  togglePanel: (sessionId, open) =>
    set((s) => {
      const next = open ?? !s.openFor.has(sessionId);
      if (next === s.openFor.has(sessionId) && open !== undefined) return {};
      const openFor = new Set(s.openFor);
      // Last opened at the end: only the most recent ones are remembered.
      openFor.delete(sessionId);
      if (next) openFor.add(sessionId);
      const maximizedFor = new Set(s.maximizedFor);
      if (!next) maximizedFor.delete(sessionId);
      const shellWanted = open === undefined ? (next ? sessionId : null) : s.shellWanted;
      const keysFor = next ? (open === undefined ? sessionId : s.keysFor) : s.keysFor === sessionId || s.keysFor === s.active.get(sessionId) ? null : s.keysFor;
      return { openFor, maximizedFor, shellWanted, keysFor };
    }),
  restoreOpen: (sessionIds) => set((s) => ({ openFor: new Set([...sessionIds, ...s.openFor]) })),
  clearShellWanted: () => set({ shellWanted: null }),
  setNotice: (sessionId, notice) =>
    set((s) => {
      const notices = new Map(s.notices);
      if (notice) notices.set(sessionId, notice);
      else notices.delete(sessionId);
      return { notices };
    }),
  setPanelHeight: (height) => set({ panelHeight: clampPanelHeight(height, window.innerHeight) }),
  setPanelWidth: (width) => set({ panelWidth: clampPanelWidth(width, window.innerWidth) }),
  setDock: (dock) => set({ dock }),
  setMaximized: (sessionId, maximized) =>
    set((s) => {
      const next = maximized ?? !s.maximizedFor.has(sessionId);
      if (next === s.maximizedFor.has(sessionId)) return {};
      const maximizedFor = new Set(s.maximizedFor);
      if (next) maximizedFor.add(sessionId);
      else maximizedFor.delete(sessionId);
      return { maximizedFor };
    }),
  setActive: (sessionId, terminalId) => set((s) => ({ active: new Map(s.active).set(sessionId, terminalId), keysFor: terminalId })),
  giveKeys: (to) => set({ keysFor: to }),
}));

/** How often you typed outside a terminal panel. */
let typedOutside = 0;

/**
 * You typed outside a terminal panel: that ends what you asked for before (`keysFor`), however late its terminal shows,
 * and a shell that still waits for its computer doesn't open. The rest of what you type must not go to a shell.
 */
export function typedElsewhere(): void {
  typedOutside++;
  const { keysFor, shellWanted } = useTerminals.getState();
  const waits = shellWanted !== null && isRemoteRowId(shellWanted);
  if (keysFor !== null || waits) useTerminals.setState({ keysFor: null, ...(waits && { shellWanted: null }) });
}

/** The list with `list` in place of the terminals `replaced` picks. */
function withList(s: TerminalsState, list: TerminalInfo[], replaced: (terminal: TerminalInfo) => boolean): Pick<TerminalsState, 'terminals' | 'runs'> {
  const all = [...[...s.terminals.values()].filter((t) => !replaced(t)), ...list];
  return { terminals: new Map(all.map((t) => [t.id, t])), runs: trackRuns(s.runs, s.terminals, all, Date.now()) };
}

/**
 * The tab of each open panel, before `list` comes in from the computer whose ids start with `its`. A panel that shows its
 * newest terminal without a pick keeps that one: a terminal opened there must not come in front of the one you type in.
 * One you just opened can be picked before the list has it.
 */
function keptTabs(s: TerminalsState, its: string, list: readonly TerminalInfo[]): TerminalsState['active'] {
  const picks = [...s.openFor].flatMap((owner): Array<[string, string]> => {
    const shown = owner.startsWith(its) ? terminalsOf(s.terminals, owner) : [];
    return shown.length && ![...shown, ...list].some((t) => t.id === s.active.get(owner)) ? [[owner, shown.at(-1)!.id]] : [];
  });
  return picks.length ? new Map([...s.active, ...picks]) : s.active;
}

/** A session's terminals (null: the window's own), oldest first. */
export const terminalsOf = (terminals: ReadonlyMap<string, TerminalInfo>, sessionId: string | null): TerminalInfo[] => [...terminals.values()].filter((t) => t.sessionId === sessionId).sort((a, b) => a.startedAt - b.startedAt);

/**
 * The session on another computer in a pane, when its terminals can be used from here: its panel is kept under its row's
 * id. Not a companion's chat, whose folder is the companion's own, nor a run's row or a session that left its list, whose
 * panes have no terminal.
 */
export function terminalOwnerThere(selectedId: string | null): string | null {
  const there = selectedId ? parseRemoteRowId(selectedId) : null;
  if (!there || !useTerminals.getState().loadedThere.has(there.computerId)) return null;
  const list = useComputers.getState().lists.get(there.computerId);
  return list?.sessions.some((s) => s.id === there.sessionId) && !list.companions?.some((c) => c.sessionId === there.sessionId) ? selectedId : null;
}

/**
 * Opens a terminal tab in a panel (a session's, or the window's own with `APP_TERMINAL`) and shows it. When it
 * can't (the session runs here or in another Claude Code), the reason goes to the panel, which offers to stop
 * it or open a fork. `cwd` null: the home folder. `profileId` runs it with that Claude profile's login instead of
 * the session's or the folder's (signing a profile in).
 */
export async function openTerminal(client: EngineClient, owner: string, cwd: string | null, kind: TerminalKind, fork = false, profileId?: string): Promise<string | null> {
  const sessionId = ownerSession(owner);
  // Claude in the terminal starts work too: the focus limit's gate, as for a message (a fork is a new session).
  // Signing a profile in starts none.
  if (kind === 'claude' && !profileId && (await passFocusGate({ target: fork ? null : sessionId })) !== 'start') return null;
  const state = useTerminals.getState();
  state.setNotice(owner, null);
  state.togglePanel(owner, true);
  const typed = typedOutside;
  try {
    const info = await client.call('terminal.open', { sessionId, ...(cwd ? { cwd } : {}), kind, cols: 100, rows: 20, fork, ...(profileId ? { profileId } : {}) });
    useTerminals.getState().setActive(owner, info.id);
    if (typedOutside !== typed) useTerminals.getState().giveKeys(null);
    return info.id;
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    const message = e instanceof Error ? e.message : String(e);
    // No terminal to take them: one that shows later, by itself, must not.
    if (useTerminals.getState().keysFor === owner) useTerminals.getState().giveKeys(null);
    const blocked = code === 'SESSION_RUNNING_HERE' || code === 'SESSION_BUSY_ELSEWHERE';
    useTerminals.getState().setNotice(owner, blocked ? { code, message } : { code: null, message: `Couldn't open the terminal: ${message}` });
    return null;
  }
}

/**
 * Another provider's session in its own CLI (`copilot --resume=…`), in the session's terminal panel, with its profile's
 * folder. The engine refuses while Seshboard runs it.
 */
export async function openInProviderCli(client: EngineClient, sessionId: string): Promise<void> {
  const info = await client.call('providers.openInCli', { sessionId });
  const state = useTerminals.getState();
  state.togglePanel(sessionId, true);
  state.setActive(sessionId, info.id);
}

/**
 * The shell tab each session's code blocks run in, so runs share one tab instead of opening a new one every time, with
 * the folder it was opened for: a session that moved to another folder (its own was removed, or its agent switched)
 * gets a new tab there, so runs and the agent's shell work in the same folder.
 */
const runTabs = new Map<string, { id: string; cwd: string }>();

/**
 * Runs a command from the conversation (a code block's Run button) in the session's terminal: in the
 * shell tab earlier runs used while that shell is still open, or a new one. The tab is shown, with the
 * command typed and entered, so its output and any prompt it asks are right there.
 */
export async function runInTerminal(client: EngineClient, sessionId: string, cwd: string, command: string): Promise<void> {
  const state = useTerminals.getState();
  const reused = runTabs.get(sessionId);
  let id = reused && reused.cwd === cwd && state.terminals.get(reused.id)?.exitCode === null ? reused.id : null;
  const fresh = !id;
  if (id) {
    state.setNotice(sessionId, null);
    state.togglePanel(sessionId, true);
    state.setActive(sessionId, id);
  } else {
    id = await openTerminal(client, sessionId, cwd, 'shell');
    if (!id) return;
    runTabs.set(sessionId, { id, cwd });
  }
  // A new shell gets the command once it has started: typed while its config still loads (zsh plugins, prompt
  // themes), it shows up but can be thrown away before the prompt reads it.
  await client.call('terminal.write', { id, data: `${command}\r`, whenReady: fresh });
}

/**
 * Runs a code block's command and sends its output to Claude: in a tab of its own that ends with the command (so it is
 * clear where the output starts and stops, and what it exited with), shown in the panel. When it ends, the engine sends
 * the exit code and the end of the output to the session, held in Up next while Claude works.
 */
export async function runAndSendOutput(client: EngineClient, sessionId: string, cwd: string, command: string): Promise<void> {
  const state = useTerminals.getState();
  state.setNotice(sessionId, null);
  state.togglePanel(sessionId, true);
  try {
    const info = await client.call('terminal.run', { sessionId, cwd, command, sendOutput: true });
    useTerminals.getState().setActive(sessionId, info.id);
  } catch (e) {
    useTerminals.getState().setNotice(sessionId, { code: null, message: `Couldn't run the command: ${e instanceof Error ? e.message : String(e)}` });
  }
}

/**
 * Resolves once the terminal has exited (or is gone), or after `timeoutMs`. Restart on a running action
 * stops it first, and the engine only restarts a terminal that has exited.
 */
export const waitForExit = (id: string, timeoutMs: number): Promise<boolean> =>
  waitForTerminals((terminals) => {
    const t = terminals.get(id);
    return !t || t.exitCode !== null;
  }, timeoutMs);

/** Resolves once the terminal is listed. One just started on another computer can come after the answer that names it. */
export const waitForListed = (id: string, timeoutMs: number): Promise<boolean> => waitForTerminals((terminals) => terminals.has(id), timeoutMs);

function waitForTerminals(holds: (terminals: ReadonlyMap<string, TerminalInfo>) => boolean, timeoutMs: number): Promise<boolean> {
  const done = () => holds(useTerminals.getState().terminals);
  if (done()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      off();
      resolve(false);
    }, timeoutMs);
    const off = useTerminals.subscribe(() => {
      if (!done()) return;
      clearTimeout(timer);
      off();
      resolve(true);
    });
  });
}

/** Stop waits this long after ⌃C before it terminates, then kills (the engine's STOP_GRACE_MS, twice), plus a little. */
const STOP_TIMEOUT_MS = 7_000;

/** Terminals being restarted (stopped, then run again), so quick clicks on Restart send one restart. */
const restarting = new Set<string>();

/**
 * Runs a terminal's command again (an action's tab): a running one is stopped first, since the engine only restarts one
 * that has exited. A second call while the first is still going is ignored. One that can't start again isn't stopped.
 */
export async function restartTerminal(client: EngineClient, terminal: TerminalInfo): Promise<void> {
  if (!startsAgain(terminal)) throw new Error('only a shell or a project action starts again from another computer');
  await runOnce(restarting, terminal.id, async () => {
    // The store's copy, not the one the click rendered: it may have exited, or started again, since.
    const current = useTerminals.getState().terminals.get(terminal.id) ?? terminal;
    if (current.exitCode === null) {
      await client.call('terminal.stop', { id: terminal.id });
      if (!(await waitForExit(terminal.id, STOP_TIMEOUT_MS))) throw new Error('it did not stop');
    }
    await client.call('terminal.restart', { id: terminal.id });
  });
}

/** How many sessions' open panels are remembered across launches. */
const REMEMBER_OPEN = 50;

/** How long until the terminals of another computer are asked for again, when they could not be read. */
const THERE_RETRY_MS = 5_000;

/**
 * Reads the terminals of these computers, and again while that fails: without the list, their sessions have no terminal
 * here. Then keeps them by their events. Returns how to stop.
 */
export function followTerminalsThere(client: Pick<EngineClient, 'call' | 'on'>, computerIds: readonly string[]): () => void {
  let stopped = false;
  const retries = new Map<string, ReturnType<typeof setTimeout>>();
  /** How many events each computer sent: one that came while its list was read is newer than the answer. */
  const events = new Map<string, number>();
  const off = client.on('computers.terminalsChanged', ({ computerId, terminals }) => {
    if (!computerIds.includes(computerId)) return;
    events.set(computerId, (events.get(computerId) ?? 0) + 1);
    useTerminals.getState().setTerminalsThere(computerId, terminals);
  });
  const read = (id: string) => {
    const before = events.get(id);
    void client.call('computers.terminals', { computerId: id }).then(
      ({ terminals }) => void (stopped || events.get(id) !== before || useTerminals.getState().setTerminalsThere(id, terminals)),
      () => void (stopped || retries.set(id, setTimeout(() => read(id), THERE_RETRY_MS))),
    );
  };
  computerIds.forEach(read);
  return () => {
    stopped = true;
    retries.forEach(clearTimeout);
    off();
  };
}

/** Drops the terminals of a computer that refuses them now, or was removed here: its panels close. */
export function forgetRefused(computers: readonly Computer[]): void {
  const { loadedThere, setTerminalsThere } = useTerminals.getState();
  for (const id of loadedThere) {
    const computer = computers.find((c) => c.id === id);
    if (!computer || refusesTerminals(computer)) setTerminalsThere(id, null);
  }
}

/** Keeps the terminal list current and remembers which sessions had the panel open, its size and dock. */
export function useTerminalsSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const openFor = useTerminals((s) => s.openFor);
  const panelHeight = useTerminals((s) => s.panelHeight);
  const panelWidth = useTerminals((s) => s.panelWidth);
  const dock = useTerminals((s) => s.dock);

  useEffect(() => {
    if (!client) return;
    // A new client after one that had loaded means the engine restarted, and its terminals went with it. The first
    // list from the new one says which sessions lost theirs; their panels say so instead of just showing New terminal.
    const store = useTerminals.getState();
    let before: TerminalInfo[] | null = store.loaded ? [...store.terminals.values()] : null;
    const apply = (terminals: TerminalInfo[]) => {
      if (before) {
        for (const owner of panelsWithLostTerminals(before, terminals)) {
          useTerminals.getState().setNotice(owner, { code: ENGINE_RESTARTED, message: ENGINE_RESTARTED_MESSAGE });
        }
        before = null;
      }
      useTerminals.getState().setTerminals(terminals);
    };
    const off = client.on('terminals.changed', ({ terminals }) => apply(terminals));
    void client.call('terminal.list', {}).then(({ terminals }) => apply(terminals));
    void client.call('appState.get', { key: PANEL_KEY }).then(({ value }) => {
      const stored = value as { open?: unknown; height?: unknown; width?: unknown; dock?: unknown } | null;
      if (typeof stored?.height === 'number') useTerminals.getState().setPanelHeight(stored.height);
      if (typeof stored?.width === 'number') useTerminals.getState().setPanelWidth(stored.width);
      useTerminals.getState().setDock(parseDock(stored?.dock));
      // Before, `open` was one flag for every session; that one isn't carried over.
      if (Array.isArray(stored?.open)) useTerminals.getState().restoreOpen(stored.open.filter((id): id is string => typeof id === 'string'));
    });
    return off;
  }, [client]);

  // The terminals of the computers that give this one Full access: read when it is connected, then kept by its events.
  const computers = useComputers((s) => s.status?.computers);
  const giving = (computers ?? []).filter(givesTerminals).map((c) => c.id).join('\n');
  useEffect(() => {
    if (client && giving) return followTerminalsThere(client, giving.split('\n'));
  }, [client, giving]);
  useEffect(() => {
    if (computers) forgetRefused(computers);
  }, [computers]);

  useEffect(() => {
    const onInput = (event: Event) => (event.target as Element).closest('[data-terminal-panel]') || typedElsewhere();
    document.addEventListener('input', onInput, true);
    return () => document.removeEventListener('input', onInput, true);
  }, []);

  // Saved by the main window only: a pop-out's smaller window would clamp the sizes it saves.
  useEffect(() => {
    if (!client || secondaryWindow) return;
    const timer = setTimeout(() => void client.call('appState.set', { key: PANEL_KEY, value: { open: [...openFor].slice(-REMEMBER_OPEN), height: panelHeight, width: panelWidth, dock } }), 300);
    return () => clearTimeout(timer);
  }, [client, openFor, panelHeight, panelWidth, dock]);
}
