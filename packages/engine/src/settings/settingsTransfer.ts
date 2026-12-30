import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  BACKUP_SECTIONS,
  cleanNote,
  DEFAULT_PREFERENCES,
  Schedule,
  Trigger,
  TriggerSettings,
  TriggerVersion,
  AutomationSwitch,
  OFF_UNTIL_MAX_MS,
  Pipeline,
  isBuiltInPipeline,
  samePersona,
  type Persona,
  SavedPrompt,
  SavedPromptInput,
  BrowserBookmark,
  BrowserFavorite,
  BrowserProfile,
  LaterItem,
  browserProfileNameClash,
  BUILTIN_PROFILE_ID,
  ExportedProfile,
  ExportedProject,
  ICON_EXTENSIONS,
  ProjectAction,
  RpcError,
  SETTINGS_FILE_FORMAT,
  isLocalAbsolutePath,
  parseSettingsFile,
  sanitizePreferences,
  type BackupSection,
  type ExportedIcon,
  type FolderMapping,
  type ImportChange,
  type ImportMode,
  type ImportPreview,
  type Preferences,
  type SettingsFile,
  tierLabel,
  type AutoModelPrefs,
  NO_SOUND,
  SOUND_EVENTS,
  type NotificationPrefs,
  type SoundEvent,
  type SoundPrefs,
  ATTENTION_MODE_LABEL,
  type AttentionPrefs,
  carryDone,
  WorktreeCleanupSettings,
} from '@seshboard/protocol';
import { parseThemeFile } from '@seshboard/protocol/theme';
import type { ActionStore } from '../actions/actionStore.ts';
import { MY_TRUST } from '../canvas/canvasHost.ts';
import type { ScheduleStore } from '../schedules/scheduleStore.ts';
import type { TriggerStore } from '../triggers/triggerStore.ts';
import type { AutomationSettingsStore } from '../triggers/automationSettings.ts';
import type { PipelineStore } from '../pipelines/pipelineStore.ts';
import type { SavedPromptStore } from '../prompts/savedPromptStore.ts';
import type { PersonaStore } from '../personas/personaStore.ts';
import { readStoredPersona } from '../sync/personaItems.ts';
import type { LaterStore } from '../later/laterStore.ts';
import { BrowserProfileError, type BrowserProfiles } from '../browser/profiles.ts';
import type { BrowserBookmarks } from '../browser/bookmarks.ts';
import type { BrowserFavorites } from '../browser/favorites.ts';
import type { AppStateStore, JsonValue } from '../db/appState.ts';
import { readProfileDefaults, type ProfileStore } from '../profiles/profileStore.ts';
import { parseDefaults, type ProjectRegistry, type StoredIcon } from '../projects/projectRegistry.ts';

/**
 * App choices a settings file carries, with their names in the import preview. The rest of app_state is
 * cache or belongs to this Mac (window layout, the open session, command lists, the shell's PATH).
 */
/** Where the personal memory folder is, when one was chosen. Backed up as a path; the memories themselves never are. */
export const PERSONAL_DIR_KEY = 'memory.personalDir';

export const CHOICE_KEYS: Record<string, string> = {
  'editor.default': 'Default editor',
  'newSession.defaults': 'New session defaults',
  'claudeUpdate.enabled': 'Check for Claude Code updates',
  'clone.settings': 'Clone new projects',
  'pipelines.showBuiltIns': 'Show built-in pipelines',
  [PERSONAL_DIR_KEY]: 'Personal memory folder',
};

/** Clean up worktrees' settings among the app choices. They have their own table, with the clean-up's other state. */
export const WORKTREE_CLEANUP_CHOICE = 'worktrees.cleanup';

/** Internal bookkeeping that has no label and no line in an import: sanitizing never returns it, the default carries it. */
// The first launch setup's mark belongs to this computer: an import never sets it (it would reopen or hide the setup).
// So do What's new's: which release it showed, and the welcome tour.
// The helper model names a profile by this computer's own id, which means nothing in a file: it stays per computer, and a file never carries it.
type InternalPreference = 'fileLinkClickRevision' | 'setupCompletedAt' | 'whatsNewSeen' | 'welcomeShown' | 'helperModel';

const PREFERENCE_LABELS: Record<Exclude<keyof Preferences, InternalPreference>, string> = {
  colorScheme: 'Appearance',
  sidebarStyle: 'Sidebar style',
  toolActivity: 'Tool activity',
  conversationView: 'Conversation view',
  fileLinkClick: 'Clicking a file link',
  promptOutline: 'Show prompt outline',
  turnDetails: 'Under each reply',
  fadeInactivePanes: 'Fade inactive panes',
  sidePanelOnNewSession: 'Open the side panel in new sessions',
  minimalMode: 'Minimal mode',
  codeHighlighting: 'Code highlighting',
  companionAnimations: 'Companion animations',
  projectColors: 'Project colours',
  fileIconTheme: 'File icons',
  confirmQuit: 'Ask before quitting',
  remoteIdleLine: 'Show in the sidebar when nobody is connected',
  sessionScope: 'Sessions in the sidebar',
  startupView: 'On startup',
  projectOrder: 'Project order',
  newSessionMode: 'Global permission mode',
  newSessionModel: 'Global model',
  newSessionEffort: 'Global effort',
  newSessionFallbackModel: 'Global fallback model',
  chrome: 'Use Claude in Chrome',
  agentVisuals: 'Visuals in replies',
  browserEnabled: 'Allow browser',
  webPreview: 'Allow browser previews',
  browserIntro: 'The browser card in the sidebar',
  companionsIntro: 'The companions card in the sidebar',
  projectTags: 'Pick a project with @',
  projectTagsIntro: 'The project tags card in New session',
  keepAwake: 'Keep this computer awake',
  autoUpdate: 'Automatic updates',
  updateChannel: 'Update channel',
  focusLimit: 'Focus limit',
  focusMode: 'At the focus limit',
  focusCountExternal: 'Count terminal and IDE sessions',
  focusCountRemote: 'Count sessions on other computers',
  themeId: 'Theme',
  colorThemeId: 'Seshboard theme',
  appIcon: 'App icon',
  appIconOnRemote: 'Use the app icon on your phone too',
  dockActivity: 'Show when Claude is working in the Dock',
  menuBar: 'Show in the menu bar',
  keepRunning: 'Keep running when the window closes',
  hideDock: 'Hide from the Dock while no window is open',
  quickStartShortcut: 'Quick start shortcut',
  quickStartBackground: 'Start quick starts in the background',
  quickStartNeedsYou: 'Show what needs you in quick start',
  notificationsPausedUntil: 'Do not disturb',
  archiveAfterDays: 'Move finished sessions to Done after',
  deleteArchived: 'Delete Done sessions',
  doneOnMerge: 'Move to Done when its pull request merges',
  markReadAfter: 'Mark as read after',
  whileWorking: 'Enter while Claude is working',
  midTurnReplies: 'Answer while working',
  escapeTwiceToStop: 'Press Esc twice to stop',
  quickReplies: 'Suggested replies',
  autoModel: 'Auto model',
  catchUpSummaries: 'Write catch-up summaries with the helper model',
  activitySummaries: 'Write the day in short with the helper model',
  skimMarks: 'Let the agent mark its key sentences',
  replyHighlights: 'Highlights in replies',
  replyHighlightProfiles: 'Highlights in replies: profiles',
  showThinking: 'Show thinking',
  catchUpFolded: 'Show catch-ups folded',
  resumeAtLimit: 'Resume after a usage limit resets',
  showCost: 'Show estimated cost',
  showBarCost: 'Show it on the usage bars',
  costCurrency: 'Currency',
  contextWarning: 'Large context',
  showMods: 'Show mods',
  hiddenMods: 'Mods with their UI hidden',
  githubHintSeen: 'Projects that showed the GitHub CLI hint',
  providerOffersDismissed: 'Tools found on this computer, not offered again',
  companionRulesHintDismissed: 'Companions whose hint about rules was dismissed',
  companionTabs: 'The tab each companion’s chat last showed',
  companionThreadWidth: 'Width of a companion’s thread',
  companionThreadSizing: 'Size of a companion’s thread',
  sidebarSort: 'Sidebar order',
  browserControl: 'Allow Seshboard to control the browser',
  browserScripts: 'Allow scripts in pages',
  browserSearch: 'Search from the address bar',
  browserSearchUrl: 'Custom search address',
  sidebarGroup: 'Group sidebar by',
  sidebarShowDone: 'Show Done in the sidebar',
  subSessionGroups: 'Group sub-sessions by state',
  subSessionGroupsClosed: 'Groups of sub-sessions that start closed',
  railHidden: 'Tools hidden from the rail',
  railHiddenCanvases: 'Project canvases hidden from the rail',
  railApps: 'Apps pinned to the rail',
  canvasesFolder: 'Canvases folder',
  canvasIdleMinutes: 'Stop a canvas after it is idle for',
  canvasPrefs: 'Your canvases: on, activity bar, Stop when idle',
  navCanvases: 'Canvases on the activity bar',
  canvasSessions: 'Sessions your canvases started',
  siteActions: 'Site actions',
  railOrder: 'Order of the tools on the rail',
  navRailOrder: 'Order of the views on the left rail',
  navRailHidden: 'Views hidden from the left rail',
  navRailRemoteCompanions: 'Other computers’ companions on the left rail',
  companionOrder: 'Order of the companions in the sidebar',
  quickActions: 'Quick actions on hover',
  quickActionsShow: 'Quick actions to show',
  githubStar: 'Star on GitHub',
  notifications: 'Notifications',
  sounds: 'Sounds',
  attention: 'Attention',
};

