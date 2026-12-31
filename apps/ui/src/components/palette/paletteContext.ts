import type { AttentionMode } from '@seshboard/protocol/client';
import type { PromptScope } from '@seshboard/protocol/client';
import type { ColorScheme, ConversationView, SidebarGroup, SidebarStyle } from '@seshboard/protocol/bridge';
import type { SidebarState } from '../../state/sidebarWidth.ts';
import type { ActionIcon, HostState } from '@seshboard/protocol/client';
import type { TerminalDock } from '../terminal/terminalLayout.ts';
import type { SettingsSection } from '../../state/sessionsStore.ts';
import type { Direction } from '../../state/tiling.ts';
import type { Way } from '../../state/tilingGeometry.ts';

/** Where you are: what the main area shows. */
/** `projects` is the list of projects; `project` one project's page. */
export type PaletteView = 'home' | 'new-session' | 'session' | 'settings' | 'projects' | 'project' | 'usage' | 'upcoming' | 'triggers' | 'activity' | 'browser';

/** The session in the active pane, as far as the palette's commands care. */
export interface PaletteSession {
  id: string;
  title: string;
  /** It has a transcript, so it can be renamed, pinned, archived and deleted. */
  indexed: boolean;
  pinned: boolean;
  /** In the sidebar's Archived group (archived by you, or quiet for a while). */
  archived: boolean;
  cwd: string | null;
  projectRoot: string | null;
  isWorktree: boolean;
  /** Running in this app (its model, effort and mode can change); null otherwise. */
  host: { state: HostState; contextTokens: number | null; supportsEffort: boolean; keepAwake?: boolean; supportsFastMode?: boolean; fastMode?: 'off' | 'on' | 'cooldown'; canBackground?: boolean } | null;
  /** Claude is working or waiting for you here, so it can be stopped. */
  running: boolean;
  /** What it is waiting for. */
  waiting: 'question' | 'permission' | null;
  /** How its catch-up shows: in full (the card or the banner), folded into the strip, or not at all. */
  catchUp: 'full' | 'strip' | null;
  /** Your prompts in it (to fork from or rewind to). */
  prompts: number;
  /** Claude has replied at least once (Copy last reply). */
  hasReply: boolean;
  /** Claude Code failed before it got this many of your messages: Try again sends them. */
  unsent: number;
  /** Its web preview's tab is open (Reload web preview). */
  web: boolean;
}

/** The session's checkout, once read (null outside git, or until it has been read). */
export interface PaletteGit {
  /** Changed files, staged or not. */
  changed: number;
  /** Changed files not staged yet. */
  unstaged: number;
  hasRemote: boolean;
  /** Why a pull request can't be opened now, or null when it can. */
  prBlocked: string | null;
  /** A remote is on GitHub, so gh can open a pull request there. */
  github: boolean;
  /** The repository's page, on GitHub or another host; null when no remote says one. */
  repoUrl: string | null;
  /** The branch's open pull request, from gh. */
  pr: { number: number; url: string } | null;
  /** The branch is behind its upstream and can be pulled now (⌘⇧L). */
  pullable: boolean;
  /** Checks of the open pull request that failed. */
  failingChecks: number;
}

export interface PaletteTerminal {
  /** Whose panel ⌘J works on: the session's id, `APP_TERMINAL` for the window's own outside a session, null in Settings. */
  owner: string | null;
  /** Where a new tab starts: the session's folder, or for the window's terminal the project on screen (null: the home folder). */
  cwd: string | null;
  /** The panel shows. */
  open: boolean;
  maximized: boolean;
  dock: TerminalDock;
  /** The active tab runs a project action: whether it is still running, and whether it can start again from here. */
  action: { running: boolean; restarts: boolean } | null;
}

/** The browser's tab on screen, for the palette's page commands. */
export interface BrowserPageContext {
  /** It shows a page (a new tab has none yet). */
  url: boolean;
  favorite: boolean;
  /** Its page has a bookmark (Bookmark this page says Edit bookmark). Optional for older callers. */
  bookmarked?: boolean;
  pinned: boolean;
  back: boolean;
  forward: boolean;
  loading: boolean;
  /** A session's panel, or the Browser view. */
  owner: 'session' | 'view';
  /** The session's panel takes the whole session area (Full). */
  full: boolean;
  /** The tab is muted. */
  muted: boolean;
}

