import {
  DEFAULT_THEME_ID,
  type ThemeFileCheck,
  type ThemeState,
} from "./themeFormat.ts";
import {
  ARCHIVE_AFTER_DAYS,
  clampDays,
  DEFAULT_DELETE_ARCHIVED,
  DELETE_AFTER_DAYS,
  type DeleteArchived,
} from "./retention.ts";

import type { BlockedReason } from "./blocked.ts";
import type { ContextItem } from "./context.ts";
import type { ImageAttachment } from "./host.ts";
import { DEFAULT_ATTENTION, deriveAttention, sanitizeAttention, withSoundColumn, type AttentionPrefs } from "./attention.ts";
import { DEFAULT_AUTO_MODEL, sanitizeAutoModel, sanitizeHelperModel, type AutoModelPrefs, type HelperModel } from "./autoModel.ts";
import { DEFAULT_CURRENCY, isCurrencyCode, type CurrencyCode } from "./costEstimate.ts";
import { DEFAULT_APP_ICON, isAppIconKey, type AppIconKey } from "./appIcons.ts";
import type { McpAppCsp } from "./visuals.ts";
import { DEFAULT_SITE_ACTIONS, sanitizeSiteActions, type SiteAction } from "./sitePages.ts";
import { chosenHighlights, DEFAULT_HIGHLIGHT_SETTINGS, sanitizeHighlightProfiles, sanitizeHighlightSettings, type HighlightSettings } from "./highlights.ts";
import { BROWSER_SEARCH_ENGINES, SEARCH_URL_MAX, type BrowserSearchEngine } from "./browserSearch.ts";
import { cleanCompanionOrder } from "./companionOrder.ts";
import { sanitizeRemoteRailPins, type RemoteRailPin } from "./railRemoteCompanions.ts";
import { COMPANION_THREAD_MIN, COMPANION_THREAD_WIDTH, sanitizeCompanionTabs, type CompanionTab } from "./companionChat.ts";
import { CANVAS_ID, CANVAS_IDLE_MINUTES, isMyCanvas, sanitizeCanvasPrefs, sanitizeCanvasSessions, sanitizeNavCanvases, sanitizeRailHiddenCanvases, type CanvasIdleMinutes, type CanvasPref } from "./canvasPrefs.ts";

export * from "./retention.ts";
export * from "./autoModel.ts";
export * from "./appIcons.ts";
export * from "./browserSites.ts";
export * from "./blocked.ts";
export * from "./orchestrator.ts";
export * from "./companions.ts";
export * from "./companionFaces.ts";
export * from "./railRemoteCompanions.ts";
export * from "./companionOrder.ts";
export * from "./companionLook.ts";
export * from "./companionWork.ts";
export * from "./companionCards.ts";
export * from "./companionSources.ts";
export * from "./companionDuties.ts";
export * from "./companionNotes.ts";
export { channelOf } from "./appUpdate.ts";
export * from "./notificationPause.ts";
export * from "./attention.ts";

/**
 * The small API the preload script exposes on `window.seshboard`.
 * Everything else goes over the engine MessagePort, not Electron IPC.
 */

/** `window.postMessage` tag the preload uses to hand the engine port to the page. */
export const ENGINE_PORT_MESSAGE = "seshboard:engine-port";

/** Remote's log in the app's data folder (the engine's `remoteLog.ts`): connections, refusals and blocks. */
export const REMOTE_LOG_FILE = "remote.log";

/** IPC channel names shared by main and preload. */
export const IpcChannel = {
  mcpAppDocument: "seshboard:mcp-app-document",
  requestEnginePort: "seshboard:request-engine-port",
  enginePort: "seshboard:engine-port",
  engineRestarted: "seshboard:engine-restarted",
  rendererReady: "seshboard:renderer-ready",
  pickFolder: "seshboard:pick-folder",
  pickImage: "seshboard:pick-image",
  pasteClipboard: "seshboard:paste-clipboard",
  pickContextFiles: "seshboard:pick-context-files",
  chooseExportFile: "seshboard:choose-export-file",
  chooseImportFile: "seshboard:choose-import-file",
  chooseMemoryExport: "seshboard:choose-memory-export",
  saveImage: "seshboard:save-image",
  saveTextFile: "seshboard:save-text-file",
  showSavedImage: "seshboard:show-saved-image",
  showRemoteLog: "seshboard:show-remote-log",
  engineStalled: "seshboard:engine-stalled",
  showLogs: "seshboard:show-logs",
  focusSession: "seshboard:focus-session",
  selectSession: "seshboard:select-session",
  quitRequested: "seshboard:quit-requested",
  quitAnswer: "seshboard:quit-answer",
  quitContext: "seshboard:quit-context",
  getPreferences: "seshboard:get-preferences",
  setPreferences: "seshboard:set-preferences",
  preferencesChanged: "seshboard:preferences-changed",
  openSettings: "seshboard:open-settings",
  toggleShortcuts: "seshboard:toggle-shortcuts",
  getAppInfo: "seshboard:get-app-info",
  getUpdateState: "seshboard:get-update-state",
  updateState: "seshboard:update-state",
  updateCommand: "seshboard:update-command",
  deepLink: "seshboard:deep-link",
  startFromPage: "seshboard:start-from-page",
  getThemes: "seshboard:get-themes",
  themesChanged: "seshboard:themes-changed",
  themeCommand: "seshboard:theme-command",
  focusWindow: "seshboard:focus-window",
  listSounds: "seshboard:list-sounds",
  appIcon: "seshboard:app-icon",
  playSound: "seshboard:play-sound",
  notificationPermission: "seshboard:notification-permission",
  openNotificationSettings: "seshboard:open-notification-settings",
  testNotification: "seshboard:test-notification",
  getOpenAtLogin: "seshboard:get-open-at-login",
  setOpenAtLogin: "seshboard:set-open-at-login",
  openLoginItemsSettings: "seshboard:open-login-items-settings",
  shellCommand: "seshboard:shell-command",
  browserExtensionHost: "seshboard:browser-extension-host",
  keepAwakeStatus: "seshboard:keep-awake-status",
  getPopouts: "seshboard:get-popouts",
  popOut: "seshboard:pop-out",
  popIn: "seshboard:pop-in",
  showSession: "seshboard:show-session",
  forwardKeys: "seshboard:forward-keys",
  keysForwarded: "seshboard:keys-forwarded",
  webPreviewKeys: "seshboard:web-preview-keys",
  webPreviewEvent: "seshboard:web-preview-event",
  webPreviewAddressFocus: "seshboard:web-preview-address-focus",
  webPreviewClearData: "seshboard:web-preview-clear-data",
  browserFilePage: "seshboard:browser-file-page",
  browserFileExternal: "seshboard:browser-file-external",
  webPreviewShowDownload: "seshboard:web-preview-show-download",
  webPreviewResetPartition: "seshboard:web-preview-reset-partition",
  webPreviewKeysToWindow: "seshboard:web-preview-keys-to-window",
  webPreviewSessionPage: "seshboard:web-preview-session-page",
  webPreviewOnScreen: "seshboard:web-preview-on-screen",
  webPreviewPickElement: "seshboard:web-preview-pick-element",
  webPreviewCancelPick: "seshboard:web-preview-cancel-pick",
  webPreviewNavigation: "seshboard:web-preview-navigation",
  browserAgentTarget: "seshboard:browser-agent-target",
  browserAgentTargetReply: "seshboard:browser-agent-target-reply",
  showInMain: "seshboard:show-in-main",
  openThread: "seshboard:open-thread",
  threadOpened: "seshboard:thread-opened",
  mainRequested: "seshboard:main-requested",
  popoutsChanged: "seshboard:popouts-changed",
  /** Main to a window: it moved to or from the foreground (shown, not minimised, focused). */
  windowActive: "seshboard:window-active",
  getWindowActive: "seshboard:get-window-active",
  windowShown: "seshboard:window-shown",
  getWindowShown: "seshboard:get-window-shown",
  /** Main to a window: it went into or out of full screen. */
  windowFullScreen: "seshboard:window-full-screen",
  getWindowFullScreen: "seshboard:get-window-full-screen",
  relayDrafts: "seshboard:relay-drafts",
  draftsRelayed: "seshboard:drafts-relayed",
  requestDrafts: "seshboard:request-drafts",
  draftsRequested: "seshboard:drafts-requested",
  getPopoutView: "seshboard:get-popout-view",
  reportView: "seshboard:report-view",
  viewReturned: "seshboard:view-returned",
  getBrowserPopouts: "seshboard:get-browser-popouts",
  browserPopoutsChanged: "seshboard:browser-popouts-changed",
  popOutBrowser: "seshboard:pop-out-browser",
  popInBrowser: "seshboard:pop-in-browser",
  keepBrowserPages: "seshboard:keep-browser-pages",
  getBrowserPopoutTabs: "seshboard:get-browser-popout-tabs",
  reportBrowserTabs: "seshboard:report-browser-tabs",
  browserReturned: "seshboard:browser-returned",
  browserOpenUrl: "seshboard:browser-open-url",
  browserToMessage: "seshboard:browser-to-message",
  browserMessage: "seshboard:browser-message",
  menuBarCommand: "seshboard:menu-bar-command",
  menuBarResize: "seshboard:menu-bar-resize",
  menuBarShown: "seshboard:menu-bar-shown",
  quickStartCommand: "seshboard:quick-start-command",
  quickStartPassClicks: "seshboard:quick-start-pass-clicks",
  /** From the quick start panel: its field is mounted and can take the focus (lighter than the ready report). */
  quickStartReady: "seshboard:quick-start-ready",
  quickStartShown: "seshboard:quick-start-shown",
  quickStartKey: "seshboard:quick-start-key",
  getQuickStartStatus: "seshboard:get-quick-start-status",
  quickStartStatus: "seshboard:quick-start-status",
  /** From the quick start panel: hide it, let the person pick an area of the screen, and show it again. */
  quickStartScreenshot: "seshboard:quick-start-screenshot",
  /** From the quick start panel: the folder Finder showed when the shortcut was pressed over it (macOS), or null. */
  quickStartFinderFolder: "seshboard:quick-start-finder-folder",
  /** From the quick start panel: an action on its first screen was used, so it moves up (frecency). */
  quickStartActionUsed: "seshboard:quick-start-action-used",
  /** From the quick start panel: each action's frecency score, for their order. */
  quickStartActionScores: "seshboard:quick-start-action-scores",
  openScreenRecordingSettings: "seshboard:open-screen-recording-settings",
  /** From a message box: hide Seshboard, let the person pick an area of the screen, and bring the window back. */
  takeScreenshot: "seshboard:take-screenshot",
} as const;

/** The query parameter that makes a window a pop-out: the id of the one session it shows. */
export const POPOUT_QUERY = "popout";

/** The query parameter that makes a window a session's browser on its own: the id of the session whose tabs it shows. */
export const BROWSER_POPOUT_QUERY = "browserpopout";

/** The query parameter that makes a window the menu bar's panel (`?menubar=1`). */
export const MENU_BAR_QUERY = "menubar";

/**
 * What the menu bar's panel asks main to do: open the main window (Open Seshboard), quit (through the quit guard, as
 * ⌘Q does), or close the panel (Esc, or after opening something).
 */
export type MenuBarCommand = "open" | "quit" | "close";

/** The query parameter that makes a window the quick start panel (`?quickstart=1`), which the global shortcut opens. */
export const QUICK_START_QUERY = "quickstart";

/** Quick start's global shortcut until one is picked in Settings › General: ⌃⌥Space, Ctrl+Alt+Space elsewhere. */
export const DEFAULT_QUICK_START_SHORTCUT = "ctrl+alt+space";

/** How quick start's global shortcut stands: `registered` is false when another app has the keys. */
export interface QuickStartStatus {
  /** The shortcut in the registry's stored form (`ctrl+alt+space`). */
  shortcut: string;
  registered: boolean;
}

/**
 * What Take a screenshot in the quick start panel came back with: the area picked (also on the clipboard, as ⌃⇧⌘4
 * does), nothing when the picker was left with Esc, or why it failed. `screenAccess` is false when macOS hasn't given
 * Seshboard Screen Recording: the picture then holds only the desktop, without the other apps' windows.
 */
export type QuickStartScreenshot =
  | { kind: "image"; mediaType: "image/png" | "image/jpeg"; data: string; name: string; screenAccess: boolean }
  | { kind: "cancelled" }
  /** `screenAccess: false`: the picker wrote nothing because macOS hasn't given Seshboard Screen Recording. */
  | { kind: "failed"; message: string; screenAccess?: false };

/** A key the app menu would take in the quick start panel (⌘W, ⌘M…), handed to the page instead. */
export interface QuickStartKey {
  key: string;
  shift: boolean;
}

/** Whether a stored shortcut can be quick start's: at least one modifier and a key, in the stored form. */
export const isQuickStartShortcut = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 60 && /^(?:(?:cmd|ctrl|alt|shift)\+)+[a-z0-9]+$/.test(value) && !/^(?:shift\+)+[a-z0-9]+$/.test(value);

/**
 * Unsent messages that changed in one window, by draft key (`null`: the draft is gone). Main passes them on to
 * the other windows, so a session's draft is the same wherever it is shown. Only the main window saves drafts.
 */
export type DraftsChange = Record<string, unknown>;

/**
 * Which panels a session has open and how (the tab in front, the agent picked, the Ask thread, the terminal), as the
 * renderer collects it (`state/sessionViewState.ts`, which also checks one it receives). Main only carries it between
 * the windows a session moves between, in memory, and never looks inside.
 */
export type SessionView = Record<string, unknown>;

/**
 * A session's browser tabs as they move to its browser window and back (`BrowserHandoff` in the renderer), as plain data:
 * main keeps the last one it heard and passes it on without looking inside.
 */
export type BrowserTabsHandoff = Record<string, unknown>;

/**
 * A `<webview>` says which tab it is for with `webpreferences="seshboardTab=<tab id>"`, the one attribute that reaches
 * main with a name of our own: main then gives the page back what it kept of the tab (`keepBrowserPages`).
 */
export const PAGE_TAB_PREFERENCE = "seshboardTab";