/** The sounds' moments as Settings › Attention names them. */
const SOUND_LABELS: Record<SoundEvent, string> = { question: 'Asks a question', needsYou: 'Needs your OK', finished: 'Finished', error: 'Stopped with an error', actionEnded: 'Project action ended' };

/** What the settings file is read from and written to. */
export interface SettingsStores {
  db: DatabaseSync;
  appState: AppStateStore;
  projects: ProjectRegistry;
  profiles: ProfileStore;
  actions: ActionStore;
  /** Scheduled sessions; a file's schedules are skipped without it. */
  schedules?: ScheduleStore;
  /** Event triggers; a file's triggers are skipped without it. */
  triggers?: TriggerStore;
  /** Triggers settings and the switches for triggers and schedules; a file's are skipped without it. */
  automation?: AutomationSettingsStore;
  /**
   * Flips the switch for all triggers or a project's the way `triggers.setSwitch` does, without a choice for what came
   * in meanwhile, so Triggers settings decide (Ask skips). Without it, the switch is only stored.
   */
  triggerSwitch?(scope: { kind: 'all' } | { kind: 'project'; root: string }, on: boolean, offUntil: number | null): void;
  /** Your pipelines; a file's pipelines are skipped without it. */
  pipelines?: PipelineStore;
  /** Your saved prompts; a file's prompts are skipped without it. */
  prompts?: SavedPromptStore;
  /** Your personas; a file's personas are skipped without it. */
  personas?: PersonaStore;
  /** The queue; a file's queue is skipped without it. */
  later?: LaterStore;
  /** Browser profiles, bookmarks and favourites; a file's browser section is skipped without them. */
  browser?: { profiles: BrowserProfiles; bookmarks: BrowserBookmarks; favorites: BrowserFavorites };
  /** Clean up worktrees: its settings when you changed any, and the way to change them; a file's are skipped without it. */
  worktreeCleanup?: { saved(): WorktreeCleanupSettings | null; save(settings: WorktreeCleanupSettings): void };
}

export interface ExportOptions {
  sections: readonly BackupSection[];
  /** Main keeps the preferences; the renderer passes them in. */
  preferences: unknown;
  /** Main keeps imported themes too: their files. */
  themes?: readonly unknown[];
  appVersion: string;
  now?: Date;
  /**
   * Put the triggers' history in the file: only the automatic backup before an import does. Left out: no history, so a
   * file you export to share, or device sync's entries, never carry old prompts by accident.
   */
  withTriggerVersions?: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** "name, icon and defaults": the parts that are set, joined for a sentence. */
const listOf = (parts: Array<string | false>) => {
  const set = parts.filter((p): p is string => Boolean(p));
  return set.length < 2 ? (set[0] ?? '') : `${set.slice(0, -1).join(', ')} and ${set.at(-1)}`;
};
/** Deleting archived sessions: "off", or "after 30 days". */
const isDeleting = (value: unknown): value is { enabled: boolean; afterDays: number } => typeof value === 'object' && value !== null && 'enabled' in value && 'afterDays' in value;
/** Notifications: only the switch. */
const isNotifications = (value: unknown): value is NotificationPrefs => typeof value === 'object' && value !== null && Object.keys(value).length === 1 && 'enabled' in value;
/** Sounds: "Needs you Ping, Finished Glass, …, 50%" (Settings › Attention's Sound column says which play). */
const isSounds = (value: unknown): value is SoundPrefs => typeof value === 'object' && value !== null && 'byEvent' in value && 'volume' in value;
const showSounds = (sounds: SoundPrefs) =>
  `${SOUND_EVENTS.map((event) => `${SOUND_LABELS[event]} ${sounds.byEvent[event] === NO_SOUND ? 'None' : sounds.byEvent[event]}`).join(', ')}, ${Math.round(sounds.volume * 100)}%`;
/** Attention: the mode's name ("Pull", "Custom"). */
const isAttention = (value: unknown): value is AttentionPrefs => typeof value === 'object' && value !== null && 'byState' in value && 'mode' in value;
/** Auto model: "off", or "on, picks Haiku, Sonnet and Opus, balanced". */
const isAutoModel = (value: unknown): value is AutoModelPrefs => typeof value === 'object' && value !== null && 'allowed' in value && 'lean' in value;
// A focus limit of null is the limit turned off.
const showValue = (value: unknown) =>
  typeof value === 'boolean'
    ? value
      ? 'on'
      : 'off'
    : value === null
      ? 'off'
      : isNotifications(value)
        ? value.enabled
          ? 'on'
          : 'off'
      : isSounds(value)
        ? showSounds(value)
      : isAttention(value)
        ? ATTENTION_MODE_LABEL[value.mode]
      : isDeleting(value)
        ? value.enabled
          ? `after ${value.afterDays} days`
          : 'off'
        : isAutoModel(value)
          ? value.enabled
            ? `on, picks ${listOf(value.allowed.map(tierLabel))}, ${value.lean}`
            : 'off'
          : // The global model and effort: empty leaves it to Claude Code.
            value === ''
            ? "Claude Code's default"
            : String(value);

/** A stored icon as it travels in a file; an image that is gone or unreadable falls back to the detected icon. */
function exportIcon(icon: StoredIcon | null): ExportedIcon | null {
  if (!icon) return null;
  if (icon.kind !== 'file') return icon;
  const ext = extname(icon.path).toLowerCase();
  if (!(ICON_EXTENSIONS as readonly string[]).includes(ext)) return null;
  try {
    return { kind: 'image', ext: ext as (typeof ICON_EXTENSIONS)[number], data: readFileSync(icon.path).toString('base64') };
  } catch {
    return null;
  }
}

/** Builds a settings file from the chosen sections. Only user choices; nothing derived from ~/.claude. */
export function exportSettings(stores: SettingsStores, options: ExportOptions): SettingsFile {
  const want = new Set(options.sections);
  const file: SettingsFile = {
    // The file's kind keeps the name from before the rename, so older versions still import it.
    kind: 'switchboard-settings',
    format: SETTINGS_FILE_FORMAT,
    appVersion: options.appVersion,
    exportedAt: (options.now ?? new Date()).toISOString(),
  };
  if (want.has('preferences')) {
    const { helperModel: _perComputer, ...shared } = { ...DEFAULT_PREFERENCES, ...sanitizePreferences(options.preferences) };
    file.preferences = shared;
  }
  if (want.has('themes')) file.themes = (options.themes ?? []).filter((raw) => !('error' in parseThemeFile(raw)));
  if (want.has('profiles')) {
    const entries = stores.profiles.exportEntries();
    const dirOf = (id: string) => entries.find((e) => e.id === id)?.dir ?? null;
    file.profiles = {
      list: entries.map(({ dir, name, color, defaults, provider }) => ({ dir, provider, name, color, defaults: Object.values(defaults).some((v) => v !== null) ? defaults : null })),
      default: dirOf(stores.profiles.defaultId()),
      links: stores.profiles.links().map(({ root, profileId }) => ({ path: root, profile: dirOf(profileId) })),
    };
  }
  if (want.has('projects')) {
    file.projects = stores.projects.addedEntries().map((entry) => ({
      path: entry.root,
      name: entry.name,
      icon: exportIcon(entry.icon),
      defaults: entry.defaults && Object.values(entry.defaults).some((v) => v !== null) ? entry.defaults : null,
    }));
  }
  if (want.has('actions')) {
    const global: ProjectAction[] = [];
    const byProject = new Map<string, ProjectAction[]>();
    for (const { projectRoot, action } of stores.actions.all()) {
      if (projectRoot === null) global.push(action);
      else byProject.set(projectRoot, [...(byProject.get(projectRoot) ?? []), action]);
    }
    const trusted = new Map<string, string[]>();
    // Your own canvases are kept there too, under no folder: that trust stays on this computer.
    for (const { projectRoot, hash } of stores.actions.trustedAll()) if (projectRoot !== MY_TRUST) trusted.set(projectRoot, [...(trusted.get(projectRoot) ?? []), hash]);
    file.actions = {
      global,
      projects: [...byProject].map(([path, actions]) => ({ path, actions })),
      order: stores.actions.orders().map(({ projectRoot, ids }) => ({ path: projectRoot, ids })),
      trusted: [...trusted].map(([path, hashes]) => ({ path, hashes })),
    };
  }
  if (want.has('schedules') && stores.schedules) {
    // The last run stays here: it points at sessions on this computer. So does an end's count of runs (`done`).
    file.schedules = stores.schedules.list().map(({ lastRun: _lastRun, runs: _runs, skippedRuns: _skipped, ...schedule }) => ({ ...schedule, rule: carryDone(schedule.rule, null) }));
    if (stores.automation) file.schedulesSwitch = stores.automation.schedulesSwitch();
  }
  if (want.has('triggers') && stores.triggers) {
    // What its checks found stays here: it points at issues and sessions on this computer.
    file.triggers = stores.triggers.list().map(exportedTrigger);
    if (options.withTriggerVersions) file.triggerVersions = stores.triggers.allVersions();
    if (stores.automation) {
      file.triggerSettings = stores.automation.triggerSettings();
      file.triggerSwitches = stores.automation.projectSwitches().map(({ root, switch: value }) => ({ path: root, switch: value }));
    }
  }
  if (want.has('pipelines') && stores.pipelines) {
    // Built-ins come with every Seshboard, and runs point at sessions on this computer: neither goes in the file.
    file.pipelines = stores.pipelines.own();
  }
  if (want.has('prompts') && stores.prompts) {
    // Yours only: shared prompts are in the project's .seshboard.json, which travels with the project.
    const global: unknown[] = [];
    const byProject = new Map<string, unknown[]>();
    for (const { scope, ...prompt } of stores.prompts.all()) {
      if (scope.kind === 'global') global.push(prompt);
      else if (scope.kind === 'personal') byProject.set(scope.root, [...(byProject.get(scope.root) ?? []), prompt]);
    }
    file.prompts = { global, projects: [...byProject].map(([path, prompts]) => ({ path, prompts })) };
  }
  if (want.has('personas') && stores.personas) file.personas = stores.personas.own().map(({ builtIn: _builtIn, ...persona }) => persona);
  if (want.has('later') && stores.later) file.later = stores.later.list();
  if (want.has('browser') && stores.browser) {
    // The pages' cookies and storage stay on this computer: only the profiles' names, colours and projects go.
    file.browser = { profiles: stores.browser.profiles.list(), bookmarks: stores.browser.bookmarks.list(), favorites: stores.browser.favorites.list() };
  }
  if (want.has('choices')) {
    const choices: Record<string, JsonValue> = {};
    for (const key of Object.keys(CHOICE_KEYS)) {
      const value = stores.appState.get(key);
      if (value !== null) choices[key] = value;
    }
    const cleanup = stores.worktreeCleanup?.saved();
    if (cleanup) choices[WORKTREE_CLEANUP_CHOICE] = cleanup;
    file.choices = choices;
  }
  if (want.has('sessions')) {
    const ids = (sql: string) => (stores.db.prepare(sql).all() as Array<{ id: string }>).map((r) => r.id);
    file.sessions = {
      pinned: ids('SELECT id FROM session_flags WHERE pinned = 1 ORDER BY id'),
      archived: stores.db.prepare('SELECT id, archived_at AS at FROM session_flags WHERE archived_at IS NOT NULL ORDER BY id').all() as Array<{ id: string; at: number }>,
      owned: ids('SELECT id FROM owned_sessions ORDER BY id'),
      continued: ids('SELECT id FROM continued_sessions ORDER BY id'),
      notes: stores.db.prepare('SELECT id, note FROM session_flags WHERE note IS NOT NULL ORDER BY id').all() as Array<{ id: string; note: string }>,
      donePrs: stores.db.prepare('SELECT id, done_pr AS pr, merged_at AS mergedAt FROM session_flags WHERE done_pr IS NOT NULL ORDER BY id').all() as Array<{ id: string; pr: number; mergedAt: number | null }>,
      reminders: stores.db.prepare('SELECT id, remind_at AS at, reminded_at AS remindedAt FROM session_flags WHERE remind_at IS NOT NULL ORDER BY id').all() as Array<{ id: string; at: number; remindedAt: number | null }>,
    };
  }
  return file;
}

export function writeSettingsFile(path: string, file: SettingsFile): void {
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
}

/** Reads and validates a settings file; errors are worded for the person importing it. */
export function readSettingsFile(path: string): SettingsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new RpcError(missing ? 'NOT_FOUND' : 'INVALID', missing ? `No file at ${path}` : 'This file is not valid JSON, so it is not a Seshboard settings file.');
  }
  const parsed = parseSettingsFile(raw);
  if ('error' in parsed) throw new RpcError('INVALID', parsed.error);
  return parsed.file;
}

