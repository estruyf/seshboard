import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { UpdateChannel, UpdateCommand, UpdateState } from '@seshboard/protocol/bridge';
import { guarded } from './guarded.ts';
import { cleanReleaseNotes } from './releaseNotes.ts';
import { fallbackTags, feedChannelOf, feedUrl, parseMissingFeed, releaseDownloadUrl, releaseTags } from './updateFallback.ts';
import { available, changeChannel, checking, dismissUpdated, downloaded, downloading, failed, initialUpdateState, installing, isBusy, nextCommand, upToDate } from './updateState.ts';

/** The first automatic check waits this long after launch, so it never slows startup. */
export const FIRST_CHECK_DELAY_MS = 15_000;
export const CHECK_INTERVAL_MS = 4 * 60 * 60_000;
/** Generous limits, so a hung updater ends as a visible error instead of a pill that spins forever. */
const CHECK_TIMEOUT_MS = 60_000;
const DOWNLOAD_STALL_MS = 120_000;
const INSTALL_TIMEOUT_MS = 30_000;
/** "Updated to vX" is only shown for a marker this fresh. */
const MARKER_MAX_AGE_MS = 15 * 60_000;

/** The part of electron-updater's AppUpdater this uses. */
interface AutoUpdater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  channel: string | null;
  forceDevUpdateConfig: boolean;
  logger: unknown;
  /** Set to null to go back to the feed in app-update.yml after setFeedURL. */
  updateConfigPath: string | null;
  setFeedURL(options: { provider: 'generic'; url: string }): void;
  checkForUpdates(): Promise<CheckResult | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
}

type CheckResult = { updateInfo: { version: string; releaseNotes?: unknown }; isUpdateAvailable?: boolean };

export interface UpdaterOptions {
  currentVersion: string;
  channel: UpdateChannel;
  /** Automatic checks (Settings → About). Checking by hand works either way. */
  autoCheck: boolean;
  /** Set when this build can't update; nothing is loaded or checked then. */
  disabledReason: string | null;
  /** Written before restarting into an update, read after it. */
  markerFile: string;
  /** SESHBOARD_MOCK_UPDATES: a local generic feed instead of GitHub. */
  mockFeedUrl?: string;
  onState(state: UpdateState): void;
  /** Called right before quitAndInstall, e.g. to stop the engine cleanly. */
  beforeInstall(): void;
  /** The install failed or the app wasn't restarted (e.g. run from the DMG): undo beforeInstall, the app keeps running. */
  installFailed(): void;
  log(message: string): void;
  /** Injected in tests; defaults to electron-updater's autoUpdater (loaded on first use). */
  load?: () => Promise<AutoUpdater>;
  /** Fetches a URL's text, or null when it isn't there. Injected in tests; defaults to fetch. */
  fetchText?: (url: string) => Promise<string | null>;
}

/** What the marker file from the last install says about this launch. */
export function readUpdateMarker(file: string, currentVersion: string, now = Date.now()): { updatedTo: string | null; error: string | null } {
  let marker: { version?: unknown; at?: unknown };
  try {
    marker = JSON.parse(readFileSync(file, 'utf8')) as typeof marker;
  } catch {
    return { updatedTo: null, error: null };
  }
  try {
    rmSync(file, { force: true });
  } catch {
    // Read once is enough; a leftover marker is ignored once it's old.
  }
  if (typeof marker.version !== 'string' || typeof marker.at !== 'number' || now - marker.at > MARKER_MAX_AGE_MS) return { updatedTo: null, error: null };
  return marker.version === currentVersion ? { updatedTo: currentVersion, error: null } : { updatedTo: null, error: `The update to v${marker.version} didn’t install. Download it again to retry.` };
}

const withTimeout = <T,>(promise: Promise<T>, ms: number, message: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => (clearTimeout(timer), resolve(value)),
      (error: unknown) => (clearTimeout(timer), reject(error)),
    );
  });

/** Network trouble is worth retrying; a bad feed or signature would just fail again. */
function retryable(error: Error): boolean {
  const code = (error as Error & { code?: string }).code ?? '';
  if (/ERR_UPDATER_(INVALID|CHANNEL_FILE_NOT_FOUND|NO_PUBLISHED)/.test(code)) return false;
  return !/code signature|signature|not signed|Could not get code signature/i.test(error.message);
}

