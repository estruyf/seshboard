import { engineConnection } from '../engine/connection.ts';
import { useDrafts } from './draftsStore.ts';
import { useRightPanel } from './rightPanelStore.ts';
import { openSimulator } from './simulatorPanelStore.ts';
import { rotateSimulatorBy } from './simulatorFrameStore.ts';
import { loadSimulators, useSimulators } from './simulatorStore.ts';
import { toast } from './toastStore.ts';

/*
 * What a person can do with a simulator, in one place for the panel, Settings › Simulator and the palette. Each one
 * reports a failure in a toast and resolves either way.
 */

const failed = (what: string, error: unknown) => toast(`Couldn't ${what}: ${error instanceof Error ? error.message : String(error)}`, { tone: 'error' });

/** The engine's client, or null while there is no connection (the person sees nothing to act on then). */
const client = () => {
  const connection = engineConnection.getSnapshot();
  return connection.status === 'connected' ? connection.client : null;
};

/** Opens `sessionId`'s panel on a simulator that is booted already (unless `quiet`: the panel is open). */
export function showSimulator(id: string, sessionId: string | null, quiet = false): void {
  if (!sessionId) return;
  useSimulators.getState().pick(sessionId, id);
  if (!quiet) openSimulator(sessionId);
}

/**
 * Boots a simulator and shows it in `sessionId`'s panel (opening the panel, unless `quiet`). A boot takes a while: the
 * panel shows "Booting…" at once, and again from the engine's own state, until the screen is ready.
 */
export async function bootSimulator(id: string, sessionId: string | null, options: { quiet?: boolean } = {}): Promise<void> {
  const store = useSimulators.getState();
  if (store.starting.has(id)) return;
  // Already booted: Show, not another boot.
  if (store.simulators.find((s) => s.id === id)?.booted) return showSimulator(id, sessionId, options.quiet);
  const engine = client();
  if (!engine) return;
  if (sessionId) {
    store.pick(sessionId, id);
    if (!options.quiet) openSimulator(sessionId);
  }
  store.setStarting(id, true);
  try {
    await engine.call('simulator.boot', { id });
  } catch (error) {
    failed('boot the simulator', error);
  } finally {
    useSimulators.getState().setStarting(id, false);
    // A failed boot leaves the list as it was; the engine's events cover a good one.
    void loadSimulators();
  }
}

export async function shutDownSimulator(id: string): Promise<void> {
  try {
    await client()?.call('simulator.shutdown', { id });
  } catch (error) {
    failed('shut the simulator down', error);
  }
}

/** The person takes a simulator back from the session that holds it. */
export async function takeBackSimulator(id: string): Promise<void> {
  try {
    await client()?.call('simulator.release', { id });
  } catch (error) {
    failed('take the simulator back', error);
  }
}

/** Downloads SimDeck and starts it (Download now, Retry). Its progress comes as `simulator.helper` events. */
export async function installSimulatorHelper(): Promise<void> {
  try {
    const result = await client()?.call('simulator.helper.install', {});
    if (!result) return;
    useSimulators.getState().setHelper(result.helper);
    // The engine tries again at most once a minute; a click in between answers with what it said before.
    if (result.helper.status === 'failed') failed('set up SimDeck', new Error(result.helper.error ?? 'it did not start'));
  } catch (error) {
    failed('set up SimDeck', error);
  }
}

/** The most an image attachment may be (the contract's limit, in base64 characters). */
const MAX_IMAGE_CHARS = 10_000_000;

/**
 * Screenshot to message: the picture on screen as an image in `sessionId`'s message box, ready to send. Where the box is
 * out of sight (the panel is Full), a toast says it went there.
 */
export function addSimulatorShotToMessage(sessionId: string, name: string, png: string | null): void {
  if (!png) return void toast('There is no picture yet. Try again in a moment.', { tone: 'error' });
  if (png.length > MAX_IMAGE_CHARS) return void toast('That picture is too large to add to a message.', { tone: 'error' });
  const drafts = useDrafts.getState();
  drafts.requestImages(sessionId, [{ type: 'image', mediaType: 'image/png', data: png, name: `${name}.png`.slice(0, 200) }]);
  drafts.requestFocus(sessionId);
  if (useRightPanel.getState().full.has(sessionId)) toast('Screenshot added to the message');
}

/** Turns a simulator a quarter left or right, and its frame with it. Needs SimDeck: without it a toast says so. */
/** `wide`: the screen is on its side now, which tells where an unknown rotation starts. */
export async function rotateSimulator(id: string, direction: 'left' | 'right', wide = false): Promise<void> {
  try {
    await rotateSimulatorBy(id, direction, wide);
  } catch (error) {
    failed('rotate the simulator', error);
  }
}