/** What the palette knows about where you are; every command's `when()` reads it. Built from the stores. */
export interface PaletteContext {
  /**
   * This is a pop-out: the palette of a session in a window of its own. Its context is that session. Commands for what
   * the main window owns (the sidebar, panes, Home) are left out and the ones that start or find another session run there
   * (`popoutCommands.ts`).
   */
  popout: boolean;
  view: PaletteView;
  /** Connected to the engine. */
  connected: boolean;
  session: PaletteSession | null;
  git: PaletteGit | null;
  terminal: PaletteTerminal;
  /** More than one pane open. */
  split: boolean;
  /** How the split holding the active pane lays its panes out: `row` side by side, `column` one above the other; null with one pane. */
  splitDirection: Direction | null;
  /** The directions in which the active pane has a neighbour to go to. */
  paneWays: readonly Way[];
  /** Null while the focus limit is off. */
  focusLimit: number | null;
  /** Settings › Attention: notifications and sounds on or off. */
  notifications: boolean;
  /** Settings › Attention: the mode. */
  attentionMode?: AttentionMode;
  /** Do not disturb: off (null), on until a time, or on until you turn it off. */
  dnd?: 'timed' | 'until-off' | null;
  sounds: boolean;
  /** Settings › General › Enable browser: any web page, tabs and the Browser view. */
  browser?: boolean;
  /** Settings › New sessions › Allow browser previews; on unless it says false. */
  webPreview?: boolean;
  /** The browser's tab on screen (the Browser view's, or the session's open panel); null for none. */
  browserPage?: BrowserPageContext | null;
  /** How many browser tabs this window has (Go to tab…). */
  browserTabs?: number;
  /** A closed browser tab can come back (Reopen closed tab). */
  browserClosed?: boolean;
  /** How many favourites there are (Open favourite…). */
  favorites?: number;
  /** How many bookmarks there are (Open bookmark…). */
  bookmarks?: number;
  /** Settings › Conversation › Catch-up: "Show catch-ups folded"; null while catch-up summaries are off. */
  catchUpFolded: boolean | null;
  /** The queue: how many items, how many are ready, and the first ready one ("Start next in queue"). */
  queue: { count: number; readyCount: number; firstReady: { id: string; prompt: string } | null };
  /** How many scheduled sessions there are (#173). */
  schedules: number;
  /** How many event triggers there are, in every project (#180). */
  triggers: number;
  /** The switches over all triggers and over all schedules: on, or off (for a while or until turned on). */
  triggersOn: boolean;
  schedulesOn: boolean;
  /** How many pipelines there are, built-ins and yours (#179). */
  pipelines: number;
  /** How many of them the open session's project can run; 0 without a session. */
  sessionPipelines: number;
  /**
   * The orchestrator to go to (docs/orchestrator.md): the open session's project's, or the newest one with no session
   * open; null when there is none, or the open session is it.
   */
  orchestratorId: string | null;
  /** Unsent messages (sessions and New session prompts) that count. */
  unsent: number;
  projectCount: number;
  /** Your projects, in your order ("Project: <name>"). */
  projects: Array<{ root: string; name: string }>;
  /** The project a "New session in …" starts in: the page on screen, the open session's, else the sidebar's filter. */
  currentProject: { root: string; name: string } | null;
  /** The open session's project actions. */
  actions: Array<{ id: string; name: string; shortcut: string | null; icon: ActionIcon }>;
  /** The session has a project to keep actions in. */
  canEditActions: boolean;
  colorScheme: ColorScheme;
  /** Minimal (Settings › Appearance) is on. */
  minimalMode: boolean;
  /** Code highlighting (Settings › Appearance) is on. */
  codeHighlighting: boolean;
  /** Every theme, for "Theme: <name>", and the one in use. */
  themes: Array<{ id: string; name: string }>;
  themeId: string;
  sidebarStyle: SidebarStyle;
  /** The sidebar's grouping (its View button): by state or by project. */
  sidebarGroup: SidebarGroup;
  conversationView: ConversationView;
  /** The panel beside the nav rail: open or closed. */
  sidebar: SidebarState;
  /** Back and forward have a place to go (`navHistoryStore`). */
  canGoBack: boolean;
  canGoForward: boolean;
  settingsSection: SettingsSection;
  /** New session is on screen: what its route can do. */
  newSession: { canWorktree: boolean; canSaveDefaults: boolean; canQueue: boolean; queueBlocked: boolean; canCatchUp: boolean; root?: string | null } | null;
  /** The scratch folder quick questions run in; null until the engine has said. */
  questionsDir: string | null;
  /** The saved prompts the message box on screen can use ("Prompt: <name>", Use saved prompt…). */
  prompts: Array<{ id: string; name: string; scope: PromptScope }>;
  /** The message box Add context… adds to (the session's, or New session's), once its folder is known. */
  composer: { key: string; cwd: string } | null;
  /** Review comments on lines in the open session's Changes, not submitted yet. */
  reviewComments: number;
  /** VS Code is installed, so a session can continue in its Claude Code extension. */
  canContinueInVSCode: boolean;
  /** Clone from GitHub is on (Settings › Projects and sessions): "New session from a GitHub repository…". */
  cloneEnabled: boolean;
  /** The previewable file Claude wrote or edited last in the open session (absolute path); null in a remote session or when there is none. */
  lastPreviewableFile: string | null;
  /** Paired computers that are connected: "New session on <name>…" and "Show only <name>". */
  computers: Array<{ id: string; name: string }>;
  /** Companions (#424): "Go to <name>" and "Message <name>". */
  companions: Array<{ id: string; name: string }>;
  /** How many messages of the companion's chat on screen have something for you (Next thread with something new). */
  companionNews: number;
  /** The session on screen is on another computer, which gives its files: they can be browsed from here. */
  filesThere: boolean;
  /** Device sync on this device: `off`, `on`, or null before the engine has said (Sync now; Set up sync… while off). */
  sync: 'off' | 'on' | null;
}