/** What goes to a session's message in another window: a quote of a page or an element picked on it (from its browser window), or text and chips for a session that has a window of its own, such as what a canvas composed (from the main window). `soft`: a dialog or a permission card keeps the focus. */
export type BrowserMessageItem = { kind: "quote"; text: string; url: string } | { kind: "element"; element: PickedElement } | { kind: "text"; text: string; items: ContextItem[]; soft: boolean; /** Pictures for the box, as Attach images adds them (the browser extension's screenshot). */ images?: ImageAttachment[]; /** False: it only waits in the box, which doesn't take the focus. */ front?: boolean };

/** A key press a pop-out hands to the main window (an app-wide shortcut: the palette, search, New session…). */
export interface ForwardedKeys {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** An app shortcut typed in the web preview's page, which main took from the page: `contentsId` is the page's. */
export interface WebPreviewKeys {
  contentsId: number;
  keys: ForwardedKeys;
}

/**
 * What a browser page did that its window shows (the browser on): it opened a new window (`window.open`,
 * `target=_blank`, a sign-in popup), which becomes a tab of the same owner, a download started or ended, or its icon
 * came. `contentsId` is the page's.
 */
export type WebPreviewEvent =
  | { kind: 'popup'; contentsId: number; url: string }
  /**
   * A download into the Downloads folder, by `id` (one per download, this run): `started`, then `done` (`path` is the
   * file), `failed` or `cancelled`. `url` is the page's address for Open in default browser, empty when it has none.
   */
  | { kind: 'download'; contentsId: number; id: number; state: 'started' | 'done' | 'failed' | 'cancelled'; name: string; path: string; url: string }
  /** The page's icon, as a `data:` image main fetched in the page's partition. */
  | { kind: 'favicon'; contentsId: number; url: string }
  /** The page started or stopped playing sound. */
  | { kind: 'audio'; contentsId: number; audible: boolean }
  /** The mouse's back (-1) or forward (1) button in a page with nowhere to go that way: the window goes through its places. */
  | { kind: 'history'; contentsId: number; direction: 1 | -1 }
  /** Quote in message, from a session's page: the selected text and the page it is on. */
  | { kind: 'quote'; contentsId: number; text: string; url: string }
  /** Add element to message, from a session's page: the element under the right-click. */
  | { kind: 'element'; contentsId: number; element: PickedElement };

/** A page's back and forward list (`pageNavigation`): its entries, oldest first, and the index of the one showing. */
export interface PageNavigation {
  entries: Array<{ url: string; title: string }>;
  index: number;
}

/** An element of a session's page, for its message: where it is, its HTML and how it looks. */
export interface PickedElement {
  /** The page's address. */
  url: string;
  /** A CSS selector that finds it on the page. */
  selector: string;
  /** Its HTML, cut short when long. */
  html: string;
  /** Its text, cut short when long. */
  text: string;
  /** Its picture as a PNG, base64 without the `data:` prefix; null when it is off screen or empty. */
  image: string | null;
}

/**
 * The browser tools ask a window for the page a session's tools work on (main/browserAgent.ts). `open`: load this
 * address in the session's agent tab (made, and its panel shown, when needed). `ensure`: make the page live (show the
 * panel) when it was dropped. Without either, only say which page it is.
 */
export interface BrowserAgentTargetRequest {
  requestId: number;
  sessionId: string;
  open: string | null;
  ensure: boolean;
  /**
   * With `open`: the browser profile to open it in (null: the Default one). The agent has a tab of its own per profile,
   * so it can use two accounts at once; the other tools work on the one it opened last.
   */
  profileId?: string | null;
  /**
   * For a screenshot: how long (ms) the page stays drawn from now on. One that isn't over its slot is drawn too faint
   * to see meanwhile, so nothing in the window changes; parked off screen it draws nothing to capture.
   */
  draw?: number;
  /**
   * The tool acts on the page (click, type, press, evaluate): a page it leads to goes in the history as the agent's,
   * as `open`'s does.
   */
  acts?: boolean;
  /**
   * Someone on another computer looks (#551): only the tab the agent opened itself, never the one in front. A page
   * dropped to save memory loads again in place, so nothing changes on this screen.
   */
  watch?: boolean;
}

/** The page's contents id (null: no page yet), the address its tab shows and its browser profile; `error` when the window can't. */
export interface BrowserAgentTarget {
  contentsId: number | null;
  url: string | null;
  /** The tab's browser profile, null for the Default one. */
  profileId?: string | null;
  /** Whether the page is drawn over its slot in the window now (false: its panel isn't on show). */
  onScreen?: boolean;
  error?: string;
}

/**
 * Something a pop-out asks the main window to show or do, because it has no such view itself: a page of Settings, the
 * Usage view, a project's page, New session (on a folder, in a new worktree), Go to, Search, or a step to another
 * session in the sidebar's order, or Upcoming (on a filter, with a schedule's run in view). `section` and `tab` are the names the main window's views use; it ignores one it
 * doesn't know.
 */
export type MainWindowRequest =
  /** `setting`: one setting on the page, by its id in Settings' search, brought into view. */
  /** `companion`: that companion's settings (Settings › Companions). */
  | { kind: "settings"; section: string | null; setting?: string; companion?: string }
  | { kind: "usage"; profileId: string | null }
  | { kind: "project"; root: string; tab: string | null }
  /** `current`: in `cwd` as it is, whatever the defaults say about a worktree (New session in this worktree). */
  | { kind: "new-session"; cwd: string | null; worktree: boolean; current?: boolean }
  | { kind: "go-to" }
  | { kind: "search"; memory: boolean }
  | { kind: "navigate"; to: "next" | "previous" | "needs-you" }
  | { kind: "upcoming"; filter: "all" | "queue" | "schedules" | "triggers" | "reminders" | null; scheduleId: string | null }
  | { kind: "triggers" }
  | { kind: "activity"; day: string | null }
  | { kind: "browser" }
  /** A companion, as its rail face opens it (Quick start): its view here, or its chat on `computerId`. */
  | { kind: "companion"; id: string; computerId: string | null }
  /** New session from text selected in a pop-out: New session opens here, filled in with it. */
  | { kind: "new-session-from"; text: string; origin: SelectionOrigin }
  /** Open in editor on an approval card: its draft in its editor, which answers the card. */
  | { kind: "approval-editor"; request: { requestId: string; sessionId: string; editor: "pipeline" | "trigger" | "schedule" | "action"; draft: unknown } };

/** A session's thread in a companion's chat, to open in the window that shows the chat. `ask`: at what the session asks you. */
export interface ThreadRequest {
  chat: string;
  job: string;
  ask: boolean;
}

/**
 * Where text selected for New session from selection came from: a session's conversation (a companion's chat, a job's
 * thread, reading mode), a file in its Files panel (with the lines, when known), or its terminal.
 */
export type SelectionOrigin =
  | { kind: "session"; sessionId: string }
  | { kind: "file"; sessionId: string; path: string; lines: { start: number; end: number } | null }
  | { kind: "terminal"; sessionId: string };

/** Appearance: follow macOS, or always light or dark. */
export type ColorScheme = "system" | "light" | "dark";
/** Sidebar rows: a large project icon beside three lines, three lines, or one line. */
export type SidebarStyle = "large" | "standard" | "compact";
/** Tool calls in a conversation: one summary line per run (click for the steps), or every step. */
export type ToolActivity = "summary" | "steps";
/** Settings › Companions: "Animations" (#424). The system's Reduce motion always means Off. */
export type CompanionAnimations = "lively" | "calm" | "off";
export const COMPANION_ANIMATIONS: readonly CompanionAnimations[] = ["lively", "calm", "off"];
/** How a conversation shows Claude's work: finished turns with less to read, or everything as written. */
export type ConversationView = "skim" | "full";
/** Settings › Conversation, "Under each reply": what a finished turn's line shows after the reply's actions. */
export type TurnDetails = "none" | "time" | "duration" | "tokens";
/**
 * What a click on a file link in the conversation does: open it in Seshboard (Markdown, HTML and code preview there,
 * other files show in the file manager), always show it in the file manager, or open it in the editor.
 */
export type FileLinkClick = "switchboard" | "file-manager" | "editor";
/**
 * The version of the `fileLinkClick` choices. Preferences are saved whole, so a saved "file-manager" can't be told
 * apart from the old default (before "switchboard" existed). It counts as a choice only from this revision on.
 */
export const FILE_LINK_CLICK_REVISION = 2;
/** Sessions in the sidebar: only those started or continued in Seshboard, or every Claude Code session. */
export type SessionScope = "switchboard" | "all";
/** What a new window shows: Home, the session open last time, or New session. */
export type StartupView = "home" | "last" | "new";
/** Which releases to update to: published releases, or the beta pre-releases too. */
export type UpdateChannel = "stable" | "beta";
/** How New session, Home and the palette list your projects: most recently used first, or in the order you set. */
export type ProjectOrder = "recent" | "yours";
/**
 * The global permission mode (Settings › New sessions): what a new session starts in where neither its Claude profile
 * nor its project sets a mode. One mode, or the one you picked last (`remember`). Bypass permissions is never
 * offered, as in the mode menus. Older builds stored `project` (the project's or profile's mode, else Ask first)
 * and `last`; neither is read any more, so both become Ask first, and projects and profiles still come first.
 */
export type NewSessionMode = "remember" | "default" | "acceptEdits" | "plan" | "auto";
export const NEW_SESSION_MODES: readonly NewSessionMode[] = ["remember", "default", "acceptEdits", "plan", "auto"];
/** The global effort (Settings › New sessions): one of Claude Code's effort levels, or `""` for Claude Code's own default. */
export type NewSessionEffort = "" | "low" | "medium" | "high" | "xhigh" | "max";
export const NEW_SESSION_EFFORTS: readonly NewSessionEffort[] = ["", "low", "medium", "high", "xhigh", "max"];
/** Longest model id the global model keeps, as project defaults allow. */
const NEW_SESSION_MODEL_MAX = 200;
/** What Enter does while Claude is working: hold the message until the turn ends (`queue`), or hand it to Claude now (`steer`). */
export type WhileWorking = "queue" | "steer";
/** After a usage limit stops a session: offer to resume when it resets (`ask`), or arm that straight away (`always`). */
export type ResumeAtLimit = "ask" | "always";

/** Settings › Appearance › App icon › Show when Claude is working: not at all, a few frames a second, or smooth. */
export const DOCK_ACTIVITY_MODES = ["off", "light", "smooth"] as const;
export type DockActivityMode = (typeof DOCK_ACTIVITY_MODES)[number];
/** The sidebar's order: by time and state (`recent`), or what takes least to unblock first (`quickest`). */
export type SidebarSort = "recent" | "quickest";
/** How the sidebar groups its sessions: by state (Needs you, Working, To review, Open) or by project. */
export type SidebarGroup = "state" | "project" | "computer";
/** The groups an open parent's sub-sessions show in that can fold. Waiting for you is a group too, but it never folds. */
export const SUB_SESSION_FOLDS = ["working", "pinned", "review", "open"] as const;
export type SubSessionFold = (typeof SUB_SESSION_FOLDS)[number];
/** The session tools the rail at a session's right edge can show (a mod's panes go under `mods`). */
export const RAIL_TOOLS = ["files", "changes", "terminal", "web", "ask", "agents", "commands", "access", "note", "mods"] as const;
export type RailTool = (typeof RAIL_TOOLS)[number];
/** The rail's tools in their default order, as `railOrder` starts (the mods' panes keep their own place). */
export const RAIL_ORDER: readonly Exclude<RailTool, "mods">[] = RAIL_TOOLS.filter((tool): tool is Exclude<RailTool, "mods"> => tool !== "mods");
/** The nav rail's items at the window's left edge, in their default order. New session (first) and Settings (last) always show and don't move. */
export * from "./canvasPrefs.ts";

export const NAV_RAIL_ITEMS = ["home", "sessions", "upcoming", "triggers", "activity", "canvases", "browser", "projects", "computers", "running"] as const;
export type NavRailItem = (typeof NAV_RAIL_ITEMS)[number];
/** A place on the nav rail: one of its items, one of your canvases on it by its id (`~name`), or a companion pinned to it (`@id`). */
export type NavRailSlot = NavRailItem | `~${string}` | `@${string}`;
/** A companion's place on the nav rail: `@` and its id, or `@computerId:companionId` for another computer's. */
export const RAIL_COMPANION_SLOT = /^@(?:[A-Za-z0-9-]{1,64}:)?[A-Za-z0-9-]{1,64}$/;
/** An editor id as `editors.list` gives it, for `railApps`. */
const RAIL_APP_ID = /^[a-z0-9-]{1,40}$/;
const RAIL_APPS_MAX = 20;
/** Which buttons a session row shows under the pointer: only Archive, or Mark as read, Pin and Archive. */
export type QuickActionsShow = "archive" | "all";

/** At the focus limit: ask first and allow going over (`nudge`), or wait until a session is finished (`strict`). */
export type FocusMode = "nudge" | "strict";

/** The focus limit's range: at least one session, at most ten. */
export const FOCUS_LIMIT_MIN = 1;
export const FOCUS_LIMIT_MAX = 10;
/** What the limit starts at when it is turned on. */
export const FOCUS_LIMIT_DEFAULT = 3;
/**
 * The sidebar's Star on GitHub button: shown (`ask`) until Seshboard is starred, its page was opened instead, or
 * you dismissed it (`done`). It never asks again after that.
 */
export type GithubStar = "ask" | "done";

/** The browser's card in the sidebar after the update (`Preferences.browserIntro`). */
export type BrowserIntro = "ask" | "done";

/** The sidebar's card that tells about companions after the update (`Preferences.companionsIntro`). */
export type CompanionsIntro = "ask" | "done";

/** The card on New session that offers project tags after the update (`Preferences.projectTagsIntro`). */
export type ProjectTagsIntro = "ask" | "done";

/**
 * The moments that can play a sound: Claude needs you (a permission, a question or a plan), finished a turn,
 * stopped with an error, and a project action that ended.
 */
/** A moment with its own sound. `needsYou` is a needed OK (a permission or a plan); a question has its own. */
export type SoundEvent = "question" | "needsYou" | "finished" | "error" | "actionEnded";
export const SOUND_EVENTS: readonly SoundEvent[] = ["question", "needsYou", "finished", "error", "actionEnded"];
/** What a moment set to no sound saves. */
export const NO_SOUND = "none";
/** A system sound's name, or `none`. */
export type SoundChoice = string;

/** A system notification when Claude needs you, finishes or stops with an error, and when a project action ends. The badge shows either way. */
export interface NotificationPrefs {
  enabled: boolean;
  /** A reminder that comes due (Remind me later) shows a notification. On by default. */
  reminders: boolean;
  /** Due reminders count in the Dock's badge (and the taskbar's dot) with what needs you. Off by default. */
  badgeReminders: boolean;
}

export interface SoundPrefs {
  /**
   * The old switch over every sound, retired: Settings › Attention's Sound column decides now. Always true once
   * loaded; false only in a file saved before, which loads with the Sound column cleared (`retireSoundsSwitch`).
   */
  enabled: boolean;
  /** Each moment's sound: a system sound's name, or `none`. */
  byEvent: Record<SoundEvent, SoundChoice>;
  /** 0 to 1, for every sound. */
  volume: number;
  /** A sound when a project action ends (and checks pass, a canvas or sync says something): its own switch, as no state covers it. */
  projectActions: boolean;
  /** The defaults these sounds were last brought up to (`SOUNDS_REVISION`). Not shown in Settings. */
  revision: number;
}

export const DEFAULT_NOTIFICATIONS: NotificationPrefs = { enabled: true, reminders: true, badgeReminders: false };

/**
 * Settings › Usage › Large context. A session whose context is at least `percent` full is "large": its ring turns
 * orange there, and the session says when its prompt cache lapses (after which the next message writes all of that
 * context again, `contextCache.ts`).
 */
export interface ContextWarningPrefs {
  enabled: boolean;
  /** 40–95, in steps of 5. */
  percent: number;
  /** A notification a few minutes before a large session's hour-long cache lapses. */
  notifyExpiry: boolean;
  /** Quitting with a large session open asks first, and says what it costs to pick up later. Off by default. */
  onQuit: boolean;
  /** The quit prompt has said once that it can warn about this. Not shown in Settings. */
  quitTipShown: boolean;
}

export const CONTEXT_WARNING_PERCENTS = [40, 50, 60, 70, 80, 90, 95] as const;
export const DEFAULT_CONTEXT_WARNING: ContextWarningPrefs = { enabled: true, percent: 60, notifyExpiry: true, onQuit: false, quitTipShown: false };

function sanitizeContextWarning(raw: unknown): ContextWarningPrefs | null {
  const r = raw as Partial<Record<keyof ContextWarningPrefs, unknown>> | null | undefined;
  if (!r || typeof r !== "object") return null;
  const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const d = DEFAULT_CONTEXT_WARNING;
  const percent = typeof r.percent === "number" && Number.isFinite(r.percent) ? Math.min(95, Math.max(40, Math.round(r.percent / 5) * 5)) : d.percent;
  return { enabled: flag(r.enabled, d.enabled), percent, notifyExpiry: flag(r.notifyExpiry, d.notifyExpiry), onQuit: flag(r.onQuit, d.onQuit), quitTipShown: flag(r.quitTipShown, d.quitTipShown) };
}
/** Bumped when the default sounds change, so sounds nobody picked move to the new defaults once (`sanitizeSounds`). */
export const SOUNDS_REVISION = 2;
export const DEFAULT_SOUNDS: SoundPrefs = {
  enabled: true,
  // A different sound per moment: Ping calls you over, Glass says done, Basso is a low thud for a failure and Pop
  // a short, light one for an action that ended. macOS names; another computer that lacks them plays its own
  // fallback (`resolveSound`).
  // A question plays the same as a needed OK until you pick another.
  byEvent: { question: "Ping", needsYou: "Ping", finished: "Glass", error: "Basso", actionEnded: "Pop" },
  volume: 0.5,
  projectActions: true,
  revision: SOUNDS_REVISION,
};

/**
 * Sounds that were never picked, as earlier versions saved them: the move from one Session complete sound (Glass for
 * Finished, Stopped with an error and Project action ended), and the first defaults (no sound for an action).
 */
const UNPICKED_SOUNDS: ReadonlyArray<Omit<SoundPrefs["byEvent"], "question">> = [
  { needsYou: "Ping", finished: "Glass", error: "Glass", actionEnded: "Glass" },
  { needsYou: "Ping", finished: "Glass", error: "Basso", actionEnded: NO_SOUND },
];

/** How long you look at an unread session before it is read, in seconds. */
export const MARK_READ_SECONDS = { min: 1, max: 60, default: 3 } as const;

/** Settings › Projects and sessions: "Mark as read after". Off, an unread session stays so until you mark it read. */
export interface MarkReadAfter {
  enabled: boolean;
  seconds: number;
}

export const DEFAULT_MARK_READ_AFTER: MarkReadAfter = { enabled: true, seconds: MARK_READ_SECONDS.default };

/** App preferences, kept by main in the app's data folder. */
export interface Preferences {
  colorScheme: ColorScheme;
  sidebarStyle: SidebarStyle;
  toolActivity: ToolActivity;
  conversationView: ConversationView;
  /** What a click on a file link in the conversation does (Settings › Conversation); Shift-click does the other. */
  fileLinkClick: FileLinkClick;
  /** Internal: which version of the `fileLinkClick` choices was saved; "file-manager" without the current one is the old default. */
  fileLinkClickRevision: number;
  /** Settings › Conversation: "Show prompt outline", the rail beside the conversation with a mark for each of your prompts. */
  promptOutline: boolean;
  /** Settings › Conversation: "Under each reply", when a turn ended, how long it took and its tokens. */
  turnDetails: TurnDetails;
  /** Settings › Conversation: "Fade inactive panes". Off, the panes other than the active one look the same as it; the active one keeps its line. */
  fadeInactivePanes: boolean;
  /** Settings › Conversation: "Open the side panel in new sessions". A session you start opens with the empty side panel beside it. Off by default. */
  sidePanelOnNewSession: boolean;
  /**
   * Settings › Appearance: "Minimal mode" (⌘⇧.). On, the window shows less at once: sessions as one line with their state
   * as a shape, the message box without its chips, no counts on icons, and no borders round cards. What it hides is
   * still in tooltips and menus. Colours stay the theme's (Black and white is the theme without them). Off by default.
   */
  minimalMode: boolean;
  /**
   * Settings › Appearance: "Code highlighting". On, code and diffs are coloured by syntax. Off, code is in one colour
   * (comments faint), and diffs strike removed lines through and put added lines in bold, in every theme. On by default.
   */
  codeHighlighting: boolean;
  /**
   * Settings › Companions: "Animations". Lively: each state of a companion's face has its own loop, and it has
   * little moments; Calm: one hop on a change of state and a blink on its page; Off: still faces. Lively by default.
   */
  companionAnimations: CompanionAnimations;
  /** Settings › Appearance: "Project colours". Off, project tiles and letters show in grey. On by default. */
  projectColors: boolean;
  /**
   * Settings › Appearance: "File icons". The VS Code icon theme the Files tree draws its icons from, as
   * `publisher.extension/theme` (`fileIcons.themes`). `""` is none: the tree shows no icons. None by default.
   */
  fileIconTheme: string;
  /** ⌘Q asks first (a second ⌘Q quits). */
  confirmQuit: boolean;
  /** Settings › Remote: "Show in the sidebar when nobody is connected", the quiet "Remote on · nobody connected" line. */
  remoteIdleLine: boolean;
  /** The last release whose What's new this profile saw; null before the first one (an update shows that version's). */
  whatsNewSeen: string | null;
  /** The welcome tour was shown (or skipped). A new install starts with false (`NEW_USER_PREFERENCES`). */
  welcomeShown: boolean;
  sessionScope: SessionScope;
  startupView: StartupView;
  projectOrder: ProjectOrder;
  /** The global permission mode: what new sessions start in where the profile and the project set none (Settings › New sessions). */
  newSessionMode: NewSessionMode;
  /**
   * The global model (Settings › New sessions): what new sessions start on where the profile and the project set none.
   * A model Claude Code lists, `auto`, or `""` for Claude Code's own default (its `settings.json` or environment).
   */
  newSessionModel: string;
  /** The global effort (Settings › New sessions): as the model, `""` leaves it to Claude Code. */
  newSessionEffort: NewSessionEffort;
  /**
   * The global fallback model (Settings › New sessions): the model Claude Code sessions switch to when their own is
   * overloaded or unavailable, where the profile and the project set none. `""` is off.
   */
  newSessionFallbackModel: string;
  /**
   * Settings › New sessions: "Use Claude in Chrome". On, sessions start with `--chrome`, so they get the Claude in Chrome
   * extension's browser tools. Claude Code's own "Enabled by default" only applies in a terminal, so an SDK host has to
   * ask for it. Off by default: not everyone has the extension.
   */
  chrome: boolean;
  /**
   * Settings › New sessions: "Visuals in replies". On, the sessions Seshboard starts or resumes (Claude Code's, Codex's and
   * Copilot's) get its `visualize` MCP server, so the agent can draw a diagram or a small tool in its reply. On by
   * default. Its two tools cost a few tokens in every turn, so it can be turned off.
   */
  agentVisuals: boolean;
  /**
   * Settings › Browser: "Allow Seshboard to control the browser". On (with the browser on), the sessions
   * Seshboard starts or resumes get its `browser` tools, whatever their agent (Claude Code, Copilot, Codex): open,
   * read, click and type in the session's Browser panel. Pages on this computer need no approval; other sites ask
   * first, or are allowed per project.
   */
  browserControl: boolean;
  /**
   * Settings › Browser › Agents: "Allow scripts in pages". On (with browser control), agents may run `evaluate` (a
   * script in the page, with its globals and your login) and `network` (the page's requests and their bodies). Pages on
   * this computer run them at once; any other site asks on a card of its own. Off by default. It counts at once, on and
   * off: every session lists both tools, and off, they are refused.
   */
  browserScripts: boolean;
  /**
   * Settings › Browser › Search: "Search from the address bar". Off (the default), the address bar takes only
   * addresses. With an engine picked, text that is no address opens that engine's results, in a session's Browser
   * panel and the Browser view (`browserSearch.ts`).
   */
  browserSearch: BrowserSearchEngine;
  /** Settings › Browser › Search: the custom engine's address, with `%s` for the words. Used when `browserSearch` is `custom`. */
  browserSearchUrl: string;
  /**
   * Settings › General: "Keep this Mac awake" ("this PC" elsewhere). On, the computer doesn't go to sleep while
   * Seshboard is open, so schedules, triggers and remote access keep working; the display can still sleep. macOS
   * runs `caffeinate -s` (on power only), Windows and Linux use Electron's sleep blocker. Off by default.
   */
  keepAwake: boolean;
  /** Check GitHub for a newer release shortly after launch and every few hours. */
  autoUpdate: boolean;
  updateChannel: UpdateChannel;
  /** The most sessions going at the same time (1–10); null turns the focus limit off. */
  focusLimit: number | null;
  focusMode: FocusMode;
  /** Also count live sessions started outside Seshboard (terminal, IDE). */
  focusCountExternal: boolean;
  /** Also count the sessions working on other paired computers (Remote access). On by default. */
  focusCountRemote: boolean;
  /** The colour theme: a built-in's id (`demo-time`, `github`…) or an imported theme's file name. */
  themeId: string;
  /**
   * The last colour theme picked (any but Black and white): Settings › Appearance › Seshboard goes back to it. Kept by the
   * window whenever `themeId` changes to such a theme.
   */
  colorThemeId: string;
  /**
   * Settings › Appearance › App icon: the colourway of the icon in the Dock and the app switcher (macOS), or on the windows
   * and the taskbar. Main applies it at launch, before the first window. The bundle's own icon stays Graphite.
   */
  appIcon: AppIconKey;
  /** Settings › Appearance › App icon: "Use it on your phone too", the remote app's icon and its browser tab. Off is Graphite there. */
  appIconOnRemote: boolean;
  /**
   * Settings › Appearance › App icon: "Show when Claude is working" (macOS). The empty jacks of the Dock's icon light up in
   * turn while a session works: Light about three frames a second (the default), Smooth thirteen, which costs far
   * more CPU. Older versions saved a boolean: on is Light, off is Off.
   */
  dockActivity: DockActivityMode;
  /**
   * Settings › General › Browser: "Allow browser". On (the default), any web page opens in tabs, beside a session and
   * in a Browser view of its own, with pinned tabs. Off, a session's preview shows only this computer's dev servers.
   */
  browserEnabled: boolean;
  /**
   * Settings › New sessions: "Allow browser previews". On (the default), a dev server a session runs shows in
   * a Web tab beside the conversation. Off, and with the browser off too, there is no web page in the app at all.
   */
  webPreview: boolean;
  /** The sidebar's card that tells about the browser after the update: shown (`ask`, the browser on) until you open it or say Got it. */
  browserIntro: BrowserIntro;
  /** The sidebar's card that tells about companions after the update: shown (`ask`) until you open New companion, say Got it, or make one. */
  companionsIntro: CompanionsIntro;
  /**
   * Settings › New sessions: "Pick a project with @". On, New session opens on a quick question, and the
   * message box's `@` list offers your projects above sessions and files. Off by default.
   */
  projectTags: boolean;
  /** New session's card that offers project tags after the update: shown (`ask`) until you turn them on or say Not now. */
  projectTagsIntro: ProjectTagsIntro;
  /**
   * Settings › General › Menu bar: "Show in the menu bar" ("in the notification area" on Windows). The working light,
   * what needs you and new work, from the menu bar's icon. On by default.
   */
  menuBar: boolean;
  /**
   * Settings › General › Menu bar: "Keep running when the window closes". On, closing the last window leaves the app
   * running with its sessions (Windows and Linux too), and the menu bar icon stays. On by default.
   */
  keepRunning: boolean;
  /** Settings › General › Menu bar: "Hide from the Dock while no window is open" (macOS). Off by default. */
  hideDock: boolean;
  /**
   * Settings › General › Quick start: the global shortcut that opens the quick start panel from any app, in the
   * registry's stored form (`ctrl+alt+space`).
   */
  quickStartShortcut: string;
  /** Settings › General › Quick start: "Start in the background". Off, ↩ in the panel opens Seshboard too, as ⌘↩ does. */
  quickStartBackground: boolean;
  /** Settings › General › Quick start: "Show what needs you", the waiting sessions at the top of the panel. */
  quickStartNeedsYou: boolean;
  /**
   * Do not disturb (#416, once Pause notifications): no notifications, sounds, Dock bounce or phone pushes until this
   * time (ms since epoch; `DND_UNTIL_OFF` until you turn it off); null when it is off. This computer's only.
   */
  notificationsPausedUntil: number | null;
  /** Finished sessions leave the sidebar's main list after this many days without activity (1–365). */
  archiveAfterDays: number;
  /** Moves archived sessions to the Trash after some days in Archived (1–3650). Off by default. */
  deleteArchived: DeleteArchived;
  /** Settings › Projects and sessions: a session whose pull request merged moves to Done by itself. On by default. */
  doneOnMerge: boolean;
  /** Settings › Projects and sessions: "Mark as read after". An unread session you open is read after you look at it this long. */
  markReadAfter: MarkReadAfter;
  /** What Enter does in the message box while Claude is working (Settings › Conversation). */
  whileWorking: WhileWorking;
  /**
   * Settings › Conversation: "Answer while working". On, Claude gives a short answer to a message you send while its turn
   * runs, under that message, and the turn goes on. Only where Claude Code can (`quick_reply_v1`).
   */
  midTurnReplies: boolean;
  /**
   * Settings › Conversation: "Press Esc twice to stop". On, the first Esc in the message box while the agent works
   * only says that a second one stops it, so a stray Esc never stops a turn. Off, one Esc stops it. On by default.
   */
  escapeTwiceToStop: boolean;
  /**
   * Settings › Conversation: "Suggested replies". On, the message box offers Claude Code's guess at your next message
   * after a turn, as a chip that sends it and grey text that Tab takes. On by default.
   */
  quickReplies: boolean;
  /** Auto in the model menus: Haiku reads the first prompt and picks the model (Settings › Conversation). */
  autoModel: AutoModelPrefs;
  /**
   * Settings › Conversation: "Write catch-up summaries with Haiku". On, a finished session shows the catch-up banner and
   * Haiku writes its lines (and explains a permission when you ask why); off, there is no banner and no Haiku call. The
   * card is made either way, without a model when off: the sidebar, Home, companions and pipelines read it. Off by default.
   */
  catchUpSummaries: boolean;
  /**
   * Settings › Conversation: "Write the day in short with Haiku". Off, Activity and Home's card show the numbers and the
   * list only, with no Haiku call.
   */
  activitySummaries: boolean;
  /**
   * Settings › Conversation: "Let the agent mark its key sentences". On, sessions Seshboard starts or resumes get
   * `SKIM_MARKS_PROMPT` appended to their system prompt, and Skim fades what a reply's keep line leaves out. Only while
   * `conversationView` is Skim (`asksSkimMarks`): Full has no use for the line, so it isn't paid for there.
   */
  skimMarks: boolean;
  /**
   * Settings › Conversation › Highlights in replies (`highlights.ts`): the main switch, the cap, changes to the built-in
   * blocks and your own. On, sessions Seshboard starts or resumes on a profile in `replyHighlightProfiles` get
   * `highlightInstructions` after their system prompt. Syncs with the other preferences.
   */
  replyHighlights: HighlightSettings;
  /** The profiles that get Highlights in replies: null for all. Profile ids are this computer's, so it doesn't sync. */
  replyHighlightProfiles: string[] | null;
  /**
   * Settings › Conversation: "Show thinking". On, each thinking item shows open in the conversation as a faint, italic
   * block of its own, outside the folded activity line, whatever the agent; and Claude Code sessions Seshboard starts or
   * resumes ask for their thinking as text (`setMaxThinkingTokens(null, 'summarized')`, which doesn't turn thinking on). Off: thinking stays folded, and Claude Code's own setting decides.
   */
  showThinking: boolean;
  /**
   * Settings › Conversation › Helper model: the provider profile and model that write the helpers' answers in place
   * of Claude Haiku. Null: Haiku, as before. If it fails, Haiku asks.
   */
  helperModel: HelperModel | null;
  /**
   * Settings › Conversation: "Show catch-ups folded". On, a finished session's catch-up starts as the strip, even unread;
   * a turn that ended with an error still opens in full.
   */
  catchUpFolded: boolean;
  /**
   * Settings › Conversation: "Resume after a usage limit resets". `ask`: a session a usage limit stopped offers
   * Resume when it resets; `always`: it is armed to continue by itself at once.
   */
  resumeAtLimit: ResumeAtLimit;
  /**
   * Settings › Usage: "Show estimated cost". On, the usage bars under the message box and in New session say what the
   * tokens of each plan window would cost at API prices.
   */
  showCost: boolean;
  /**
   * Settings › Usage: "Show it on the usage bars". With "Show estimated cost" on, whether the bars under the message box
   * and in New session carry the estimate too. Off keeps it in the Usage view and next to Context.
   */
  showBarCost: boolean;
  /** Settings › Usage: the currency of the cost estimate. */
  costCurrency: CurrencyCode;
  /** Settings › Usage › Large context: when a session's context counts as large, and what that warns about. */
  contextWarning: ContextWarningPrefs;
  /**
   * Settings › Mods: "Show mods". Off, sessions don't attach their Claude Code mods: no bands, panes, statuses, toasts
   * or replaced views. Prompt screening still shows, since it happens in Claude Code.
   */
  showMods: boolean;
  /** Mods whose UI is hidden here, as `modKey(profileId, name)`; kept while Show mods is off. */
  hiddenMods: string[];
  /**
   * Projects (their roots) where the `#` list already showed its one hint about the GitHub CLI: there `#` stays plain
   * text until gh works.
   */
  githubHintSeen: string[];
  /** Settings › Profiles: providers whose "found on this Mac" offer was put away with Not now (`copilot`). */
  providerOffersDismissed: string[];
  /** Settings › Companions: companions (their ids) whose "asks you before every start" hint was put away. */
  companionRulesHintDismissed: string[];
  /** The tab each companion's chat last showed (Messages, Waiting on you, Overview), by its id; Messages isn't kept. */
  companionTabs: Record<string, CompanionTab>;
  /** How wide a companion's thread is beside its messages, in pixels. */
  companionThreadWidth: number;
  /** The thread beside a companion's messages: at that width (side), or as wide as the messages (half). */
  companionThreadSizing: "side" | "half";
  /** The sidebar's order (its Recent | Quickest to unblock control). */
  sidebarSort: SidebarSort;
  /** The sidebar's View button: group the sessions by state, by project or by computer. */
  sidebarGroup: SidebarGroup;
  /** The View button's Show › Done: Done docked under the list. Off, Done shows only while searching. */
  sidebarShowDone: boolean;
  /** Settings › Appearance › Sidebar: three or more sub-sessions are split by state under their parent. */
  subSessionGroups: boolean;
  /** The groups of sub-sessions that start closed. Opening or closing one under a parent goes before it. */
  subSessionGroupsClosed: SubSessionFold[];
  /** Tools left off the rail (its right-click menu). They keep their shortcuts and palette commands. */
  railHidden: RailTool[];
  /** A project's canvases left off the rail of its sessions (the rail's right-click menu), by `canvasSessionKey`. Your own canvases are on the activity bar instead. */
  railHiddenCanvases: string[];
  /** The rail's tools in the order you dragged them to: every tool once, each group's in its own order. */
  railOrder: Exclude<RailTool, "mods">[];
  /** The nav rail's items in the order you dragged them to: every item once, and the places of the canvases you dragged (`navCanvases` says which show). */
  navRailOrder: NavRailSlot[];
  /** Items left off the nav rail (its right-click menu, or More › Customize the rail). They keep their shortcuts and palette commands. */
  navRailHidden: NavRailItem[];
  /** Other computers' companions pinned to the nav rail (`railRemoteCompanions.ts`): this device's, never synced. Their places are `@computerId:companionId` in `navRailOrder`. */
  navRailRemoteCompanions: RemoteRailPin[];
  /** Your own order of the companions in the sidebar (`companionOrder.ts`), other computers' among them: this device's, never synced. Empty is the default order. */
  companionOrder: string[];
  /** Apps pinned to the rail (its right-click menu), by editor id (`editors.list`), top to bottom. A click opens the session's folder in one. */
  railApps: string[];
  /** Settings › Canvases: your canvases folder; empty is `~/.seshboard/canvases` (docs/canvases.md). */
  canvasesFolder: string;
  /** Settings › Canvases: how many minutes a canvas runs with nobody using it, unless it sets its own. */
  canvasIdleMinutes: CanvasIdleMinutes;
  /** Settings › Canvases: each of your canvases' choices (on, Stop when idle), by `~id`. */
  canvasPrefs: Record<string, CanvasPref>;
  /** Your canvases with a button of their own on the activity bar (the nav rail), below its Canvases item, in order. */
  navCanvases: string[];
  /** The sessions each canvas started, by `canvasSessionKey` (canvas and project), newest last. */
  canvasSessions: Record<string, string[]>;
  /**
   * Settings › Browser › Site actions: Start session in the browser's address bar and page menu on the pages each names
   * (`sitePages.ts`). The built-in GitHub ones come first unless you moved them; they can be turned off, never removed.
   */
  siteActions: SiteAction[];
  /** Settings › Appearance: "Quick actions on hover", buttons on the session row under the pointer. */
  quickActions: boolean;
  /** Settings › Appearance: which quick actions show ("Show"). Working rows keep Stop either way. */
  quickActionsShow: QuickActionsShow;
  githubStar: GithubStar;
  /** Settings › Attention: system notifications, separate from the sounds. */
  notifications: NotificationPrefs;
  /** Settings › Attention: a sound per moment, with or without the notification. */
  sounds: SoundPrefs;
  /**
   * Settings › Attention: the mode, and per state whether a waiting session shows a banner, plays its sound and counts
   * in the Dock. `notifications.enabled` stays the switch over every banner; the Sound column is the only one over a sound.
   */
  attention: AttentionPrefs;
  /**
   * When the first launch setup was finished or left (ms since epoch). Null on a fresh install, which opens the setup;
   * 0 for preferences saved before the setup existed, so people who used Seshboard before never see it uninvited.
   */
  setupCompletedAt: number | null;
}

/** A mod in `hiddenMods`: its name per Claude profile (the same plugin can be in two profiles). */
export function modKey(profileId: string, name: string): string {
  return `${profileId}:${name}`;
}

export const DEFAULT_PREFERENCES: Preferences = {
  colorScheme: "system",
  sidebarStyle: "standard",
  toolActivity: "summary",
  conversationView: "full",
  fileLinkClick: "switchboard",
  fileLinkClickRevision: FILE_LINK_CLICK_REVISION,
  promptOutline: true,
  turnDetails: "duration",
  fadeInactivePanes: true,
  sidePanelOnNewSession: false,
  minimalMode: false,
  codeHighlighting: true,
  companionAnimations: "lively",
  projectColors: true,
  fileIconTheme: "",
  confirmQuit: true,
  remoteIdleLine: true,
  whatsNewSeen: null,
  welcomeShown: true,
  sessionScope: "switchboard",
  startupView: "home",
  projectOrder: "recent",
  newSessionMode: "default",
  newSessionModel: "",
  newSessionEffort: "",
  newSessionFallbackModel: "",
  chrome: false,
  agentVisuals: true,
  browserControl: true,
  browserScripts: false,
  browserSearch: "off",
  browserSearchUrl: "",
  keepAwake: false,
  autoUpdate: true,
  updateChannel: "stable",
  focusLimit: null,
  focusMode: "nudge",
  focusCountExternal: false,
  focusCountRemote: true,
  themeId: DEFAULT_THEME_ID,
  colorThemeId: DEFAULT_THEME_ID,
  appIcon: DEFAULT_APP_ICON,
  appIconOnRemote: true,
  dockActivity: "light",
  browserEnabled: true,
  webPreview: true,
  browserIntro: "ask",
  companionsIntro: "ask",
  projectTags: false,
  projectTagsIntro: "ask",
  menuBar: true,
  keepRunning: true,
  hideDock: false,
  quickStartShortcut: DEFAULT_QUICK_START_SHORTCUT,
  quickStartBackground: true,
  quickStartNeedsYou: true,
  notificationsPausedUntil: null,
  archiveAfterDays: ARCHIVE_AFTER_DAYS.default,
  deleteArchived: DEFAULT_DELETE_ARCHIVED,
  doneOnMerge: true,
  markReadAfter: DEFAULT_MARK_READ_AFTER,
  whileWorking: "queue",
  midTurnReplies: true,
  escapeTwiceToStop: true,
  quickReplies: true,
  autoModel: DEFAULT_AUTO_MODEL,
  catchUpSummaries: false,
  activitySummaries: true,
  skimMarks: true,
  replyHighlights: DEFAULT_HIGHLIGHT_SETTINGS,
  replyHighlightProfiles: null,
  showThinking: false,
  helperModel: null,
  catchUpFolded: false,
  resumeAtLimit: "ask",
  showCost: true,
  showBarCost: true,
  costCurrency: DEFAULT_CURRENCY,
  contextWarning: DEFAULT_CONTEXT_WARNING,
  showMods: true,
  hiddenMods: [],
  githubHintSeen: [],
  providerOffersDismissed: [],
  companionRulesHintDismissed: [],
  companionTabs: {},
  companionThreadWidth: COMPANION_THREAD_WIDTH,
  companionThreadSizing: "side",
  sidebarSort: "recent",
  sidebarGroup: "state",
  sidebarShowDone: true,
  subSessionGroups: true,
  subSessionGroupsClosed: [],
  railHidden: [],
  railHiddenCanvases: [],
  railOrder: [...RAIL_ORDER],
  navRailOrder: [...NAV_RAIL_ITEMS],
  navRailHidden: [],
  navRailRemoteCompanions: [],
  companionOrder: [],
  railApps: [],
  canvasesFolder: "",
  canvasIdleMinutes: 5,
  canvasPrefs: {},
  navCanvases: [],
  canvasSessions: {},
  siteActions: DEFAULT_SITE_ACTIONS.map((action) => ({ ...action })),
  quickActions: true,
  quickActionsShow: "all",
  githubStar: "ask",
  notifications: DEFAULT_NOTIFICATIONS,
  sounds: DEFAULT_SOUNDS,
  attention: DEFAULT_ATTENTION,
  setupCompletedAt: null,
};

/** Whether agents are asked for Skim's keep line: only while the conversation shows in Skim, the one view that uses it. */
export const asksSkimMarks = (prefs: Pick<Preferences, "conversationView" | "skimMarks">): boolean => prefs.conversationView === "skim" && prefs.skimMarks;

/**
 * What a fresh install starts with besides the defaults (the first launch setup shows them): the calm version first.
 * Never applied to preferences that are already saved.
 */
export const NEW_USER_PREFERENCES: Partial<Preferences> = { minimalMode: true, focusLimit: null, welcomeShown: false };

/** The sounds this computer has to pick from (its system sounds), and what each moment plays when the saved one is missing. */
export interface SoundList {
  sounds: string[];
  fallback: Record<SoundEvent, string | null>;
}

/** A sound's name: a system sound's file name without its extension ("Glass", "Windows Notify Messaging"). */
export const isSoundId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][\w .()'-]{0,63}$/.test(value);

/**
 * The sound a saved choice plays here: itself when this computer has it, otherwise the moment's fallback (a
 * Mac's "Glass" on Windows, after an import). None stays none.
 */
export function resolveSound(id: SoundChoice | null, list: SoundList, event: SoundEvent): string | null {
  if (id === null || id === NO_SOUND) return null;
  return list.sounds.includes(id) ? id : list.fallback[event];
}

const clampVolume = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, Math.round(value * 100) / 100)) : null;
/** A saved sound: a name, or `none` (null before, in the settings from before a sound per moment). */
const soundChoice = (value: unknown): SoundChoice | undefined =>
  value === null || value === NO_SOUND ? NO_SOUND : isSoundId(value) ? value : undefined;

