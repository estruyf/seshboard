import { SIMULATOR_PERSON_HOLDER } from '@seshboard/protocol/client';
import type { Simulator, SimulatorSetup } from '@seshboard/protocol/client';

/*
 * What the Simulator panel and Settings › Simulator say about the simulators and about what this computer is missing.
 * Pure, with tests.
 */

/** The panel's help line and Settings' one: what "simulator" covers here. */
export const SIMULATOR_COVERS = 'Covers iOS Simulators (on a Mac, with Xcode) and Android emulators (with the Android SDK).';

/** Settings › Simulator › Allow Seshboard to control the simulator, shared with Settings search. */
export const SIMULATOR_CONTROL_DETAIL =
  'With this on, the agent in a session (Claude Code, Copilot or Codex) can use a simulator you boot: read the screen, tap, type and take pictures. One session uses a simulator at a time, and you can take it back in the panel. Sessions you start or resume after you change it get it or lose it.';

/** Settings › Simulator › Show the device frame, shared with Settings search. */
export const SIMULATOR_FRAME_DETAIL = 'Draws an iPhone or iPad inside its bezel in the Simulator panel, turned with the device when you rotate it. It needs SimDeck. Android emulators have no frame.';

/** A simulator as the picker names it: "iPhone 17 Pro · iOS 27.2". */
export const simulatorLabel = (simulator: Pick<Simulator, 'name' | 'os'>): string => (simulator.os ? `${simulator.name} · ${simulator.os}` : simulator.name);

/**
 * The simulator the panel shows for a session: the one it picked if it is still there, else one that the session holds,
 * else the first booted one. Null when none is booted, which is the panel's empty state.
 */
export function chooseSimulator(simulators: readonly Simulator[], pickedId: string | null | undefined, sessionId: string): Simulator | null {
  const picked = pickedId ? simulators.find((s) => s.id === pickedId) : undefined;
  if (picked) return picked;
  return simulators.find((s) => s.booted && s.heldBy?.sessionId === sessionId) ?? simulators.find((s) => s.booted || s.busy === 'booting') ?? null;
}

/** What the panel shows for a simulator: its screen, a boot under way, or the list to boot one. */
export type PanelBody = 'screen' | 'booting' | 'choose';

export function panelBody(simulator: Simulator | null): PanelBody {
  if (!simulator) return 'choose';
  if (simulator.busy === 'booting') return 'booting';
  // Shutting down still has a screen, for a moment.
  return simulator.booted ? 'screen' : 'choose';
}

/** You took it back and use it in the panel: agents wait. */
export const heldByPerson = (simulator: Simulator | null): boolean => simulator?.heldBy?.sessionId === SIMULATOR_PERSON_HOLDER.sessionId;

/** Another session has the simulator: its name, for "In use by …" and Take back. Null when it is free, this session's, or yours. */
export const heldByOther = (simulator: Simulator | null, sessionId: string): { sessionId: string; title: string } | null =>
  simulator?.heldBy && simulator.heldBy.sessionId !== sessionId && !heldByPerson(simulator) ? simulator.heldBy : null;

/** One thing this computer needs, or has, for simulators. */
export interface SetupRow {
  id: 'xcode' | 'android' | 'helper';
  label: string;
  /** Works. A helper still starting counts: it needs nothing from you. */
  ok: boolean;
  /** Working on it now (SimDeck downloading or starting): nothing for you to do, but worth showing. */
  busy: boolean;
  /** Where it stands, in a few words. */
  state: string;
  /** One sentence on how to fix it, when it needs fixing. */
  fix: string | null;
  /** A button the row offers: SimDeck's download, or trying it again. */
  action: 'download' | 'retry' | null;
}

const percent = (progress: number | null) => (progress === null ? '' : ` ${Math.round(progress * 100)}%`);