const BACKUPS_KEPT = 10;

/** Writes the current settings next to the app's data before an import, keeping the newest few. Returns its path. */
export function writeBackup(dir: string, file: SettingsFile, now = new Date()): string {
  mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const path = join(dir, `seshboard-settings-before-import-${stamp}.json`);
  writeSettingsFile(path, file);
  // Also the ones named before the rename (switchboard-…), newest first by their time.
  const stampOf = (name: string) => name.replace(/^(seshboard|switchboard)-settings-before-import-/, '');
  const old = readdirSync(dir)
    .filter((name) => /^(seshboard|switchboard)-settings-before-import-.*\.json$/.test(name))
    .sort((a, b) => stampOf(b).localeCompare(stampOf(a)))
    .slice(BACKUPS_KEPT);
  for (const name of old) rmSync(join(dir, name), { force: true });
  return path;
}

export interface ImportOptions {
  sections: readonly BackupSection[];
  mode: ImportMode;
  /** Project folders from the file pointed at folders on this Mac. */
  relocate: readonly FolderMapping[];
  /** The current preferences (from main), to compare with. */
  preferences: unknown;
  /** The imported themes there are now (their files, from main), to compare with. */
  themes?: readonly unknown[];
  /**
   * Replace changes what the file has, but takes nothing out that it lacks and keeps the projects' order: device sync
   * brings one entry at a time (docs/device-sync.md), and a file of one schedule must not remove the others.
   */
  keepUnlisted?: boolean;
  /** Who a trigger's new version is credited to in its history: `import` (the default), or `sync` for device sync. */
  versionBy?: 'import' | 'sync';
}

export interface ImportPlan {
  preview: ImportPreview;
  /**
   * Applies the import. Returns the preferences for main to apply (null when they weren't imported), and
   * the themes for main to add (or to replace the one with the same name).
   */
  apply(): { preferences: Partial<Preferences> | null; themes: ThemeToAdd[] };
}

/** A theme from a settings file, for main: added, or replacing the imported theme with the same name. */
export interface ThemeToAdd {
  raw: unknown;
  how: 'add' | 'replace';
}

/**
 * A folder here. A path in another platform's form (a Mac folder in a file imported on Windows) is never one,
 * though Windows would read `/Users/…` as a folder on the current drive.
 */
const isFolder = (path: string) => isLocalAbsolutePath(path, process.platform) && existsSync(path) && statSync(path).isDirectory();

/** How the import preview names the machine. */
const THIS_COMPUTER = process.platform === 'darwin' ? 'this Mac' : 'this computer';

/**
 * Works out what importing a file would change and how. Merge adds what is missing and keeps your
 * values where both have one; Replace makes projects, actions, app choices and preferences match the
 * file. Sessions are only ever added. Imported shell actions need approval before they run, unless the
 * same command is already yours here.
 */