/**
 * The sounds, from what is saved. The settings from before a sound per moment (`sounds: true`, `soundComplete`,
 * `soundNeedsInput`, `soundVolume`) move over: a sound you picked (or None) stays on every moment it played for (Needs
 * input is Needs you; Session complete is Finished, Stopped with an error and Project action ended), and one still at
 * its old default takes each moment's own default. Sounds saved before the current defaults, still as they were set
 * then, take the current defaults once. Undefined when nothing is saved.
 */
function sanitizeSounds(raw: Record<string, unknown>): SoundPrefs | undefined {
  const legacy = typeof raw.sounds === "boolean" || "soundComplete" in raw || "soundNeedsInput" in raw || "soundVolume" in raw;
  if (legacy && (raw.sounds === undefined || typeof raw.sounds === "boolean")) {
    const complete = soundChoice(raw.soundComplete) ?? "Glass";
    const needsInput = soundChoice(raw.soundNeedsInput) ?? "Ping";
    const picked = (sound: SoundChoice, oldDefault: string, event: SoundEvent) => (sound === oldDefault ? DEFAULT_SOUNDS.byEvent[event] : sound);
    return {
      // Not saved: the old switch's default, off.
      enabled: typeof raw.sounds === "boolean" ? raw.sounds : false,
      byEvent: {
        question: picked(needsInput, "Ping", "question"),
        needsYou: picked(needsInput, "Ping", "needsYou"),
        finished: picked(complete, "Glass", "finished"),
        error: picked(complete, "Glass", "error"),
        actionEnded: picked(complete, "Glass", "actionEnded"),
      },
      volume: clampVolume(raw.soundVolume) ?? DEFAULT_SOUNDS.volume,
      projectActions: DEFAULT_SOUNDS.projectActions,
      revision: SOUNDS_REVISION,
    };
  }
  const sounds = raw.sounds as Record<string, unknown> | null | undefined;
  if (typeof sounds !== "object" || sounds === null) return undefined;
  const saved = (typeof sounds.byEvent === "object" && sounds.byEvent !== null ? sounds.byEvent : {}) as Record<string, unknown>;
  // A field that is missing or wrong keeps its default; the rest stay as saved.
  const byEvent = Object.fromEntries(SOUND_EVENTS.map((event) => [event, soundChoice(saved[event]) ?? DEFAULT_SOUNDS.byEvent[event]])) as SoundPrefs["byEvent"];
  // Saved before a question had its own sound: it keeps the one it played, Needs you's.
  if (soundChoice(saved.question) === undefined && soundChoice(saved.needsYou) !== undefined) byEvent.question = byEvent.needsYou;
  const outdated = sounds.revision !== SOUNDS_REVISION && UNPICKED_SOUNDS.some((old) => (Object.keys(old) as (keyof typeof old)[]).every((event) => old[event] === byEvent[event]));
  return {
    enabled: typeof sounds.enabled === "boolean" ? sounds.enabled : false,
    byEvent: outdated ? { ...DEFAULT_SOUNDS.byEvent } : byEvent,
    volume: clampVolume(sounds.volume) ?? DEFAULT_SOUNDS.volume,
    projectActions: typeof sounds.projectActions === "boolean" ? sounds.projectActions : DEFAULT_SOUNDS.projectActions,
    revision: SOUNDS_REVISION,
  };
}