/** The rows for this computer: Xcode on a Mac only, then the Android SDK, then SimDeck. */
export function setupRows(setup: SimulatorSetup, platform: string): SetupRow[] {
  const { helper } = setup;
  const rows: SetupRow[] = [];
  if (platform === 'darwin') {
    rows.push({
      id: 'xcode',
      label: 'Xcode',
      ok: setup.xcode !== null,
      busy: false,
      // The engine reports it as "Xcode 27.0"; the row's label says Xcode already.
      state: setup.xcode?.replace(/^Xcode\s+/, '') ?? 'Not installed',
      fix: setup.xcode ? null : 'Install Xcode from the App Store and open it once, so it can finish its setup. It brings the iOS Simulators.',
      action: null,
    });
  }
  rows.push({
    id: 'android',
    label: 'Android SDK',
    ok: setup.androidSdk !== null,
    busy: false,
    state: setup.androidSdk ?? 'Not found',
    fix: setup.androidSdk ? null : 'Install Android Studio and create an emulator in its Device Manager, or set ANDROID_HOME to your SDK folder.',
    action: null,
  });
  const version = helper.version ? ` ${helper.version}` : '';
  const row = (rest: Pick<SetupRow, 'ok' | 'state'> & Partial<SetupRow>): SetupRow => ({ id: 'helper', label: 'SimDeck', busy: false, fix: null, action: null, ...rest });
  switch (helper.status) {
    case 'running':
      rows.push(row({ ok: true, state: `Ready${version}` }));
      break;
    case 'starting':
      rows.push(row({ ok: true, busy: true, state: 'Starting…' }));
      break;
    case 'downloading':
      rows.push(row({ ok: true, busy: true, state: `Downloading${version}…${percent(helper.progress)}` }));
      break;
    case 'missing':
      rows.push(row({ ok: false, state: `Not downloaded${version}`, fix: 'SimDeck reads the screen and sends touches. Seshboard downloads it the first time a simulator is used, or now.', action: 'download' }));
      break;
    case 'failed':
      rows.push(row({ ok: false, state: 'Failed', fix: helper.error ?? "SimDeck didn't start.", action: 'retry' }));
      break;
    case 'unsupported':
      rows.push(row({ ok: false, state: 'Not available here', fix: helper.error ?? "SimDeck doesn't run on this computer. Android emulators still show a picture and take touches, without the screen tree." }));
      break;
  }
  return rows;
}

/** What SimDeck is doing now when it is the reason the screen isn't there yet ("Downloading SimDeck… 42%"); null otherwise. */
export function helperProgressLine(helper: SimulatorSetup['helper'] | undefined): string | null {
  if (!helper) return null;
  if (helper.status === 'downloading') return `Downloading SimDeck…${percent(helper.progress)}`;
  if (helper.status === 'starting') return 'Starting SimDeck…';
  return null;
}

/** The rows to show in the panel's empty state: what needs something from you, and what is being set up now. */
export const setupProblems = (rows: readonly SetupRow[]): SetupRow[] => rows.filter((row) => !row.ok || row.busy);

/**
 * The setup rows for the panel's empty state: SimDeck's, and the one for each kind of simulator that is missing its
 * tools only when that is all there is. Without Xcode but with Android emulators listed (or the other way round) the
 * missing half is no news there; Settings › Simulator still lists everything.
 */
export function panelSetupRows(rows: readonly SetupRow[], simulators: readonly Pick<Simulator, 'platform'>[]): SetupRow[] {
  const has = (platform: Simulator['platform']) => simulators.some((s) => s.platform === platform);
  return setupProblems(rows).filter((row) => (row.id === 'android' ? !has('ios') : row.id === 'xcode' ? !has('android') : true));
}

/** What the empty state says when no simulator exists at all. */
export function noSimulatorsLine(platform: string): string {
  return platform === 'darwin'
    ? 'No simulators found. Create an iOS Simulator in Xcode, or an Android emulator in Android Studio’s Device Manager.'
    : 'No simulators found. Create an Android emulator in Android Studio’s Device Manager.';
}