export function planImport(stores: SettingsStores, file: SettingsFile, options: ImportOptions): ImportPlan {
  const replace = options.mode === 'replace';
  /** Replace's removals (and the projects' new order), unless the file is only some entries (`keepUnlisted`). */
  const removeUnlisted = replace && !options.keepUnlisted;
  const want = new Set(options.sections);
  const present = BACKUP_SECTIONS.filter((s) => file[s] !== undefined);
  const has = (section: BackupSection) => want.has(section) && file[section] !== undefined;
  const relocated = new Map(options.relocate.map((m) => [m.from, m.to]));
  const target = (path: string) => relocated.get(path) ?? path;

  const changes: ImportChange[] = [];
  let unchanged = 0;
  const missing = new Set<string>();
  /** Database writes, run in one transaction. */
  const writes: Array<() => void> = [];
  /** Run after the transaction (they open their own). */
  const after: Array<() => void> = [];
  const note = (section: BackupSection, label: string, change: ImportChange['change'], detail: string | null = null) => changes.push({ section, label, change, detail });
  /** Where a folder from the file is on this Mac, or null (then noted as missing). */
  const locate = (path: string): string | null => {
    const to = target(path);
    if (isFolder(to)) return to;
    missing.add(path);
    return null;
  };
  const relocatedNote = (from: string, to: string) => (from === to ? null : `from ${from}`);

  // --- Preferences --------------------------------------------------------------------------
  let preferences: Partial<Preferences> | null = null;
  if (has('preferences')) {
    preferences = {};
    const current: Preferences = { ...DEFAULT_PREFERENCES, ...sanitizePreferences(options.preferences) };
    const incoming = sanitizePreferences(file.preferences);
    for (const key of Object.keys(incoming) as Array<keyof Preferences>) {
      if (key === 'fileLinkClickRevision' || key === 'setupCompletedAt' || key === 'whatsNewSeen' || key === 'welcomeShown' || key === 'helperModel') continue;
      const value = incoming[key];
      if (same(current[key], value)) unchanged++;
      // A preference still at its default counts as never set: Merge fills it in.
      else if (replace || same(current[key], DEFAULT_PREFERENCES[key])) {
        Object.assign(preferences, { [key]: value });
        note('preferences', PREFERENCE_LABELS[key], 'change', `${showValue(current[key])} → ${showValue(value)}`);
      } else note('preferences', PREFERENCE_LABELS[key], 'keep', `yours: ${showValue(current[key])}, file: ${showValue(value)}`);
    }
  }

  // --- Themes -------------------------------------------------------------------------------
  // Only ever added or replaced (by name), never removed: built-in themes are always there.
  const themes: ThemeToAdd[] = [];
  if (has('themes')) {
    const names = new Map<string, string>();
    for (const raw of options.themes ?? []) {
      const parsed = parseThemeFile(raw);
      if (!('error' in parsed)) names.set(parsed.theme.name.toLowerCase(), JSON.stringify(parsed.theme));
    }
    for (const [index, raw] of file.themes!.entries()) {
      const parsed = parseThemeFile(raw);
      if ('error' in parsed) {
        note('themes', `Theme ${index + 1}`, 'skip', parsed.error);
        continue;
      }
      const { name } = parsed.theme;
      const existing = names.get(name.toLowerCase());
      if (existing === undefined) {
        note('themes', name, 'add');
        themes.push({ raw, how: 'add' });
      } else if (existing === JSON.stringify(parsed.theme)) unchanged++;
      else if (replace) {
        note('themes', name, 'change', 'replaced by the file');
        themes.push({ raw, how: 'replace' });
      } else note('themes', name, 'keep', 'you have a theme with this name');
    }
  }

  // --- Claude profiles ----------------------------------------------------------------------
  // A profile is its config folder; the built-in one (dir null) is always here. Profiles are added with the folder
  // (made if it's missing: Claude Code fills it in, and you sign in again), and only Replace removes the ones the file lacks.
  if (has('profiles')) {
    const incoming = file.profiles!;
    /** Where a profile's folder is on this computer, or null (then noted as missing): a folder, or one that can be made. */
    const placeProfile = (dir: string): string | null => {
      const to = target(dir);
      if (isLocalAbsolutePath(to, process.platform) && (isFolder(to) || isFolder(dirname(to)))) return to;
      missing.add(dir);
      return null;
    };
    /** The folder a profile in the file has here, by the file's name for it (null: built-in). */
    const here = new Map<string | null, string | null>([[null, null]]);
    const kept = new Set<string>();
    for (const [index, raw] of incoming.list.entries()) {
      const parsed = ExportedProfile.safeParse(raw);
      if (!parsed.success) {
        note('profiles', `Profile ${index + 1}`, 'skip', 'not readable');
        continue;
      }
      const entry = parsed.data;
      const dir = entry.dir === null ? null : placeProfile(entry.dir);
      if (entry.dir !== null && dir === null) {
        note('profiles', entry.name, 'skip', `folder not found on ${THIS_COMPUTER}`);
        continue;
      }
      here.set(entry.dir, dir);
      const defaults = entry.defaults ? readProfileDefaults(JSON.stringify(entry.defaults)) : null;
      const usefulDefaults = defaults && Object.values(defaults).some((v) => v !== null) ? defaults : null;
      const id = stores.profiles.idOfDir(dir);
      if (id === null) {
        note('profiles', entry.name, 'add', dir === null ? null : relocatedNote(entry.dir!, dir));
        writes.push(() => {
          const added = stores.profiles.add(entry.name, entry.color, dir!, entry.provider);
          if (usefulDefaults) stores.profiles.setDefaults(added, usefulDefaults);
        });
        continue;
      }
      kept.add(id);
      const existing = stores.profiles.exportEntries().find((e) => e.id === id)!;
      const existingDefaults = Object.values(existing.defaults).some((v) => v !== null) ? existing.defaults : null;
      const nameDiffers = existing.name !== entry.name;
      const colorDiffers = existing.color !== entry.color;
      const defaultsDiffer = !same(existingDefaults, usefulDefaults);
      if (!nameDiffers && !colorDiffers && !defaultsDiffer) {
        unchanged++;
        continue;
      }
      const what = listOf([nameDiffers && 'name', colorDiffers && 'colour', defaultsDiffer && 'defaults for new sessions']);
      // Merge fills in only what isn't set here: the defaults. A name and colour are always set.
      const takeDefaults = defaultsDiffer && (replace || existingDefaults === null);
      const takeLook = replace && (nameDiffers || colorDiffers);
      if (takeDefaults || takeLook) {
        note('profiles', existing.name, 'change', what);
        writes.push(() => {
          if (takeLook) stores.profiles.update(id, { name: entry.name, color: entry.color });
          if (takeDefaults) stores.profiles.setDefaults(id, usefulDefaults ?? readProfileDefaults(null));
        });
      } else note('profiles', existing.name, 'keep', `your ${what} ${what === 'name' || what === 'colour' ? 'differs' : 'differ'}`);
    }
    if (removeUnlisted) {
      for (const entry of stores.profiles.exportEntries()) {
        if (entry.dir === null || kept.has(entry.id)) continue;
        note('profiles', entry.name, 'remove', 'its folder, login and sessions stay');
        writes.push(() => stores.profiles.removeWithin(entry.id));
      }
    }
    // The default profile, and which projects use which, by folder. A profile that wasn't imported can't be used.
    if (incoming.default !== undefined && here.has(incoming.default)) {
      const wanted = here.get(incoming.default)!;
      const currentDefault = stores.profiles.defaultId();
      const currentDir = stores.profiles.exportEntries().find((e) => e.id === currentDefault)?.dir ?? null;
      if (wanted === currentDir) unchanged++;
      else if (replace || currentDefault === BUILTIN_PROFILE_ID) {
        note('profiles', 'Default profile', 'change', `${stores.profiles.exportEntries().find((e) => e.id === currentDefault)?.name} → ${incoming.default === null ? 'built-in' : basename(incoming.default)}`);
        writes.push(() => {
          const id = stores.profiles.idOfDir(wanted);
          if (id) stores.profiles.setDefault(id);
        });
      } else note('profiles', 'Default profile', 'keep', 'yours differs');
    }
    for (const link of incoming.links) {
      const root = locate(link.path);
      if (!root || !here.has(link.profile)) continue;
      const wantedDir = here.get(link.profile)!;
      const existing = stores.profiles.projectProfile(root);
      const label = `${basename(root)} uses ${link.profile === null ? 'the built-in profile' : basename(link.profile)}`;
      const existingDir = existing === null ? undefined : (stores.profiles.exportEntries().find((e) => e.id === existing)?.dir ?? null);
      if (existingDir === wantedDir) unchanged++;
      else if (existing === null || replace) {
        note('profiles', label, existing === null ? 'add' : 'change');
        writes.push(() => {
          const id = stores.profiles.idOfDir(wantedDir);
          if (id) stores.profiles.linkProject(root, id);
        });
      } else note('profiles', label, 'keep', 'yours differs');
    }
  }

  // --- Projects -----------------------------------------------------------------------------
  if (has('projects')) {
    const current = new Map(stores.projects.addedEntries().map((e) => [e.root, e]));
    const order: string[] = [];
    for (const [index, raw] of file.projects!.entries()) {
      const parsed = ExportedProject.safeParse(raw);
      if (!parsed.success) {
        note('projects', `Project ${index + 1}`, 'skip', 'not readable');
        continue;
      }
      const entry = parsed.data;
      const root = locate(entry.path);
      if (!root) {
        note('projects', entry.path, 'skip', `folder not found on ${THIS_COMPUTER}`);
        continue;
      }
      if (order.includes(root)) continue;
      order.push(root);
      const defaults = entry.defaults ? parseDefaults(entry.defaults) : null;
      const usefulDefaults = defaults && Object.values(defaults).some((v) => v !== null) ? defaults : null;
      const setIcon = () => {
        const icon = entry.icon;
        if (!icon) stores.projects.setIcon(root, { kind: 'auto' });
        else if (icon.kind === 'image') {
          try {
            stores.projects.setIconImage(root, icon.ext, Buffer.from(icon.data, 'base64'));
          } catch {
            // An unusable image: the project keeps the detected icon.
            stores.projects.setIcon(root, { kind: 'auto' });
          }
        } else stores.projects.setIcon(root, icon);
      };
      const setDefaults = () => stores.projects.setDefaults(root, usefulDefaults ?? parseDefaults({}));
      const setName = () => stores.projects.rename(root, entry.name);
      const existing = current.get(root);
      if (!existing) {
        note('projects', root, 'add', relocatedNote(entry.path, root));
        writes.push(() => {
          stores.projects.add(root);
          setName();
          setIcon();
          setDefaults();
        });
        continue;
      }
      const nameDiffers = (existing.name ?? null) !== entry.name;
      const iconDiffers = !same(exportIcon(existing.icon), entry.icon);
      const defaultsDiffer = !same(existing.defaults, usefulDefaults);
      if (!nameDiffers && !iconDiffers && !defaultsDiffer) {
        unchanged++;
        continue;
      }
      const what = listOf([nameDiffers && 'name', iconDiffers && 'icon', defaultsDiffer && 'defaults for new sessions']);
      // Merge fills in only what isn't set here.
      const takeName = nameDiffers && (replace || existing.name === null);
      const takeIcon = iconDiffers && (replace || existing.icon === null);
      const takeDefaults = defaultsDiffer && (replace || existing.defaults === null);
      if (takeName || takeIcon || takeDefaults) {
        note('projects', root, 'change', what);
        writes.push(() => {
          if (takeName) setName();
          if (takeIcon) setIcon();
          if (takeDefaults) setDefaults();
        });
      } else note('projects', root, 'keep', `your ${what} ${what === 'name' || what === 'icon' ? 'differs' : 'differ'}`);
    }
    if (removeUnlisted) {
      for (const root of current.keys()) {
        if (order.includes(root)) continue;
        note('projects', root, 'remove', 'off the list; nothing on disk changes');
        writes.push(() => stores.projects.remove(root));
      }
      after.push(() => stores.projects.reorder(order));
    }
  }

  // --- Actions ------------------------------------------------------------------------------
  if (has('actions')) {
    const key = (scope: string | null, id: string) => `${scope ?? ''}\0${id}`;
    const current = new Map(stores.actions.all().map((e) => [key(e.projectRoot, e.action.id), e]));
    const seen = new Set<string>();
    const scopes: Array<{ path: string | null; actions: unknown[] }> = [
      { path: null, actions: file.actions!.global },
      ...file.actions!.projects,
    ];
    for (const scope of scopes) {
      const root = scope.path === null ? null : locate(scope.path);
      const where = scope.path === null ? 'all projects' : basename(root ?? scope.path);
      for (const [index, raw] of scope.actions.entries()) {
        const parsed = ProjectAction.safeParse(raw);
        const name = (raw as { name?: unknown })?.name;
        const label = `${parsed.success ? parsed.data.name : typeof name === 'string' ? name : `Action ${index + 1}`} · ${where}`;
        if (!parsed.success) {
          note('actions', label, 'skip', 'not readable');
          continue;
        }
        if (scope.path !== null && !root) {
          note('actions', label, 'skip', `folder not found on ${THIS_COMPUTER}`);
          continue;
        }
        const action = parsed.data;
        const k = key(root, action.id);
        if (seen.has(k)) continue;
        seen.add(k);
        const existing = current.get(k);
        const shell = action.type === 'shell';
        if (!existing) {
          note('actions', label, 'add', shell ? 'needs your approval before it runs' : null);
          writes.push(() => stores.actions.save(root, action, undefined, shell));
        } else if (same(existing.action, action)) unchanged++;
        else if (replace) {
          // Approval is for a command: one you already have here (and approved) stays approved.
          const needsApproval = shell && (existing.imported || existing.action.type !== 'shell' || existing.action.command !== action.command);
          note('actions', label, 'change', needsApproval ? 'needs your approval before it runs' : null);
          writes.push(() => stores.actions.save(root, action, undefined, needsApproval));
        } else note('actions', label, 'keep', 'yours differs');
      }
    }
    if (removeUnlisted) {
      for (const [k, entry] of current) {
        if (seen.has(k)) continue;
        note('actions', `${entry.action.name} · ${entry.projectRoot === null ? 'all projects' : basename(entry.projectRoot)}`, 'remove');
        writes.push(() => stores.actions.remove(entry.projectRoot, entry.action.id));
      }
    }
    // The order you gave a project's actions: yours stays on Merge, unless you never moved them.
    for (const { path, ids } of file.actions!.order ?? []) {
      const root = locate(path);
      const label = `Order of actions · ${basename(root ?? path)}`;
      if (!root) {
        note('actions', label, 'skip', `folder not found on ${THIS_COMPUTER}`);
        continue;
      }
      const mine = stores.actions.order(root);
      if (same(mine, ids)) unchanged++;
      else if (replace || mine.length === 0) {
        note('actions', label, 'change');
        writes.push(() => stores.actions.setOrder(root, ids));
      } else note('actions', label, 'keep', 'yours differs');
    }
    // Commands you approved: only ever added, so nothing approved here is taken back.
    for (const { path, hashes } of file.actions!.trusted ?? []) {
      const root = locate(path);
      const label = `Approved commands · ${basename(root ?? path)}`;
      if (!root) {
        note('actions', label, 'skip', `folder not found on ${THIS_COMPUTER}`);
        continue;
      }
      const fresh = [...new Set(hashes)].filter((hash) => !stores.actions.isTrustedHash(root, hash));
      unchanged += hashes.length - fresh.length;
      if (fresh.length === 0) continue;
      note('actions', `${fresh.length} approved ${fresh.length === 1 ? 'command' : 'commands'} · ${basename(root)}`, 'add', 'they run without asking');
      writes.push(() => {
        for (const hash of fresh) stores.actions.trustHash(root, hash);
      });
    }
  }

  // --- Scheduled sessions -------------------------------------------------------------------
  // By id, like actions. A schedule whose folder isn't here (and wasn't pointed elsewhere) comes in paused, with the
  // reason its row shows, so it doesn't run until you have the folder and resume it.
  if (has('schedules') && stores.schedules) {
    const scheduleStore = stores.schedules;
    const current = new Map(scheduleStore.list().map((s) => [s.id, s]));
    const seen = new Set<string>();
    for (const [index, raw] of file.schedules!.entries()) {
      const draft = (raw as { draft?: { cwd?: unknown } } | null)?.draft;
      const from = typeof draft?.cwd === 'string' ? draft.cwd : null;
      const root = from === null ? null : locate(from);
      const moved = from !== null && root === null ? from : (root ?? from);
      const parsed = Schedule.safeParse({ ...(raw as object), draft: { ...draft, cwd: moved }, lastRun: null, runs: [], skippedRuns: [] });
      const name = (raw as { name?: unknown })?.name;
      const label = parsed.success ? parsed.data.name : typeof name === 'string' ? name : `Schedule ${index + 1}`;
      if (!parsed.success) {
        note('schedules', label, 'skip', from !== null && root === null ? `folder not found on ${THIS_COMPUTER}` : 'not readable');
        continue;
      }
      // A pause syncs, so a folder missing here must not stop the schedule on the computer that runs it: a run says so.
      const synced = options.versionBy === 'sync';
      const missingFolder = root === null && !synced;
      if (seen.has(parsed.data.id)) continue;
      seen.add(parsed.data.id);
      const existing = current.get(parsed.data.id);
      // An end's count of runs is this computer's: the one here stays, and a new schedule starts at 0.
      // Where it runs is this computer's to keep; a new one from a file runs here, unless it ran on every computer.
      const runsOn = parsed.data.runsOn?.kind === 'every' ? parsed.data.runsOn : undefined;
      const incoming: Schedule = { ...parsed.data, rule: carryDone(parsed.data.rule, existing?.rule), runsOn: existing?.runsOn ?? null, ...(missingFolder ? { paused: true, pausedReason: 'Folder not found' } : {}) };
      const detail = missingFolder ? `paused: folder not found on ${THIS_COMPUTER}` : null;
      const strip = ({ lastRun: _l, runs: _r, skippedRuns: _s, createdAt: _c, updatedAt: _u, ...rest }: Schedule) => rest;
      if (!existing) {
        note('schedules', label, 'add', detail);
        writes.push(() => scheduleStore.bringIn(incoming, { synced, ...(runsOn ? { runsOn } : {}) }));
        // A sync also takes over when it changed: left as it was here, it would go back as a change of its own.
      } else if (same(strip(existing), strip(incoming)) && !(synced && existing.updatedAt !== incoming.updatedAt)) unchanged++;
      else if (replace) {
        note('schedules', label, 'change', detail);
        writes.push(() => scheduleStore.bringIn({ ...incoming, lastRun: existing.lastRun, runs: existing.runs, skippedRuns: existing.skippedRuns }, { synced }));
      } else note('schedules', label, 'keep', 'yours differs');
    }
    if (removeUnlisted) {
      for (const [id, schedule] of current) {
        if (seen.has(id)) continue;
        note('schedules', schedule.name, 'remove');
        writes.push(() => scheduleStore.remove(id));
      }
    }
  }

  // --- Pipelines ----------------------------------------------------------------------------
  // By id, like schedules. A pipeline for a project that isn't on this computer is skipped.
  if (has('pipelines') && stores.pipelines) {
    const pipelineStore = stores.pipelines;
    const current = new Map(pipelineStore.own().map((p) => [p.id, p]));
    const seen = new Set<string>();
    for (const [index, raw] of file.pipelines!.entries()) {
      const scope = (raw as { scope?: { kind?: unknown; root?: unknown } } | null)?.scope;
      const from = scope?.kind === 'project' && typeof scope.root === 'string' ? scope.root : null;
      const root = from === null ? null : locate(from);
      const at = Date.now();
      const parsed = Pipeline.safeParse({ createdAt: at, updatedAt: at, ...(raw as object), ...(from !== null ? { scope: { kind: 'project', root: root ?? from } } : {}), builtIn: false });
      const name = (raw as { name?: unknown })?.name;
      const label = parsed.success ? parsed.data.name : typeof name === 'string' ? name : `Pipeline ${index + 1}`;
      if (!parsed.success || (from !== null && root === null) || isBuiltInPipeline(parsed.data.id)) {
        if (!(parsed.success && isBuiltInPipeline(parsed.data.id))) note('pipelines', label, 'skip', from !== null && root === null ? `folder not found on ${THIS_COMPUTER}` : 'not readable');
        continue;
      }
      const incoming = parsed.data;
      if (seen.has(incoming.id)) continue;
      seen.add(incoming.id);
      const existing = current.get(incoming.id);
      const strip = ({ createdAt: _c, updatedAt: _u, ...rest }: Pipeline) => rest;
      if (!existing) {
        note('pipelines', label, 'add');
        writes.push(() => pipelineStore.restore(incoming));
      } else if (same(strip(existing), strip(incoming))) unchanged++;
      else if (replace) {
        note('pipelines', label, 'change');
        writes.push(() => pipelineStore.restore({ ...incoming, createdAt: existing.createdAt }));
      } else note('pipelines', label, 'keep', 'yours differs');
    }
    if (removeUnlisted) {
      for (const [id, pipeline] of current) {
        if (seen.has(id)) continue;
        note('pipelines', pipeline.name, 'remove');
        writes.push(() => pipelineStore.remove(id));
      }
    }
  }

  // --- Saved prompts ------------------------------------------------------------------------
  // By folder and id, like actions. Their use counts stay this computer's when one is here already.
  if (has('prompts') && stores.prompts) {
    const promptStore = stores.prompts;
    const key = (root: string | null, id: string) => `${root ?? ''}\0${id}`;
    const rootOf = (prompt: SavedPrompt) => (prompt.scope.kind === 'global' ? null : prompt.scope.root);
    const current = new Map(promptStore.all().map((p) => [key(rootOf(p), p.id), p]));
    const seen = new Set<string>();
    const scopes: Array<{ path: string | null; prompts: unknown[] }> = [{ path: null, prompts: file.prompts!.global }, ...file.prompts!.projects];
    for (const scope of scopes) {
      const root = scope.path === null ? null : locate(scope.path);
      const where = scope.path === null ? 'all projects' : basename(root ?? scope.path);
      for (const [index, raw] of scope.prompts.entries()) {
        const at = Date.now();
        const parsed = ImportedPrompt.safeParse({ createdAt: at, updatedAt: at, uses: 0, lastUsedAt: null, ...(raw as object), scope: root === null ? { kind: 'global' } : { kind: 'personal', root } });
        const name = (raw as { name?: unknown })?.name;
        const label = `${parsed.success ? parsed.data.name : typeof name === 'string' ? name : `Prompt ${index + 1}`} · ${where}`;
        if (scope.path !== null && !root) {
          note('prompts', label, 'skip', `folder not found on ${THIS_COMPUTER}`);
          continue;
        }
        if (!parsed.success) {
          note('prompts', label, 'skip', 'not readable');
          continue;
        }
        const incoming = parsed.data;
        const k = key(root, incoming.id);
        if (seen.has(k)) continue;
        seen.add(k);
        const existing = current.get(k);
        if (!existing) {
          note('prompts', label, 'add');
          writes.push(() => promptStore.restore(incoming));
        } else if (existing.name === incoming.name && existing.text === incoming.text) unchanged++;
        else if (replace) {
          note('prompts', label, 'change');
          writes.push(() => promptStore.restore(incoming));
        } else note('prompts', label, 'keep', 'yours differs');
      }
    }
    if (removeUnlisted) {
      for (const [k, prompt] of current) {
        if (seen.has(k)) continue;
        note('prompts', `${prompt.name} · ${prompt.scope.kind === 'global' ? 'all projects' : basename(prompt.scope.root)}`, 'remove');
        writes.push(() => promptStore.remove(prompt.id, prompt.scope));
      }
    }
  }

  /**
   * Entries kept by id (the queue, the browser's lists): added, changed on Replace, kept on Merge when yours differs,
   * and on Replace taken out when the file doesn't have them. `read` gives an entry with this computer's folder, or a
   * reason to skip it.
   */
  const byId = <T extends { id: string }>(section: BackupSection, raws: readonly unknown[], o: {
    current: readonly T[];
    read(raw: unknown, index: number): { entry: T; label: string } | { skip: string; label: string };
    label(entry: T): string;
    /** Whether two entries are the same, leaving out what is this computer's own. */
    same(a: T, b: T): boolean;
    save(entry: T, existing: T | undefined): void;
    remove(entry: T): void;
    /** A save that may be refused: its reason is noted as a skip. */
    check?(entry: T): string | null;
  }) => {
    const current = new Map(o.current.map((e) => [e.id, e]));
    const seen = new Set<string>();
    for (const [index, raw] of raws.entries()) {
      const read = o.read(raw, index);
      if ('skip' in read) {
        note(section, read.label, 'skip', read.skip);
        continue;
      }
      const { entry, label } = read;
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      const existing = current.get(entry.id);
      if (existing && o.same(existing, entry)) {
        unchanged++;
        continue;
      }
      if (existing && !replace) {
        note(section, label, 'keep', 'yours differs');
        continue;
      }
      const problem = o.check?.(entry) ?? null;
      if (problem) {
        note(section, label, 'skip', problem);
        continue;
      }
      note(section, label, existing ? 'change' : 'add');
      writes.push(() => o.save(entry, existing));
    }
    if (removeUnlisted) {
      for (const [id, entry] of current) {
        if (seen.has(id)) continue;
        note(section, o.label(entry), 'remove');
        writes.push(() => o.remove(entry));
      }
    }
  };
  /** A folder of an entry (null: everywhere) on this computer; undefined when it isn't here. */
  const folderOf = (path: string | null): string | null | undefined => (path === null ? null : (locate(path) ?? undefined));
  const notHere = `folder not found on ${THIS_COMPUTER}`;
  const nameOf = (raw: unknown, fallback: string) => {
    const value = (raw as { name?: unknown; title?: unknown; prompt?: unknown } | null) ?? {};
    const text = [value.name, value.title, value.prompt].find((v): v is string => typeof v === 'string' && v.trim() !== '');
    return text ? (text.length > 60 ? `${text.slice(0, 59)}…` : text) : fallback;
  };

  // --- Personas -----------------------------------------------------------------------------
  if (has('personas') && stores.personas) {
    const personaStore = stores.personas;
    byId<Persona>('personas', file.personas!, {
      current: personaStore.own(),
      read: (raw, index) => {
        const label = nameOf(raw, `Persona ${index + 1}`);
        const entry = readStoredPersona(raw, Date.now());
        return entry ? { entry, label } : { skip: 'not readable', label };
      },
      label: (p) => p.name,
      same: samePersona,
      save: (p) => personaStore.restore(p),
      remove: (p) => personaStore.remove(p.id),
    });
  }

  // --- The queue ----------------------------------------------------------------------------
  if (has('later') && stores.later) {
    const laterStore = stores.later;
    const all = laterStore.list();
    const strip = ({ position: _position, ...rest }: LaterItem) => rest;
    byId<LaterItem>('later', file.later!, {
      current: all,
      read: (raw, index) => {
        const label = nameOf(raw, `Queued prompt ${index + 1}`);
        const from = (raw as { cwd?: unknown } | null)?.cwd;
        const cwd = typeof from === 'string' ? folderOf(from) : null;
        if (typeof from === 'string' && cwd === undefined) return { skip: notHere, label };
        const parsed = LaterItem.safeParse({ position: 0, ...(raw as object), ...(typeof from === 'string' ? { cwd } : {}) });
        return parsed.success ? { entry: parsed.data, label } : { skip: 'not readable', label };
      },
      label: (item) => nameOf(item, 'Queued prompt'),
      same: (a, b) => same(strip(a), strip(b)),
      save: (item, existing) => {
        const { id, createdAt, waitFor, position, ...draft } = item;
        laterStore.add(draft, { id, createdAt, waitFor, index: existing ? existing.position : position });
      },
      remove: (item) => laterStore.remove(item.id),
    });
  }

  // --- Browser ------------------------------------------------------------------------------
  if (has('browser') && stores.browser) {
    const browser = stores.browser;
    const withFolder = <T extends { projectRoot: string | null }>(raw: unknown, schema: { safeParse(v: unknown): { success: boolean; data?: T } }, label: string): { entry: T; label: string } | { skip: string; label: string } => {
      const from = (raw as { projectRoot?: unknown } | null)?.projectRoot;
      const root = typeof from === 'string' ? folderOf(from) : null;
      if (root === undefined) return { skip: notHere, label };
      const parsed = schema.safeParse({ ...(raw as object), projectRoot: root });
      return parsed.success && parsed.data ? { entry: parsed.data, label } : { skip: 'not readable', label };
    };
    const where = (root: string | null) => (root === null ? 'all projects' : basename(root));
    byId<BrowserProfile>('browser', file.browser!.profiles, {
      current: browser.profiles.list(),
      read: (raw, index) => withFolder<BrowserProfile>(raw, BrowserProfile, `Profile ${nameOf(raw, String(index + 1))}`),
      label: (p) => `Profile ${p.name} · ${where(p.projectRoot)}`,
      same: (a, b) => a.name === b.name && a.color === b.color && a.projectRoot === b.projectRoot,
      check: (p) => browserProfileNameClash(browser.profiles.list(), p.name, p.projectRoot, p.id),
      save: (p) => {
        try {
          browser.profiles.restore(p);
        } catch (error) {
          // Another profile here has its name: yours stays, the file's is left out.
          if (!(error instanceof BrowserProfileError)) throw error;
        }
      },
      remove: (p) => browser.profiles.remove(p.id),
    });
    byId<BrowserBookmark>('browser', file.browser!.bookmarks, {
      current: browser.bookmarks.list(),
      read: (raw, index) => withFolder<BrowserBookmark>(raw, BrowserBookmark, `Bookmark ${nameOf(raw, String(index + 1))}`),
      label: (b) => `Bookmark ${b.title || b.url} · ${where(b.projectRoot)}`,
      same: (a, b) => a.url === b.url && a.title === b.title && a.folder === b.folder && a.projectRoot === b.projectRoot && a.favicon === b.favicon && a.position === b.position,
      save: (b) => browser.bookmarks.save(b),
      remove: (b) => browser.bookmarks.remove(b.id),
    });
    byId<BrowserFavorite>('browser', file.browser!.favorites, {
      current: browser.favorites.list(),
      read: (raw, index) => {
        const label = `Favourite ${nameOf(raw, String(index + 1))}`;
        const parsed = BrowserFavorite.safeParse(raw);
        return parsed.success ? { entry: parsed.data, label } : { skip: 'not readable', label };
      },
      label: (f) => `Favourite ${f.title || f.url}`,
      same: (a, b) => a.url === b.url && a.title === b.title && a.favicon === b.favicon && a.position === b.position,
      save: (f) => browser.favorites.save(f),
      remove: (f) => browser.favorites.remove(f.id),
    });
  }

  // --- Event triggers -----------------------------------------------------------------------
  // By id, like schedules. Every trigger comes in paused, so it starts nothing on this computer until you have looked
  // at it and resumed it; resumed, its first check marks what is there as seen.
  if (has('triggers') && stores.triggers) {
    const triggerStore = stores.triggers;
    const versionBy = options.versionBy ?? 'import';
    const current = new Map(triggerStore.list().map((t) => [t.id, t]));
    // A trigger with a history here keeps its own: a file's (older, or from another computer) would push recent
    // versions out. The import adds its one version on top, as a save does.
    const withHistory = new Set([...current.keys()].filter((id) => triggerStore.history(id).length > 0));
    const seen = new Set<string>();
    // A trigger that starts a pipeline needs it here: one of yours, a built-in, or one this file brings.
    const pipelinesHere = new Set([
      ...(stores.pipelines ? stores.pipelines.own().map((p) => p.id) : []),
      ...(has('pipelines') && stores.pipelines ? file.pipelines!.flatMap((raw) => (typeof (raw as { id?: unknown } | null)?.id === 'string' ? [(raw as { id: string }).id] : [])) : []),
    ]);
    const pipelineHere = (id: string) => isBuiltInPipeline(id) || pipelinesHere.has(id);
    // Each of the file's triggers read once: what it would be here, or why it is skipped.
    const read = file.triggers!.map((raw, index) => {
      const from = typeof (raw as { projectRoot?: unknown } | null)?.projectRoot === 'string' ? (raw as { projectRoot: string }).projectRoot : null;
      const root = from === null ? null : locate(from);
      const at = Date.now();
      const parsed = Trigger.safeParse({ createdAt: at, updatedAt: at, ...(raw as object), projectRoot: root ?? from, paused: true, pausedReason: IMPORTED_TRIGGER, failures: 0, lastError: null, blockedUntil: null, lastCheckedAt: null, seededAt: null });
      const name = (raw as { name?: unknown })?.name;
      const label = parsed.success ? parsed.data.name : typeof name === 'string' ? name : `Trigger ${index + 1}`;
      const skip =
        !parsed.success || root === null
          ? from !== null && root === null
            ? `folder not found on ${THIS_COMPUTER}`
            : 'not readable'
          : parsed.data.start.kind === 'pipeline' && !pipelineHere(parsed.data.start.pipelineId)
            ? `its pipeline isn’t on ${THIS_COMPUTER}`
            : null;
      return { raw, label, skip, trigger: parsed.success ? parsed.data : null };
    });
    // A copy keeps its link to its original only when the original is there after the import: one the file brings, or
    // one of yours the import doesn't take out (ids travel as they are). Device sync brings one trigger at a time, so
    // the original may come after its copy and the link stays.
    const triggersAfter = new Set([...read.flatMap((r) => (r.skip === null && r.trigger ? [r.trigger.id] : [])), ...(removeUnlisted ? [] : current.keys())]);
    /** The triggers that are here after the import (added, changed or as they were), by id, with their folder here. */
    const landed = new Map<string, string>();
    /** Where this section's writes start: the history goes in before them, so the import's own version is the newest. */
    const firstWrite = writes.length;
    /** Triggers here that the import changes: what they are now goes into their history first, before anything else. */
    const changing: string[] = [];
    for (const { raw, label, skip, trigger } of read) {
      if (skip !== null || !trigger) {
        note('triggers', label, 'skip', skip ?? 'not readable');
        continue;
      }
      const existing = current.get(trigger.id);
      // A file from before copies keeps the link this one has.
      const copiedFrom = raw && typeof raw === 'object' && !('copiedFrom' in raw) && existing ? existing.copiedFrom : trigger.copiedFrom;
      const incoming: Trigger = { ...trigger, copiedFrom: copiedFrom && !options.keepUnlisted && !triggersAfter.has(copiedFrom.triggerId) ? null : copiedFrom };
      if (seen.has(incoming.id)) continue;
      seen.add(incoming.id);
      if (!existing || replace || same(exportedTrigger(existing), exportedTrigger(incoming))) landed.set(incoming.id, incoming.projectRoot);
      if (!existing) {
        note('triggers', label, 'add', 'comes in paused');
        writes.push(() => {
          triggerStore.restore(incoming);
          triggerStore.recordVersion(incoming.id, versionBy);
        });
      } else if (same(exportedTrigger(existing), exportedTrigger(incoming))) unchanged++;
      else if (replace && same(withoutLabels(existing), withoutLabels(incoming))) {
        // Only its priority, name or original changed (on another computer): changed in place, so it keeps running here
        // as it was, without a pause or a new first look.
        note('triggers', label, 'change', null);
        changing.push(existing.id);
        writes.push(() => {
          triggerStore.rename(existing.id, incoming.name);
          triggerStore.setPriority(existing.id, incoming.priority);
          triggerStore.setCopiedFrom(existing.id, incoming.copiedFrom);
          triggerStore.recordVersion(existing.id, versionBy);
        });
      } else if (replace) {
        note('triggers', label, 'change', 'comes in paused');
        changing.push(existing.id);
        writes.push(() => {
          triggerStore.restore({ ...incoming, createdAt: existing.createdAt, watchOnly: existing.watchOnly }, triggerStore.eventsOf(existing.id));
          triggerStore.recordVersion(incoming.id, versionBy);
        });
      } else note('triggers', label, 'keep', 'yours differs');
    }
    if (removeUnlisted) {
      for (const [id, trigger] of current) {
        if (seen.has(id)) continue;
        note('triggers', trigger.name, 'remove');
        writes.push(() => triggerStore.remove(id));
      }
    }
    // The history a backup carries, for the triggers that are here after the import and have none here yet (as Undo of
    // a delete brings one back): the folder is this computer's, and each keeps its newest ones. Device sync's carry none.
    if (Array.isArray(file.triggerVersions)) {
      const versions = file.triggerVersions.flatMap((raw) => {
        // The folder is swapped before the version is read, as a trigger's is: a path from another platform isn't one here.
        const entry = raw && typeof raw === 'object' ? (raw as { triggerId?: unknown; trigger?: unknown }) : null;
        const root = typeof entry?.triggerId === 'string' && !withHistory.has(entry.triggerId) ? landed.get(entry.triggerId) : undefined;
        if (!entry || root === undefined || !entry.trigger || typeof entry.trigger !== 'object') return [];
        const parsed = TriggerVersion.safeParse({ ...entry, trigger: { ...entry.trigger, id: entry.triggerId, projectRoot: root } });
        return parsed.success ? [parsed.data] : [];
      });
      if (versions.length > 0) writes.splice(firstWrite, 0, () => triggerStore.addVersions(versions));
    }
    if (changing.length > 0) writes.splice(firstWrite, 0, () => changing.forEach((id) => triggerStore.keepCurrent(id)));
  }

  // --- Triggers settings and the switches ---------------------------------------------------
  // This computer's own: Merge takes the file's only where yours are as they came. A switch comes in as the file has
  // it (on, off, or off until a time); when it went off is counted from the import.
  if (stores.automation) {
    const automation = stores.automation;
    /**
     * A switch the file has off until a time that already passed, or more than a week ahead (the most a time off may
     * be), comes in off until you turn it on: an import never turns triggers or schedules on by surprise.
     */
    const now = Date.now();
    const bounded = (value: AutomationSwitch): AutomationSwitch =>
      value.on || value.offUntil === null || (Number.isFinite(value.offUntil) && value.offUntil > now && value.offUntil <= now + OFF_UNTIL_MAX_MS) ? value : { ...value, offUntil: null };
    /** A switch as it is compared: on, and until when; not since when. */
    const state = (value: AutomationSwitch) => ({ on: value.on, offUntil: value.on ? null : value.offUntil });
    const DEFAULT_SWITCH = AutomationSwitch.parse({});
    /** A trigger switch as the file has it, through the same path as turning it on or off by hand. */
    const flipTriggers = (scope: { kind: 'all' } | { kind: 'project'; root: string }, value: { on: boolean; offUntil: number | null }) =>
      stores.triggerSwitch ? stores.triggerSwitch(scope, value.on, value.on ? null : value.offUntil) : automation.restoreSwitch(scope, AutomationSwitch.parse(value));
    if (want.has('triggers') && file.triggerSettings !== undefined) {
      // The project order is by folder: each goes where the file's folder is here (pointed elsewhere, or the same), and
      // one not on this computer drops out, so a file from another platform still reads.
      const raw = file.triggerSettings as { projectOrder?: unknown } | null;
      const order = Array.isArray(raw?.projectOrder) ? raw.projectOrder.flatMap((path) => (typeof path === 'string' && isFolder(target(path)) ? [target(path)] : [])) : undefined;
      const parsed = TriggerSettings.safeParse(raw && typeof raw === 'object' && order ? { ...raw, projectOrder: [...new Set(order)] } : raw);
      if (!parsed.success) note('triggers', 'Triggers settings', 'skip', 'not readable');
      else {
        parsed.data.switch = bounded(parsed.data.switch);
        const mine = automation.triggerSettings();
        const comparable = (settings: TriggerSettings) => ({ ...settings, switch: state(settings.switch) });
        if (same(comparable(mine), comparable(parsed.data))) unchanged++;
        else if (replace || same(comparable(mine), comparable(TriggerSettings.parse({})))) {
          note('triggers', 'Triggers settings', same(comparable(mine), comparable(TriggerSettings.parse({}))) ? 'add' : 'change', parsed.data.switch.on ? null : 'all triggers come in off');
          writes.push(() => {
            automation.replaceTriggerSettings({ ...parsed.data, switch: mine.switch });
            flipTriggers({ kind: 'all' }, parsed.data.switch);
          });
        } else note('triggers', 'Triggers settings', 'keep', 'yours differs');
      }
    }
    if (want.has('triggers') && file.triggerSwitches !== undefined) {
      const listed = new Set<string>();
      for (const { path, switch: raw } of file.triggerSwitches) {
        const parsed = AutomationSwitch.safeParse(raw);
        const label = `Triggers of ${basename(path)}`;
        const root = locate(path);
        if (!parsed.success || root === null) {
          note('triggers', label, 'skip', root === null ? `folder not found on ${THIS_COMPUTER}` : 'not readable');
          continue;
        }
        parsed.data = bounded(parsed.data);
        listed.add(root);
        const mine = automation.projectSwitch(root);
        if (same(state(mine), state(parsed.data))) unchanged++;
        else if (replace || same(state(mine), state(DEFAULT_SWITCH))) {
          note('triggers', label, mine.on ? 'add' : 'change', parsed.data.on ? null : 'off');
          writes.push(() => flipTriggers({ kind: 'project', root }, parsed.data));
        } else note('triggers', label, 'keep', 'yours differs');
      }
      if (removeUnlisted) {
        for (const { root } of automation.projectSwitches()) {
          if (listed.has(root)) continue;
          note('triggers', `Triggers of ${basename(root)}`, 'change', 'on');
          writes.push(() => flipTriggers({ kind: 'project', root }, { on: true, offUntil: null }));
        }
      }
    }
    if (want.has('schedules') && file.schedulesSwitch !== undefined) {
      const parsed = AutomationSwitch.safeParse(file.schedulesSwitch);
      const mine = automation.schedulesSwitch();
      if (parsed.success) parsed.data = bounded(parsed.data);
      if (!parsed.success) note('schedules', 'All schedules', 'skip', 'not readable');
      else if (same(state(mine), state(parsed.data))) unchanged++;
      else if (replace || same(state(mine), state(DEFAULT_SWITCH))) {
        note('schedules', 'All schedules', 'change', parsed.data.on ? 'on' : 'off');
        writes.push(() => automation.restoreSwitch({ kind: 'schedules' }, parsed.data));
      } else note('schedules', 'All schedules', 'keep', 'yours differs');
    }
  }

  // --- App choices --------------------------------------------------------------------------
  if (has('choices')) {
    for (const [choice, label] of Object.entries(CHOICE_KEYS)) {
      if (!Object.hasOwn(file.choices!, choice)) continue;
      const value = file.choices![choice] as JsonValue;
      const existing = stores.appState.get(choice);
      if (same(existing, value)) unchanged++;
      else if (existing === null || replace) {
        note('choices', label, existing === null ? 'add' : 'change');
        writes.push(() => stores.appState.set(choice, value));
      } else note('choices', label, 'keep', 'yours differs');
    }
    const cleanup = stores.worktreeCleanup;
    const raw = file.choices![WORKTREE_CLEANUP_CHOICE];
    if (cleanup && raw !== undefined) {
      const label = 'Clean up worktrees';
      const mine = cleanup.saved();
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) note('choices', label, 'skip', 'not readable');
      else {
        const incoming = WorktreeCleanupSettings.parse(raw);
        if (mine && same(mine, incoming)) unchanged++;
        else if (!mine || replace) {
          // It removes things by itself, so the preview says when it comes in on.
          note('choices', label, mine ? 'change' : 'add', incoming.enabled ? 'on' : 'off');
          writes.push(() => cleanup.save(incoming));
        } else note('choices', label, 'keep', 'yours differs');
      }
    }
  }

  // --- Sessions (only ever added) -------------------------------------------------------------
  if (has('sessions')) {
    const { pinned, settled, archived, owned, continued, notes, donePrs, reminders } = file.sessions!;
    const ids = (sql: string) => new Set((stores.db.prepare(sql).all() as Array<{ id: string }>).map((r) => r.id));
    const groups = [
      { label: 'pinned', ids: pinned, have: ids('SELECT id FROM session_flags WHERE pinned = 1'), sql: 'INSERT INTO session_flags (id, pinned) VALUES (?, 1) ON CONFLICT (id) DO UPDATE SET pinned = 1' },
      { label: 'started in Seshboard', ids: owned, have: ids('SELECT id FROM owned_sessions'), sql: 'INSERT OR IGNORE INTO owned_sessions (id, created_at) VALUES (?, ?)' },
      { label: 'continued in Seshboard', ids: continued, have: ids('SELECT id FROM continued_sessions'), sql: 'INSERT OR IGNORE INTO continued_sessions (id, created_at) VALUES (?, ?)' },
    ];
    for (const group of groups) {
      const add = [...new Set(group.ids)].filter((id) => !group.have.has(id));
      unchanged += group.ids.length - add.length;
      if (add.length === 0) continue;
      note('sessions', `${add.length} ${add.length === 1 ? 'session' : 'sessions'} ${group.label}`, 'add', 'shows only where their transcripts are');
      writes.push(() => {
        const statement = stores.db.prepare(group.sql);
        const at = Date.now();
        for (const id of add) (group.sql.includes('created_at') ? statement.run(id, at) : statement.run(id));
      });
    }
    // Archived sessions keep their moment: activity after it is what brings a session back. Older files list
    // settled sessions apart; they're archived now too, from the later moment when a session is in both.
    const archivedAt = new Map<string, number>();
    for (const { id, at } of [...(settled ?? []), ...archived]) archivedAt.set(id, Math.max(at, archivedAt.get(id) ?? 0));
    const here = ids('SELECT id FROM session_flags WHERE archived_at IS NOT NULL');
    const add = [...archivedAt].filter(([id]) => !here.has(id));
    unchanged += archivedAt.size - add.length;
    if (add.length > 0) {
      note('sessions', `${add.length} ${add.length === 1 ? 'session' : 'sessions'} archived`, 'add', 'shows only where their transcripts are');
      writes.push(() => {
        const statement = stores.db.prepare(
          'INSERT INTO session_flags (id, archived_at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET archived_at = COALESCE(session_flags.archived_at, excluded.archived_at)',
        );
        for (const [id, at] of add) statement.run(id, at);
      });
    }
    // Notes: added where a session has none; yours wins where it has one.
    const noted = ids('SELECT id FROM session_flags WHERE note IS NOT NULL');
    const newNotes = (notes ?? []).flatMap(({ id, note }) => {
      const clean = cleanNote(note);
      return clean && !noted.has(id) ? [{ id, note: clean }] : [];
    });
    unchanged += (notes ?? []).length - newNotes.length;
    if (newNotes.length > 0) {
      note('sessions', `${newNotes.length} ${newNotes.length === 1 ? 'note' : 'notes'} on sessions`, 'add', 'shows only where their transcripts are');
      writes.push(() => {
        const statement = stores.db.prepare('INSERT INTO session_flags (id, note) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET note = COALESCE(session_flags.note, excluded.note)');
        for (const { id, note: text } of newNotes) statement.run(id, text);
      });
    }
    // Merged pull requests that moved sessions to Done: the label, and the merge known as handled (Reopen sticks).
    const handled = ids('SELECT id FROM session_flags WHERE done_pr IS NOT NULL');
    const newDone = (donePrs ?? []).filter(({ id }) => !handled.has(id));
    unchanged += (donePrs ?? []).length - newDone.length;
    if (newDone.length > 0) {
      note('sessions', `${newDone.length} ${newDone.length === 1 ? 'session' : 'sessions'} done by a merged pull request`, 'add', 'shows only where their transcripts are');
      writes.push(() => {
        const statement = stores.db.prepare('INSERT INTO session_flags (id, done_pr) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET done_pr = COALESCE(session_flags.done_pr, excluded.done_pr)');
        for (const { id, pr } of newDone) statement.run(id, pr);
        // The label too, where the session is archived at the very time the merge moved it (the archived list above ran first).
        const label = stores.db.prepare('UPDATE session_flags SET merged_at = ? WHERE id = ? AND archived_at = ? AND done_pr = ? AND merged_at IS NULL');
        for (const { id, pr, mergedAt } of newDone) if (mergedAt != null) label.run(mergedAt, id, mergedAt, pr);
      });
    }
    // Reminders: added where a session has none; yours wins.
    const reminding = ids('SELECT id FROM session_flags WHERE remind_at IS NOT NULL');
    const newReminders = (reminders ?? []).filter(({ id }) => !reminding.has(id));
    unchanged += (reminders ?? []).length - newReminders.length;
    if (newReminders.length > 0) {
      note('sessions', `${newReminders.length} ${newReminders.length === 1 ? 'reminder' : 'reminders'}`, 'add', 'shows only where their transcripts are');
      writes.push(() => {
        const statement = stores.db.prepare(
          'INSERT INTO session_flags (id, remind_at, reminded_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET remind_at = COALESCE(session_flags.remind_at, excluded.remind_at), reminded_at = CASE WHEN session_flags.remind_at IS NULL THEN excluded.reminded_at ELSE session_flags.reminded_at END',
        );
        for (const { id, at, remindedAt } of newReminders) statement.run(id, at, remindedAt);
      });
    }
  }

  const preview: ImportPreview = {
    format: file.format,
    appVersion: file.appVersion,
    exportedAt: file.exportedAt,
    sections: present,
    changes,
    unchanged,
    missingFolders: [...missing],
  };

  return {
    preview,
    apply() {
      stores.db.exec('BEGIN');
      try {
        for (const write of writes) write();
        stores.db.exec('COMMIT');
      } catch (error) {
        stores.db.exec('ROLLBACK');
        throw error;
      }
      for (const step of after) step();
      return { preferences, themes };
    },
  };
}

/** A saved prompt from a file: the same checks as saving one. */
const ImportedPrompt = SavedPrompt.extend({ name: SavedPromptInput.shape.name, text: SavedPromptInput.shape.text });

/** Why an imported trigger is paused. */
export const IMPORTED_TRIGGER = 'Imported. Check it, then resume.';

/** A trigger's choices without its name, priority and original, which an import changes in place. */
function withoutLabels(trigger: Trigger) {
  const { name: _n, priority: _p, copiedFrom: _c, ...rest } = exportedTrigger(trigger);
  return rest;
}

/** A trigger as the settings file has it: its choices, without what its checks found or whether it runs here. */
// Watch only stays out like the switch: each computer keeps its own mode.
function exportedTrigger({ pausedReason: _r, failures: _f, lastError: _e, blockedUntil: _b, lastCheckedAt: _l, seededAt: _s, paused: _p, watchOnly: _w, createdAt: _c, updatedAt: _u, ...trigger }: Trigger) {
  return trigger;
}