/** A change to the preferences: like the preferences, but the notification, sound and large context settings may name only some fields. */
export type PreferencesPatch = Partial<Omit<Preferences, "notifications" | "sounds" | "contextWarning">> & {
  notifications?: Partial<NotificationPrefs>;
  contextWarning?: Partial<ContextWarningPrefs>;
  sounds?: Partial<Omit<SoundPrefs, "byEvent" | "revision">> & { byEvent?: Partial<SoundPrefs["byEvent"]> };
};

/**
 * Applies a change to the preferences (unvalidated; sanitize the result). The notification, sound and large context
 * settings merge field by field, so `{ sounds: { volume: 0.3 } }` keeps every sound.
 */
export function mergePreferences(current: Preferences, patch: unknown): Record<string, unknown> {
  const raw = (patch ?? {}) as Record<string, unknown>;
  const object = (value: unknown) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null);
  const merged: Record<string, unknown> = { ...current, ...raw };
  const notifications = object(raw.notifications);
  if (notifications) merged.notifications = { ...current.notifications, ...notifications };
  const contextWarning = object(raw.contextWarning);
  if (contextWarning) merged.contextWarning = { ...current.contextWarning, ...contextWarning };
  const sounds = object(raw.sounds);
  if (sounds) merged.sounds = { ...current.sounds, ...sounds, byEvent: { ...current.sounds.byEvent, ...object(sounds.byEvent) } };
  return merged;
}

