import { createHash, randomBytes } from 'node:crypto';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  RpcError,
  SYNC_PASSPHRASE_MIN,
  type SyncActivityEntry,
  type SyncApplied,
  type SyncComingBack,
  type SyncDevice,
  type SyncGitCheck,
  type SyncHistoryEntry,
  type SyncIssue,
  type SyncPreview,
  type SyncProject,
  type SyncStatus,
  type SyncUnlock,
} from '@seshboard/protocol';
import { git as runGit } from '../git/gitChanges.ts';
import type { GhCommand } from '../git/pullRequest.ts';
import { syncedBy } from '../memory/personal.ts';
import { removeTree } from '../util/removeTree.ts';
import { FolderBackend, GitBackend, gitProblem, isEmptyFolder, moveClone, repoVisibility, type BackendState, type ClashResolver, type GitRunner, type SyncBackend } from './backends.ts';
import { ITEM_FORMAT, STORE_FORMAT, contentHash, isNewer, itemBytes, newVersion, type ItemFiles, type SyncItem } from './itemFormat.ts';
import { isMergeableJson, mergeJsonText, sameItemFiles } from './jsonMerge.ts';
import { CanvasSource, canvasCodeDiffers, canvasNameOf, isCanvasItem } from './canvasItems.ts';
import type { ItemSource, LocalRead, RestartScope } from './itemSources.ts';
import { projectOfItem } from './itemIds.ts';
import { fromProjectRef } from './seshboardItems.ts';
import { sameSchedule, schedulesComingBack, SHARED_SCHEDULE, type SharedSchedules } from './sharedSchedules.ts';
import type { ProjectLinker } from './projectLinker.ts';
import { firstSyncGroups, reconcile, type BaseEntry, type FirstSync, type LocalItem } from './reconcile.ts';
import type { SecretVault } from './secretVault.ts';
import { applyIncluded, includedHash } from './heldItems.ts';
import { SECRET_PLACEHOLDER } from './syncSecrets.ts';
import { changePassphrase, changeRecoveryKey, createKeyfile, CryptoError, KEYFILE_FORMAT, unlockKeyfile, type Keyfile, type ScryptCost } from './syncCrypto.ts';
import { HISTORY_KEPT, KEYFILE, SyncStore, encryptedCodec, plainCodec, readKeyfile, readManifest, writeKeyfile, writeManifest, writeWhole, type DeviceRecord } from './syncStore.ts';
import { README_FILE, readmeUpdate, syncReadme } from './syncReadme.ts';
import type { CanvasConflict, SyncBackendConfig as SyncBackendInput, SyncStateStore } from './syncState.ts';

/** How often sync looks for other devices' changes when nothing tells it sooner. */
export const SYNC_INTERVAL_MS = 5 * 60_000;
/** A change here is gathered for this long before it is synced (a burst of saves is one sync). */
export const LOCAL_SETTLE_MS = 5_000;
/** An idle device still writes its last sync time this often, so other devices see it is around. */
const DEVICE_RECORD_EVERY_MS = 15 * 60_000;

export interface SyncServiceOptions {
  dataDir: string;
  /**
   * Where Seshboard keeps its Git clone of the sync: `sync` in Seshboard's own folder in the home folder
   * (`~/.seshboard/sync`, `~/.seshboard-dev/sync` for development builds), where people look for their files. The
   * setup's probe clones and Replace's backups stay in `dataDir`: they are the app's own.
   */
  cloneDir?: string;
  state: SyncStateStore;
  linker: ProjectLinker;
  vault: SecretVault;
  /** The item sources for what is chosen now (tools and profiles, memory folders, linked projects, Seshboard). */
  sources(): ItemSource[];
  /** Every source, whatever is chosen (What to sync's counts). */
  allSources?(): ItemSource[];
  /**
   * Whether an item's kind is on (What to sync's lines: Triggers off, Codex memories off). An item of a kind turned
   * off is out of scope: neither sent nor brought in, and never read as deleted.
   */
  partOn?(id: string): boolean;
  /** Where each schedule runs (sharedSchedules.ts): hears what a round read, and what this device's record says of its runs. */
  schedules?: Pick<SharedSchedules, 'pulled' | 'runs'>;
  appVersion: string;
  platform?: NodeJS.Platform;
  /** This device's name until one is chosen (the computer's). */
  defaultDeviceName: string;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string): void;
  changed(status: SyncStatus): void;
  applied(summary: SyncApplied): void;
  git?: GitRunner;
  /** gh, for asking GitHub whether a repository is public; null without it. */
  gh?: GhCommand | null;
  env?: () => Promise<Record<string, string>>;
  /** No timers or watchers (tests drive `syncNow`). */
  manual?: boolean;
  scryptCost?: ScryptCost;
  now?: () => number;
}