/** The newest release on GitHub has no update feed (latest-mac.yml, beta-mac.yml, …) attached yet. */
const feedNotAttachedYet = (error: Error) => (error as Error & { code?: string }).code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND';

/** First line, without the stack or the XML electron-updater appends to some errors. */
const shortMessage = (error: Error) => (error.message.split('\n')[0] ?? 'Unknown error').slice(0, 300);

/**
 * Checks GitHub (or the mock feed) for a newer release, downloads it when asked and installs it
 * on restart. All state changes go through the reducers in updateState.ts.
 */
export class Updater {
  #state: UpdateState;
  #updater: Promise<AutoUpdater> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #autoCheck: boolean;
  #stallTimer: ReturnType<typeof setTimeout> | undefined;
  #installTimer: ReturnType<typeof setTimeout> | undefined;
  /** The last check read an earlier release's feed: the next one goes back to the GitHub feed. */
  #feedOverridden = false;
  /** A channel picked while a check, download or install was running; applied when it ends. */
  #pendingChannel: UpdateChannel | null = null;

  constructor(private readonly options: UpdaterOptions) {
    const marker = options.disabledReason ? { updatedTo: null, error: null } : readUpdateMarker(options.markerFile, options.currentVersion);
    let state = initialUpdateState({ currentVersion: options.currentVersion, channel: options.channel, disabledReason: options.disabledReason, updatedTo: marker.updatedTo });
    if (marker.error) state = failed(state, marker.error, true);
    this.#state = state;
    this.#autoCheck = options.autoCheck;
  }

  get state(): UpdateState {
    return this.#state;
  }

  /** Schedules the automatic checks. */
  start(): void {
    this.#schedule(FIRST_CHECK_DELAY_MS);
  }