/** A theme id: lower-case letters, digits and dashes (built-in ids and the file names of imported themes). */
export const isThemeId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);

const oneOf = <T extends string>(
  values: readonly T[],
  value: unknown,
): value is T => values.includes(value as T);

/** Keeps only valid fields (for files on disk and values from the renderer). */
export function sanitizePreferences(input: unknown): Partial<Preferences> {
  const raw = (input ?? {}) as Record<string, unknown>;
  const out: Partial<Preferences> = {};
  if (oneOf(["system", "light", "dark"] as const, raw.colorScheme))
    out.colorScheme = raw.colorScheme;
  if (oneOf(["large", "standard", "compact"] as const, raw.sidebarStyle))
    out.sidebarStyle = raw.sidebarStyle;
  if (oneOf(["summary", "steps"] as const, raw.toolActivity))
    out.toolActivity = raw.toolActivity;
  if (oneOf(["skim", "full"] as const, raw.conversationView))
    out.conversationView = raw.conversationView;
  // An unknown value (a newer version's choice) is left out, so the default or the last good one stays.
  // "file-manager" saved before the revision was the old default, not a choice: leave it out so "switchboard" applies.
  if (
    oneOf(["switchboard", "editor"] as const, raw.fileLinkClick) ||
    (raw.fileLinkClick === "file-manager" && raw.fileLinkClickRevision === FILE_LINK_CLICK_REVISION)
  )
    out.fileLinkClick = raw.fileLinkClick as FileLinkClick;
  // The revision itself is never read back: the default carries the current one, so every save marks the choice as picked.
  if (typeof raw.promptOutline === "boolean") out.promptOutline = raw.promptOutline;
  if (oneOf(["none", "time", "duration", "tokens"] as const, raw.turnDetails))
    out.turnDetails = raw.turnDetails;
  if (typeof raw.fadeInactivePanes === "boolean") out.fadeInactivePanes = raw.fadeInactivePanes;
  if (typeof raw.sidePanelOnNewSession === "boolean") out.sidePanelOnNewSession = raw.sidePanelOnNewSession;
  if (typeof raw.minimalMode === "boolean") out.minimalMode = raw.minimalMode;
  if (typeof raw.codeHighlighting === "boolean") out.codeHighlighting = raw.codeHighlighting;
  if (oneOf(COMPANION_ANIMATIONS, raw.companionAnimations)) out.companionAnimations = raw.companionAnimations;
  if (typeof raw.projectColors === "boolean") out.projectColors = raw.projectColors;
  if (typeof raw.fileIconTheme === "string" && raw.fileIconTheme.length <= 500) out.fileIconTheme = raw.fileIconTheme.trim();
  if (typeof raw.confirmQuit === "boolean") out.confirmQuit = raw.confirmQuit;
  if (typeof raw.remoteIdleLine === "boolean") out.remoteIdleLine = raw.remoteIdleLine;
  if (raw.whatsNewSeen === null || (typeof raw.whatsNewSeen === "string" && raw.whatsNewSeen.length <= 50)) out.whatsNewSeen = raw.whatsNewSeen;
  if (typeof raw.welcomeShown === "boolean") out.welcomeShown = raw.welcomeShown;
  if (oneOf(["switchboard", "all"] as const, raw.sessionScope))
    out.sessionScope = raw.sessionScope;
  if (oneOf(["home", "last", "new"] as const, raw.startupView))
    out.startupView = raw.startupView;
  if (oneOf(["recent", "yours"] as const, raw.projectOrder))
    out.projectOrder = raw.projectOrder;
  if (oneOf(NEW_SESSION_MODES, raw.newSessionMode))
    out.newSessionMode = raw.newSessionMode;
  // Models come from Claude Code at runtime, so any short id is kept; one it no longer lists is shown as it is.
  if (typeof raw.newSessionModel === "string" && raw.newSessionModel.length <= NEW_SESSION_MODEL_MAX)
    out.newSessionModel = raw.newSessionModel.trim();
  if (typeof raw.newSessionFallbackModel === "string" && raw.newSessionFallbackModel.length <= NEW_SESSION_MODEL_MAX)
    out.newSessionFallbackModel = raw.newSessionFallbackModel.trim();
  if (oneOf(NEW_SESSION_EFFORTS, raw.newSessionEffort))
    out.newSessionEffort = raw.newSessionEffort;
  if (typeof raw.chrome === "boolean") out.chrome = raw.chrome;
  if (typeof raw.agentVisuals === "boolean") out.agentVisuals = raw.agentVisuals;
  if (typeof raw.browserControl === "boolean") out.browserControl = raw.browserControl;
  if (typeof raw.browserScripts === "boolean") out.browserScripts = raw.browserScripts;
  if (oneOf(BROWSER_SEARCH_ENGINES, raw.browserSearch)) out.browserSearch = raw.browserSearch;
  if (typeof raw.browserSearchUrl === "string" && raw.browserSearchUrl.length <= SEARCH_URL_MAX)
    out.browserSearchUrl = raw.browserSearchUrl.trim();
  if (typeof raw.keepAwake === "boolean") out.keepAwake = raw.keepAwake;
  if (typeof raw.autoUpdate === "boolean") out.autoUpdate = raw.autoUpdate;
  if (oneOf(["stable", "beta"] as const, raw.updateChannel))
    out.updateChannel = raw.updateChannel;
  // Nightly was replaced by Beta: whoever chose it keeps getting pre-releases.
  else if (raw.updateChannel === "nightly") out.updateChannel = "beta";
  if (raw.focusLimit === null) out.focusLimit = null;
  else if (
    typeof raw.focusLimit === "number" &&
    Number.isFinite(raw.focusLimit)
  ) {
    out.focusLimit = Math.min(
      FOCUS_LIMIT_MAX,
      Math.max(FOCUS_LIMIT_MIN, Math.round(raw.focusLimit)),
    );
  }
  if (oneOf(["nudge", "strict"] as const, raw.focusMode))
    out.focusMode = raw.focusMode;
  if (typeof raw.focusCountExternal === "boolean")
    out.focusCountExternal = raw.focusCountExternal;
  if (typeof raw.focusCountRemote === "boolean")
    out.focusCountRemote = raw.focusCountRemote;
  if (isThemeId(raw.themeId)) out.themeId = raw.themeId;
  if (isThemeId(raw.colorThemeId)) out.colorThemeId = raw.colorThemeId;
  if (isAppIconKey(raw.appIcon)) out.appIcon = raw.appIcon;
  if (typeof raw.appIconOnRemote === "boolean") out.appIconOnRemote = raw.appIconOnRemote;
  if (oneOf(DOCK_ACTIVITY_MODES, raw.dockActivity)) out.dockActivity = raw.dockActivity;
  // Older versions saved a switch: on is Light, off is Off.
  else if (typeof raw.dockActivity === "boolean") out.dockActivity = raw.dockActivity ? "light" : "off";
  if (typeof raw.browserEnabled === "boolean") out.browserEnabled = raw.browserEnabled;
  if (typeof raw.webPreview === "boolean") out.webPreview = raw.webPreview;
  if (oneOf(["ask", "done"] as const, raw.browserIntro)) out.browserIntro = raw.browserIntro;
  if (oneOf(["ask", "done"] as const, raw.companionsIntro)) out.companionsIntro = raw.companionsIntro;
  if (typeof raw.projectTags === "boolean") out.projectTags = raw.projectTags;
  if (oneOf(["ask", "done"] as const, raw.projectTagsIntro)) out.projectTagsIntro = raw.projectTagsIntro;
  if (typeof raw.menuBar === "boolean") out.menuBar = raw.menuBar;
  if (typeof raw.keepRunning === "boolean") out.keepRunning = raw.keepRunning;
  if (typeof raw.hideDock === "boolean") out.hideDock = raw.hideDock;
  if (isQuickStartShortcut(raw.quickStartShortcut)) out.quickStartShortcut = raw.quickStartShortcut;
  if (typeof raw.quickStartBackground === "boolean") out.quickStartBackground = raw.quickStartBackground;
  if (typeof raw.quickStartNeedsYou === "boolean") out.quickStartNeedsYou = raw.quickStartNeedsYou;
  if (raw.notificationsPausedUntil === null || (typeof raw.notificationsPausedUntil === "number" && Number.isFinite(raw.notificationsPausedUntil)))
    out.notificationsPausedUntil = raw.notificationsPausedUntil;
  const archiveAfterDays = clampDays(raw.archiveAfterDays, ARCHIVE_AFTER_DAYS);
  if (archiveAfterDays !== null) out.archiveAfterDays = archiveAfterDays;
  // Both fields or neither: half a setting would turn deleting on or off by accident.
  const deleting = raw.deleteArchived as Record<string, unknown> | null | undefined;
  const afterDays = clampDays(deleting?.afterDays, DELETE_AFTER_DAYS);
  if (typeof deleting?.enabled === "boolean" && afterDays !== null)
    out.deleteArchived = { enabled: deleting.enabled, afterDays };
  if (typeof raw.doneOnMerge === "boolean") out.doneOnMerge = raw.doneOnMerge;
  const reading = raw.markReadAfter as Record<string, unknown> | null | undefined;
  const seconds = clampDays(reading?.seconds, MARK_READ_SECONDS);
  if (typeof reading?.enabled === "boolean" && seconds !== null)
    out.markReadAfter = { enabled: reading.enabled, seconds };
  if (oneOf(["queue", "steer"] as const, raw.whileWorking))
    out.whileWorking = raw.whileWorking;
  if (typeof raw.midTurnReplies === "boolean") out.midTurnReplies = raw.midTurnReplies;
  if (typeof raw.escapeTwiceToStop === "boolean") out.escapeTwiceToStop = raw.escapeTwiceToStop;
  if (typeof raw.quickReplies === "boolean") out.quickReplies = raw.quickReplies;
  const autoModel = sanitizeAutoModel(raw.autoModel);
  if (autoModel) out.autoModel = autoModel;
  if (typeof raw.catchUpSummaries === "boolean") out.catchUpSummaries = raw.catchUpSummaries;
  if (typeof raw.activitySummaries === "boolean") out.activitySummaries = raw.activitySummaries;
  if (typeof raw.skimMarks === "boolean") out.skimMarks = raw.skimMarks;
  // Off by the old default is no choice: left out, so today's default or this computer's own choice stays.
  const highlights = chosenHighlights(raw.replyHighlights);
  if (highlights) out.replyHighlights = highlights;
  if (raw.replyHighlightProfiles !== undefined) out.replyHighlightProfiles = sanitizeHighlightProfiles(raw.replyHighlightProfiles);
  if (typeof raw.showThinking === "boolean") out.showThinking = raw.showThinking;
  if (raw.helperModel !== undefined) out.helperModel = sanitizeHelperModel(raw.helperModel);
  if (typeof raw.catchUpFolded === "boolean") out.catchUpFolded = raw.catchUpFolded;
  if (oneOf(["ask", "always"] as const, raw.resumeAtLimit))
    out.resumeAtLimit = raw.resumeAtLimit;
  if (typeof raw.showCost === "boolean") out.showCost = raw.showCost;
  if (typeof raw.showBarCost === "boolean") out.showBarCost = raw.showBarCost;
  if (isCurrencyCode(raw.costCurrency)) out.costCurrency = raw.costCurrency;
  const contextWarning = sanitizeContextWarning(raw.contextWarning);
  if (contextWarning) out.contextWarning = contextWarning;
  if (typeof raw.showMods === "boolean") out.showMods = raw.showMods;
  if (Array.isArray(raw.hiddenMods))
    out.hiddenMods = [...new Set(raw.hiddenMods.filter((m): m is string => typeof m === "string" && m.length > 0 && m.length <= 400))].slice(0, 500);
  if (Array.isArray(raw.providerOffersDismissed))
    out.providerOffersDismissed = [...new Set(raw.providerOffersDismissed.filter((p): p is string => typeof p === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(p)))].slice(0, 20);
  if (raw.companionTabs !== undefined) out.companionTabs = sanitizeCompanionTabs(raw.companionTabs);
  if (typeof raw.companionThreadWidth === "number" && Number.isFinite(raw.companionThreadWidth)) out.companionThreadWidth = Math.round(Math.min(1600, Math.max(COMPANION_THREAD_MIN, raw.companionThreadWidth)));
  if (oneOf(["side", "half"] as const, raw.companionThreadSizing)) out.companionThreadSizing = raw.companionThreadSizing;
  if (Array.isArray(raw.companionRulesHintDismissed))
    out.companionRulesHintDismissed = [...new Set(raw.companionRulesHintDismissed.filter((c): c is string => typeof c === "string" && c.length > 0 && c.length <= 100))].slice(-200);
  if (Array.isArray(raw.githubHintSeen))
    out.githubHintSeen = [...new Set(raw.githubHintSeen.filter((r): r is string => typeof r === "string" && r.length > 0 && r.length <= 4096))].slice(-500);
  if (oneOf(["recent", "quickest"] as const, raw.sidebarSort))
    out.sidebarSort = raw.sidebarSort;
  if (oneOf(["state", "project", "computer"] as const, raw.sidebarGroup))
    out.sidebarGroup = raw.sidebarGroup;
  if (typeof raw.sidebarShowDone === "boolean") out.sidebarShowDone = raw.sidebarShowDone;
  if (typeof raw.subSessionGroups === "boolean") out.subSessionGroups = raw.subSessionGroups;
  if (Array.isArray(raw.subSessionGroupsClosed))
    out.subSessionGroupsClosed = SUB_SESSION_FOLDS.filter((group) => (raw.subSessionGroupsClosed as unknown[]).includes(group));
  if (Array.isArray(raw.railHidden))
    out.railHidden = RAIL_TOOLS.filter((tool) => (raw.railHidden as unknown[]).includes(tool));
  // Every tool once: the ones the list leaves out (a tool added later) go where they are by default.
  if (Array.isArray(raw.railOrder)) {
    const known = RAIL_ORDER.filter((tool) => (raw.railOrder as unknown[]).includes(tool)).sort((a, b) => (raw.railOrder as unknown[]).indexOf(a) - (raw.railOrder as unknown[]).indexOf(b));
    out.railOrder = RAIL_ORDER.reduce((order, tool) => (order.includes(tool) ? order : [...order.slice(0, RAIL_ORDER.indexOf(tool)), tool, ...order.slice(RAIL_ORDER.indexOf(tool))]), known);
  }
  if (Array.isArray(raw.navRailHidden))
    out.navRailHidden = NAV_RAIL_ITEMS.filter((item) => (raw.navRailHidden as unknown[]).includes(item));
  // Every item once, as railOrder: the ones the list leaves out (an item added later) go where they are by default.
  if (Array.isArray(raw.navRailOrder)) {
    const slot = (value: unknown): value is NavRailSlot => typeof value === "string" && ((NAV_RAIL_ITEMS as readonly string[]).includes(value) || (CANVAS_ID.test(value) && isMyCanvas(value)) || RAIL_COMPANION_SLOT.test(value));
    const known = [...new Set((raw.navRailOrder as unknown[]).filter(slot))].slice(0, NAV_RAIL_ITEMS.length + 30);
    // A missing item goes at its own place; Canvases, which came later, right after Activity, wherever you moved it.
    out.navRailOrder = NAV_RAIL_ITEMS.reduce<NavRailSlot[]>((order, item) => {
      if (order.includes(item)) return order;
      // Triggers, which came later too, goes right after Upcoming.
      const after = item === 'canvases' ? 'activity' : item === 'triggers' ? 'upcoming' : null;
      const at = after && order.includes(after) ? order.indexOf(after) + 1 : NAV_RAIL_ITEMS.indexOf(item);
      return [...order.slice(0, at), item, ...order.slice(at)];
    }, known);
  }
  if (Array.isArray(raw.railApps))
    out.railApps = [...new Set(raw.railApps.filter((id): id is string => typeof id === "string" && RAIL_APP_ID.test(id)))].slice(0, RAIL_APPS_MAX);
  if (typeof raw.canvasesFolder === "string" && raw.canvasesFolder.length <= 1024) out.canvasesFolder = raw.canvasesFolder;
  if ((CANVAS_IDLE_MINUTES as readonly unknown[]).includes(raw.canvasIdleMinutes)) out.canvasIdleMinutes = raw.canvasIdleMinutes as CanvasIdleMinutes;
  if (raw.canvasPrefs !== undefined) out.canvasPrefs = sanitizeCanvasPrefs(raw.canvasPrefs);
  if (raw.navRailRemoteCompanions !== undefined) out.navRailRemoteCompanions = sanitizeRemoteRailPins(raw.navRailRemoteCompanions);
  if (Array.isArray(raw.companionOrder)) out.companionOrder = [...(cleanCompanionOrder(raw.companionOrder) ?? [])];
  if (raw.navCanvases !== undefined) out.navCanvases = sanitizeNavCanvases(raw.navCanvases);
  if (raw.railHiddenCanvases !== undefined) out.railHiddenCanvases = sanitizeRailHiddenCanvases(raw.railHiddenCanvases);
  if (raw.canvasSessions !== undefined) out.canvasSessions = sanitizeCanvasSessions(raw.canvasSessions);
  if (Array.isArray(raw.siteActions)) out.siteActions = sanitizeSiteActions(raw.siteActions);
  if (typeof raw.quickActions === "boolean") out.quickActions = raw.quickActions;
  if (oneOf(["archive", "all"] as const, raw.quickActionsShow))
    out.quickActionsShow = raw.quickActionsShow;
  if (oneOf(["ask", "done"] as const, raw.githubStar))
    out.githubStar = raw.githubStar;
  // Before notifications and sounds had a card each, Show notifications was a plain switch.
  if (typeof raw.notifications === "boolean") out.notifications = { ...DEFAULT_NOTIFICATIONS, enabled: raw.notifications };
  else if (typeof (raw.notifications as NotificationPrefs | null)?.enabled === "boolean") {
    const stored = raw.notifications as Partial<NotificationPrefs>;
    out.notifications = {
      enabled: stored.enabled!,
      reminders: typeof stored.reminders === "boolean" ? stored.reminders : DEFAULT_NOTIFICATIONS.reminders,
      badgeReminders: typeof stored.badgeReminders === "boolean" ? stored.badgeReminders : DEFAULT_NOTIFICATIONS.badgeReminders,
    };
  }
  const sounds = sanitizeSounds(raw);
  if (sounds) out.sounds = sounds;
  if (raw.attention !== undefined) out.attention = sanitizeAttention(raw.attention, out.notifications ?? DEFAULT_NOTIFICATIONS, out.sounds ?? DEFAULT_SOUNDS);
  // A time, or null while the first launch setup is not finished; anything else keeps what was there.
  if (raw.setupCompletedAt === null || (typeof raw.setupCompletedAt === "number" && Number.isFinite(raw.setupCompletedAt) && raw.setupCompletedAt >= 0))
    out.setupCompletedAt = raw.setupCompletedAt === null ? null : Math.round(raw.setupCompletedAt);
  return out;
}