const osOf = (platform: NodeJS.Platform): DeviceRecord['os'] => (platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux');

/** The keychain name of a location's data key: one per location, so moving sync never mixes keys. */
const keyName = (backend: SyncBackendInput) => `sync-data-key:${createHash('sha256').update(backend.kind === 'git' ? backend.url : backend.path).digest('hex').slice(0, 16)}`;

/** The words for "it has an item with this id", for the activity list. */
const short = (label: string) => (label.length > 80 ? `${label.slice(0, 77)}…` : label);

/** Each file of a JSON settings item merged three ways (a file on one side only is kept); a file that isn't JSON: the newer. */
function mergeItemFiles(base: ItemFiles | null, local: ItemFiles, remote: ItemFiles, localNewer: boolean): ItemFiles {
  const out: ItemFiles = {};
  for (const name of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[name];
    const r = remote[name];
    if (l === undefined || r === undefined) {
      out[name] = (l ?? r)!;
      continue;
    }
    out[name] = mergeJsonText(base?.[name] ?? null, l, r, localNewer) ?? (localNewer ? l : r);
  }
  return out;
}

/**
 * Device sync, this device's side (docs/device-sync.md): the loop (pull, read both sides, reconcile, write, publish),
 * setup and turning it off, encryption, and what Settings › Sync and backup lists. One sync runs at a time; a request for another
 * while one runs is folded into one more after it.
 */
export class SyncService {
  private backend: SyncBackend | null = null;
  private dataKey: Buffer | null = null;
  private store: SyncStore | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private stateNow: SyncStatus['state'] = 'off';
  private lastBackend: BackendState | null = null;
  private lastError: string | null = null;
  private remoteIds = new Set<string>();
  private remoteCount = 0;
  private problems: Array<{ file: string; problem: 'newer' | 'damaged' }> = [];
  private held: LocalRead['held'] = [];
  private missingTokens: Array<{ itemId: string; label: string; servers: string[] }> = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private settle: ReturnType<typeof setTimeout> | null = null;
  private stopBackendWatch: () => void = () => {};
  private readonly watchers = new Map<string, FSWatcher>();
  private lastScan = 0;
  private lastPullAt = 0;
  private closed = false;
  /** A keyfile made for setup's Protect step, before Start syncing writes it (so the recovery key can be shown first). */
  private pendingKeys: ReturnType<typeof createKeyfile> | null = null;

  constructor(private readonly o: SyncServiceOptions) {}

  private get now() {
    return (this.o.now ?? Date.now)();
  }

  private get git() {
    return this.o.git ?? runGit;
  }

  private get platform() {
    return this.o.platform ?? process.platform;
  }

  /** The Git clone's folder (whether or not sync is on). */
  get cloneDir(): string {
    return this.o.cloneDir ?? join(this.o.dataDir, 'sync', 'repo');
  }

  deviceName(): string {
    return this.o.state.deviceName() ?? this.o.defaultDeviceName;
  }

  // --- Lifecycle -----------------------------------------------------------------------------------------------------

  /** On launch: sync once if it is on, then on the timer. */
  async start(): Promise<void> {
    // The clone used to live in the app's data folder: it moves to Seshboard's folder in the home folder once.
    try {
      if (moveClone(join(this.o.dataDir, 'sync', 'repo'), this.cloneDir)) this.o.log('info', `Sync: moved the clone to ${this.cloneDir}`);
    } catch (error) {
      this.o.log('warn', `Sync: couldn't move the clone to ${this.cloneDir}: ${(error as Error).message}`);
    }
    const config = this.o.state.backend();
    if (!config) return this.emit();
    await this.open(config).catch((error: Error) => this.fail(error));
    this.arm();
    await this.syncNow('launch');
  }

  close(): void {
    this.closed = true;
    this.disarm();
  }

  private arm(): void {
    if (this.o.manual || this.closed) return;
    this.disarm();
    // After sleep the overdue tick fires as the computer wakes, so a sync runs then too.
    this.timer = setInterval(() => void this.syncNow('timer'), SYNC_INTERVAL_MS);
    this.timer.unref?.();
    this.stopBackendWatch = this.backend?.watch(() => this.queue('folder')) ?? (() => {});
  }

  private disarm(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.settle) clearTimeout(this.settle);
    this.settle = null;
    this.stopBackendWatch();
    this.stopBackendWatch = () => {};
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }

  /** A change here (a memory written, a setting saved): synced a moment later, once the burst is over. */
  queue(_reason: string, delay = LOCAL_SETTLE_MS): void {
    if (!this.o.state.backend() || this.closed) return;
    if (this.settle) clearTimeout(this.settle);
    this.settle = setTimeout(() => {
      this.settle = null;
      void this.syncNow('change');
    }, delay);
    this.settle.unref?.();
  }

  /**
   * Other devices' changes, pulled in the background when the last pull is over two minutes old: when New session opens,
   * so they are usually in before Start, and again at Start. Nothing waits for it: a pull over SSH takes seconds, and
   * Start used to sit greyed out for them.
   */
  pullSoon(): void {
    if (!this.o.state.backend() || this.closed || this.running || this.now - this.lastPullAt < 120_000) return;
    void this.syncNow('session').catch(() => {});
  }

  /**
   * A project linked, ignored or kept here by hand: the status goes out at once, so the issue it fixes leaves Settings ›
   * Sync now, not after the sync it queues (a Git pull and push take seconds, and a second change waits for both runs).
   */
  projectsChanged(): void {
    this.emit();
    this.queue('link', 0);
  }

  /** What this device holds for these items, whatever What to sync says now. */
  private async localOf(wanted: (id: string) => boolean): Promise<Map<string, LocalItem>> {
    const reads = await Promise.all((this.o.allSources?.() ?? this.o.sources()).map((s) => s.read().catch(() => ({ items: [] as LocalItem[] }))));
    return new Map(reads.flatMap((r) => r.items).flatMap((i) => (wanted(i.id) ? [[i.id, i]] : [])));
  }

  /**
   * Changes What to sync (`apply`). The items of a line turned on again take the sync's version on the next sync that
   * reaches it. Between two rounds, so none runs half with the old choice.
   */
  async changeWhat(apply: () => void, again: ((id: string) => boolean) | null): Promise<void> {
    const local = again ? await this.localOf(again) : null;
    while (this.running) await this.running.catch(() => {});
    if (again && local) this.o.state.setComingBack([...new Set([...this.o.state.comingBack(), ...local.keys(), ...[...this.o.state.base().keys(), ...this.remoteIds].filter(again)])]);
    apply();
  }

  /** What syncing schedules here again changes on this device, from the sync as it is now. */
  async schedulesAgain(paused: (id: string) => boolean): Promise<SyncComingBack> {
    await this.syncNow('look');
    const items = this.store?.readItems().items ?? new Map<string, SyncItem>();
    const reached = !this.lastError && this.stateNow === 'idle';
    return { reached, ...schedulesComingBack({ local: await this.localOf((id) => id.startsWith('seshboard/schedule/')), remote: items, base: this.o.state.base(), paused, folderHere: (cwd) => fromProjectRef(cwd, this.o.linker) !== null }) };
  }

  /** Runs a sync now; one already running gets one more after it. */
  /**
   * Syncs a held item as it is now: you looked and it holds no secret. Kept by the hash of its files, so a later change
   * holds it back again. Settles with the sync it starts.
   */
  async includeHeld(itemId: string): Promise<SyncStatus> {
    const held = this.held.find((h) => h.id === itemId);
    if (!held?.item) throw new RpcError('NOT_FOUND', 'That item isn’t held back any more.');
    this.o.state.setIncludedHeld({ ...this.o.state.includedHeld(), [itemId]: includedHash(held.item) });
    this.o.state.log({ kind: 'setup', itemId, label: `Included ${held.label} in sync`, device: null, detail: null });
    await this.syncNow('include');
    return this.status();
  }

  syncNow(reason = 'now'): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.runOnce(reason);
        } while (this.again && !this.closed);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  // --- Opening a location --------------------------------------------------------------------------------------------

  private makeBackend(config: SyncBackendInput): SyncBackend {
    return config.kind === 'git' ? new GitBackend(config.url, this.cloneDir, this.git, () => this.deviceName()) : new FolderBackend(config.path);
  }

  /** Makes the backend ready and opens the store with the data key this device keeps (locked without it). */
  private async open(config: SyncBackendInput): Promise<void> {
    this.backend = this.makeBackend(config);
    await this.backend.prepare();
    if (this.o.state.encrypted()) {
      const stored = await this.o.vault.get(keyName(config));
      this.dataKey = stored ? Buffer.from(stored, 'base64') : null;
    } else this.dataKey = null;
    this.store = this.o.state.encrypted() ? (this.dataKey ? new SyncStore(this.backend.root, encryptedCodec(this.dataKey)) : null) : new SyncStore(this.backend.root, plainCodec);
  }

  private fail(error: Error): void {
    this.lastError = error.message;
    this.stateNow = 'paused';
    this.o.log('warn', `Sync: ${error.message}`);
    this.emit();
  }

  // --- The loop ------------------------------------------------------------------------------------------------------

  /** Settles a Git clash on one file: an item by its timestamp (the loser into history), the rest as below. */
  private resolver(): ClashResolver {
    return (path, upstream, mine) => {
      const keep = { text: upstream ?? mine, extra: [] as Array<{ path: string; text: string }> };
      if (upstream === null || mine === null) return keep;
      const store = this.store;
      if (path.startsWith('items/') && store) {
        const name = path.slice('items/'.length, -'.json'.length);
        const a = store.decodeFile(name, upstream);
        const b = store.decodeFile(name, mine);
        if (!a || !b) return { text: a ? upstream : b ? mine : upstream, extra: [] };
        const historyFile = (item: SyncItem) => ({ path: `history/${name}/${item.version.replace(/[^A-Za-z0-9-]/g, '')}.json`, text: store.encodeFile(item) });
        // A JSON settings file both devices pushed at once: merged key by key against the version both came from.
        if (isMergeableJson(a.id) && !a.deleted && !b.deleted && a.files && b.files) {
          const parent = a.parent ?? b.parent;
          const baseItem = parent ? (store.history(a.id).find((v) => v.version === parent) ?? null) : null;
          const files = mergeItemFiles(baseItem?.files ?? null, b.files, a.files, isNewer(b, a));
          const merged = newVersion({ id: a.id, files, updatedAt: Math.max(a.updatedAt, b.updatedAt) + 1, deviceId: this.o.state.deviceId(), label: a.label, parent: a.version });
          return { text: store.encodeFile(merged), extra: [historyFile(a), historyFile(b)] };
        }
        const [loser, text] = isNewer(a, b) ? [b, upstream] : [a, mine];
        return { text, extra: [historyFile(loser)] };
      }
      // The README: both sides wrote it from the sync's state; the repository's stays, and the next round writes it again if it is behind.
      if (path === README_FILE) return { text: upstream, extra: [] };
      if (path === KEYFILE) {
        try {
          const [a, b] = [JSON.parse(upstream) as Keyfile, JSON.parse(mine) as Keyfile];
          return { text: (b.updatedAt ?? 0) > (a.updatedAt ?? 0) ? mine : upstream, extra: [] };
        } catch {
          return keep;
        }
      }
      // A device's own record: its own version wins; the manifest and history files are the same on both sides.
      if (path === `devices/${this.o.state.deviceId()}.json`) return { text: mine, extra: [] };
      return keep;
    };
  }

  private async runOnce(reason: string): Promise<void> {
    const config = this.o.state.backend();
    if (!config || this.closed) return;
    this.stateNow = 'syncing';
    this.emit();
    const comingBack = new Set(this.o.state.comingBack());
    try {
      if (!this.backend) await this.open(config);
      const backend = this.backend!;
      const resolve = this.resolver();
      this.lastBackend = await backend.pull(resolve);
      this.lastPullAt = this.now;
      if (this.lastBackend.error) throw new Error(this.lastBackend.error);
      const manifest = readManifest(backend.root);
      if (!manifest) throw new Error('The sync location has no Seshboard sync in it any more.');
      if (manifest.format > STORE_FORMAT) {
        this.stateNow = 'needsUpdate';
        this.lastError = null;
        return this.emit();
      }
      if (!this.store) {
        this.stateNow = 'locked';
        return this.emit();
      }
      const store = this.store;
      const { items: remote, problems } = store.readItems();
      // The items as they are after this round's writes, for the README.
      const current = new Map(remote);
      this.problems = problems;
      this.remoteIds = new Set(remote.keys());
      this.remoteCount = [...remote.values()].filter((i) => !i.deleted).length;
      if (problems.some((p) => p.problem === 'newer')) this.o.log('info', 'Sync: some items were written by a newer Seshboard and are left as they are.');
      // Projects: linked again now and then (it asks git about every known folder).
      if (this.now - this.lastScan > 10 * 60_000 || reason === 'launch' || reason === 'setup') {
        this.lastScan = this.now;
        await this.o.linker.scan(this.syncedProjects());
      } else this.o.linker.autoLink(this.syncedProjects());

      const online = !this.lastBackend.offline && this.lastBackend.waiting === 0;
      this.o.schedules?.pulled({ online, at: this.now, remote, devices: store.readDevices(), creator: (id) => this.creatorOf(store, id, remote), comingBack });

      const sources = this.o.sources();
      this.watchSources(sources);
      const included = this.o.state.includedHeld();
      const reads = await Promise.all(sources.map((s) => s.read().then((r) => applyIncluded(r, included)).catch((error: Error) => (this.o.log('warn', `Sync: reading ${s.prefix} failed: ${error.message}`), { items: [], held: [], skipped: [] }))));
      const local = new Map<string, LocalItem>();
      const out = new Set<string>();
      this.held = [];
      for (const read of reads) {
        for (const item of read.items) local.set(item.id, item);
        for (const h of read.held) {
          this.held.push(h);
          out.add(h.id);
        }
        for (const id of read.skipped) out.add(id);
      }
      // A file that doesn't read (a newer Seshboard's, or one a drive hasn't finished bringing) is never written over.
      const unreadable = new Set(problems.map((p) => p.file.replace(/\.json$/, '')));
      const ownerOf = (id: string) => sources.find((s) => (s.owns ? s.owns(id) : id.startsWith(s.prefix)));
      // What syncs again after its line was off waits for the sync as it is now: this device's last copy of it can be old.
      const inScope = (id: string) => !out.has(id) && (online || !comingBack.has(id)) && !unreadable.has(store.codec.name(id)) && ownerOf(id) !== undefined && (this.o.partOn?.(id) ?? true);
      const firstSync: FirstSync = this.o.state.pendingFirstSync() ?? 'merge';
      const deviceId = this.o.state.deviceId();
      const devices = new Map(store.readDevices().map((d) => [d.id, d.name]));
      // Your canvases: a clash in code waits for you; one in settings.json alone merges field by field, as it is data.
      const actions = reconcile({
        local,
        remote,
        base: this.o.state.base(),
        inScope,
        firstSync,
        deviceId,
        now: this.now,
        mergeable: (id, mine, theirs) => isMergeableJson(id) || (isCanvasItem(id) && !canvasCodeDiffers(mine.files, theirs.files ?? {})),
        holds: (id, mine, theirs) => isCanvasItem(id) && canvasCodeDiffers(mine.files, theirs.files ?? {}),
        diverged: (theirs, base) => this.diverged(store, theirs, base, deviceId),
        equivalent: (mine, theirs) => sameItemFiles(mine.files, theirs.files ?? {}),
        comingBack: (id) => comingBack.has(id),
      });
      const conflictsBefore = this.o.state.canvasConflicts();
      const conflicts: Record<string, CanvasConflict> = {};

      if (firstSync === 'replace' && actions.some((a) => a.type === 'import' || a.type === 'remove')) this.backup([...local.values()]);

      const bases: Array<{ id: string; version: string; hash: string | null }> = [];
      const applied: SyncApplied = { devices: [], items: [], restart: [] };
      const restarts = new Map<string, SyncApplied['restart'][number]>();
      const noteRestart = (scope: RestartScope | undefined, label: string) => {
        if (!scope) return;
        const key = `${scope.provider}\0${scope.profileId}\0${scope.projectRoot}`;
        const entry = restarts.get(key) ?? { ...scope, labels: [] };
        if (!entry.labels.includes(label)) entry.labels.push(label);
        restarts.set(key, entry);
      };
      let wrote = false;
      for (const action of actions) {
        try {
          if (action.type === 'settle') {
            bases.push({ id: action.item.id, version: action.item.version, hash: action.item.hash });
          } else if (action.type === 'export') {
            const item = newVersion({ id: action.id, files: action.files, updatedAt: action.updatedAt, deviceId, label: action.label, parent: action.previous?.version ?? null });
            store.writeItem(item, action.previous);
            current.set(item.id, item);
            wrote = true;
            bases.push({ id: item.id, version: item.version, hash: item.hash });
            this.o.state.log({ kind: item.deleted ? 'deleted' : 'exported', itemId: item.id, label: short(item.label), device: this.deviceName(), detail: action.lost ? 'newer than the other device’s change, which is in history' : null });
          } else if (action.type === 'import') {
            const { item } = action;
            const source = ownerOf(item.id)!;
            const outcome = item.deleted ? await source.remove(item.id) : await source.write(item);
            if (outcome.deferred) {
              this.o.log('debug', `Sync: ${item.id} waits: ${outcome.deferred}`);
              continue;
            }
            if (action.localLost && !(comingBack.has(item.id) && sameSchedule(action.localLost.files, item.files))) {
              // This device's version lost the clash: kept in history, where Restore can bring it back.
              store.saveHistory(newVersion({ id: item.id, files: action.localLost.files, updatedAt: action.localLost.modified, deviceId, label: action.localLost.label }));
              wrote = true;
              this.o.state.log({ kind: 'conflict', itemId: item.id, label: short(item.label), device: devices.get(item.deviceId) ?? null, detail: 'the synced version won; this device’s is in history' });
            }
            bases.push({ id: item.id, version: item.version, hash: item.hash });
            const from = devices.get(item.deviceId) ?? 'another device';
            if (!applied.devices.includes(from)) applied.devices.push(from);
            applied.items.push({ id: item.id, label: item.label });
            noteRestart(outcome.restart, item.label);
            this.o.state.log({ kind: item.deleted ? 'removed' : 'imported', itemId: item.id, label: short(item.label), device: from, detail: outcome.missingSecrets?.length ? `needs a token here: ${outcome.missingSecrets.join(', ')}` : null });
          } else if (action.type === 'merge') {
            // Both sides of a JSON settings file changed: merged key by key against the version last synced here.
            const { local: mine, item: theirs } = action;
            const baseItem = action.base ? (theirs.version === action.base.version ? theirs : (store.history(theirs.id).find((v) => v.version === action.base!.version) ?? null)) : null;
            const localNewer = mine.modified > 0 && isNewer({ updatedAt: mine.modified, deviceId, version: '' }, theirs);
            const files = mergeItemFiles(baseItem?.files ?? null, mine.files, theirs.files ?? {}, localNewer);
            const merged = newVersion({ id: theirs.id, files, updatedAt: Math.max(mine.modified, theirs.updatedAt + 1, this.now), deviceId, label: theirs.label, parent: theirs.version });
            const from = devices.get(theirs.deviceId) ?? 'another device';
            if (merged.hash === theirs.hash) {
              // Nothing of this device's survived the merge: the synced version, as an import.
              const outcome = await ownerOf(theirs.id)!.write(theirs);
              if (outcome.deferred) continue;
              store.saveHistory(newVersion({ id: theirs.id, files: mine.files, updatedAt: mine.modified, deviceId, label: mine.label }));
              bases.push({ id: theirs.id, version: theirs.version, hash: theirs.hash });
              noteRestart(outcome.restart, theirs.label);
              applied.items.push({ id: theirs.id, label: theirs.label });
              if (!applied.devices.includes(from)) applied.devices.push(from);
              this.o.state.log({ kind: 'imported', itemId: theirs.id, label: short(theirs.label), device: from, detail: null });
              wrote = true;
              continue;
            }
            const outcome = merged.hash === contentHash(mine.files) ? {} : await ownerOf(theirs.id)!.write(merged);
            if ('deferred' in outcome && outcome.deferred) continue;
            // This device's version stays in history (Restore mine); the synced one goes there as the merge replaces it.
            store.saveHistory(newVersion({ id: theirs.id, files: mine.files, updatedAt: mine.modified, deviceId, label: mine.label }));
            store.writeItem(merged, theirs);
            current.set(merged.id, merged);
            wrote = true;
            bases.push({ id: merged.id, version: merged.version, hash: merged.hash });
            if ('restart' in outcome) noteRestart(outcome.restart, theirs.label);
            if (merged.hash !== contentHash(mine.files)) {
              applied.items.push({ id: theirs.id, label: theirs.label });
              if (!applied.devices.includes(from)) applied.devices.push(from);
            }
            this.o.state.log({ kind: 'merged', itemId: theirs.id, label: short(theirs.label), device: from, detail: null });
          } else if (action.type === 'conflict') {
            // Changed here and there: nothing is written, this device runs its own version, and you choose.
            const { item } = action;
            const before = conflictsBefore[item.id];
            const from = devices.get(item.deviceId) ?? 'another device';
            conflicts[item.id] = before?.version === item.version ? before : { version: item.version, device: from, updatedAt: item.updatedAt, since: this.now };
            if (before?.version !== item.version) this.o.state.log({ kind: 'conflict', itemId: item.id, label: short(item.label), device: from, detail: 'changed on both devices: this one runs its own version until you choose' });
          } else if (action.type === 'remove') {
            const outcome = await ownerOf(action.local.id)!.remove(action.local.id);
            if (outcome.deferred) continue;
            if (action.item) bases.push({ id: action.item.id, version: action.item.version, hash: action.item.hash });
            noteRestart(outcome.restart, action.local.label);
            this.o.state.log({ kind: 'removed', itemId: action.local.id, label: short(action.local.label), device: null, detail: 'Replace with synced: it is in the backup' });
          }
        } catch (error) {
          const id = action.type === 'export' ? action.id : action.type === 'remove' ? action.local.id : action.item.id;
          this.o.log('warn', `Sync: ${id} failed: ${(error as Error).message}`);
          this.o.state.log({ kind: 'error', itemId: id, label: short(id), device: null, detail: (error as Error).message });
        }
      }
      this.o.state.setBase(bases, this.now);
      this.o.state.setCanvasConflicts(conflicts);
      if (comingBack.size) {
        // Settled: the same on both sides, or done just now. What waits (its project isn't here) stays on the list.
        const done = new Set(bases.map((b) => b.id));
        const left = new Set(actions.map((a) => (a.type === 'export' ? a.id : a.type === 'remove' ? a.local.id : a.item.id)).filter((id) => !done.has(id)));
        const rest = [...comingBack].filter((id) => !inScope(id) || left.has(id));
        this.o.state.setComingBack(rest);
        // A schedule nobody has yet is asked about once its pause is the sync's.
        if (rest.length < comingBack.size) this.again = true;
      }
      if (firstSync && this.o.state.pendingFirstSync()) this.o.state.setPendingFirstSync(null);

      // Placeholders still in this device's files: tokens to add here.
      this.missingTokens = [];
      for (const item of (await Promise.all(sources.map((s) => s.read().catch(() => ({ items: [] as LocalItem[] }))))).flatMap((r) => r.items)) {
        const text = Object.values(item.files).join('\n');
        if (!text.includes(SECRET_PLACEHOLDER)) continue;
        this.missingTokens.push({ itemId: item.id, label: item.label, servers: [] });
      }

      // This device's record: when something changed, else now and then (an idle device doesn't commit every few minutes).
      const mine = store.readDevices().find((d) => d.id === deviceId);
      const profileCount = new Set(sources.flatMap((s) => (/^(claude|codex|copilot)\//.test(s.prefix) ? [s.prefix] : []))).size;
      if (wrote || applied.items.length || !mine || mine.name !== this.deviceName() || mine.appVersion !== this.o.appVersion || mine.profiles !== profileCount || (mine.scheduleRuns === null) !== !this.o.schedules || this.now - mine.lastSyncedAt > DEVICE_RECORD_EVERY_MS) {
        store.writeDevice({ format: 1, id: deviceId, name: this.deviceName(), os: osOf(this.platform), appVersion: this.o.appVersion, readsFormat: ITEM_FORMAT, lastSyncedAt: this.now, profiles: profileCount, scheduleRuns: this.o.schedules?.runs() ?? null });
        wrote = true;
      }
      // With an item from a newer Seshboard here, that Seshboard writes the README: this one would leave its items out.
      if (!problems.some((p) => p.problem === 'newer') && (await this.writeReadme(backend, store, current))) wrote = true;
      if (wrote) {
        const changes = actions.filter((a) => a.type === 'export').length;
        this.lastBackend = await backend.publish(`${this.deviceName()}: ${changes === 0 ? 'last sync' : `${changes} ${changes === 1 ? 'change' : 'changes'}`}`, resolve);
        if (this.lastBackend.error) throw new Error(this.lastBackend.error);
        // What the push's rebase brought in is read on one more round, right after. Where a schedule runs counts only once
        // it was read back, so that goes for a cloud drive's folder too.
        if (changes > 0 && (backend.kind === 'git' || actions.some((a) => a.type === 'export' && a.id.startsWith(SHARED_SCHEDULE)))) this.again = true;
      }
      for (const entry of restarts.values()) applied.restart.push(entry);
      if (applied.items.length) this.o.applied(applied);
      this.lastError = null;
      this.stateNow = this.lastBackend?.offline ? 'offline' : 'idle';
      this.o.state.setLastSync({ at: this.now, error: null });
    } catch (error) {
      const problem = error instanceof CryptoError ? error.message : (error as Error).message;
      this.lastError = problem;
      this.stateNow = 'paused';
      this.o.state.setLastSync({ at: this.now, error: problem });
      this.o.log('warn', `Sync (${reason}) failed: ${problem}`);
    }
    this.emit();
  }

  /**
   * Writes the repository's README.md when it is missing or behind, in a commit of its own (Git only; a cloud drive's
   * folder gets none). A README the person wrote (no marker) or a newer Seshboard wrote stays as it is. Answers whether
   * there is a commit to push.
   */
  private async writeReadme(backend: SyncBackend, store: SyncStore, items: Map<string, SyncItem>): Promise<boolean> {
    if (backend.kind !== 'git' || !backend.commitFile) return false;
    const path = join(backend.root, README_FILE);
    let before: string | null = null;
    try {
      before = readFileSync(path, 'utf8');
    } catch {
      // None yet.
    }
    const wanted = syncReadme({ items: items.values(), devices: store.readDevices().map((d) => d.name), encrypted: store.codec.encrypted });
    const update = readmeUpdate(before, wanted);
    if (!update) return false;
    writeWhole(path, update.text);
    try {
      await backend.commitFile(README_FILE, update.added ? 'docs: add README' : 'docs: update README');
    } catch (error) {
      // Signing failed, say: the README goes with the sync's own commit, which reports the problem.
      this.o.log('warn', `Sync: couldn't commit the README: ${(error as Error).message}`);
    }
    return true;
  }

  /** The device an item came from first; null when its kept history doesn't go back to its first version. */
  private creatorOf(store: SyncStore, id: string, remote: ReadonlyMap<string, SyncItem>): string | null {
    const current = remote.get(id);
    const history = store.history(id);
    const first = history.at(-1) ?? current;
    return first && history.length < HISTORY_KEPT && !first.parent && !first.deleted ? first.deviceId : null;
  }

  /** When this device last heard from the sync location (ms); 0 before the first time. */
  get pulledAt(): number {
    return this.lastPullAt;
  }

  /** Project ids that have items in the sync (their project memory, settings and actions). */
  private syncedProjects(): Set<string> {
    const ids = new Set<string>();
    for (const id of this.remoteIds) {
      const project = projectOfItem(id);
      if (project) ids.add(project);
    }
    return ids;
  }

  /** Watches the sources' folders (one level each) so a change made in a terminal syncs soon, not on the next tick. */
  private watchSources(sources: ItemSource[]): void {
    if (this.o.manual) return;
    const dirs = new Map<string, ReadonlySet<string> | null>();
    for (const { dir, files } of sources.flatMap((s) => s.watchDirs?.() ?? [])) dirs.set(dir, files ? new Set(files) : null);
    for (const [dir, watcher] of this.watchers) {
      if (dirs.has(dir)) continue;
      watcher.close();
      this.watchers.delete(dir);
    }
    for (const [dir, only] of dirs) {
      if (this.watchers.has(dir) || !existsSync(dir) || this.watchers.size >= 200) continue;
      try {
        const watcher = watch(dir, { persistent: false }, (_event, file) => {
          const name = String(file ?? '');
          if (name.startsWith('.') || (only && !only.has(name))) return;
          this.queue('local');
        });
        watcher.on('error', () => {
          watcher.close();
          this.watchers.delete(dir);
        });
        this.watchers.set(dir, watcher);
      } catch {
        // Read on the timer instead.
      }
    }
  }

  /** Before Replace with synced: every item here, as it is, in the app's data folder. */
  private backup(items: LocalItem[]): string {
    const dir = join(this.o.dataDir, 'sync', 'backups');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `before-replace-${new Date(this.now).toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(path, `${JSON.stringify({ kind: 'seshboard-sync-backup', format: 1, items: items.map(({ id, label, files, modified }) => ({ id, label, files, modified })) }, null, 1)}\n`);
    this.o.state.log({ kind: 'setup', itemId: null, label: 'Backup before Replace with synced', device: null, detail: path });
    return path;
  }

  // --- Status --------------------------------------------------------------------------------------------------------

  status(): SyncStatus {
    const config = this.o.state.backend();
    const last = this.o.state.lastSync();
    const issues: SyncIssue[] = [];
    if (config) {
      for (const h of this.held) issues.push({ key: `held:${h.id}`, kind: 'heldItem', label: `${h.label} stays on this device`, detail: `${h.reason}. Take it out, or include it if it is not a secret.`, itemId: h.id, projectId: null, hits: h.hits ?? [] });
      for (const t of this.missingTokens) issues.push({ key: `token:${t.itemId}`, kind: 'missingToken', label: `${t.label} needs its token on this device`, detail: 'Tokens never sync: each device adds its own.', itemId: t.itemId, projectId: null });
      for (const row of this.projects()) {
        if (row.state === 'moved') issues.push({ key: `moved:${row.projectId}`, kind: 'projectMoved', label: `${row.label} isn’t at ${row.path} any more`, detail: 'Point it at its folder on this device.', itemId: null, projectId: row.projectId });
        else if (row.state === 'choose') issues.push({ key: `choose:${row.projectId}`, kind: 'chooseClone', label: `${row.label} is cloned twice here`, detail: 'Pick the folder it syncs with.', itemId: null, projectId: row.projectId });
        else if (row.state === 'notHere' && row.how === null) issues.push({ key: `missing:${row.projectId}`, kind: 'projectNotHere', label: `${row.label} isn’t on this device`, detail: 'Clone it, link its folder, or leave it off this device.', itemId: null, projectId: row.projectId });
      }
      for (const [itemId, c] of Object.entries(this.o.state.canvasConflicts())) {
        issues.push({ key: `canvas:${itemId}`, kind: 'canvasConflict', label: `${canvasNameOf(itemId) ?? itemId} changed on ${c.device} and here`, detail: 'This device runs its own version until you choose which to keep.', itemId, projectId: null });
      }
      if (this.lastBackend?.signIn) issues.push({ key: 'signIn', kind: 'signIn', label: 'Git sign-in for the sync repository', detail: this.lastBackend.error, itemId: null, projectId: null });
      if (this.lastBackend?.signing) issues.push({ key: 'signing', kind: 'signing', label: 'Commit signing for the sync repository', detail: this.lastBackend.error, itemId: null, projectId: null });
      if (this.stateNow === 'needsUpdate' || this.problems.some((p) => p.problem === 'newer')) issues.push({ key: 'tooOld', kind: 'appTooOld', label: 'Update Seshboard to read newer synced items', detail: null, itemId: null, projectId: null });
    }
    return {
      state: config ? this.stateNow : 'off',
      backend: config ? { kind: config.kind, location: config.kind === 'git' ? config.url : config.path } : null,
      encrypted: !!config && this.o.state.encrypted(),
      deviceId: this.o.state.deviceId(),
      deviceName: this.deviceName(),
      lastSyncAt: last?.at ?? null,
      cloneDir: this.cloneDir,
      lastError: config ? this.lastError : null,
      waiting: this.lastBackend?.waiting ?? 0,
      items: this.remoteCount,
      issues,
    };
  }

  private emit(): void {
    this.o.changed(this.status());
  }

  // --- Setup ---------------------------------------------------------------------------------------------------------

  /**
   * A folder before it is used (the Folder backend, which the app doesn't offer yet: tests and a later slice): there,
   * writable, empty or holding a sync, and which cloud drive syncs it.
   */
  checkFolder(path: string): { path: string; exists: boolean; writable: boolean; empty: boolean; hasSync: boolean; encrypted: boolean; syncedBy: string | null; problem: string | null } {
    const exists = existsSync(path);
    let writable = false;
    try {
      accessSync(exists ? path : join(path, '..'), constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }
    const manifest = exists ? readManifest(path) : null;
    const empty = !exists || isEmptyFolder(path);
    const problem = !writable ? 'Seshboard can’t write in this folder.' : exists && !empty && !manifest ? 'This folder has other files in it. Choose an empty folder, or one another device synced to.' : manifest && manifest.format > STORE_FORMAT ? 'This sync was set up by a newer Seshboard. Update Seshboard first.' : null;
    return { path, exists, writable, empty, hasSync: !!manifest, encrypted: manifest?.encrypted ?? false, syncedBy: syncedBy(path, homedir(), (dir) => existsSync(join(dir, '.git'))), problem };
  }

  /** Looks at a repository: can it be reached with this device's Git sign-in, is it empty, does it hold a sync, is it public. */
  async checkGit(url: string): Promise<SyncGitCheck> {
    const probe = join(this.o.dataDir, 'sync', `probe-${randomBytes(4).toString('hex')}`);
    const env = (await this.o.env?.()) ?? {};
    const base: SyncGitCheck = { url, reachable: false, empty: true, hasSync: false, encrypted: false, visibility: 'unknown', problem: null };
    try {
      mkdirSync(join(this.o.dataDir, 'sync'), { recursive: true });
      // Every branch, not only the one the repository's HEAD names: sync's commits are on `main`, and a repository
      // whose HEAD says `master` (Git's default on many setups) would otherwise look empty.
      await this.git(join(this.o.dataDir, 'sync'), ['clone', '--quiet', '--depth', '1', '--no-single-branch', '--', url, probe], { env: { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeout: 120_000 });
      const hasHead = await this.git(probe, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false);
      if (!hasHead) {
        const hasMain = await this.git(probe, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main']).then(() => true, () => false);
        if (hasMain) await this.git(probe, ['checkout', '--quiet', '-B', 'main', 'origin/main']);
      }
      const manifest = readManifest(probe);
      const empty = isEmptyFolder(probe);
      const visibility = await repoVisibility(url, { git: this.git, gh: this.o.gh ?? null, env, cwd: join(this.o.dataDir, 'sync') });
      const problem = !empty && !manifest ? 'This repository has other files in it. Use an empty repository for sync.' : visibility === 'public' && !manifest?.encrypted ? 'This repository is public. Turn on encryption, or use a private repository.' : null;
      return { url, reachable: true, empty, hasSync: !!manifest, encrypted: manifest?.encrypted ?? false, visibility, problem };
    } catch (error) {
      return { ...base, problem: gitProblem(error).message };
    } finally {
      try {
        removeTree(probe);
      } catch (error) {
        // A copy left behind is harmless, and must not hide what the check found.
        this.o.log('warn', `Sync: could not remove ${probe}: ${(error as Error).message}`);
      }
    }
  }

  /** Opens a location for the preview and setup: the backend ready, the store read with the key (asked for when encrypted). */
  private async openFor(config: SyncBackendInput, unlock: SyncUnlock | null): Promise<{ backend: SyncBackend; store: SyncStore | null; dataKey: Buffer | null; encrypted: boolean }> {
    const backend = this.makeBackend(config);
    await backend.prepare();
    const resolve = this.resolver();
    if (backend.kind === 'git') {
      const state = await backend.pull(resolve);
      if (state.error) throw new RpcError('GIT_FAILED', state.error);
    }
    const manifest = readManifest(backend.root);
    if (!manifest) return { backend, store: null, dataKey: null, encrypted: false };
    if (manifest.format > STORE_FORMAT) throw new RpcError('UNSUPPORTED', 'This sync was set up by a newer Seshboard. Update Seshboard first.');
    if (!manifest.encrypted) return { backend, store: new SyncStore(backend.root, plainCodec), dataKey: null, encrypted: false };
    if (!unlock) throw new RpcError('LOCKED', 'This sync is encrypted. Enter its passphrase or recovery key.');
    const keyfile = readKeyfile(backend.root);
    if (!keyfile) throw new RpcError('INVALID', 'This sync is encrypted, but its keyfile.json is missing.');
    try {
      const dataKey = unlockKeyfile(keyfile, unlock);
      return { backend, store: new SyncStore(backend.root, encryptedCodec(dataKey)), dataKey, encrypted: true };
    } catch (error) {
      throw new RpcError('WRONG_PASSPHRASE', (error as Error).message);
    }
  }

  /** The first sync on this device: what is different, new, only here and the same. */
  async preview(config: SyncBackendInput, unlock: SyncUnlock | null): Promise<SyncPreview> {
    const { store, encrypted } = await this.openFor(config, unlock);
    const remote = store?.readItems().items ?? new Map<string, SyncItem>();
    const sources = this.o.sources();
    const included = this.o.state.includedHeld();
    const reads = await Promise.all(sources.map((s) => s.read().then((r) => applyIncluded(r, included))));
    const local = new Map(reads.flatMap((r) => r.items).map((i) => [i.id, i]));
    const out = new Set(reads.flatMap((r) => [...r.skipped, ...r.held.map((h) => h.id)]));
    const inScope = (id: string) => !out.has(id) && sources.some((s) => (s.owns ? s.owns(id) : id.startsWith(s.prefix))) && (this.o.partOn?.(id) ?? true);
    const groups = firstSyncGroups(local, remote, inScope, this.o.state.deviceId(), isMergeableJson, (mine, theirs) => sameItemFiles(mine.files, theirs.files ?? {}));
    return { encrypted, ...groups, held: reads.flatMap((r) => r.held.map(({ id, label, reason }) => ({ id, label, reason }))), devices: store ? store.readDevices().map((d) => d.name) : [] };
  }

  /**
   * Turns sync on with a location: a new sync (made here, encrypted with a passphrase when asked), or one another
   * device made (unlocked with its passphrase or recovery key). `mode` settles what both sides have. A public Git
   * repository is refused unless the sync is encrypted. Answers the recovery key once, for a new encrypted sync.
   */
  async setUp(input: { backend: SyncBackendInput; deviceName?: string; mode: FirstSync; encryption?: { passphrase: string } | null; unlock?: SyncUnlock | null }): Promise<{ status: SyncStatus; recoveryKey: string | null }> {
    this.disarm();
    this.backend = null;
    this.store = null;
    const { backend: config } = input;
    if (config.kind === 'folder') {
      const check = this.checkFolder(config.path);
      if (check.problem) throw new RpcError('INVALID', check.problem);
    }
    const opened = await this.openFor(config, input.unlock ?? null);
    let recoveryKey: string | null = null;
    let dataKey = opened.dataKey;
    let encrypted = opened.encrypted;
    const fresh = !readManifest(opened.backend.root);
    if (fresh) {
      // A new sync goes in an empty folder or repository: anything else there is someone else's files.
      if (!isEmptyFolder(opened.backend.root)) throw new RpcError('INVALID', config.kind === 'git' ? 'This repository has other files in it. Use an empty repository for sync.' : 'This folder has other files in it. Choose an empty folder.');
      if (input.encryption) {
        if (input.encryption.passphrase.length < SYNC_PASSPHRASE_MIN) throw new RpcError('INVALID', `Use a passphrase of at least ${SYNC_PASSPHRASE_MIN} characters.`);
        // The keys made for the Protect step, when the passphrase is the same: their recovery key was shown there.
        const pending = this.pendingKeys && this.opensWith(this.pendingKeys.keyfile, input.encryption.passphrase) ? this.pendingKeys : null;
        const made = pending ?? createKeyfile(input.encryption.passphrase, this.o.scryptCost);
        this.pendingKeys = null;
        writeKeyfile(opened.backend.root, made.keyfile);
        dataKey = made.dataKey;
        recoveryKey = made.recoveryKey;
        encrypted = true;
      }
    } else if (input.encryption && !encrypted) throw new RpcError('INVALID', 'This sync isn’t encrypted. Join it as it is, or set up a new one with encryption.');
    if (config.kind === 'git' && !encrypted) {
      const visibility = await repoVisibility(config.url, { git: this.git, gh: this.o.gh ?? null, env: (await this.o.env?.()) ?? {}, cwd: join(this.o.dataDir, 'sync') });
      if (visibility === 'public') throw new RpcError('PUBLIC_REPO', 'This repository is public. Turn on encryption, or use a private repository.');
    }
    if (fresh) writeManifest(opened.backend.root, encrypted, this.now);
    if (dataKey) {
      const kept = await this.o.vault.set(keyName(config), dataKey.toString('base64'));
      if (!kept) this.o.log('warn', 'Sync: the system keychain isn’t available; the passphrase is asked for again after a restart.');
      // Kept in memory for this run either way.
      this.dataKey = dataKey;
    }
    // A new location starts from nothing: every item is a first sync.
    this.o.state.clearBase();
    this.o.state.setBackend(config);
    this.o.state.setEncrypted(encrypted);
    this.o.state.setPendingFirstSync(input.mode);
    if (input.deviceName?.trim()) this.o.state.setDeviceName(input.deviceName.trim().slice(0, 60));
    this.backend = opened.backend;
    this.store = encrypted ? new SyncStore(opened.backend.root, encryptedCodec(dataKey!)) : new SyncStore(opened.backend.root, plainCodec);
    this.o.state.log({ kind: 'setup', itemId: null, label: fresh ? 'Sync set up' : 'Joined the sync', device: this.deviceName(), detail: config.kind === 'git' ? config.url : config.path });
    this.lastScan = 0;
    this.arm();
    await this.syncNow('setup');
    return { status: this.status(), recoveryKey };
  }

  private opensWith(keyfile: Keyfile, passphrase: string): boolean {
    try {
      unlockKeyfile(keyfile, { passphrase });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Setup's Protect step: makes the data key and its keyfile for this passphrase now, so the recovery key can be shown
   * (and saved) before Start syncing, which writes them. Nothing is written yet.
   */
  prepareEncryption(passphrase: string): { recoveryKey: string } {
    if (passphrase.length < SYNC_PASSPHRASE_MIN) throw new RpcError('INVALID', `Use a passphrase of at least ${SYNC_PASSPHRASE_MIN} characters.`);
    this.pendingKeys = createKeyfile(passphrase, this.o.scryptCost);
    return { recoveryKey: this.pendingKeys.recoveryKey };
  }

  /** A new recovery key (the old one stops working), with the passphrase or the old recovery key. Shown once. */
  async newRecoveryKey(current: SyncUnlock): Promise<{ recoveryKey: string }> {
    const config = this.o.state.backend();
    if (!config || !this.backend || !this.o.state.encrypted()) throw new RpcError('INVALID', 'Sync isn’t encrypted.');
    await this.running?.catch(() => {});
    const keyfile = readKeyfile(this.backend.root);
    if (!keyfile || keyfile.format > KEYFILE_FORMAT) throw new RpcError('INVALID', 'keyfile.json can’t be changed by this Seshboard.');
    let dataKey: Buffer;
    try {
      dataKey = unlockKeyfile(keyfile, current);
    } catch (error) {
      throw new RpcError('WRONG_PASSPHRASE', (error as Error).message);
    }
    const next = changeRecoveryKey(keyfile, dataKey, this.now);
    writeKeyfile(this.backend.root, next.keyfile);
    this.o.state.log({ kind: 'setup', itemId: null, label: 'New recovery key', device: this.deviceName(), detail: null });
    this.lastBackend = await this.backend.publish(`${this.deviceName()}: new recovery key`, this.resolver());
    this.emit();
    return { recoveryKey: next.recoveryKey };
  }

  /** Projects as `projects`, after asking git about the folders this device knows (setup's Projects step). */
  async scanProjects(): Promise<SyncProject[]> {
    this.lastScan = this.now;
    await this.o.linker.scan(this.syncedProjects());
    return this.projects();
  }

  /** Brings back this device's own last version of an item that another device's newer change replaced. */
  async restoreMine(itemId: string): Promise<void> {
    const store = this.requireStore();
    const deviceId = this.o.state.deviceId();
    const current = store.readItems().items.get(itemId);
    const mine = store.history(itemId).find((v) => v.deviceId === deviceId && v.version !== current?.version);
    if (!mine) throw new RpcError('NOT_FOUND', 'This device’s version isn’t in the history any more.');
    await this.restore(itemId, mine.version);
  }

  /** Turns sync off on this device. The sync location and other devices are left as they are. */
  async turnOff(): Promise<SyncStatus> {
    await this.running?.catch(() => {});
    const config = this.o.state.backend();
    this.disarm();
    if (config) await this.o.vault.set(keyName(config), null);
    this.o.state.setBackend(null);
    this.o.state.clearBase();
    this.o.state.setPendingFirstSync(null);
    this.o.state.setEncrypted(false);
    this.backend = null;
    this.store = null;
    this.dataKey = null;
    this.held = [];
    this.missingTokens = [];
    this.stateNow = 'off';
    this.lastError = null;
    this.o.state.log({ kind: 'setup', itemId: null, label: 'Sync turned off on this device', device: this.deviceName(), detail: null });
    this.emit();
    return this.status();
  }

  /** Opens an encrypted sync this device has no key for (after a keychain reset): the passphrase or recovery key. */
  async unlock(secret: SyncUnlock): Promise<SyncStatus> {
    const config = this.o.state.backend();
    if (!config) throw new RpcError('NOT_FOUND', 'Sync is off.');
    if (!this.backend) this.backend = this.makeBackend(config);
    const keyfile = readKeyfile(this.backend.root);
    if (!keyfile) throw new RpcError('INVALID', 'keyfile.json is missing from the sync.');
    let dataKey: Buffer;
    try {
      dataKey = unlockKeyfile(keyfile, secret);
    } catch (error) {
      throw new RpcError('WRONG_PASSPHRASE', (error as Error).message);
    }
    await this.o.vault.set(keyName(config), dataKey.toString('base64'));
    this.dataKey = dataKey;
    this.store = new SyncStore(this.backend.root, encryptedCodec(dataKey));
    await this.syncNow('unlock');
    return this.status();
  }

  /** A new passphrase for the sync: the same data key, wrapped again. The recovery key stays the same. */
  async changePassphrase(current: SyncUnlock, next: string): Promise<void> {
    const config = this.o.state.backend();
    if (!config || !this.backend || !this.o.state.encrypted()) throw new RpcError('INVALID', 'Sync isn’t encrypted.');
    if (next.length < SYNC_PASSPHRASE_MIN) throw new RpcError('INVALID', `Use a passphrase of at least ${SYNC_PASSPHRASE_MIN} characters.`);
    await this.running?.catch(() => {});
    const keyfile = readKeyfile(this.backend.root);
    if (!keyfile || keyfile.format > KEYFILE_FORMAT) throw new RpcError('INVALID', 'keyfile.json can’t be changed by this Seshboard.');
    let dataKey: Buffer;
    try {
      dataKey = unlockKeyfile(keyfile, current);
    } catch (error) {
      throw new RpcError('WRONG_PASSPHRASE', (error as Error).message);
    }
    writeKeyfile(this.backend.root, changePassphrase(keyfile, dataKey, next, this.now));
    this.o.state.log({ kind: 'setup', itemId: null, label: 'Passphrase changed', device: this.deviceName(), detail: null });
    this.lastBackend = await this.backend.publish(`${this.deviceName()}: new passphrase`, this.resolver());
    this.emit();
  }

  // --- What Settings › Sync and backup lists ------------------------------------------------------------------------------------

  devices(): SyncDevice[] {
    const store = this.store;
    if (!store) return [];
    const newest = Math.max(ITEM_FORMAT, ...[...(store.readItems().items.values())].map((i) => i.format));
    const deviceId = this.o.state.deviceId();
    return store
      .readDevices()
      .map((d) => ({ id: d.id, name: d.name, os: d.os, appVersion: d.appVersion, lastSyncedAt: d.lastSyncedAt, profiles: d.profiles, thisDevice: d.id === deviceId, needsUpdate: d.readsFormat < newest }))
      .sort((a, b) => Number(b.thisDevice) - Number(a.thisDevice) || b.lastSyncedAt - a.lastSyncedAt);
  }

  /**
   * Takes a device that is gone out of the device list: its record leaves the sync (its items stay). A device that
   * syncs again writes itself back. This device can't be removed here; turning sync off is for that.
   */
  async removeDevice(id: string): Promise<void> {
    const store = this.requireStore();
    if (id === this.o.state.deviceId()) throw new RpcError('INVALID', 'This is this device. Turn off sync to take it out.');
    await this.running?.catch(() => {});
    const name = store.readDevices().find((d) => d.id === id)?.name ?? 'A device';
    if (!store.removeDevice(id)) throw new RpcError('NOT_FOUND', 'That device isn’t in the sync any more.');
    this.o.state.log({ kind: 'setup', itemId: null, label: `Removed ${name} from the devices`, device: this.deviceName(), detail: null });
    if (this.backend) this.lastBackend = await this.backend.publish(`${this.deviceName()}: removed ${name}`, this.resolver());
    this.emit();
  }

  renameDevice(name: string): void {
    this.o.state.setDeviceName(name.trim().slice(0, 60));
    this.queue('rename', 0);
    this.emit();
  }

  projects(): SyncProject[] {
    return this.o.linker.list(this.syncedProjects());
  }

  activity(limit: number): SyncActivityEntry[] {
    return this.o.state.activity(limit);
  }

  /** An item's versions: the current one and its history, newest first. */
  history(itemId: string): SyncHistoryEntry[] {
    const store = this.requireStore();
    const current = store.readItems().items.get(itemId);
    const devices = new Map(store.readDevices().map((d) => [d.id, d.name]));
    const all = [...(current ? [current] : []), ...store.history(itemId)];
    return all.map((v) => ({ version: v.version, updatedAt: v.updatedAt, device: devices.get(v.deviceId) ?? 'another device', deleted: v.deleted, bytes: itemBytes(v.files), current: v.version === current?.version }));
  }

  /** Makes an older version the current one again, on every device: written as a new change from this device. */
  async restore(itemId: string, version: string): Promise<void> {
    const store = this.requireStore();
    await this.running?.catch(() => {});
    const old = store.history(itemId).find((v) => v.version === version);
    if (!old) throw new RpcError('NOT_FOUND', 'That version isn’t in the history any more.');
    const current = store.readItems().items.get(itemId) ?? null;
    const item = newVersion({ id: itemId, files: old.files, updatedAt: Math.max(this.now, (current?.updatedAt ?? 0) + 1), deviceId: this.o.state.deviceId(), label: old.label });
    const source = this.o.sources().find((s) => (s.owns ? s.owns(itemId) : itemId.startsWith(s.prefix)));
    if (source) {
      const outcome = item.deleted ? await source.remove(itemId) : await source.write(item);
      if (outcome.deferred) throw new RpcError('UNAVAILABLE', `It can’t be restored here now: ${outcome.deferred}.`);
    }
    store.writeItem(item, current);
    this.o.state.setBase([{ id: item.id, version: item.version, hash: item.hash }], this.now);
    this.o.state.log({ kind: 'restored', itemId, label: short(item.label), device: this.deviceName(), detail: null });
    if (this.backend) this.lastBackend = await this.backend.publish(`${this.deviceName()}: restored ${item.label}`, this.resolver());
    this.emit();
  }

  /**
   * Whether the sync's version of an item was made without this device's last version of it: two devices pushed at once
   * and Git kept the other one, so this device's change is only in history. Its parents are followed back through the
   * history; a version with no parent (older Seshboard, a restore) counts as following on.
   */
  private diverged(store: SyncStore, theirs: SyncItem, base: BaseEntry, deviceId: string): boolean {
    if (!theirs.parent) return false;
    const history = new Map(store.history(theirs.id).map((v) => [v.version, v]));
    const mine = history.get(base.version);
    if (!mine || mine.deviceId !== deviceId) return false;
    let parent: string | undefined = theirs.parent;
    for (let step = 0; parent && step < 40; step++) {
      if (parent === base.version) return false;
      parent = history.get(parent)?.parent;
    }
    return true;
  }

  /**
   * Settles a canvas that changed here and on another device (`sync.resolveCanvas`):
   *
   * - `mine`: this device's version goes on to every device; the other one stays in history.
   * - `theirs`: the other version comes here; this one goes to history. It asks for trust before it runs.
   * - `both`: the other version becomes a canvas of its own, `<name>-<device>`, and this one goes on as in `mine`.
   * - `aside`: the other version is written to a folder outside your canvases folder, for the agent to merge from. The
   *   clash stays until you choose `mine` (with the merged canvas) or another answer.
   */
  async resolveCanvas(itemId: string, choice: 'mine' | 'theirs' | 'both' | 'aside'): Promise<{ id?: string; folder?: string }> {
    const store = this.requireStore();
    await this.running?.catch(() => {});
    const conflict = this.o.state.canvasConflicts()[itemId];
    if (!conflict) throw new RpcError('NOT_FOUND', 'That canvas has no clash to settle any more.');
    const theirs = store.readItems().items.get(itemId);
    const source = this.o.sources().find((s) => s instanceof CanvasSource) as CanvasSource | undefined;
    if (!theirs || theirs.deleted || !theirs.files || !source) throw new RpcError('UNAVAILABLE', 'The other version is not here now. Sync again, then choose.');
    const settled = () => {
      const rest = { ...this.o.state.canvasConflicts() };
      delete rest[itemId];
      this.o.state.setCanvasConflicts(rest);
    };
    let out: { id?: string; folder?: string } = {};
    if (choice === 'aside') {
      const folder = join(this.o.dataDir, 'sync', 'canvas-merge', `${canvasNameOf(itemId) ?? 'canvas'}-${theirs.version.slice(0, 8)}`);
      source.writeAside(theirs, folder);
      return { folder };
    }
    if (choice === 'theirs') {
      const mine = (await source.read()).items.find((i) => i.id === itemId);
      if (mine) store.saveHistory(newVersion({ id: itemId, files: mine.files, updatedAt: mine.modified, deviceId: this.o.state.deviceId(), label: mine.label }));
      const outcome = await source.write(theirs);
      if (outcome.deferred) throw new RpcError('UNAVAILABLE', `It can’t be written here now: ${outcome.deferred}.`);
      this.o.state.log({ kind: 'imported', itemId, label: short(theirs.label), device: conflict.device, detail: 'you chose the other device’s version; this one is in history' });
    } else {
      if (choice === 'both') out = { id: await source.writeCopy(theirs, conflict.device) };
      this.o.state.log({ kind: 'exported', itemId, label: short(theirs.label), device: this.deviceName(), detail: choice === 'both' ? `you kept both: the other device’s version is ${out.id}` : 'you kept this device’s version; the other one is in history' });
    }
    // The base moves to the other version: this device's own then reads as the one change since, and goes out.
    this.o.state.setBase([{ id: itemId, version: theirs.version, hash: theirs.hash }], this.now);
    settled();
    this.emit();
    void this.syncNow('canvas');
    return out;
  }

  private requireStore(): SyncStore {
    if (!this.store) throw new RpcError(this.o.state.backend() ? 'LOCKED' : 'NOT_FOUND', this.o.state.backend() ? 'Unlock the sync first.' : 'Sync is off.');
    return this.store;
  }

  /**
   * What each source holds here, by prefix (What to sync), from every source whatever is chosen: its items with their
   * sizes, what is held back, and the settings whose tokens are taken out.
   */
  async counts(): Promise<Map<string, { items: Array<{ id: string; bytes: number }>; held: LocalRead['held']; tokens: NonNullable<LocalRead['tokens']> }>> {
    const out = new Map<string, { items: Array<{ id: string; bytes: number }>; held: LocalRead['held']; tokens: NonNullable<LocalRead['tokens']> }>();
    // Project memory comes from the linked projects. Before the first scan (sync not set up yet, or not run since the
    // launch) nothing is linked, and every project's memory would count as nothing.
    if (!this.lastScan) {
      this.lastScan = this.now;
      await this.o.linker.scan(this.syncedProjects());
    }
    const included = this.o.state.includedHeld();
    for (const source of this.o.allSources?.() ?? this.o.sources()) {
      const read = applyIncluded(await source.read().catch(() => ({ items: [], held: [], skipped: [] }) as LocalRead), included);
      const entry = out.get(source.prefix) ?? { items: [], held: [], tokens: [] };
      entry.items.push(...read.items.map((i) => ({ id: i.id, bytes: itemBytes(i.files) })));
      entry.held.push(...read.held);
      entry.tokens.push(...(read.tokens ?? []));
      out.set(source.prefix, entry);
    }
    return out;
  }
}