  stop(): void {
    clearTimeout(this.#timer);
    clearTimeout(this.#stallTimer);
    // Quitting (also the quit quitAndInstall starts): not a failed install.
    clearTimeout(this.#installTimer);
  }

  setAutoCheck(on: boolean): void {
    if (on === this.#autoCheck) return;
    this.#autoCheck = on;
    this.#schedule(on ? FIRST_CHECK_DELAY_MS : null);
  }

  /**
   * Saves nothing itself (main keeps the preference); forgets the other channel's update and checks right away.
   * While a check, download or install runs, the switch waits for it to end, so its result can't be recorded
   * as the new channel's.
   */
  setChannel(channel: UpdateChannel): void {
    if (isBusy(this.#state)) {
      this.#pendingChannel = channel === this.#state.channel ? null : channel;
      return;
    }
    this.#pendingChannel = null;
    if (channel === this.#state.channel) return;
    this.#set(changeChannel(this.#state, channel));
    void this.check();
  }

  run(command: UpdateCommand): void {
    if (command === 'dismiss') return this.#set(dismissUpdated(this.#state));
    const next = command === 'retry' ? nextCommand(this.#state) : command;
    if (next === 'check') void this.check();
    else if (next === 'download') void this.download();
    else if (next === 'install') void this.install();
  }

  async check(): Promise<void> {
    if (this.#state.status === 'disabled') return;
    if (isBusy(this.#state)) {
      // The automatic check came while a download ran: keep the schedule going instead of stopping it.
      this.#schedule(CHECK_INTERVAL_MS);
      return;
    }
    this.#set(checking(this.#state));
    try {
      const updater = await this.#load();
      this.#restoreFeed(updater);
      let result: CheckResult | null;
      try {
        result = await withTimeout(updater.checkForUpdates(), CHECK_TIMEOUT_MS, 'Checking for updates took too long.');
      } catch (error) {
        if (!feedNotAttachedYet(error as Error)) throw error;
        // The release workflow publishes the GitHub release first and attaches the feed once every build is
        // done, so for a while the newest release has none. Check the release before it instead; the next
        // check finds the newest one once it is ready.
        this.options.log(`Update check: the newest release has no update feed yet. ${shortMessage(error as Error)}`);
        const earlier = this.#checkEarlierRelease(updater, (error as Error).message).catch((fallbackError: unknown) => {
          // Not worth an error: the newest release is on its way, and the next check finds it.
          this.options.log(`Update check of an earlier release failed: ${(fallbackError as Error).message}`);
          return null;
        });
        result = await withTimeout(earlier, CHECK_TIMEOUT_MS, 'Checking for updates took too long.');
      }
      const info = result?.updateInfo;
      if (!info || result?.isUpdateAvailable === false || info.version === this.options.currentVersion) {
        this.#set(upToDate(this.#state, Date.now()));
      } else {
        this.#set(available(this.#state, { version: info.version, releaseNotes: cleanReleaseNotes(info.releaseNotes, info.version) }, Date.now()));
      }
    } catch (error) {
      this.options.log(`Update check failed: ${(error as Error).message}`);
      this.#set({ ...failed(this.#state, shortMessage(error as Error), retryable(error as Error)), checkedAt: Date.now() });
    } finally {
      this.#schedule(CHECK_INTERVAL_MS);
      this.#applyPendingChannel();
    }
  }

  async download(): Promise<void> {
    const version = this.#state.availableVersion;
    if (!version || this.#state.downloadedVersion || isBusy(this.#state)) return;
    this.#set(downloading(this.#state, 0));
    try {
      const updater = await this.#load();
      await new Promise<void>((resolve, reject) => {
        // A download that stops making progress fails instead of hanging.
        const stalled = () => reject(new Error('The download stopped making progress.'));
        this.#stallTimer = setTimeout(stalled, DOWNLOAD_STALL_MS);
        this.#onProgress = () => {
          clearTimeout(this.#stallTimer);
          this.#stallTimer = setTimeout(stalled, DOWNLOAD_STALL_MS);
        };
        updater.downloadUpdate().then(() => resolve(), reject);
      });
      this.#set(downloaded(this.#state, version));
    } catch (error) {
      this.options.log(`Update download failed: ${(error as Error).message}`);
      this.#set(failed(this.#state, shortMessage(error as Error), retryable(error as Error)));
    } finally {
      clearTimeout(this.#stallTimer);
      this.#onProgress = undefined;
      this.#applyPendingChannel();
    }
  }

  /**
   * Update and restart, from a paired phone: checks for the newest version, downloads it and restarts into it, each
   * step only when it is needed. A check that fails still installs what was downloaded before. Nothing while a check,
   * download or install runs: the phone offers it again once that ends. The phone has asked about running sessions.
   */
  async updateAndRestart(): Promise<void> {
    if (this.#state.status === 'disabled' || isBusy(this.#state)) return;
    await this.check();
    if (!this.#state.downloadedVersion) {
      if (this.#state.status !== 'available') return;
      await this.download();
    }
    if (this.#state.downloadedVersion) await this.install();
  }

  /** Restarts into the downloaded update. The renderer has already asked about running sessions. */
  async install(): Promise<void> {
    const version = this.#state.downloadedVersion;
    if (!version) return;
    const next = installing(this.#state);
    if (next === this.#state) return;
    this.#set(next);
    try {
      const updater = await this.#load();
      writeFileSync(this.options.markerFile, JSON.stringify({ version, from: this.options.currentVersion, at: Date.now() }));
      this.options.beforeInstall();
      updater.quitAndInstall(false, true);
      // Still here after a while: Squirrel didn't restart us.
      clearTimeout(this.#installTimer);
      this.#installTimer = setTimeout(
        guarded('update install timeout', () => {
          if (this.#state.status === 'installing') this.#installFailed('Seshboard didn’t restart to install the update.');
        }),
        INSTALL_TIMEOUT_MS,
      );
      this.#installTimer.unref?.();
    } catch (error) {
      this.#installFailed(shortMessage(error as Error));
    }
  }

  /** The app keeps running on this version: no marker, the engine back, and Retry offered. */
  #installFailed(message: string): void {
    try {
      rmSync(this.options.markerFile, { force: true });
    } catch {
      // A leftover marker is ignored once it's old.
    }
    this.options.installFailed();
    this.#set(failed(this.#state, message, true));
    this.#applyPendingChannel();
  }

  /**
   * Checks the newest earlier release of this channel that has its feed, up to the version this app runs.
   * Null when there is none: the app is up to date until the newest release is ready.
   */
  async #checkEarlierRelease(updater: AutoUpdater, message: string): Promise<CheckResult | null> {
    const missing = this.options.mockFeedUrl ? null : parseMissingFeed(message);
    if (!missing) return null;
    const fetchText = this.options.fetchText ?? fetchTextOrNull;
    const atom = await fetchText(`${missing.releasesUrl}.atom`);
    if (!atom) return null;
    const tags = fallbackTags({ tags: releaseTags(atom), missingTag: missing.tag, currentVersion: this.options.currentVersion, channel: this.#state.channel });
    for (const tag of tags) {
      if ((await fetchText(feedUrl(missing, tag))) === null) continue;
      this.options.log(`Update check: checking ${tag}, the newest earlier release with an update feed.`);
      // The generic provider reads <channel><suffix>.yml from the release's folder and downloads its files from there.
      updater.setFeedURL({ provider: 'generic', url: releaseDownloadUrl(missing, tag) });
      this.#feedOverridden = true;
      // Setting `channel` turns allowDowngrade on, so set it first and the flag after.
      updater.channel = feedChannelOf(tag);
      updater.allowDowngrade = false;
      return updater.checkForUpdates();
    }
    return null;
  }

  /** Back to the GitHub feed in app-update.yml after a check of an earlier release. */
  #restoreFeed(updater: AutoUpdater): void {
    if (!this.#feedOverridden) return;
    this.#feedOverridden = false;
    updater.updateConfigPath = null;
    this.#applyChannel(updater);
  }

  #applyPendingChannel(): void {
    if (this.#pendingChannel) this.setChannel(this.#pendingChannel);
  }

  #onProgress: (() => void) | undefined;

  #set(state: UpdateState): void {
    if (state === this.#state) return;
    this.#state = state;
    this.options.onState(state);
  }

  #schedule(delay: number | null): void {
    clearTimeout(this.#timer);
    if (delay === null || !this.#autoCheck || this.#state.status === 'disabled') return;
    this.#timer = setTimeout(() => void this.check(), delay);
    this.#timer.unref?.();
  }

  #load(): Promise<AutoUpdater> {
    this.#updater ??= (this.options.load ?? loadAutoUpdater)().then((updater) => {
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = true;
      updater.logger = { info: () => {}, warn: (m: unknown) => this.options.log(String(m)), error: (m: unknown) => this.options.log(String(m)), debug: () => {} };
      if (this.options.mockFeedUrl) {
        updater.forceDevUpdateConfig = true;
        updater.setFeedURL({ provider: 'generic', url: this.options.mockFeedUrl });
      }
      updater.on('download-progress', (progress) => {
        this.#onProgress?.();
        this.#set(downloading(this.#state, progress.percent));
      });
      return updater;
    }, (error: unknown) => {
      // Try loading again on the next check rather than failing every check from now on.
      this.#updater = undefined;
      throw error;
    });
    return this.#updater.then((updater) => {
      this.#applyChannel(updater);
      return updater;
    });
  }

  /**
   * Beta looks at the newest beta pre-release or release, whichever came last (beta-mac.yml, or latest-mac.yml on
   * a release); Stable at the latest release (latest-mac.yml). Neither goes back: from a beta, Stable waits for
   * the release of that version.
   */
  #applyChannel(updater: AutoUpdater): void {
    const beta = this.#state.channel === 'beta';
    // Setting `channel` turns allowDowngrade on, so set it first and the flags after.
    updater.channel = beta ? 'beta' : 'latest';
    updater.allowPrerelease = beta;
    updater.allowDowngrade = false;
  }
}

async function fetchTextOrNull(url: string): Promise<string | null> {
  const response = await fetch(url, { headers: { accept: 'application/atom+xml, text/yaml, */*' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Checking for updates failed: HTTP ${response.status} for ${url}`);
  return response.text();
}

async function loadAutoUpdater(): Promise<AutoUpdater> {
  // electron-updater is CommonJS and costs startup time, so it's only loaded for the first check.
  const module = (await import('electron-updater')) as unknown as { autoUpdater?: AutoUpdater; default?: { autoUpdater: AutoUpdater } };
  const updater = module.autoUpdater ?? module.default?.autoUpdater;
  if (!updater) throw new Error('electron-updater did not load');
  return updater;
}