/**
 * The preferences in the saved file, as main loads them: `sanitizePreferences`, plus the first launch setup's mark.
 * Saved preferences without a valid one come from before the setup existed: 0, so that person never sees it
 * uninvited. Nothing saved at all is a fresh install: the default (null) opens the setup.
 */
export function preferencesFromDisk(input: unknown): Partial<Preferences> {
  const out = sanitizePreferences(input);
  const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  if (out.setupCompletedAt === undefined && Object.keys(raw).some((key) => key !== "setupCompletedAt")) out.setupCompletedAt = 0;
  const saved = Object.keys(raw).length > 0;
  // Saved before sounds were: they were off.
  if (saved && !out.sounds) out.sounds = { ...DEFAULT_SOUNDS, enabled: false };
  // Saved before attention modes: today's behaviour, from the notifications and sounds (a fresh install gets Push).
  if (raw.attention === undefined && saved) out.attention = deriveAttention(out.notifications ?? DEFAULT_NOTIFICATIONS, out.sounds ?? DEFAULT_SOUNDS);
  // Off, with profiles picked for it: someone was in these settings, so that off was a choice.
  if (!out.replyHighlights && raw.replyHighlights && out.replyHighlightProfiles) out.replyHighlights = { ...sanitizeHighlightSettings(raw.replyHighlights), chosen: true };
  retireSoundsSwitch(out);
  return out;
}

/**
 * Sounds turned off with the old switch stay off: the Sound column cleared and the project actions' switch off. The
 * old switch is then on for good, so this happens once.
 */
function retireSoundsSwitch(out: Partial<Preferences>): void {
  if (!out.sounds || out.sounds.enabled) return;
  out.sounds = { ...out.sounds, enabled: true, projectActions: false };
  if (out.attention) out.attention = withSoundColumn(out.attention, false);
}

/** The running build, for Settings → About and bug reports. */
export interface AppInfo {
  /** `app.getVersion()`: the release's version (from the tag) in a release build. */
  version: string;
  /** Short commit hash the build was made from; null when git wasn't available at build time. */
  commit: string | null;
  /** A development or unpackaged build: show `dev`, never a release number. */
  dev: boolean;
  /** The data folder is the one Switchboard used (the app's name before 1.2.0): the window explains the rename once. */
  fromSwitchboard: boolean;
}

/** `releases/tag/v…` for a version, where its release notes are. */
export const releaseUrl = (version: string) =>
  `https://github.com/estruyf/seshboard/releases/tag/v${version}`;
export const CHANGELOG_URL =
  "https://github.com/estruyf/seshboard/blob/main/CHANGELOG.md";
/** Seshboard's repository, which Star on GitHub opens when gh can't star it. */
export const REPO_URL = "https://github.com/estruyf/seshboard";

/** Where the VS Code companion is published: the Marketplace for VS Code, Open VSX for Cursor and Windsurf. */
export const VSCODE_EXTENSION_URLS = {
  marketplace:
    "https://marketplace.visualstudio.com/items?itemName=eliostruyf.switchboard-companion",
  openVsx: "https://open-vsx.org/extension/eliostruyf/switchboard-companion",
  guide: "https://github.com/estruyf/seshboard#vs-code-companion",
} as const;

/** Where the browser extension is published: the Chrome Web Store, for Chrome, Edge, Brave and the other Chromium browsers, and Firefox Add-ons. */
export const BROWSER_EXTENSION_URLS = {
  chromeWebStore:
    "https://chromewebstore.google.com/detail/seshboard/mggojongcaoeaagcldllnaklknokaago",
  firefoxAddons: "https://addons.mozilla.org/addon/seshboard/",
} as const;

/**
 * Where the updater is. `idle` hasn't checked yet; `disabled` never will (see `disabledReason`).
 * `error` keeps what was known before it failed, so Retry knows what to try again.
 */
export type UpdateStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "downloaded"
  | "installing"
  | "error"
  | "disabled";

/** The updater's whole state: one plain object that main pushes to every window on each change. */
export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  /** A newer version on the chosen channel, once a check found one. */
  availableVersion: string | null;
  /** Downloaded and ready to install on restart. */
  downloadedVersion: string | null;
  /** 0–100 while downloading. */
  downloadPercent: number | null;
  /** The new version's notes as Markdown without HTML or images, cleaned up and capped (it then ends with a link to all of them); null when there are none (or they were unusable). */
  releaseNotes: string | null;
  error: string | null;
  /** Retry makes sense (a network error, say), as opposed to a failure that would just happen again. */
  canRetry: boolean;
  /** Why updates are off for this build (development, unpackaged, no feed, turned off by the environment). */
  disabledReason: string | null;
  channel: UpdateChannel;
  /** Epoch ms of the last finished check. */
  checkedAt: number | null;
  /** Set after relaunching into a freshly installed update, so the UI can say so once. */
  updatedTo: string | null;
}

/** What the renderer can ask the updater to do. `retry` repeats whatever failed; `dismiss` clears "Updated to vX". */
export type UpdateCommand =
  | "check"
  | "download"
  | "install"
  | "retry"
  | "dismiss";

/**
 * A validated `seshboard://` link, from main to the renderer. It opens New session with the folder and
 * prompt filled in (and starts the session only with `autostart`), or shows an existing session.
 */
export type DeepLink =
  | {
      action: "new-session";
      /** Text for the message box (at most 5,000 characters). */
      prompt: string | null;
      /** An absolute local folder. */
      cwd: string | null;
      /** One of your projects, by name; only when there is no `cwd`. */
      project: string | null;
      /** GitHub `owner/name`, resolved to a known checkout; only when there is neither `cwd` nor `project`. */
      repo: string | null;
      /** Start the session at once instead of waiting for Enter. Needs a prompt and a folder the link names. */
      autostart: boolean;
      /** A quick question: no project, in the scratch folder the engine keeps (`cwd`, `project` and `repo` are null). */
      question: boolean;
      /**
       * New session from this issue or pull request of the project (a number, or a link to it on GitHub): the worktree,
       * chip and prompt are filled in. Such a link never starts a session, whatever `autostart` says.
       */
      issue?: string | null;
      pr?: string | null;
      /** Opened from a page in the browser (its Start session), never from a `seshboard://` link: the banner says so. */
      from?: "browser";
    }
  | { action: "session"; sessionId: string }
  | {
      action: "open";
      /** An http or https address, without a user name or password in it. */
      url: string;
      /** Open it in this session's Browser panel; null for the Browser view. */
      sessionId: string | null;
    }
  | {
      action: "companion";
      /** The companion's id (a stable link); `name` is then only a fallback. */
      id: string | null;
      /** Its name, matched ignoring case. A local companion wins over another computer's of the same name. */
      name: string | null;
      /** A paired computer, by name (ignoring case) or id: the companion on that computer. */
      computer: string | null;
      /** Text for the companion's message box. It is never sent: you press Enter. */
      message: string | null;
    };

/** The browser's Start session, from the window to main: which site action, on which page. */
export interface StartFromPageRequest {
  url: string;
  /** The site action's id. */
  action: string;
  /** The page's title, for `{title}`. */
  title: string;
  /** Text selected in the page (the page menu only), for `{selection}`. */
  selection: string;
}

/**
 * A link to act on, or why one was refused (shown briefly; nothing changes). `blocked`: a setting you can turn on right
 * there, and then `refused`, the link itself, opens.
 */
export type DeepLinkMessage = { link: DeepLink } | { error: string; blocked?: BlockedReason; refused?: DeepLink };

/** What the renderer can ask main to do with themes (they live in main, next to the preferences). */
export type ThemeCommand =
  | { kind: "choose-file" }
  | { kind: "check-file"; path: string }
  | { kind: "add"; raw: unknown; how: "add" | "replace" | "keep-both" }
  | { kind: "remove"; id: string }
  | { kind: "duplicate"; id: string }
  | { kind: "export"; fileName: string; content: string }
  | { kind: "open-folder" }
  | { kind: "show-file"; id: string };

/** File extensions for the image types a transcript can hold (what Claude accepts), by media type. */
export const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/** An image from the conversation to save: base64 `data` of `mediaType`, suggested as `fileName`. */
/** A file or folder picked in the native open dialog, for a message's context. */
export interface PickedPath {
  path: string;
  directory: boolean;
}

export interface SaveImageRequest {
  mediaType: string;
  data: string;
  fileName: string;
}

/** Sent once per engine connection by the renderer. Used for startup timing and the smoke test. */
export interface RendererReadyReport {
  /** Epoch ms when the first ping came back, i.e. when the UI could talk to the engine. */
  connectedAt: number;
  engineVersion: string;
  claudeVersion: string | null;
  pingMs: number;
  /** Sessions in the first `sessions.list` answer (from cache or scan). */
  sessionCount: number;
}

export interface SeshboardBridge {
  readonly platform: string;
  /** Asks main for a fresh engine port; it arrives as a window message tagged ENGINE_PORT_MESSAGE. */
  requestEnginePort(): void;
  /** Fires when the engine process was restarted and the old port is dead. */
  onEngineRestarted(listener: () => void): () => void;
  reportReady(report: RendererReadyReport): void;
  /** Native folder picker. Resolves to null when cancelled. */
  pickFolder(defaultPath?: string): Promise<string | null>;
  /** Tells main which session is on screen, so it doesn't notify about what you're already watching. */
  reportFocus(sessionId: string | null): void;
  /** Brings the window to the front (context arrived from the VS Code companion, which asked for it). */
  focusWindow(): void;
  /** Main asks to show a session (e.g. a notification was clicked). */
  onSelectSession(listener: (sessionId: string) => void): () => void;
  /** Native image picker (for project icons). Resolves to null when cancelled. */
  pickImage(defaultPath?: string): Promise<string | null>;
  /** Pastes the clipboard into the focused field as Cmd/Ctrl+V does, so images and files reach the field's paste handler too. */
  pasteClipboard(): Promise<void>;
  /** Native open dialog for files (and folders, on macOS) to add as context, starting in `defaultPath`. Empty when cancelled. */
  pickContextFiles(defaultPath?: string): Promise<PickedPath[]>;
  /** Native save dialog for a settings export, suggesting `defaultName`. Resolves to null when cancelled. */
  chooseExportFile(defaultName: string): Promise<string | null>;
  /** Native open dialog for a settings file to import. Resolves to null when cancelled. */
  chooseImportFile(): Promise<string | null>;
  /** Native open dialog for a Claude data export: the memories and projects zips, an unzipped folder or the manifest JSON. Empty when cancelled. */
  chooseMemoryExport(): Promise<string[]>;
  /** Native save dialog for an image from the conversation, then writes it. Resolves to the path, or null when cancelled. */
  saveImage(request: SaveImageRequest): Promise<string | null>;
  /** Native save dialog for an export (Activity's), suggesting `fileName`, then writes it. Resolves to the path, or null when cancelled. */
  saveTextFile(request: { fileName: string; content: string }): Promise<string | null>;
  /** Shows an image saved with `saveImage` in Finder (only those, never any other path). */
  showSavedImage(path: string): void;
  /** Shows Remote's log (`REMOTE_LOG_FILE` in the data folder) in Finder, or the folder before there is one. */
  showRemoteLog(): void;
  /** Shows the folder with the app's log files (`main.log`, `engine.log`) in Finder. */
  showLogs(): void;
  /** The window's pings to the engine stopped getting answers (true) or got one again (false): main notes it in its log. */
  reportEngineStalled(stalled: boolean): void;
  /** The path on disk of a dropped file or folder; empty for files that aren't on disk (made in the page, pasted). */
  getPathForFile(file: File): string;
  /** ⌘Q was pressed: show the quit prompt. Pressing ⌘Q again while it's open quits without it. */
  onQuitRequested(listener: () => void): () => void;
  answerQuit(answer: "quit" | "cancel"): void;
  /** Whether quitting should ask because of a session with a large context (Settings › Usage), even with Ask before quitting off. */
  setQuitContext(ask: boolean): void;
  /** Read once when the page loads, so the first paint already uses them. */
  readonly preferences: Preferences;
  /** Applies at once (the colour scheme flips prefers-color-scheme) and is remembered. */
  setPreferences(patch: PreferencesPatch): void;
  /** Fires in every window after any change, including from the menu bar. */
  onPreferencesChanged(
    listener: (preferences: Preferences) => void,
  ): () => void;
  /** Seshboard → Settings… (⌘,) in the menu bar, Check for Updates… (which opens About), or a notification's click. */
  onOpenSettings(
    listener: (section: "about" | "sync" | "worktree-cleanup" | null) => void,
  ): () => void;
  /** Help › Keyboard Shortcuts (⌘/) in the menu bar: open the shortcuts sheet, or close it. */
  onToggleShortcuts(listener: () => void): () => void;
  /** Read once when the page loads. */
  readonly appInfo: AppInfo;
  /** Read once when the page loads; then follow `onUpdateState`. */
  readonly updateState: UpdateState;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  /** Check, download, install (restarts the app) or retry. The state arrives through `onUpdateState`. */
  update(command: UpdateCommand): void;
  /** Saves the channel in Preferences and checks again right away. */
  setUpdateChannel(channel: UpdateChannel): void;
  /** A `seshboard://` link was opened (main holds links until this window's renderer is ready). */
  onDeepLink(listener: (message: DeepLinkMessage) => void): () => void;
  /**
   * The browser's Start session: a site action (`Preferences.siteActions`) on a page. Main checks the action is on and
   * offered on that address, then opens New session in the main window, filled in from it. Anything else does nothing.
   */
  startFromPage(request: StartFromPageRequest): void;
  /** Every theme, read once when the page loads (with the preferences), so the first paint has the right colours. */
  readonly themes: ThemeState;
  /** Fires after a theme is added, removed, or its file in the themes folder changes. */
  onThemesChanged(listener: (state: ThemeState) => void): () => void;
  /** Native open dialog for a theme file. Resolves to null when cancelled. */
  chooseThemeFile(): Promise<string | null>;
  /** Reads and validates a theme file someone wants to import. Nothing is added yet. */
  checkThemeFile(path: string): Promise<ThemeFileCheck>;
  /**
   * Adds a theme (validated again in main). `replace` overwrites the imported theme with the same name,
   * `keep-both` saves it as "<name> 2". Resolves to the new theme's id.
   */
  addTheme(raw: unknown, how: "add" | "replace" | "keep-both"): Promise<string>;
  /** Moves an imported theme's file to the Trash. Built-in themes can't be removed. */
  removeTheme(id: string): Promise<void>;
  /** Saves a copy of any theme as a new imported one ("<name> 2"). Resolves to its id. */
  duplicateTheme(id: string): Promise<string>;
  /**
   * Serves an MCP App's page from an address of its own (`seshboard-visual://app/…`), with a Content-Security-Policy
   * from the origins it declared (`csp`) and nothing else. Resolves to that address, for a sandboxed frame.
   */
  mcpAppDocument(html: string, csp: McpAppCsp | null): Promise<string>;
  /** Native save dialog for a theme, then writes `content` (validated again). Resolves to the path, or null when cancelled. */
  exportTheme(fileName: string, content: string): Promise<string | null>;
  openThemesFolder(): void;
  /** Shows an imported theme's file in Finder. */
  showThemeFile(id: string): void;
  /** The system sounds to pick from in Settings › Attention. */
  listSounds(): Promise<SoundList>;
  /** An app's icon as a PNG data URL, from its bundle (`.app`) or program (`.exe`) as `EditorInfo.icon` names it; null when there is none. */
  appIcon(path: string): Promise<string | null>;
  /** Plays a sound once at a volume (0 to 1), to try it. Only sounds from `listSounds`. */
  playSound(id: string, volume: number): void;
  /** Whether the system lets Seshboard show notifications (System Settings, or Windows settings). */
  notificationPermission(): Promise<NotificationPermission>;
  /** Opens the system's notification settings, at Seshboard where the system allows. */
  openNotificationSettings(): void;
  /** Shows one notification like a Needs you one, with its sound when sounds are on. */
  testNotification(): void;
  /** Whether Seshboard opens when you log in to this computer, as the system has it. */
  openAtLogin(): Promise<OpenAtLogin>;
  /** Adds Seshboard to the system's login items, or takes it off; answers how it stands afterwards. */
  setOpenAtLogin(on: boolean): Promise<OpenAtLogin>;
  /** Opens the system's list of apps that open at login (Login Items, or Startup apps on Windows). */
  openLoginItemsSettings(): void;
  /** How the `seshboard`, `sesh` and `switchboard` shell commands stand, or installs or removes them; answers how they stand afterwards. */
  shellCommand(action?: "install" | "remove"): Promise<ShellCommandResult>;
  /**
   * The browser extension's native messaging host (docs/browser-extension.md): which browsers are here and whether
   * each one can start the host. `install` connects them, `remove` takes the host out again.
   */
  browserExtensionHost(action?: "install" | "remove"): Promise<BrowserExtensionHostResult>;
  /** Whether Keep awake is holding sleep off right now (on, and `caffeinate` or the sleep blocker is running). */
  keepAwakeStatus(): Promise<boolean>;
  /** The session this window shows on its own (a pop-out), or null for the main window. Read once when the page loads. */
  readonly popout: string | null;
  /**
   * Whether this window is in the foreground (shown, not minimised, focused), read once when the page loads; then follow
   * `onWindowActive`. Main knows it for sure, also while the keys are in a browser page of the window. The page pauses
   * the animations that never end while it is not.
   */
  readonly windowActive: boolean;
  onWindowActive(listener: (active: boolean) => void): () => void;
  /**
   * Whether this window can be seen now (shown and not minimised, focused or not): the preload keeps main's latest word,
   * so one sent before the page asks isn't lost. Follow `onWindowShown`. A window out of sight stops getting the text
   * Claude streams.
   */
  windowShown(): boolean;
  onWindowShown(listener: (shown: boolean) => void): () => void;
  /**
   * Whether this window is in full screen, read once when the page loads; then follow `onFullScreen`. On macOS the
   * traffic lights hide in full screen, so headers that leave room for them can start at the edge.
   */
  readonly fullScreen: boolean;
  onFullScreen(listener: (fullScreen: boolean) => void): () => void;
  /** The sessions shown in pop-out windows, read once when the page loads; then follow `onPopoutsChanged`. */
  readonly popouts: readonly string[];
  /** Fires in every window when a pop-out opens or closes. */
  onPopoutsChanged(listener: (sessionIds: string[]) => void): () => void;
  /**
   * Shows a session in a window of its own, or brings its pop-out to the front when it has one. `view` is how the session's
   * panels stand here: a new pop-out starts with them (one that exists keeps its own).
   */
  popOut(sessionId: string, view?: SessionView): void;
  /** In a pop-out: the panels the session had open in the main window when it popped out, or null. Read once when the page loads. */
  readonly popoutView: SessionView | null;
  /** From a pop-out: tells main how its session's panels stand, so they go back to the main window with the session. */
  reportView(view: SessionView): void;
  /** In the main window: a session came back from its pop-out (moved back or closed) with its panels as they were left there. */
  onViewReturned(listener: (sessionId: string, view: SessionView) => void): () => void;
  /** From a pop-out: shows its session in the main window again and closes the pop-out. */
  popIn(): void;
  /** The session whose browser this window shows on its own (`?browserpopout=<id>`), or null. Read once when the page loads. */
  readonly browserPopout: string | null;
  /** The sessions whose browser has a window of its own, with how many tabs each has: read once when the page loads, then follow `onBrowserPopoutsChanged`. */
  readonly browserPopouts: Readonly<Record<string, number>>;
  /** Fires in every window when a browser window opens, closes or its number of tabs changes. */
  onBrowserPopoutsChanged(listener: (tabs: Record<string, number>) => void): () => void;
  /**
   * Moves a session's browser to a window of its own with `tabs` (its tabs as this window had them), or brings that window
   * to the front when it has one. `url`: an address to show there (a link clicked in the conversation).
   */
  popOutBrowser(sessionId: string, tabs?: BrowserTabsHandoff | null, url?: string | null): void;
  /** In a browser window: the tabs it opened with, or null. Read once when the page loads. */
  readonly browserPopoutTabs: BrowserTabsHandoff | null;
  /** From a browser window: how its tabs stand now, so they go back to the session's window when it closes. */
  reportBrowserTabs(tabs: BrowserTabsHandoff): void;
  /** From a browser window: its tabs go back to the session's window, which shows them, and the browser window closes. */
  popInBrowser(): void;
  /**
   * These tabs' pages are about to go, to another window: main keeps their back and forward list, scroll position and
   * typed text, and gives them to each tab's next page. Answers once main has them, so the pages can go right after.
   */
  keepBrowserPages(pages: Array<{ tabId: string; contentsId: number }>): void;
  /**
   * In the window that shows a session: its browser came back with its tabs. `show`: Move back, so the panel opens on them;
   * otherwise the browser window was closed and the tabs wait for the next open.
   */
  onBrowserReturned(listener: (sessionId: string, tabs: BrowserTabsHandoff, show: boolean) => void): () => void;
  /** In a browser window: show this address (a link clicked in the session, or its Browser button with a server offered). */
  onBrowserOpenUrl(listener: (url: string) => void): () => void;
  /**
   * From a browser window: a quote or a picked element for its session's message, in the window that shows the session.
   * From the main window, with `sessionId`: text and chips for the message of a session that has a window of its own.
   */
  browserToMessage(item: BrowserMessageItem, sessionId?: string): void;
  /** In the window that shows a session: another window sent something to its message. */
  onBrowserMessage(listener: (sessionId: string, item: BrowserMessageItem) => void): () => void;
  /** Whether this window is the menu bar's panel (`?menubar=1`). Read once when the page loads. */
  readonly menuBar: boolean;
  /** From the menu bar's panel: open the main window, quit, or close the panel. */
  menuBarCommand(command: MenuBarCommand): void;
  /** From the menu bar's panel: how tall its content is, so the window fits it (up to 70% of the screen). */
  menuBarResize(height: number): void;
  /** In the menu bar's panel: it was shown again (the icon was clicked), so it puts focus back on its first row. */
  onMenuBarShown(listener: () => void): () => void;
  /** Whether this window is the quick start panel (`?quickstart=1`). Read once when the page loads. */
  readonly quickStart: boolean;
  /** From the quick start panel: close it (Esc, after a start, or after opening a session). */
  quickStartClose(): void;
  /**
   * From the quick start panel: the pointer is over the window's see-through part (`true`), so clicks go to the app
   * under it; or back over the panel or one of its menus (`false`).
   */
  quickStartPassClicks(pass: boolean): void;
  /**
   * From the quick start panel: its field is mounted and can take the focus. A press that made the panel waits for this
   * before it shows the window.
   */
  quickStartReady(): void;
  /**
   * In the quick start panel: the global shortcut showed it. `keepDraft` is true only when a screenshot hid it a moment
   * ago; otherwise it starts empty.
   */
  onQuickStartShown(listener: (keepDraft: boolean) => void): () => void;
  /** In the quick start panel: a key the app menu would have taken (⌘W, ⌘M…), handed to the panel. */
  onQuickStartKey(listener: (key: QuickStartKey) => void): () => void;
  /**
   * From the quick start panel: hides it, opens the system's area picker (Snipping Tool on Windows, a screenshot tool on Linux) and shows the panel
   * again with its draft. The picture is also put on the clipboard.
   */
  quickStartScreenshot(): Promise<QuickStartScreenshot>;
  /**
   * From a message box: hides Seshboard (macOS) or this window, opens the system's area picker and brings this window
   * back. The picture is also put on the clipboard.
   */
  takeScreenshot(): Promise<QuickStartScreenshot>;
  /**
   * From the quick start panel: the folder Finder showed when the shortcut was pressed with Finder in front (macOS), or
   * null (another app was in front, or Finder refused). Read at the press; this waits for that answer.
   */
  quickStartFinderFolder?(): Promise<string | null>;
  /** From the quick start panel: an action on its first screen was used (its id), so it moves up next time. */
  quickStartActionUsed(id: string): void;
  /** From the quick start panel: each action's frecency score (how often and how recently it was used), by id. */
  quickStartActionScores(): Promise<Record<string, number>>;
  /** Opens System Settings › Privacy & Security › Screen Recording (macOS). */
  openScreenRecordingSettings(): void;
  /** How quick start's global shortcut stands (Settings › General says when another app has it). */
  quickStartStatus(): Promise<QuickStartStatus>;
  /** Fires in every window when the global shortcut is registered again (changed in Settings, or at launch). */
  onQuickStartStatus(listener: (status: QuickStartStatus) => void): () => void;
  /** Shows a session where it is: its pop-out when it has one, otherwise the main window (both brought to the front). */
  showSession(sessionId: string): void;
  /** From a pop-out: brings the main window to the front and presses these keys there. */
  forwardKeys(keys: ForwardedKeys): void;
  /** A browser page opened a window or a download was refused (the browser on), a session's page sent a quote or an element, or the mouse's back or forward button found no page to go to. */
  onWebPreviewEvent(listener: (event: WebPreviewEvent) => void): () => void;
  /**
   * A page of a session's tab (`contentsId`), not the Browser view's: its right-click menu then offers Quote in message
   * and Add element to message.
   */
  markSessionPage(contentsId: number): void;
  /** A browser page (`contentsId`) went over its panel, or out of sight: main refuses full screen to one out of sight. */
  setPageOnScreen(contentsId: number, onScreen: boolean): void;
  /**
   * Pick an element on a session's page: the page outlines what is under the pointer until a click picks it (resolves
   * with it) or Escape, a navigation or `cancelPick` ends it (null).
   */
  pickElement(contentsId: number): Promise<PickedElement | null>;
  /** Ends the pick on that page, if one is running. */
  cancelPick(contentsId: number): void;
  /**
   * A page's back and forward list, as Chromium keeps it: every entry (oldest first) and the one showing. Null for a
   * page that isn't one of this window's. For the menus on Back and Forward.
   */
  pageNavigation(contentsId: number): Promise<PageNavigation | null>;
  /** The browser tools: main asks for (and, to open, makes) the page a session's tools work on. */
  onBrowserAgentTarget(listener: (request: BrowserAgentTargetRequest) => Promise<BrowserAgentTarget>): () => void;
  /**
   * The browser's address bar has focus (or lost it): main then hands ⌘W (Ctrl+W) to the window as keys, for Close tab,
   * instead of closing the window.
   */
  setAddressFocus(focused: boolean): void;
  /**
   * Clears what the browser's pages keep (the browser on): a site's cookies and storage for `origin`, which signs you
   * out of it, or with null everything (cookies, storage, cache, sign-ins). In `partition`, a browser profile's (the
   * Default one's when left out). Resolves once it is done.
   */
  clearBrowsingData(origin: string | null, partition?: string): Promise<void>;
  /**
   * The browser's address of a file on this computer (`seshboard-file:`, docs/browser.md, Files in the browser), for the
   * address bar and a file link's Open in default browser, or why it can't open: no such file, the browser off.
   */
  browserFilePage(path: string): Promise<{ url: string } | { error: string }>;
  /** Opens a page or picture on this computer in the system's browser (a file link's Open in default browser). False when it may not. */
  openFileInSystemBrowser(path: string): Promise<boolean>;
  /** Shows a file a browser page downloaded this run in Finder (only those, never any other path). */
  showDownload(path: string): void;
  /**
   * Reset or Delete of a browser profile (docs/browser.md, Browser profiles): clears what main keeps for its partition
   * (`WEB_PREVIEW_PARTITION` for the Default one), the parts ticked, and what it kept of
   * pages on their way to another window. History is the engine's (`browser.profiles.reset`).
   */
  resetBrowserPartition(partition: string, parts: { cookies: boolean; siteData: boolean; cache: boolean }): Promise<void>;
  /**
   * A browser page's keys go to the window: the window's document took the focus from the page (`contentsId`, a key it
   * handed over opened the palette or a dialog), but Chromium leaves the keyboard with the page. Main sends what is
   * typed there to the window until the page has the focus again (null).
   */
  keysToWindow(contentsId: number | null): void;
  /** In the main window: keys a pop-out handed over. */
  onKeysForwarded(listener: (keys: ForwardedKeys) => void): () => void;
  /** An app shortcut typed in a web preview's page in this window (`<webview>`, whose keys the window never sees). */
  onWebPreviewKeys(listener: (keys: WebPreviewKeys) => void): () => void;
  /** From a pop-out: brings the main window to the front and shows this view there (Settings, Usage, a project, New session). */
  showInMain(request: MainWindowRequest): void;
  /** Shows a companion's chat with a session's thread open, in whichever window has the chat, which comes to the front. */
  openThread(request: ThreadRequest): void;
  /** In the window that has the chat: open that thread. */
  onThreadOpened(listener: (request: ThreadRequest) => void): () => void;
  /** In the main window: a view a pop-out asked it to show. */
  onMainRequest(listener: (request: MainWindowRequest) => void): () => void;
  /** Sends unsent messages that changed here to the other windows. */
  relayDrafts(change: DraftsChange): void;
  /** Unsent messages that changed in another window. */
  onDraftsRelayed(listener: (change: DraftsChange) => void): () => void;
  /** From a pop-out: asks the main window to relay all its unsent messages, images included (those are never saved). */
  requestDrafts(): void;
  /** In the main window: a pop-out asked for every unsent message. */
  onDraftsRequested(listener: () => void): () => void;
}

/**
 * Whether Seshboard opens at login. The system holds it (System Settings › General › Login Items, or Startup apps
 * on Windows), not the preferences, so a change made there shows here. `needs-approval`: macOS added it but waits for
 * you to allow it there. `unavailable`: a development build, which would add Electron itself, or Linux.
 */
export type OpenAtLogin = "on" | "off" | "needs-approval" | "unavailable";

/**
 * The `seshboard`, `sesh` and `switchboard` shell commands (`seshboard .` opens New session in that folder). A name
 * another program already has a file for is left alone and listed in `taken`; the status is about the others.
 * `installed`: each is this build's script (on Windows, with its folder on the PATH). `outdated`: some are missing or
 * written by another copy of Seshboard. `taken`: every name belongs to another program. `unavailable`: a development
 * build, whose commands would start Electron.
 */
export interface ShellCommandState {
  status: "installed" | "missing" | "outdated" | "taken" | "unavailable";
  names: string[];
  /** The folder the commands go in. */
  dir: string;
  /** Files of these names that belong to another program, which Seshboard skips. */
  taken: string[];
}

/** How the shell commands stand after a change, and why the change failed (null when it worked or was cancelled). */
/** The browsers the extension's native messaging host is installed for. */
export interface BrowserExtensionHostStatus {
  /** This app installed the host: its files are in the app's data folder. */
  installed: boolean;
  /** The browsers found here, and whether each one starts this app's host. */
  browsers: Array<{ id: string; name: string; family: "chromium" | "firefox"; found: boolean; registered: boolean }>;
}

export interface BrowserExtensionHostResult {
  status: BrowserExtensionHostStatus;
  error: string | null;
}

export interface ShellCommandResult {
  state: ShellCommandState;
  error: string | null;
}

/** `blocked`: notifications are turned off for Seshboard (or for every app) in the system's settings. `unknown` when it can't be told. */
export type NotificationPermission = "allowed" | "blocked" | "unknown";
