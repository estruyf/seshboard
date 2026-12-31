import { fileManagerName } from '../../lib/platform.ts';
import type { AttentionMode } from '@seshboard/protocol/client';
import {
  Activity,
  AppWindow,
  Archive,
  ArrowDown,
  ArrowDownCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  Bell,
  BellOff,
  BellRing,
  BellDot,
  Blocks,
  Bot,
  Bookmark,
  BookmarkPlus,
  LayoutDashboard,
  Brain,
  CircleDot,
  CircleHelp,
  CloudDownload,
  Coffee,
  Code,
  ChevronsDown,
  ChevronsUp,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Copy,
  Cpu,
  Download,
  Eye,
  FileDiff,
  FileSearch,
  FileText,
  FoldVertical,
  Folder,
  FolderCog,
  FolderDown,
  FolderGit2,
  FolderPlus,
  FolderTree,
  Gauge,
  GitBranch,
  GitBranchPlus,
  GitCommitHorizontal,
  GitFork,
  Link2,
  GitMerge,
  GitPullRequest,
  Hash,
  LayoutList,
  ListFilter,
  Rows3,
  Keyboard,
  KeyRound,
  Layers,
  ListChecks,
  ListEnd,
  ListPlus,
  NotebookText,
  PencilLine,
  Waypoints,
  Maximize2,
  MessageCircleQuestion,
  MessageSquareText,
  MessagesSquare,
  Monitor,
  Moon,
  Palette,
  Paperclip,
  PanelBottom,
  PanelLeft,
  PanelLeftClose,
  PanelLeftDashed,
  PanelLeftOpen,
  PanelRight,
  PanelsTopLeft,
  Pencil,
  NotebookPen,
  PictureInPicture2,
  Pin,
  PinOff,
  Play,
  Repeat,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows2,
  Save,
  ScrollText,
  Globe,
  RotateCw,
  Settings,
  Settings2,
  Share2,
  ShieldCheck,
  Shrink,
  SquareDashedMousePointer,
  Square,
  SquareCode,
  SquarePen,
  SquareTerminal,
  Stethoscope,
  StopCircle,
  Sun,
  Target,
  TextQuote,
  TextSearch,
  Trash2,
  Undo2,
  UnfoldVertical,
  Upload,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap,
  ZapOff,
  Power,
  ListTree,
  type LucideIcon,
  CalendarClock,
  Clock,
  BookOpen,
  Star,
  StarOff,
  ExternalLink,
  LogOut,
  ZoomIn,
  ZoomOut,
  Search,
  Leaf,
  Code2, Sparkles, History, Smartphone } from 'lucide-react';
import type { BrowserAction } from '../../state/browserActions.ts';
import type { ColorScheme, ConversationView, PreferencesPatch, SidebarStyle } from '@seshboard/protocol/bridge';
import type { NotificationPause, PromptScope } from '@seshboard/protocol/client';
import { fuzzyMatch } from '../../lib/fuzzy.ts';
import { keysFor, keysIfAny } from '../../lib/shortcuts.ts';
import type { SettingsSection } from '../../state/sessionsStore.ts';
import { SETTINGS_SECTIONS, settingsPageShown } from '../settingsSections.ts';
import type { Way } from '../../state/tilingGeometry.ts';
import type { SidebarState } from '../../state/sidebarWidth.ts';
import { ACTION_ICON } from '../actions/actionIcon.ts';
import type { TerminalDock } from '../terminal/terminalLayout.ts';
import { popoutClass } from './popoutCommands.ts';
import { APP_TERMINAL } from '../terminal/appTerminal.ts';
import type { PaletteContext } from './paletteContext.ts';
import { NEW_SESSION_STEP, type PaletteMode, type PaletteStep } from './paletteState.ts';

/** Requests the session view answers, because the dialog or menu they open lives there. */
export type SessionRequest = 'commit' | 'create-pr' | 'fix-checks' | 'branch-menu' | 'edit-actions' | 'new-action' | 'ask' | 'prompt-previous' | 'prompt-next' | 'retry' | 'companion-news';
/** Requests the New session view answers: they change its own choices. */
export type NewSessionRequest = 'toggle-worktree' | 'save-defaults' | 'add-to-queue' | 'schedule' | 'catch-up' | 'add-project';

/** What commands do, implemented against the stores in `paletteApi.ts` (and faked in tests). */
export interface PaletteApi {
  goHome(): void;
  /** Upcoming, on a filter (Queue…, Schedules…). */
  openUpcoming(kind?: 'all' | 'queue' | 'schedules'): void;
  /** Activity, on today. */
  openActivity(): void;
  /** The Triggers view. */
  openTriggers(): void;
  /** Turns all triggers on, or off (an hour, or until you turn them on). */
  setTriggersSwitch(on: boolean, off?: 'hour' | 'manual'): void;
  /** Turns all schedules on or off (until you turn them on). */
  setSchedulesSwitch(on: boolean): void;
  /** Turns all triggers and all schedules off, until you turn them on. */
  turnAutomationOff(): void;
  /** The Usage view, for the default profile. */
  openUsage(): void;
  showSearch(): void;
  /** Search, on memory only. */
  showMemorySearch(): void;
  /** The keyboard shortcuts sheet (⌘/). */
  showShortcuts(): void;
  /** What's new: the newest release's highlights, or the welcome tour. */
  showWhatsNew(): void;
  /** The Unsent messages list. */
  showUnsent(): void;
  openSettings(section?: SettingsSection): void;
  /** Settings › Projects and sessions: every session, or with the delete switch focused. */
  manageSessions(options?: { focus?: 'archive' | 'delete' }): void;
  setPreferences(patch: PreferencesPatch): void;
  setSidebar(state: SidebarState): void;
  /** ⌘B: open closes the panel, closed opens it. */
  toggleSidebar(): void;
  /** Back (-1) or forward (1) through the places shown, as the title bar's buttons do. */
  goInHistory(direction: 1 | -1): void;
  /** The nav rail's menu: which items show, and Reset. */
  customizeNavRail(): void;
  /** The next (1) or previous (-1) session in the sidebar's order. */
  goToSession(direction: 1 | -1): void;
  goToNextNeedsYou(): void;
  /** The waiting session that waited longest, other than this one (Settings › Attention). */
  goToNextWaiting(): void;
  /** Settings › Attention's mode, with its table. */
  setAttentionMode(mode: Exclude<AttentionMode, 'custom'>): void;
  /** Ticks or clears the whole Sound column in Settings › Attention. */
  setSounds(on: boolean): void;
  /** Opens a session by its id (Go to orchestrator). */
  openSession(sessionId: string): void;
  manageProjects(): void;
  /** A project's page, on a tab or the one it was last left on. */
  openProject(root: string, tab?: 'triggers' | 'worktrees' | 'branches' | 'memory'): void;
  /** A project's Worktrees tab with the clean-up confirmation for what it suggests. */
  cleanUpWorktrees(root: string): void;
  /** Runs the scheduled clean-up now, in every project, after asking. */
  cleanUpAllWorktrees(): void;
  /** Settings › Projects and sessions, on Clean up worktrees. */
  openWorktreeCleanup(): void;
  /** Memory in and out of the Claude app: Import from Claude export…, Paste from Claude app…, Copy for Claude app…. */
  memoryTransfer(kind: 'import-export' | 'paste' | 'copy'): void;
  addProject(): void;
  checkClaudeUpdate(): void;
  /** Installs the `seshboard`, `sesh` and `switchboard` shell commands, and says how that went. */
  installShellCommand(): void;
  reloadSkills(): void;
  /** Running sessions read their plugins and MCP servers again. */
  reloadMcp(): void;
  backup(kind: 'export' | 'import'): void;
  /** Device sync: sync now, and say when it is done or failed. */
  syncNow(): void;
  /** Settings › Sync and backup with its setup open. */
  setUpSync(): void;
  /** The first launch setup again, on step 1 with what is set now. */
  runSetup(): void;
  selectTheme(id: string): void;
  importTheme(): void;
  exportTheme(): void;
  setFocusLimit(on: boolean): void;
  /** Do not disturb: on with one of its choices, or off with null. */
  setDoNotDisturb(choice: NotificationPause | null): void;
  /** Do not disturb: more time, from its end. */
  addDoNotDisturb(minutes: number): void;
  renameSession(): void;
  /** New session on this session's project, linked to it (session linking). */
  newLinkedSession(): void;
  /** New session on this session's project, queued to start by itself once it finishes. */
  startAfterSession(): void;
  /** New session from an issue or pull request of the project: the # list on its own, then New session filled in. */
  githubStart(type: 'issue' | 'pr', root: string): void;
  /** Opens the session's catch-up from its strip (or for a read session). */
  showCatchUp(): void;
  /** Makes the catch-up for the session's last finished turn now, and shows it. */
  buildCatchUp(): void;
  /** Opens "Why Claude asks" beside the session for its oldest open permission or question. */
  showWhy(): void;
  setFlags(change: { pinned?: boolean; archived?: boolean }): void;
  /** Opens the note of the session on screen: what's left in it, one line under its title. */
  editNote(): void;
  /** Remind me later about the session on screen. */
  remind(): void;
  compact(): void;
  /** Keep awake until done, on or off, for the session on screen. */
  setKeepAwake(on: boolean): void;
  /** Fast mode, on or off, for the session on screen. */
  setFastMode(on: boolean): void;
  copyLastReply(): void;
  /** Preview last written file: opens the previewable file Claude wrote last in the session. */
  previewLastFile(): void;
  /** Opens reading mode at the session's last reply. */
  readLastReply(): void;
  /** Remember this…: the selected text in the conversation, else Claude's last reply, as a memory. */
  rememberThis(): void;
  /** Quote in reply: the selected text in the conversation, else Claude's last reply, quoted in the message box. */
  quoteInReply(): void;
  copySessionId(): void;
  checkTranscript(): void;
  /** Link with a session…: this session and another of the project may message each other (#419). */
  linkSession(): void;
  toggleTerminal(): void;
  newTerminalTab(): void;
  toggleChanges(): void;
  /** Files on the rail: to the front, or closed when it is in front. */
  toggleFiles(): void;
  /** Quick open: a file of the session's folder (or the selected project) by name. */
  quickOpen(): void;
  /** Files in its Search mode, with the field focused. */
  searchInFiles(): void;
  toggleAgents(): void;
  toggleCommands(): void;
  toggleAccess(): void;
  /** Opens the session's side panel with nothing in it, listing the tools to open there; with a tool there already, nothing changes. */
  showSidePanel(): void;
  /** Opens the session's web preview in front, on the newest server running in it when none is open yet. */
  openWeb(): void;
  reloadWeb(): void;
  /** The browser: the Browser view, with its tabs in the sidebar. */
  openBrowserView(): void;
  /** The browser: a new tab, the session's or the Browser view's. */
  newBrowserTab(): void;
  /** The browser: adds the page on screen to the favourites, or removes it. */
  toggleFavorite(): void;
  /** The browser: bookmarks the page on screen, or shows its bookmark (`bookmarkPage`). */
  bookmarkPage(): void;
  /** The browser: something done to the tab on screen (`currentPageTab`), or Reopen closed tab, Clear all browsing data. */
  browserAction(action: BrowserAction): void;
  showTools(): void;
  openInEditor(): void;
  revealInFinder(): void;
  /** The Add context picker, for the message box on screen. */
  addContext(): void;
  /** Stops the session here and continues it in VS Code's Claude Code extension. */
  continueInVSCode(): void;
  closeSession(): void;
  deleteSession(): void;
  background(): void;
  stop(): void;
  goToWaiting(): void;
  sessionRequest(kind: SessionRequest): void;
  /** A web page, in the browser (a pull request). */
  openUrl(url: string): void;
  syncWithRemote(): void;
  stageAll(): void;
  revertAll(): void;
  /** The review comments on lines in Changes, into the message box. */
  submitReview(): void;
  runAction(id: string): void;
  /** Puts a saved prompt in the message box on screen, to fill in. */
  usePrompt(scope: PromptScope, id: string): void;
  /** Fills the message box on screen with /create-canvas, to say what the canvas does. */
  createCanvas(): void;
  /** The saved prompt editor, for a new one. */
  newPrompt(): void;
  hideTerminal(): void;
  toggleMaximizeTerminal(): void;
  dockTerminal(dock: TerminalDock): void;
  stopAction(): void;
  restartAction(): void;
  focusNextPane(): void;
  /** Goes to the pane next door in a direction. */
  focusPane(way: Way): void;
  swapPanes(): void;
  /** Turns the split holding the active pane the other way. */
  flipSplit(): void;
  closePane(): void;
  closeOtherPanes(): void;
  /** Shows the session on screen in a window of its own. */
  openInNewWindow(): void;
  /** Moves the session's browser, with its tabs, to a window of its own (or brings that window to the front). */
  openBrowserInNewWindow(): void;
  newSessionRequest(kind: NewSessionRequest): void;
  /** Opens the New session view (Add to queue… outside it). */
  openNewSession(): void;
  /** New session with Start ▾ on Schedule…, to write the prompt a schedule runs. */
  openToSchedule(): void;
  /** Opens New session with another computer picked in Run on. */
  newSessionOn(computerId: string): void;
  /** The sidebar shows only that computer's sessions (the Computers filter). */
  showOnlyComputer(computerId: string): void;
  /** Opens a companion's session (`focus`: in its message box), starting it again when it has none. */
  openCompanion(id: string, focus: boolean): void;
  /** Use as an app on your phone, for a companion. */
  companionPhoneApp(id: string): void;
  /** New companion's dialog. */
  newCompanion(): void;
  /** A paired computer's page: its state, what each side lets agents do, linked and recent sessions. */
  openComputer(computerId: string): void;
  /** Starts a queued item (through the focus limit's gate). */
  startQueued(id: string): void;
}

/**
 * Where a command belongs. With nothing typed, the groups for where you are come first (This session,
 * Git, …), then recently used commands, then the rest (`general`).
 */
export type CommandGroup = 'session' | 'git' | 'actions' | 'terminal' | 'panes' | 'new-session' | 'settings' | 'general';

export const GROUP_LABEL: Record<CommandGroup, string> = {
  session: 'This session',
  git: 'Git',
  actions: 'Project actions',
  terminal: 'Terminal',
  panes: 'Split view',
  'new-session': 'New session',
  settings: 'Settings',
  general: 'Commands',
};

/** The context groups, in the order they show. */
const CONTEXT_GROUPS: CommandGroup[] = ['session', 'git', 'actions', 'terminal', 'panes', 'new-session', 'settings'];

/**
 * One command. It shows only while `when(ctx)` holds (never disabled), and picking it does one of
 * three things: `run`, show the step `next` returns (its title ends in "…" and the row has a chevron),
 * or switch the palette to `mode`.
 */
export interface PaletteCommand {
  id: string;
  title: string | ((ctx: PaletteContext) => string);
  group: CommandGroup;
  /** Other words it answers to. */
  keywords?: string;
  /** Stored (`cmd+shift+p`): `keysFor(id)` from the registry for Seshboard's own, an action's own shortcut for actions. */
  shortcut?: string;
  /** A quiet note on the right when there is no shortcut ("current project"), or one made from where you are. */
  hint?: string | ((ctx: PaletteContext) => string);
  /** The note in a status colour: `ok` for a ready queue item. */
  hintTone?: 'ok';
  icon: LucideIcon;
  when(ctx: PaletteContext): boolean;
  run?(api: PaletteApi, ctx: PaletteContext): void;
  next?(ctx: PaletteContext): PaletteStep;
  mode?: PaletteMode;
}


/** The browser's tab on screen, with the browser on. */
const onPage = (ctx: PaletteContext) => !!ctx.browser && !!ctx.browserPage;
/** That tab shows a page (not a new, empty tab). */
const onLoadedPage = (ctx: PaletteContext) => onPage(ctx) && ctx.browserPage!.url;
/** That tab is in a session's panel. */
const inSessionPanel = (ctx: PaletteContext) => onPage(ctx) && ctx.browserPage!.owner === 'session';

export const titleOf = (command: PaletteCommand, ctx: PaletteContext) => (typeof command.title === 'string' ? command.title : command.title(ctx));
export const hintOf = (command: PaletteCommand, ctx: PaletteContext) => (typeof command.hint === 'function' ? command.hint(ctx) : command.hint);

const always = () => true;
const hasSession = (ctx: PaletteContext) => ctx.view === 'session' && ctx.session !== null;
/** The session view is on screen with a session: the precondition of everything in "This session". */
const session = (ctx: PaletteContext) => (hasSession(ctx) ? ctx.session! : null);
const indexed = (ctx: PaletteContext) => session(ctx)?.indexed === true;
const withCwd = (ctx: PaletteContext) => !!session(ctx)?.cwd;
const hosted = (ctx: PaletteContext) => !!session(ctx)?.host && ctx.connected;
const inGit = (ctx: PaletteContext) => withCwd(ctx) && ctx.git !== null && ctx.connected;
/** The panel ⌘J works on is open: the session's, or outside a session the window's own. */
const terminalOpen = (ctx: PaletteContext) => ctx.terminal.owner !== null && ctx.terminal.open;
/** More than one pane is open, in the session view: the commands that arrange them. */
const panes = (ctx: PaletteContext) => ctx.split && ctx.view === 'session';
/** A session on another computer whose terminals can be used from here. With its files (`filesThere`), all of a session's it has in the palette. */
const terminalThere = (ctx: PaletteContext) => ctx.view === 'session' && ctx.session === null && ctx.terminal.owner !== null;
/** Outside a session, where the window's own terminal is. */
const appTerminal = (ctx: PaletteContext) => ctx.terminal.owner === APP_TERMINAL;

const THEMES: Array<{ value: ColorScheme; label: string; icon: LucideIcon }> = [
  { value: 'system', label: 'Match System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];
const CONVERSATION_VIEWS: Array<{ value: ConversationView; label: string }> = [
  { value: 'skim', label: 'Skim' },
  { value: 'full', label: 'Full' },
];

const SIDEBAR_STYLES: Array<{ value: SidebarStyle; label: string }> = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'large', label: 'Large icons' },
];
/** The project New session from an issue or pull request works on: New session's folder there, else the one on screen. */
const githubProject = (ctx: PaletteContext): string | null => (ctx.connected ? (ctx.newSession?.root ?? ctx.currentProject?.root ?? null) : null);

/** Every command that doesn't depend on the project's actions. */
export const COMMANDS: PaletteCommand[] = [
  // Always
  { id: 'new-session', title: 'New session…', group: 'general', shortcut: keysFor('session.new'), icon: SquarePen, keywords: 'start create prompt', when: always, next: () => NEW_SESSION_STEP },
  {
    id: 'new-session-here',
    title: (ctx) => `New session in ${ctx.currentProject?.name ?? 'this project'}`,
    group: 'general',
    hint: 'current project',
    icon: SquarePen,
    keywords: 'start create prompt',
    when: (ctx) => ctx.currentProject !== null,
    next: (ctx) => ({ kind: 'prompt', root: ctx.currentProject!.root, worktree: false, chip: 'New session' }),
  },
  {
    id: 'quick-question',
    title: 'Quick question…',
    group: 'general',
    shortcut: keysFor('session.question'),
    icon: MessageCircleQuestion,
    keywords: 'ask chat no project scratch',
    // The prompt step, in the scratch folder the engine keeps: no project to pick.
    when: (ctx) => ctx.connected && ctx.questionsDir !== null,
    next: (ctx) => ({ kind: 'prompt', root: ctx.questionsDir!, worktree: false, chip: 'Quick question' }),
  },
  {
    id: 'new-session-clone',
    title: 'New session from a GitHub repository…',
    group: 'general',
    icon: FolderDown,
    keywords: 'clone git github url repository repo download start',
    when: (ctx) => ctx.cloneEnabled,
    next: () => ({ kind: 'clone', chip: 'Clone from GitHub' }),
  },
  {
    id: 'new-session-from-issue',
    title: 'New session from issue…',
    group: 'general',
    icon: CircleDot,
    keywords: 'github issue # fix start worktree bug',
    when: (ctx) => githubProject(ctx) !== null,
    run: (api, ctx) => api.githubStart('issue', githubProject(ctx)!),
  },
  {
    id: 'new-session-from-pr',
    title: 'New session from pull request…',
    group: 'general',
    icon: GitPullRequest,
    keywords: 'github pull request pr # review checkout worktree',
    when: (ctx) => githubProject(ctx) !== null,
    run: (api, ctx) => api.githubStart('pr', githubProject(ctx)!),
  },
  {
    id: 'new-session-worktree',
    title: 'New session in a worktree…',
    group: 'general',
    icon: GitBranchPlus,
    keywords: 'start create isolated branch',
    when: always,
    next: () => ({ kind: 'projects', purpose: 'new-session', worktree: true, chip: 'New session in a worktree' }),
  },
  // The window's own terminal, outside a session (a session's are under This session).
  { id: 'toggle-app-terminal', title: 'Toggle terminal', group: 'general', shortcut: keysFor('terminal.toggle'), icon: SquareTerminal, keywords: 'shell panel', when: appTerminal, run: (api) => api.toggleTerminal() },
  { id: 'new-app-terminal-tab', title: 'New terminal tab', group: 'general', icon: Plus, keywords: 'shell', when: (ctx) => appTerminal(ctx) && ctx.connected, run: (api) => api.newTerminalTab() },
  { id: 'go-to-session', title: 'Go to session…', group: 'general', shortcut: keysFor('palette.goto'), icon: MessagesSquare, keywords: 'open switch find project quick', when: always, mode: 'goto' },
  { id: 'next-session', title: 'Next session', group: 'general', shortcut: keysFor('session.next'), icon: ChevronsDown, keywords: 'switch cycle down sidebar order', when: always, run: (api) => api.goToSession(1) },
  { id: 'previous-session', title: 'Previous session', group: 'general', shortcut: keysFor('session.previous'), icon: ChevronsUp, keywords: 'switch cycle up sidebar order back', when: always, run: (api) => api.goToSession(-1) },
  { id: 'next-waiting', title: 'Go to the next waiting session', group: 'general', shortcut: keysIfAny('session.next-waiting'), icon: BellRing, keywords: 'waiting longest wait attention question needs ok review error next', when: always, run: (api) => api.goToNextWaiting() },
  { id: 'next-needs-you', title: 'Go to next session that needs you', group: 'general', shortcut: keysFor('session.next-needs-you'), icon: BellRing, keywords: 'waiting permission question attention', when: always, run: (api) => api.goToNextNeedsYou() },
  { id: 'toggle-sidebar', title: 'Open or close the panel', group: 'general', shortcut: keysFor('sidebar.toggle'), icon: PanelLeft, keywords: 'sidebar toggle hide show collapse list', when: always, run: (api) => api.toggleSidebar() },
  { id: 'sidebar-open', title: 'Open the panel', group: 'general', icon: PanelLeftOpen, keywords: 'sidebar show expand list', when: (ctx) => ctx.sidebar !== 'open', run: (api) => api.setSidebar('open') },
  { id: 'sidebar-close', title: 'Close the panel', group: 'general', icon: PanelLeftClose, keywords: 'sidebar hide collapse full width', when: (ctx) => ctx.sidebar !== 'closed', run: (api) => api.setSidebar('closed') },
  { id: 'nav-back', title: 'Go back', group: 'general', icon: ArrowLeft, keywords: 'history previous place return', when: (ctx) => ctx.canGoBack, run: (api) => api.goInHistory(-1) },
  { id: 'nav-forward', title: 'Go forward', group: 'general', icon: ArrowRight, keywords: 'history next place', when: (ctx) => ctx.canGoForward, run: (api) => api.goInHistory(1) },
  { id: 'customize-nav-rail', title: 'Customize the rail…', group: 'general', icon: PanelLeftDashed, keywords: 'nav rail left views hide show order reorder icons', when: always, run: (api) => api.customizeNavRail() },
  { id: 'home', title: 'Home', group: 'general', shortcut: keysFor('home'), icon: LayoutList, keywords: 'start overview dashboard', when: (ctx) => ctx.view !== 'home', run: (api) => api.goHome() },
  { id: 'upcoming', title: 'Go to Upcoming', group: 'general', shortcut: keysFor('upcoming'), icon: CalendarClock, keywords: 'queue queued schedules scheduled runs planned later timeline week', when: (ctx) => ctx.view !== 'upcoming', run: (api) => api.openUpcoming('all') },
  { id: 'triggers-view', title: 'Open Triggers', group: 'general', shortcut: keysFor('triggers'), icon: Zap, keywords: 'triggers view overview all switch pause automation events ci issues reviews', when: (ctx) => ctx.view !== 'triggers', run: (api) => api.openTriggers() },
  { id: 'activity', title: 'Go to Activity', group: 'general', shortcut: keysFor('activity'), icon: Clock, keywords: 'what did i do today yesterday week history standup timesheet export summary day', when: (ctx) => ctx.view !== 'activity', run: (api) => api.openActivity() },
  { id: 'open-usage', title: 'Open usage', group: 'general', icon: Gauge, keywords: 'plan limits tokens usage insights session weekly cache', when: (ctx) => ctx.view !== 'usage', run: (api) => api.openUsage() },
  { id: 'search-memory', title: 'Search memory…', group: 'general', icon: Brain, keywords: 'find memories knowledge notes', when: (ctx) => ctx.connected, run: (api) => api.showMemorySearch() },
  { id: 'search', title: 'Search conversations', group: 'general', shortcut: keysFor('search'), icon: TextSearch, keywords: 'find text', when: always, run: (api) => api.showSearch() },
  { id: 'settings', title: 'Settings', group: 'general', shortcut: keysFor('settings'), icon: Settings, keywords: 'preferences', when: (ctx) => ctx.view !== 'settings', run: (api) => api.openSettings() },
  ...SIDEBAR_STYLES.map(
    ({ value, label }): PaletteCommand => ({
      id: `sidebar-${value}`,
      title: `Sidebar: ${label}`,
      group: 'general',
      icon: PanelLeft,
      keywords: 'rows density',
      when: (ctx) => ctx.sidebarStyle !== value,
      run: (api) => api.setPreferences({ sidebarStyle: value }),
    }),
  ),
  // The sidebar's View button: grouping, and one line per row (the Compact sidebar style).
  { id: 'sidebar-group-project', title: 'Group sessions by project', group: 'general', icon: FolderTree, keywords: 'sidebar view folders projects', when: (ctx) => ctx.sidebarGroup !== 'project', run: (api) => api.setPreferences({ sidebarGroup: 'project' }) },
  { id: 'sidebar-group-computer', title: 'Group sessions by computer', group: 'general', icon: Monitor, keywords: 'sidebar view computers machines devices remote paired', when: (ctx) => ctx.sidebarGroup !== 'computer', run: (api) => api.setPreferences({ sidebarGroup: 'computer' }) },
  { id: 'sidebar-group-state', title: 'Group sessions by state', group: 'general', icon: ListFilter, keywords: 'sidebar view needs you working review open', when: (ctx) => ctx.sidebarGroup !== 'state', run: (api) => api.setPreferences({ sidebarGroup: 'state' }) },
  {
    id: 'sidebar-compact-rows',
    title: (ctx) => (ctx.sidebarStyle === 'compact' ? 'Turn off compact rows' : 'Compact rows'),
    group: 'general',
    icon: Rows3,
    keywords: 'sidebar view one line dense',
    when: always,
    run: (api, ctx) => api.setPreferences({ sidebarStyle: ctx.sidebarStyle === 'compact' ? 'standard' : 'compact' }),
  },
  {
    id: 'minimal-mode',
    title: (ctx) => (ctx.minimalMode ? 'Turn Minimal mode off' : 'Turn Minimal mode on'),
    group: 'general',
    icon: Leaf,
    keywords: 'quiet calm minimalist less clutter one line chips badges counts borders',
    shortcut: keysFor('view.minimal'),
    when: always,
    run: (api, ctx) => api.setPreferences({ minimalMode: !ctx.minimalMode }),
  },
  {
    id: 'code-highlighting',
    title: (ctx) => (ctx.codeHighlighting ? 'Turn code highlighting off' : 'Turn code highlighting on'),
    group: 'general',
    icon: Code2,
    keywords: 'syntax colours colors code blocks diffs one colour monochrome',
    when: always,
    run: (api, ctx) => api.setPreferences({ codeHighlighting: !ctx.codeHighlighting }),
  },
  ...CONVERSATION_VIEWS.map(
    ({ value, label }): PaletteCommand => ({
      id: `conversation-${value}`,
      title: `Conversation: ${label}`,
      group: 'general',
      icon: value === 'skim' ? FoldVertical : UnfoldVertical,
      keywords: 'skim full fold less reading view messages',
      when: (ctx) => ctx.conversationView !== value,
      run: (api) => api.setPreferences({ conversationView: value }),
    }),
  ),
  ...THEMES.map(
    ({ value, label, icon }): PaletteCommand => ({
      id: `theme-${value}`,
      title: `Appearance: ${label}`,
      group: 'general',
      icon,
      keywords: 'theme colour color dark light mode',
      when: (ctx) => ctx.colorScheme !== value,
      run: (api) => api.setPreferences({ colorScheme: value }),
    }),
  ),
  { id: 'import-theme', title: 'Import theme…', group: 'general', icon: Upload, keywords: 'colours colors json file', when: always, run: (api) => api.importTheme() },
  { id: 'export-theme', title: 'Export current theme…', group: 'general', icon: Download, keywords: 'colours colors json file save', when: always, run: (api) => api.exportTheme() },
  { id: 'manage-projects', title: 'Manage projects', group: 'general', icon: FolderCog, keywords: 'folders defaults', when: (ctx) => ctx.view !== 'projects' && ctx.view !== 'project', run: (api) => api.manageProjects() },
  // In New session the project added is picked there too.
  { id: 'add-project', title: 'Add project…', group: 'general', icon: FolderPlus, keywords: 'folder', when: always, run: (api, ctx) => (ctx.newSession ? api.newSessionRequest('add-project') : api.addProject()) },
  {
    id: 'worktrees-here',
    title: (ctx) => `Worktrees in ${ctx.currentProject?.name ?? 'this project'}`,
    group: 'general',
    hint: 'current project',
    icon: FolderGit2,
    keywords: 'worktree branches clean up remove disk space overview',
    when: (ctx) => ctx.currentProject !== null && ctx.projects.some((p) => p.root === ctx.currentProject!.root),
    run: (api, ctx) => api.openProject(ctx.currentProject!.root, 'worktrees'),
  },
  {
    id: 'worktrees',
    title: 'Worktrees…',
    group: 'general',
    icon: FolderGit2,
    keywords: 'worktree branches clean up remove disk space overview project',
    when: (ctx) => ctx.projects.length > 0 && ctx.connected,
    next: () => ({ kind: 'projects', purpose: 'worktrees', worktree: false, chip: 'Worktrees' }),
  },
  {
    id: 'branches-here',
    title: (ctx) => `Branches in ${ctx.currentProject?.name ?? 'this project'}`,
    group: 'general',
    hint: 'current project',
    icon: GitBranch,
    keywords: 'git branches local remote origin delete prune merged clean up overview',
    when: (ctx) => ctx.currentProject !== null && ctx.projects.some((p) => p.root === ctx.currentProject!.root),
    run: (api, ctx) => api.openProject(ctx.currentProject!.root, 'branches'),
  },
  {
    id: 'branches',
    title: 'Branches…',
    group: 'general',
    icon: GitBranch,
    keywords: 'git branches local remote origin delete prune merged clean up overview project',
    when: (ctx) => ctx.projects.length > 0 && ctx.connected,
    next: () => ({ kind: 'projects', purpose: 'branches', worktree: false, chip: 'Branches' }),
  },
  {
    id: 'memory',
    title: 'Memory…',
    group: 'general',
    hint: (ctx) => (ctx.currentProject && ctx.projects.some((p) => p.root === ctx.currentProject!.root) ? ctx.currentProject.name : 'Settings'),
    icon: Brain,
    keywords: 'claude.md rules instructions knowledge remember memory.md personal',
    when: always,
    // The current project's Memory tab; with no project in view, every project's in Settings.
    run: (api, ctx) => (ctx.currentProject && ctx.projects.some((p) => p.root === ctx.currentProject!.root) ? api.openProject(ctx.currentProject.root, 'memory') : api.openSettings('memory')),
  },
  { id: 'memory-settings', title: 'Memory settings…', group: 'general', icon: Brain, keywords: 'personal memory folder claude.md block sync icloud dropbox', when: always, run: (api) => api.openSettings('memory') },
  {
    id: 'memory-import-export',
    title: 'Import memory from Claude export…',
    group: 'general',
    icon: Download,
    keywords: 'claude app data export zip memories',
    when: (ctx) => ctx.connected,
    run: (api) => api.memoryTransfer('import-export'),
  },
  { id: 'memory-paste', title: 'Paste memory from Claude app…', group: 'general', icon: ClipboardPaste, keywords: 'claude app memory import', when: (ctx) => ctx.connected, run: (api) => api.memoryTransfer('paste') },
  { id: 'memory-copy-app', title: 'Copy memory for Claude app…', group: 'general', icon: ClipboardCopy, keywords: 'claude app memory export', when: (ctx) => ctx.connected, run: (api) => api.memoryTransfer('copy') },
  {
    id: 'share-memory',
    title: 'Share memory with the team…',
    group: 'general',
    icon: Share2,
    keywords: 'memory claude.md rules instructions promote move project knowledge',
    when: (ctx) => ctx.connected && ctx.currentProject !== null && ctx.projects.some((p) => p.root === ctx.currentProject!.root),
    next: () => ({ kind: 'pick', list: 'memory', chip: 'Share memory' }),
  },
  {
    id: 'clean-up-worktrees',
    title: (ctx) => `Clean up worktrees in ${ctx.currentProject?.name ?? 'this project'}…`,
    group: 'general',
    icon: Trash2,
    keywords: 'worktree remove prune merged disk space',
    when: (ctx) => ctx.connected && ctx.currentProject !== null && ctx.projects.some((p) => p.root === ctx.currentProject!.root),
    run: (api, ctx) => api.cleanUpWorktrees(ctx.currentProject!.root),
  },
  {
    id: 'clean-up-worktrees-now',
    title: 'Clean up worktrees now',
    group: 'general',
    icon: Trash2,
    keywords: 'worktree remove merged finished disk space all projects run',
    when: (ctx) => ctx.connected,
    run: (api) => api.cleanUpAllWorktrees(),
  },
  {
    id: 'clean-up-worktrees-settings',
    title: 'Clean up worktrees: settings',
    group: 'general',
    icon: Settings2,
    keywords: 'worktree schedule weekly daily automatic remove merged finished disk space preview history',
    when: (ctx) => ctx.connected,
    run: (api) => api.openWorktreeCleanup(),
  },
  {
    id: 'rename-project',
    title: 'Rename project…',
    group: 'general',
    icon: Pencil,
    keywords: 'name folder',
    when: (ctx) => ctx.projectCount > 0 && ctx.connected,
    next: () => ({ kind: 'projects', purpose: 'rename-project', worktree: false, chip: 'Rename project' }),
  },
  { id: 'install-shell-command', title: 'Install the seshboard command', group: 'general', icon: SquareTerminal, keywords: 'shell terminal cli command line path code . seshboard sesh switchboard open folder', when: always, run: (api) => api.installShellCommand() },
  { id: 'claude-update', title: 'Check for Claude Code updates…', group: 'general', icon: ArrowDownCircle, keywords: 'upgrade version cli', when: always, run: (api) => api.checkClaudeUpdate() },
  { id: 'reload-skills', title: 'Reload skills', group: 'general', icon: RefreshCw, keywords: 'refresh slash commands plugins', when: (ctx) => ctx.connected, run: (api) => api.reloadSkills() },
  { id: 'reload-mcp', title: 'Reload MCP servers', group: 'general', icon: RefreshCw, keywords: 'refresh mcp servers plugins tools connectors', when: (ctx) => ctx.connected, run: (api) => api.reloadMcp() },
  { id: 'export-settings', title: 'Export settings…', group: 'general', icon: Upload, keywords: 'backup save move mac projects actions preferences', when: always, run: (api) => api.backup('export') },
  { id: 'sync-now', title: 'Sync now', group: 'general', icon: RefreshCw, keywords: 'device sync devices git push pull other computer', when: (ctx) => ctx.sync === 'on', run: (api) => api.syncNow() },
  { id: 'sync-setup', title: 'Set up sync…', group: 'general', icon: RefreshCw, keywords: 'device sync devices git repo other computer settings skills memory', when: (ctx) => ctx.sync === 'off', run: (api) => api.setUpSync() },
  { id: 'setup-again', title: 'Run setup again', group: 'general', icon: Sparkles, keywords: 'first launch setup wizard onboarding welcome start agents notifications minimal', when: always, run: (api) => api.runSetup() },
  { id: 'import-settings', title: 'Import settings…', group: 'general', icon: Download, keywords: 'backup restore move mac projects actions preferences', when: always, run: (api) => api.backup('import') },
  { id: 'connect-computer', title: 'Connect to another computer…', group: 'general', icon: Monitor, keywords: 'pair remote machine mac pc other computers sessions link', when: always, run: (api) => api.openSettings('remote') },
  { id: 'vscode-extension', title: 'VS Code extension', group: 'general', icon: SquareCode, keywords: 'companion cursor windsurf install marketplace settings', when: always, run: (api) => api.openSettings('extensions') },
  { id: 'browser-extension', title: 'Browser extension', group: 'general', icon: AppWindow, keywords: 'chrome firefox edge brave web page selection connect install settings', when: always, run: (api) => api.openSettings('extensions') },
  { id: 'manage-sessions', title: 'Manage sessions', group: 'general', icon: Archive, keywords: 'archived archive done delete trash clean up old all sessions overview size disk', when: always, run: (api) => api.manageSessions() },
  {
    id: 'delete-archived-sessions',
    title: 'Delete Done sessions…',
    group: 'general',
    icon: Trash2,
    keywords: 'auto delete clean up old archived archive done trash retention days cleanupPeriodDays',
    when: always,
    run: (api) => api.manageSessions({ focus: 'delete' }),
  },
  { id: 'diagnostics', title: 'Engine diagnostics', group: 'general', icon: Activity, keywords: 'settings log version', when: always, run: (api) => api.openSettings('diagnostics') },
  { id: 'whats-new', title: 'What’s new', group: 'general', icon: Sparkles, keywords: 'release notes highlights new features update welcome tour changelog', when: always, run: (api) => api.showWhatsNew() },
  { id: 'shortcuts', title: 'Keyboard shortcuts', group: 'general', shortcut: keysFor('shortcuts'), icon: Keyboard, keywords: 'help keys hotkeys cheat sheet', when: always, run: (api) => api.showShortcuts() },
  { id: 'focus-on', title: 'Focus limit: turn on', group: 'general', icon: Target, keywords: 'limit sessions', when: (ctx) => ctx.focusLimit === null, run: (api) => api.setFocusLimit(true) },
  { id: 'focus-off', title: 'Focus limit: turn off', group: 'general', icon: Target, keywords: 'limit sessions', when: (ctx) => ctx.focusLimit !== null, run: (api) => api.setFocusLimit(false) },
  { id: 'attention-all', title: 'Attention: All', group: 'general', icon: BellRing, keywords: 'attention mode everything colours banners sounds dock count all', when: always, run: (api) => api.setAttentionMode('all') },
  { id: 'attention-push', title: 'Attention: Push', group: 'general', icon: Bell, keywords: 'attention mode banners sounds notifications notify waiting push no colours', when: always, run: (api) => api.setAttentionMode('push') },
  { id: 'attention-quiet', title: 'Attention: Quiet', group: 'general', icon: BellDot, keywords: 'attention mode dock count badge no banners no sounds quiet', when: always, run: (api) => api.setAttentionMode('quiet') },
  { id: 'attention-pull', title: 'Attention: Pull', group: 'general', icon: BellOff, keywords: 'attention mode deep work nothing silent pull focus colours', when: always, run: (api) => api.setAttentionMode('pull') },
  { id: 'dnd-hour', title: 'Do not disturb for 1 hour', group: 'general', icon: Moon, keywords: 'focus quiet mute pause notifications sounds silence dnd', shortcut: keysFor('dnd.toggle'), when: (ctx) => !ctx.dnd, run: (api) => api.setDoNotDisturb('1h') },
  { id: 'dnd-for', title: (ctx) => (ctx.dnd ? 'Do not disturb: change when it ends…' : 'Do not disturb…'), group: 'general', icon: Moon, keywords: 'focus quiet mute pause notifications sounds silence dnd until minutes hours tomorrow custom time', when: always, next: () => ({ kind: 'pick', list: 'dnd', chip: 'Do not disturb' }) },
  { id: 'dnd-add', title: 'Do not disturb: add 30 minutes', group: 'general', icon: Moon, keywords: 'focus quiet more time longer extend dnd', when: (ctx) => ctx.dnd === 'timed', run: (api) => api.addDoNotDisturb(30) },
  { id: 'dnd-off', title: 'Turn off Do not disturb', group: 'general', icon: Bell, keywords: 'focus quiet resume notifications sounds end dnd', shortcut: keysFor('dnd.toggle'), when: (ctx) => !!ctx.dnd, run: (api) => api.setDoNotDisturb(null) },
  { id: 'notifications-off', title: 'Notifications: turn off', group: 'general', icon: BellOff, keywords: 'alerts quiet', when: (ctx) => ctx.notifications, run: (api) => api.setPreferences({ notifications: { enabled: false } }) },
  { id: 'notifications-on', title: 'Notifications: turn on', group: 'general', icon: Bell, keywords: 'alerts', when: (ctx) => !ctx.notifications, run: (api) => api.setPreferences({ notifications: { enabled: true } }) },
  { id: 'sounds-on', title: 'Sounds: turn on', group: 'general', icon: Volume2, keywords: 'sound audio chime alert notifications', when: (ctx) => !ctx.sounds, run: (api) => api.setSounds(true) },
  { id: 'sounds-off', title: 'Sounds: turn off', group: 'general', icon: VolumeX, keywords: 'sound audio mute quiet notifications', when: (ctx) => ctx.sounds, run: (api) => api.setSounds(false) },
  { id: 'catch-up-folded-on', title: 'Catch-ups: show folded', group: 'general', icon: FoldVertical, keywords: 'catch-up strip collapse closed briefing summary banner', when: (ctx) => ctx.catchUpFolded === false, run: (api) => api.setPreferences({ catchUpFolded: true }) },
  { id: 'catch-up-folded-off', title: 'Catch-ups: show in full', group: 'general', icon: UnfoldVertical, keywords: 'catch-up banner expand open briefing summary', when: (ctx) => ctx.catchUpFolded === true, run: (api) => api.setPreferences({ catchUpFolded: false }) },
  { id: 'focus-set', title: 'Focus limit: set limit…', group: 'general', icon: Target, keywords: 'limit sessions number', when: always, next: () => ({ kind: 'pick', list: 'focus-limit', chip: 'Focus limit' }) },
  {
    id: 'unsent',
    title: 'Unsent messages…',
    group: 'general',
    icon: PencilLine,
    keywords: 'drafts unsent kept typed not sent',
    hint: (ctx) => `${ctx.unsent} unsent`,
    when: (ctx) => ctx.unsent > 0,
    run: (api) => api.showUnsent(),
  },
  {
    id: 'queue-start-next',
    title: 'Start next in queue',
    group: 'general',
    icon: Play,
    keywords: 'queue ready later saved prompt',
    hint: (ctx) => ctx.queue.firstReady?.prompt ?? '',
    hintTone: 'ok',
    when: (ctx) => ctx.queue.readyCount > 0 && ctx.connected,
    run: (api, ctx) => api.startQueued(ctx.queue.firstReady!.id),
  },
  {
    id: 'queue-view',
    title: 'Queue…',
    group: 'general',
    icon: ListEnd,
    keywords: 'queued later saved prompts waiting upcoming order reorder',
    hint: (ctx) => (ctx.queue.count > 0 ? `${ctx.queue.count} queued` : ''),
    when: always,
    run: (api) => api.openUpcoming('queue'),
  },
  {
    id: 'queue-pick',
    title: 'Queue: pick one to start…',
    group: 'general',
    icon: ListEnd,
    keywords: 'later saved prompts waiting',
    hint: (ctx) => `${ctx.queue.count} queued`,
    when: (ctx) => ctx.queue.count > 0 && ctx.connected,
    next: () => ({ kind: 'pick', list: 'queue', chip: 'Queue' }),
  },
  {
    id: 'queue-add',
    title: (ctx) => (ctx.newSession?.canQueue ? 'Add to queue' : 'Add to queue…'),
    group: 'general',
    shortcut: keysFor('new-session.queue'),
    icon: ListPlus,
    keywords: 'later save park prompt',
    hint: (ctx) => (ctx.newSession?.canQueue ? '' : 'opens New session'),
    when: (ctx) => ctx.connected && !ctx.newSession?.queueBlocked,
    // In New session with a prompt: queue it. Anywhere else: New session, to write one.
    run: (api, ctx) => (ctx.newSession?.canQueue ? api.newSessionRequest('add-to-queue') : api.openNewSession()),
  },
  {
    id: 'schedule-add',
    title: 'Schedule a session…',
    group: 'general',
    icon: Repeat,
    keywords: 'schedule repeat recurring every day weekday week month cron timer daily',
    hint: (ctx) => (ctx.newSession?.canQueue ? '' : 'opens New session'),
    when: (ctx) => ctx.connected && !ctx.newSession?.queueBlocked,
    // In New session with a prompt: the schedule dialog. Anywhere else: New session, to write the prompt, with Start on Schedule….
    run: (api, ctx) => (ctx.newSession?.canQueue ? api.newSessionRequest('schedule') : api.openToSchedule()),
  },
  {
    id: 'schedules-view',
    title: 'Schedules…',
    group: 'general',
    icon: Repeat,
    keywords: 'schedule repeat recurring runs upcoming week skip pause',
    hint: (ctx) => (ctx.schedules > 0 ? String(ctx.schedules) : ''),
    when: always,
    run: (api) => api.openUpcoming('schedules'),
  },
  {
    id: 'trigger-new',
    title: 'New trigger…',
    group: 'general',
    icon: Zap,
    keywords: 'trigger event start when ci failed failing workflow issue label assigned automation watch',
    when: (ctx) => ctx.projects.length > 0 && ctx.connected,
    next: () => ({ kind: 'projects', purpose: 'trigger', worktree: false, chip: 'New trigger' }),
  },
  {
    id: 'triggers-here',
    title: (ctx) => `Triggers in ${ctx.currentProject?.name ?? 'this project'}`,
    group: 'general',
    hint: 'current project',
    icon: Zap,
    keywords: 'trigger event ci failed issue label assigned automation watch tab',
    when: (ctx) => ctx.currentProject !== null && ctx.projects.some((p) => p.root === ctx.currentProject!.root),
    run: (api, ctx) => api.openProject(ctx.currentProject!.root, 'triggers'),
  },
  {
    id: 'triggers-page',
    title: 'Triggers…',
    group: 'general',
    icon: Zap,
    keywords: 'trigger event ci failed issue label assigned automation watch tab project',
    when: (ctx) => ctx.projects.length > 0 && ctx.connected,
    next: () => ({ kind: 'projects', purpose: 'triggers', worktree: false, chip: 'Triggers' }),
  },
  {
    id: 'triggers',
    title: 'Triggers: pick one…',
    group: 'general',
    icon: Zap,
    keywords: 'trigger event check now pause resume delete edit ci issues duplicate copy sync copies original fit history version restore undo',
    hint: (ctx) => String(ctx.triggers),
    when: (ctx) => ctx.triggers > 0 && ctx.connected,
    next: () => ({ kind: 'pick', list: 'triggers', chip: 'Triggers' }),
  },
  {
    id: 'triggers-all-off',
    title: 'Turn all triggers off',
    group: 'general',
    icon: ZapOff,
    keywords: 'triggers stop pause switch automation off everything until i turn them on',
    when: (ctx) => ctx.connected && ctx.triggersOn,
    run: (api) => api.setTriggersSwitch(false, 'manual'),
  },
  {
    id: 'triggers-all-off-hour',
    title: 'Turn all triggers off for 1 hour',
    group: 'general',
    icon: ZapOff,
    keywords: 'triggers stop pause switch automation off for a while hour',
    when: (ctx) => ctx.connected && ctx.triggersOn,
    run: (api) => api.setTriggersSwitch(false, 'hour'),
  },
  {
    id: 'triggers-all-on',
    title: 'Turn all triggers on',
    group: 'general',
    icon: Zap,
    keywords: 'triggers start resume switch automation on everything',
    when: (ctx) => ctx.connected && !ctx.triggersOn,
    run: (api) => api.setTriggersSwitch(true),
  },
  {
    id: 'schedules-all-off',
    title: 'Turn all schedules off',
    group: 'general',
    icon: Repeat,
    keywords: 'schedules stop pause switch automation off everything until i turn them on',
    when: (ctx) => ctx.connected && ctx.schedulesOn,
    run: (api) => api.setSchedulesSwitch(false),
  },
  {
    id: 'schedules-all-on',
    title: 'Turn all schedules on',
    group: 'general',
    icon: Repeat,
    keywords: 'schedules start resume switch automation on everything',
    when: (ctx) => ctx.connected && !ctx.schedulesOn,
    run: (api) => api.setSchedulesSwitch(true),
  },
  {
    id: 'automation-all-off',
    title: 'Turn all automation off',
    group: 'general',
    icon: Power,
    keywords: 'triggers schedules stop pause switch everything off quiet vacation',
    when: (ctx) => ctx.connected && (ctx.triggersOn || ctx.schedulesOn),
    run: (api) => api.turnAutomationOff(),
  },
  {
    id: 'pipelines',
    title: 'Pipelines: pick one…',
    group: 'general',
    icon: ListTree,
    keywords: 'pipeline run steps plan execute validate push edit settings workflow chain',
    hint: (ctx) => String(ctx.pipelines),
    when: (ctx) => ctx.pipelines > 0 && ctx.connected,
    next: () => ({ kind: 'pick', list: 'pipelines', chip: 'Pipelines' }),
  },
  {
    id: 'schedules',
    title: 'Schedules: pick one…',
    group: 'general',
    icon: Repeat,
    keywords: 'schedule repeat recurring run now pause resume delete edit',
    hint: (ctx) => String(ctx.schedules),
    when: (ctx) => ctx.schedules > 0 && ctx.connected,
    next: () => ({ kind: 'pick', list: 'schedules', chip: 'Schedules' }),
  },

  // A session is open
  { id: 'show-catch-up', title: 'Show catch-up', group: 'session', shortcut: 'space', icon: NotebookText, keywords: 'briefing summary what happened review', when: (ctx) => session(ctx)?.catchUp === 'strip', run: (api) => api.showCatchUp() },
  {
    id: 'build-catch-up',
    title: 'Catch up on this session',
    group: 'session',
    icon: NotebookText,
    keywords: 'briefing summary what happened review recap',
    when: (ctx) => ctx.connected && indexed(ctx) && session(ctx)?.catchUp === null && !session(ctx)?.running,
    run: (api) => api.buildCatchUp(),
  },
  {
    id: 'why-request',
    title: 'Why is Claude asking?',
    group: 'session',
    icon: CircleHelp,
    keywords: 'permission question explain reason allow deny',
    when: (ctx) => session(ctx)?.waiting != null,
    run: (api) => api.showWhy(),
  },
  { id: 'rename-session', title: 'Rename session…', group: 'session', icon: Pencil, keywords: 'title name', when: indexed, run: (api) => api.renameSession() },
  {
    id: 'new-session-linked',
    title: 'New session linked to this one',
    group: 'session',
    icon: Link2,
    keywords: 'link mention stack pull request pr branch context reference @',
    when: (ctx) => indexed(ctx) && !!session(ctx)!.projectRoot,
    run: (api) => api.newLinkedSession(),
  },
  {
    id: 'start-after-session',
    title: 'Start after this session…',
    group: 'session',
    icon: Play,
    keywords: 'queue follow up then next chain finish finished when done start by itself auto',
    when: (ctx) => indexed(ctx) && !!session(ctx)!.projectRoot,
    run: (api) => api.startAfterSession(),
  },
  {
    id: 'run-pipeline',
    title: 'Run pipeline…',
    group: 'session',
    icon: ListTree,
    keywords: 'pipeline steps plan execute validate push parent sub-session workflow chain',
    when: (ctx) => hasSession(ctx) && ctx.connected && ctx.sessionPipelines > 0,
    next: () => ({ kind: 'pick', list: 'run-pipeline', chip: 'Run pipeline' }),
  },
  {
    id: 'go-to-orchestrator',
    title: 'Go to orchestrator',
    group: 'general',
    icon: Waypoints,
    keywords: 'orchestrator orchestration coordinate coordinator sessions overview tasks parallel agents',
    when: (ctx) => ctx.orchestratorId !== null,
    run: (api, ctx) => api.openSession(ctx.orchestratorId!),
  },
  {
    id: 'pin',
    title: (ctx) => (ctx.session?.pinned ? 'Unpin' : 'Pin'),
    group: 'session',
    icon: Pin,
    keywords: 'unpin keep top',
    when: indexed,
    run: (api, ctx) => api.setFlags({ pinned: !ctx.session!.pinned }),
  },
  {
    id: 'archive',
    title: (ctx) => (ctx.session?.archived ? 'Reopen' : 'Mark as done'),
    group: 'session',
    icon: Archive,
    keywords: 'archive unarchive reopen settle hide done finished',
    when: indexed,
    run: (api, ctx) => api.setFlags(ctx.session!.archived ? { archived: false } : { archived: true, pinned: false }),
  },
  {
    id: 'note',
    title: 'Note…',
    group: 'session',
    icon: NotebookPen,
    keywords: "what's left todo to do remember reminder later comment",
    when: indexed,
    run: (api) => api.editNote(),
  },
  {
    id: 'remind',
    title: 'Remind me…',
    group: 'session',
    icon: BellRing,
    keywords: 'remind later snooze reminder come back tomorrow evening hour',
    when: indexed,
    run: (api) => api.remind(),
  },
  {
    id: 'fork',
    title: 'Fork session…',
    group: 'session',
    icon: GitFork,
    keywords: 'copy branch conversation',
    when: (ctx) => indexed(ctx) && ctx.connected && (session(ctx)!.prompts > 0 || session(ctx)!.hasReply),
    next: () => ({ kind: 'pick', list: 'fork', chip: 'Fork session' }),
  },
  {
    id: 'rewind',
    title: 'Rewind to a message…',
    group: 'session',
    icon: Undo2,
    keywords: 'undo file changes checkpoint',
    when: (ctx) => ctx.connected && (session(ctx)?.prompts ?? 0) > 0,
    next: () => ({ kind: 'pick', list: 'rewind', chip: 'Rewind to a message' }),
  },
  {
    id: 'keep-awake-on',
    title: 'Keep awake until done',
    group: 'session',
    icon: Coffee,
    keywords: 'sleep caffeinate awake power background tasks lid idle prevent finish',
    when: (ctx) => hosted(ctx) && !session(ctx)!.host!.keepAwake && session(ctx)!.host!.state !== 'closed' && session(ctx)!.host!.state !== 'error',
    run: (api) => api.setKeepAwake(true),
  },
  { id: 'keep-awake-off', title: 'Stop keeping awake', group: 'session', icon: Coffee, keywords: 'sleep caffeinate awake power until done', when: (ctx) => hosted(ctx) && !!session(ctx)!.host!.keepAwake, run: (api) => api.setKeepAwake(false) },
  { id: 'compact', title: 'Compact context', group: 'session', icon: Shrink, keywords: '/compact summarise', when: (ctx) => hosted(ctx) && (session(ctx)!.host!.contextTokens ?? 0) > 0, run: (api) => api.compact() },
  { id: 'change-model', title: 'Change model…', group: 'session', icon: Cpu, keywords: 'opus sonnet haiku', when: hosted, next: () => ({ kind: 'pick', list: 'model', chip: 'Model' }) },
  { id: 'change-effort', title: 'Change effort…', group: 'session', icon: Gauge, keywords: 'thinking', when: (ctx) => hosted(ctx) && session(ctx)!.host!.supportsEffort, next: () => ({ kind: 'pick', list: 'effort', chip: 'Effort' }) },
  { id: 'fast-mode-on', title: 'Turn on fast mode', group: 'session', icon: Zap, keywords: '/fast speed quick opus usage credits', when: (ctx) => hosted(ctx) && !!session(ctx)!.host!.supportsFastMode && (session(ctx)!.host!.fastMode ?? 'off') === 'off' && session(ctx)!.host!.state !== 'closed' && session(ctx)!.host!.state !== 'error', run: (api) => api.setFastMode(true) },
  { id: 'fast-mode-off', title: 'Turn off fast mode', group: 'session', icon: Zap, keywords: '/fast speed standard', when: (ctx) => hosted(ctx) && !!session(ctx)!.host!.supportsFastMode && (session(ctx)!.host!.fastMode ?? 'off') !== 'off', run: (api) => api.setFastMode(false) },
  { id: 'change-mode', title: 'Change permission mode…', group: 'session', shortcut: keysFor('mode.cycle'), icon: ShieldCheck, keywords: 'plan accept edits auto', when: hosted, next: () => ({ kind: 'pick', list: 'mode', chip: 'Permission mode' }) },
  {
    id: 'ask-session',
    title: 'Ask about this session',
    group: 'session',
    icon: MessageCircleQuestion,
    keywords: '/btw side question by the way aside threads not added to the conversation',
    when: (ctx) => session(ctx) !== null && ctx.connected,
    run: (api) => api.sessionRequest('ask'),
  },
  { id: 'prompt-previous', title: 'Previous prompt', group: 'session', shortcut: keysFor('transcript.prompt-previous'), icon: ArrowUp, keywords: 'outline rail jump back earlier message scroll', when: hasSession, run: (api) => api.sessionRequest('prompt-previous') },
  { id: 'prompt-next', title: 'Next prompt', group: 'session', shortcut: keysFor('transcript.prompt-next'), icon: ArrowDown, keywords: 'outline rail jump forward later message scroll', when: hasSession, run: (api) => api.sessionRequest('prompt-next') },
  { id: 'companion-news', title: 'Next thread with something new', group: 'session', shortcut: keysFor('companion.news-next'), icon: MessagesSquare, keywords: 'companion chat unread new replies waiting on you needs you review jump scroll', when: (ctx) => ctx.view === 'session' && ctx.companionNews > 0, run: (api) => api.sessionRequest('companion-news') },
  { id: 'remember-this', title: 'Remember this…', group: 'session', icon: Brain, keywords: 'memory save note selection reply', when: (ctx) => !!session(ctx)?.hasReply && ctx.connected, run: (api) => api.rememberThis() },
  { id: 'use-saved-prompt', title: 'Use saved prompt…', group: 'general', icon: Bookmark, keywords: 'template snippet blanks fill prompts', when: (ctx) => ctx.composer !== null && ctx.prompts.length > 0, next: () => ({ kind: 'pick', list: 'prompt', chip: 'Saved prompt' }) },
  { id: 'new-companion', title: 'New companion…', group: 'general', icon: Bot, keywords: 'companion agent assistant named create add always across projects', when: (ctx) => ctx.connected, run: (api) => api.newCompanion() },
  { id: 'create-canvas', title: 'Create a canvas…', group: 'general', icon: LayoutDashboard, keywords: 'canvas new build make app dashboard board editor panel agent', when: (ctx) => ctx.composer !== null && ctx.connected, run: (api) => api.createCanvas() },
  { id: 'new-saved-prompt', title: 'New saved prompt…', group: 'general', icon: BookmarkPlus, keywords: 'template snippet blanks create prompts', when: (ctx) => ctx.connected, run: (api) => api.newPrompt() },
  { id: 'quote-in-reply', title: 'Quote in reply', group: 'session', icon: TextQuote, keywords: 'quote answer question selection reply message box', when: (ctx) => !!session(ctx)?.hasReply, run: (api) => api.quoteInReply() },
  { id: 'read-last-reply', title: 'Read the last reply', group: 'session', icon: BookOpen, keywords: 'reading mode focus outline full window', shortcut: keysFor('read.toggle'), when: (ctx) => !!session(ctx)?.hasReply, run: (api) => api.readLastReply() },
  { id: 'copy-last-reply', title: 'Copy last reply', group: 'session', icon: Copy, keywords: 'clipboard markdown answer', when: (ctx) => !!session(ctx)?.hasReply, run: (api) => api.copyLastReply() },
  { id: 'preview-last-file', title: 'Preview last written file', group: 'session', icon: Eye, keywords: 'markdown html code preview plan readme file open written', when: (ctx) => session(ctx) !== null && ctx.lastPreviewableFile !== null, run: (api) => api.previewLastFile() },
  { id: 'copy-session-id', title: 'Copy session id', group: 'session', icon: Hash, keywords: 'clipboard uuid resume', when: (ctx) => session(ctx) !== null, run: (api) => api.copySessionId() },
  { id: 'link-session', title: 'Link with a session…', group: 'session', icon: Link2, keywords: 'agent message together other half pair', when: (ctx) => session(ctx) !== null && ctx.connected, run: (api) => api.linkSession() },
  { id: 'check-transcript', title: 'Check transcript…', group: 'session', icon: Stethoscope, keywords: 'diagnose empty missing messages error debug compacted', when: (ctx) => session(ctx) !== null && ctx.connected, run: (api) => api.checkTranscript() },
  { id: 'toggle-terminal', title: 'Toggle terminal', group: 'session', shortcut: keysFor('terminal.toggle'), icon: SquareTerminal, keywords: 'shell panel', when: (ctx) => session(ctx) !== null || terminalThere(ctx), run: (api) => api.toggleTerminal() },
  { id: 'new-terminal-tab', title: 'New terminal tab', group: 'session', icon: Plus, keywords: 'shell', when: (ctx) => (withCwd(ctx) || terminalThere(ctx)) && ctx.connected, run: (api) => api.newTerminalTab() },
  { id: 'show-side-panel', title: 'Show side panel', group: 'session', icon: PanelRight, keywords: 'rail tools panel right open empty list', when: hasSession, run: (api) => api.showSidePanel() },
  { id: 'toggle-agents', title: 'Toggle agents', group: 'session', shortcut: keysFor('agents.toggle'), icon: Bot, keywords: 'subagents background panel', when: hasSession, run: (api) => api.toggleAgents() },
  { id: 'toggle-access', title: 'Toggle access', group: 'session', icon: KeyRound, keywords: 'what the agent can reach use permissions folders sites shared tabs mcp servers allowed panel', when: hasSession, run: (api) => api.toggleAccess() },
  { id: 'open-web-preview', title: 'Open web preview', group: 'session', shortcut: keysFor('web.toggle'), icon: Globe, keywords: 'browser localhost dev server site page', when: (ctx) => hasSession(ctx) && !ctx.browser && ctx.webPreview !== false, run: (api) => api.openWeb() },
  { id: 'reload-web-preview', title: 'Reload web preview', group: 'session', icon: RotateCw, keywords: 'refresh browser localhost dev server page', when: (ctx) => hasSession(ctx) && ctx.session!.web && !ctx.browser && ctx.webPreview !== false, run: (api) => api.reloadWeb() },
  { id: 'open-session-browser', title: 'Open browser', group: 'session', shortcut: keysFor('web.toggle'), icon: Globe, keywords: 'web preview page tab github pull request localhost dev server site', when: (ctx) => hasSession(ctx) && !!ctx.browser, run: (api) => api.openWeb() },
  { id: 'open-browser-in-new-window', title: 'Pop out browser', group: 'session', icon: PictureInPicture2, keywords: 'open browser in new window pop out popout detach separate monitor screen display web page tabs', when: (ctx) => hasSession(ctx) && !!ctx.browser, run: (api) => api.openBrowserInNewWindow() },
  { id: 'reload-browser-page', title: 'Reload page', group: 'general', shortcut: keysFor('browser.reload'), icon: RotateCw, keywords: 'refresh browser web preview tab', when: onLoadedPage, run: (api) => api.browserAction('reload') },
  { id: 'browser-hard-reload', title: 'Hard reload page', group: 'general', shortcut: keysFor('browser.hard-reload'), icon: RotateCw, keywords: 'refresh browser web preview tab cache force empty clear', when: onLoadedPage, run: (api) => api.browserAction('hard-reload') },
  { id: 'browser-new-tab', title: 'New tab', group: 'general', shortcut: keysFor('browser.new-tab'), icon: Plus, keywords: 'browser web page open', when: (ctx) => !!ctx.browser && (ctx.view === 'browser' || hasSession(ctx)), run: (api) => api.newBrowserTab() },
  { id: 'browser-bookmark', title: 'Bookmark this page', group: 'general', shortcut: keysFor('browser.bookmark'), icon: Bookmark, keywords: 'bookmark save link star folder browser web', when: (ctx) => !!ctx.browser && ctx.browserPage?.url === true && !ctx.browserPage.bookmarked, run: (api) => api.bookmarkPage() },
  { id: 'browser-bookmark-edit', title: 'Edit bookmark', group: 'general', shortcut: keysFor('browser.bookmark'), icon: Bookmark, keywords: 'bookmark rename folder remove browser web', when: (ctx) => !!ctx.browser && ctx.browserPage?.bookmarked === true, run: (api) => api.bookmarkPage() },
  { id: 'browser-open-bookmark', title: 'Open bookmark…', group: 'general', icon: Bookmark, keywords: 'bookmark link site browser web', when: (ctx) => !!ctx.browser && (ctx.bookmarks ?? 0) > 0, next: () => ({ kind: 'pick', list: 'bookmarks', chip: 'Open bookmark' }) },
  { id: 'browser-favorite-add', title: 'Add page to favourites', group: 'general', icon: Star, keywords: 'favorite bookmark star site browser web', when: (ctx) => !!ctx.browser && ctx.browserPage?.favorite === false, run: (api) => api.toggleFavorite() },
  { id: 'browser-favorite-remove', title: 'Remove page from favourites', group: 'general', icon: StarOff, keywords: 'favorite bookmark star unstar site browser web', when: (ctx) => !!ctx.browser && ctx.browserPage?.favorite === true, run: (api) => api.toggleFavorite() },
  { id: 'browser-go-to-tab', title: 'Go to tab…', group: 'general', icon: AppWindow, keywords: 'browser switch tabs pages web', when: (ctx) => !!ctx.browser && (ctx.browserTabs ?? 0) > 0, next: () => ({ kind: 'pick', list: 'browser-tabs', chip: 'Go to tab' }) },
  { id: 'browser-open-favorite', title: 'Open favourite…', group: 'general', icon: Star, keywords: 'favorite bookmark site browser web', when: (ctx) => !!ctx.browser && (ctx.favorites ?? 0) > 0, next: () => ({ kind: 'pick', list: 'favorites', chip: 'Open favourite' }) },
  { id: 'browser-address', title: 'Go to address', group: 'general', shortcut: keysFor('browser.address'), icon: Globe, keywords: 'browser url type location open page', when: onPage, run: (api) => api.browserAction('address') },
  { id: 'browser-history', title: 'Browser history', group: 'general', shortcut: keysFor('browser.history'), icon: History, keywords: 'browser pages visited past opened recent clear', when: onPage, run: (api) => api.browserAction('history') },
  { id: 'browser-find', title: 'Find in the page', group: 'general', shortcut: keysFor('browser.find'), icon: Search, keywords: 'browser search text match page', when: onLoadedPage, run: (api) => api.browserAction('find') },
  { id: 'browser-back', title: 'Back in the page', group: 'general', shortcut: keysFor('browser.back'), icon: ArrowLeft, keywords: 'browser previous history', when: (ctx) => onLoadedPage(ctx) && ctx.browserPage!.back, run: (api) => api.browserAction('back') },
  { id: 'browser-forward', title: 'Forward in the page', group: 'general', shortcut: keysFor('browser.forward'), icon: ArrowRight, keywords: 'browser next history', when: (ctx) => onLoadedPage(ctx) && ctx.browserPage!.forward, run: (api) => api.browserAction('forward') },
  { id: 'browser-stop', title: 'Stop loading the page', group: 'general', icon: StopCircle, keywords: 'browser cancel', when: (ctx) => onPage(ctx) && ctx.browserPage!.loading, run: (api) => api.browserAction('stop') },
  { id: 'browser-close-tab', title: 'Close tab', group: 'general', shortcut: keysFor('browser.close-tab'), icon: X, keywords: 'browser page', when: onPage, run: (api) => api.browserAction('close-tab') },
  { id: 'browser-reopen-tab', title: 'Reopen closed tab', group: 'general', shortcut: keysFor('browser.reopen-tab'), icon: RotateCcw, keywords: 'browser undo close restore page', when: (ctx) => !!ctx.browser && !!ctx.browserClosed, run: (api) => api.browserAction('reopen-tab') },
  { id: 'browser-pin-tab', title: 'Pin tab', group: 'general', icon: Pin, keywords: 'browser keep restart page', when: (ctx) => onLoadedPage(ctx) && !ctx.browserPage!.pinned, run: (api) => api.browserAction('pin') },
  { id: 'browser-unpin-tab', title: 'Unpin tab', group: 'general', icon: PinOff, keywords: 'browser page', when: (ctx) => onPage(ctx) && ctx.browserPage!.pinned, run: (api) => api.browserAction('unpin') },
  { id: 'browser-rename-tab', title: 'Rename tab…', group: 'general', icon: Pencil, keywords: 'browser name title page', when: onPage, run: (api) => api.browserAction('rename') },
  { id: 'browser-copy-address', title: 'Copy page address', group: 'general', icon: Copy, keywords: 'browser url link clipboard', when: onLoadedPage, run: (api) => api.browserAction('copy-address') },
  { id: 'browser-open-external', title: 'Open page in default browser', group: 'general', icon: ExternalLink, keywords: 'system chrome safari firefox edge external url', when: onLoadedPage, run: (api) => api.browserAction('open-external') },
  { id: 'browser-full', title: 'Show browser full size', group: 'session', icon: Maximize2, keywords: 'browser web page panel wide maximize', when: (ctx) => inSessionPanel(ctx) && !ctx.browserPage!.full, run: (api) => api.browserAction('full') },
  { id: 'browser-side', title: 'Show browser beside the conversation', group: 'session', icon: Shrink, keywords: 'browser web page panel side restore', when: (ctx) => inSessionPanel(ctx) && ctx.browserPage!.full, run: (api) => api.browserAction('side') },
  { id: 'browser-pick-element', title: 'Pick an element for the message', group: 'session', icon: SquareDashedMousePointer, keywords: 'browser web page element select inspect html selector screenshot context', when: (ctx) => inSessionPanel(ctx) && ctx.browserPage!.url, run: (api) => api.browserAction('pick-element') },
  { id: 'browser-close-panel', title: 'Close browser', group: 'session', icon: X, keywords: 'browser web page panel tabs', when: inSessionPanel, run: (api) => api.browserAction('close-panel') },
  { id: 'browser-zoom-in', title: 'Zoom in on the page', group: 'general', icon: ZoomIn, keywords: 'browser larger bigger text', when: onLoadedPage, run: (api) => api.browserAction('zoom-in') },
  { id: 'browser-zoom-out', title: 'Zoom out of the page', group: 'general', icon: ZoomOut, keywords: 'browser smaller text', when: onLoadedPage, run: (api) => api.browserAction('zoom-out') },
  { id: 'browser-zoom-reset', title: 'Page at actual size', group: 'general', icon: ZoomIn, keywords: 'browser zoom reset 100%', when: onLoadedPage, run: (api) => api.browserAction('zoom-reset') },
  { id: 'browser-mute-tab', title: 'Mute tab', group: 'general', icon: VolumeX, keywords: 'browser sound audio silence page', when: (ctx) => onLoadedPage(ctx) && !ctx.browserPage!.muted, run: (api) => api.browserAction('mute') },
  { id: 'browser-unmute-tab', title: 'Unmute tab', group: 'general', icon: Volume2, keywords: 'browser sound audio page', when: (ctx) => onPage(ctx) && ctx.browserPage!.muted, run: (api) => api.browserAction('unmute') },
  { id: 'browser-devtools', title: 'Page developer tools', group: 'general', icon: Code, keywords: 'browser devtools inspect console debug network', when: onLoadedPage, run: (api) => api.browserAction('devtools') },
  { id: 'browser-clear-site', title: 'Clear data for this site…', group: 'general', icon: LogOut, keywords: 'browser sign out log out logout cookies storage', when: onLoadedPage, run: (api) => api.browserAction('clear-site') },
  { id: 'browser-clear-all', title: 'Clear all browsing data…', group: 'general', icon: Trash2, keywords: 'browser sign out log out logout cookies cache storage everything', when: (ctx) => !!ctx.browser, run: (api) => api.browserAction('clear-all') },
  { id: 'browser-view', title: 'Go to Browser', group: 'general', shortcut: keysFor('browser.view'), icon: Globe, keywords: 'web page tabs pinned github', when: (ctx) => !!ctx.browser && ctx.view !== 'browser', run: (api) => api.openBrowserView() },
  { id: 'toggle-commands', title: 'Toggle commands', group: 'session', shortcut: keysFor('commands.toggle'), icon: ScrollText, keywords: 'background shell output monitor panel', when: hasSession, run: (api) => api.toggleCommands() },
  { id: 'toggle-files', title: 'Toggle Files', group: 'session', shortcut: keysFor('files.toggle'), icon: Folder, keywords: 'files tree browse read explorer project viewer', when: (ctx) => withCwd(ctx) || ctx.filesThere, run: (api) => api.toggleFiles() },
  { id: 'go-to-file', title: 'Go to file…', group: 'general', shortcut: keysFor('files.quick-open'), icon: FileText, keywords: 'quick open file name find path', when: always, run: (api) => api.quickOpen() },
  { id: 'search-in-files', title: 'Search in files', group: 'session', shortcut: keysFor('files.search'), icon: FileSearch, keywords: 'grep find text regex usages project', when: (ctx) => withCwd(ctx) || ctx.filesThere, run: (api) => api.searchInFiles() },
  { id: 'toggle-changes', title: 'Toggle changes', group: 'session', shortcut: keysFor('changes.toggle'), icon: FileDiff, keywords: 'diff git panel', when: inGit, run: (api) => api.toggleChanges() },
  { id: 'tools', title: 'Tools: MCP servers, skills, agents, plugins', group: 'session', icon: Blocks, keywords: 'mcp extensions capabilities', when: withCwd, run: (api) => api.showTools() },
  { id: 'open-in-new-window', title: 'Pop out session', group: 'session', shortcut: keysFor('session.new-window'), icon: PictureInPicture2, keywords: 'open in new window pop out popout detach separate monitor screen tile', when: hasSession, run: (api) => api.openInNewWindow() },
  { id: 'open-in-editor', title: 'Open folder in editor', group: 'session', shortcut: keysFor('editor.open'), icon: Code, keywords: 'vscode cursor', when: withCwd, run: (api) => api.openInEditor() },
  { id: 'reveal-in-finder', title: `Reveal folder in ${fileManagerName()}`, group: 'session', icon: Folder, keywords: 'show files', when: withCwd, run: (api) => api.revealInFinder() },
  {
    id: 'add-context',
    title: 'Add context…',
    group: 'session',
    shortcut: keysFor('composer.add-context'),
    icon: Paperclip,
    keywords: 'files attach mention @ chips several',
    when: (ctx) => ctx.composer !== null && ctx.connected,
    run: (api) => api.addContext(),
  },
  {
    id: 'continue-in-vscode',
    title: 'Continue in VS Code',
    group: 'session',
    icon: Code,
    keywords: 'editor claude code extension hand off move',
    when: (ctx) => indexed(ctx) && withCwd(ctx) && !session(ctx)!.running && ctx.canContinueInVSCode && ctx.connected,
    run: (api) => api.continueInVSCode(),
  },
  { id: 'close-session', title: 'Close session', group: 'session', icon: X, keywords: 'home', when: (ctx) => session(ctx) !== null, run: (api) => api.closeSession() },
  { id: 'delete-session', title: 'Delete session…', group: 'session', icon: Trash2, keywords: 'trash remove', when: (ctx) => indexed(ctx) && ctx.connected, run: (api) => api.deleteSession() },
  {
    id: 'retry',
    title: 'Try again',
    group: 'session',
    icon: RefreshCw,
    keywords: 'retry restart refresh failed error start again send again',
    when: (ctx) => (session(ctx)?.unsent ?? 0) > 0 && ctx.connected,
    run: (api) => api.sessionRequest('retry'),
  },
  { id: 'background', title: 'Run in background', group: 'session', shortcut: keysFor('claude.background'), icon: Layers, keywords: 'ctrl+b send command agent', when: (ctx) => !!session(ctx)?.host?.canBackground && ctx.connected, run: (api) => api.background() },
  { id: 'stop', title: 'Stop Claude', group: 'session', shortcut: keysFor('claude.stop'), icon: StopCircle, keywords: 'interrupt cancel', when: (ctx) => !!session(ctx)?.running && !!session(ctx)?.host && ctx.connected, run: (api) => api.stop() },
  {
    id: 'go-to-waiting',
    title: (ctx) => (ctx.session?.waiting === 'question' ? 'Go to the question' : 'Go to the permission'),
    group: 'session',
    icon: BellRing,
    keywords: 'needs you answer allow',
    when: (ctx) => !!session(ctx)?.waiting,
    run: (api) => api.goToWaiting(),
  },

  // The folder is a git repository
  { id: 'commit', title: 'Commit…', group: 'git', icon: GitCommitHorizontal, keywords: 'git message', when: (ctx) => inGit(ctx) && ctx.git!.changed > 0, run: (api) => api.sessionRequest('commit') },
  { id: 'open-repository', title: 'Open repository', group: 'git', icon: FolderGit2, keywords: 'git github gitlab repo page web browser view', when: (ctx) => inGit(ctx) && ctx.git!.repoUrl !== null, run: (api, ctx) => api.openUrl(ctx.git!.repoUrl!) },
  {
    id: 'create-pr',
    // Once the branch has an open pull request, the same command opens it.
    title: (ctx) => (ctx.git?.pr ? `View pull request #${ctx.git.pr.number}` : 'Create pull request…'),
    group: 'git',
    icon: GitPullRequest,
    keywords: 'git github pr gh open view',
    when: (ctx) => inGit(ctx) && ctx.git!.github && (ctx.git!.pr !== null || ctx.git!.prBlocked === null),
    run: (api, ctx) => (ctx.git?.pr ? api.openUrl(ctx.git.pr.url) : api.sessionRequest('create-pr')),
  },
  {
    id: 'fix-checks',
    title: 'Fix failing checks with Claude',
    group: 'git',
    icon: Wrench,
    keywords: 'git github pr ci checks actions failed red build tests logs',
    when: (ctx) => inGit(ctx) && ctx.git!.failingChecks > 0 && ctx.composer !== null,
    run: (api) => api.sessionRequest('fix-checks'),
  },
  {
    id: 'submit-review',
    title: (ctx) => (ctx.reviewComments === 1 ? 'Submit review comment' : `Submit ${ctx.reviewComments} review comments`),
    group: 'git',
    icon: MessageSquareText,
    keywords: 'changes diff lines feedback comments review send message',
    when: (ctx) => hasSession(ctx) && ctx.reviewComments > 0 && ctx.composer !== null,
    run: (api) => api.submitReview(),
  },
  { id: 'sync', title: 'Sync with remote', group: 'git', icon: RefreshCw, keywords: 'git pull push fetch', when: (ctx) => inGit(ctx) && ctx.git!.hasRemote, run: (api) => api.syncWithRemote() },
  { id: 'switch-branch', title: 'Switch branch…', group: 'git', icon: GitBranch, keywords: 'git checkout', when: (ctx) => inGit(ctx) && !session(ctx)!.isWorktree && !session(ctx)!.running, run: (api) => api.sessionRequest('branch-menu') },
  { id: 'stage-all', title: 'Stage all', group: 'git', icon: ListChecks, keywords: 'git add', when: (ctx) => inGit(ctx) && ctx.git!.unstaged > 0, run: (api) => api.stageAll() },
  { id: 'revert-all', title: 'Revert all changes…', group: 'git', icon: Undo2, keywords: 'git discard reset', when: (ctx) => inGit(ctx) && ctx.git!.changed > 0, run: (api) => api.revertAll() },
  { id: 'finish-worktree', title: 'Finish worktree…', group: 'git', icon: GitMerge, keywords: 'git merge remove', when: (ctx) => inGit(ctx) && session(ctx)!.isWorktree, run: (api) => api.sessionRequest('branch-menu') },

  // Project actions (the actions themselves come from `actionCommands`)
  { id: 'edit-actions', title: 'Edit actions…', group: 'actions', icon: Settings2, keywords: 'project scripts', when: (ctx) => hasSession(ctx) && ctx.canEditActions && ctx.actions.length > 0, run: (api) => api.sessionRequest('edit-actions') },
  { id: 'new-action', title: 'New action…', group: 'actions', icon: Plus, keywords: 'project scripts add', when: (ctx) => hasSession(ctx) && ctx.canEditActions, run: (api) => api.sessionRequest('new-action') },

  // The terminal is open
  { id: 'hide-terminal', title: 'Hide terminal', group: 'terminal', shortcut: keysFor('terminal.toggle'), icon: SquareTerminal, keywords: 'close panel', when: terminalOpen, run: (api) => api.hideTerminal() },
  {
    id: 'maximize-terminal',
    title: (ctx) => (ctx.terminal.maximized ? 'Restore terminal' : 'Maximize terminal'),
    group: 'terminal',
    shortcut: keysFor('terminal.maximize'),
    icon: Maximize2,
    keywords: 'full size',
    when: terminalOpen,
    run: (api) => api.toggleMaximizeTerminal(),
  },
  { id: 'dock-right', title: 'Dock terminal right', group: 'terminal', icon: PanelRight, keywords: 'side', when: (ctx) => terminalOpen(ctx) && ctx.terminal.dock === 'bottom', run: (api) => api.dockTerminal('right') },
  { id: 'dock-below', title: 'Dock terminal below', group: 'terminal', icon: PanelBottom, keywords: 'bottom', when: (ctx) => terminalOpen(ctx) && ctx.terminal.dock === 'right', run: (api) => api.dockTerminal('bottom') },
  { id: 'stop-action', title: 'Stop action', group: 'terminal', shortcut: keysFor('terminal.stop-action'), icon: Square, keywords: 'kill command', when: (ctx) => terminalOpen(ctx) && !!ctx.terminal.action?.running, run: (api) => api.stopAction() },
  { id: 'restart-action', title: 'Restart action', group: 'terminal', icon: RotateCcw, keywords: 'run again', when: (ctx) => terminalOpen(ctx) && !!ctx.terminal.action?.restarts && ctx.connected, run: (api) => api.restartAction() },

  // Split view
  { id: 'focus-other-pane', title: 'Focus next pane', group: 'panes', icon: ArrowLeftRight, keywords: 'split switch other tile', when: panes, run: (api) => api.focusNextPane() },
  { id: 'focus-pane-left', title: 'Focus pane on the left', group: 'panes', shortcut: keysFor('pane.focus-left'), icon: ArrowLeft, keywords: 'split tile go', when: (ctx) => panes(ctx) && ctx.paneWays.includes('left'), run: (api) => api.focusPane('left') },
  { id: 'focus-pane-right', title: 'Focus pane on the right', group: 'panes', shortcut: keysFor('pane.focus-right'), icon: ArrowRight, keywords: 'split tile go', when: (ctx) => panes(ctx) && ctx.paneWays.includes('right'), run: (api) => api.focusPane('right') },
  { id: 'focus-pane-up', title: 'Focus pane above', group: 'panes', shortcut: keysFor('pane.focus-up'), icon: ArrowUp, keywords: 'split tile go top', when: (ctx) => panes(ctx) && ctx.paneWays.includes('up'), run: (api) => api.focusPane('up') },
  { id: 'focus-pane-down', title: 'Focus pane below', group: 'panes', shortcut: keysFor('pane.focus-down'), icon: ArrowDown, keywords: 'split tile go bottom', when: (ctx) => panes(ctx) && ctx.paneWays.includes('down'), run: (api) => api.focusPane('down') },
  { id: 'swap-panes', title: 'Swap panes', group: 'panes', shortcut: keysFor('pane.swap'), icon: ArrowRightLeft, keywords: 'split exchange switch move left right top bottom next tile', when: panes, run: (api) => api.swapPanes() },
  { id: 'stack-panes', title: 'Stack panes', group: 'panes', shortcut: keysFor('pane.orientation'), icon: Rows2, keywords: 'split layout orientation direction flip vertical rows above below tile', when: (ctx) => panes(ctx) && ctx.splitDirection === 'row', run: (api) => api.flipSplit() },
  { id: 'panes-side-by-side', title: 'Show panes side by side', group: 'panes', shortcut: keysFor('pane.orientation'), icon: Columns2, keywords: 'split layout orientation direction flip horizontal columns left right tile', when: (ctx) => panes(ctx) && ctx.splitDirection === 'column', run: (api) => api.flipSplit() },
  { id: 'close-pane', title: 'Close this pane', group: 'panes', shortcut: keysFor('pane.close'), icon: X, keywords: 'split tile', when: panes, run: (api) => api.closePane() },
  { id: 'close-other-panes', title: 'Close other panes', group: 'panes', shortcut: keysFor('pane.close-other'), icon: PanelsTopLeft, keywords: 'split tile only keep', when: panes, run: (api) => api.closeOtherPanes() },

  // New session is on screen

  { id: 'toggle-worktree', title: 'Toggle worktree', group: 'new-session', icon: FolderGit2, keywords: 'isolated checkout', when: (ctx) => !!ctx.newSession?.canWorktree, run: (api) => api.newSessionRequest('toggle-worktree') },
  { id: 'save-defaults', title: 'Save as project default', group: 'new-session', icon: Save, keywords: 'model effort mode', when: (ctx) => !!ctx.newSession?.canSaveDefaults, run: (api) => api.newSessionRequest('save-defaults') },
  { id: 'catch-up', title: 'Update from remote', group: 'new-session', icon: CloudDownload, keywords: 'git pull fetch sync latest', when: (ctx) => !!ctx.newSession?.canCatchUp, run: (api) => api.newSessionRequest('catch-up') },

  // Settings is open: its pages, in the order of its menu
  ...SETTINGS_SECTIONS.map(
    ({ id, label, icon }): PaletteCommand => ({
      id: `settings-${id}`,
      title: `Settings: ${label}`,
      group: 'settings',
      icon,
      keywords: 'preferences page',
      when: (ctx) => ctx.view === 'settings' && ctx.settingsSection !== id && settingsPageShown(id, { browser: !!ctx.browser }),
      run: (api) => api.openSettings(id),
    }),
  ),
];

/** "Run: <action>" for each of the open session's project actions, with its shortcut. */
export function actionCommands(ctx: PaletteContext): PaletteCommand[] {
  return ctx.actions.map((action) => ({
    id: `action:${action.id}`,
    title: `Run: ${action.name}`,
    group: 'actions',
    shortcut: action.shortcut ?? undefined,
    icon: ACTION_ICON[action.icon] ?? Square,
    keywords: 'project action',
    when: hasSession,
    run: (api) => api.runAction(action.id),
  }));
}

/** "Prompt: <name>" for each saved prompt the message box on screen can use. */
export function promptCommands(ctx: PaletteContext): PaletteCommand[] {
  return ctx.prompts.map((prompt) => ({
    id: `prompt:${prompt.scope.kind}:${prompt.id}`,
    title: `Prompt: ${prompt.name}`,
    group: 'general',
    icon: Bookmark,
    keywords: 'saved prompt template snippet',
    when: (c) => c.composer !== null,
    run: (api) => api.usePrompt(prompt.scope, prompt.id),
  }));
}

/** "Theme: <name>" for each theme but the one in use. */
export function themeCommands(ctx: PaletteContext): PaletteCommand[] {
  return ctx.themes.map((theme) => ({
    id: `theme:${theme.id}`,
    title: `Theme: ${theme.name}`,
    group: 'general',
    icon: Palette,
    keywords: 'colours colors appearance',
    when: (c) => c.themeId !== theme.id,
    run: (api) => api.selectTheme(theme.id),
  }));
}

/** "Project: <name>" for each of your projects, opening its page (not the one already on screen). */
export function projectCommands(ctx: PaletteContext): PaletteCommand[] {
  return ctx.projects.map((project) => ({
    id: `project:${project.root}`,
    title: `Project: ${project.name}`,
    group: 'general',
    icon: Folder,
    keywords: 'open page sessions worktrees actions defaults',
    when: (c) => !(c.view === 'project' && c.currentProject?.root === project.root),
    run: (api) => api.openProject(project.root),
  }));
}

/** For each companion (#424): "Go to <name>" opens its session, "Message <name>" puts the cursor in its message box. */
export function companionCommands(ctx: PaletteContext): PaletteCommand[] {
  return ctx.companions.flatMap((companion) => [
    { id: `go-to-companion:${companion.id}`, title: `Go to ${companion.name}`, group: 'general' as const, icon: Bot, keywords: 'companion agent assistant open', when: always, run: (api: PaletteApi) => api.openCompanion(companion.id, false) },
    { id: `companion-phone-app:${companion.id}`, title: `Use ${companion.name} as an app on your phone…`, group: 'general' as const, icon: Smartphone, keywords: 'companion mobile home screen icon standalone install iphone android', when: always, run: (api: PaletteApi) => api.companionPhoneApp(companion.id) },
    { id: `message-companion:${companion.id}`, title: `Message ${companion.name}`, group: 'general' as const, icon: Bot, keywords: 'companion agent assistant ask send tell', when: always, run: (api: PaletteApi) => api.openCompanion(companion.id, true) },
  ]);
}

/** For each connected computer: "New session on <name>…" (New session with it picked in Run on), "Show only <name>" and "Show <name>" (its page). */
export function computerCommands(ctx: PaletteContext): PaletteCommand[] {
  return ctx.computers.flatMap((computer) => [
    {
      id: `new-session-on:${computer.id}`,
      title: `New session on ${computer.name}…`,
      group: 'general' as const,
      icon: Monitor,
      keywords: 'start run remote other computer machine',
      when: always,
      run: (api: PaletteApi) => api.newSessionOn(computer.id),
    },
    {
      id: `show-only:${computer.id}`,
      title: `Show only ${computer.name}`,
      group: 'general' as const,
      icon: Monitor,
      keywords: 'filter sidebar sessions computer remote',
      when: always,
      run: (api: PaletteApi) => api.showOnlyComputer(computer.id),
    },
    {
      id: `show-computer:${computer.id}`,
      title: `Show ${computer.name}`,
      group: 'general' as const,
      icon: Monitor,
      keywords: 'page computer remote other machine linked sessions agents',
      when: always,
      run: (api: PaletteApi) => api.openComputer(computer.id),
    },
  ]);
}

/**
 * Every command that can show here, before matching what is typed. In a pop-out the ones that make no sense there
 * (`popoutCommands.ts`) are left out, whatever their `when()` says.
 */
export function visibleCommands(ctx: PaletteContext, commands: readonly PaletteCommand[] = COMMANDS): PaletteCommand[] {
  return [...commands, ...actionCommands(ctx), ...promptCommands(ctx), ...themeCommands(ctx), ...projectCommands(ctx), ...computerCommands(ctx), ...companionCommands(ctx)].filter(
    (command) => (!ctx.popout || popoutClass(command.id) !== 'hide') && command.when(ctx),
  );
}

/** A command as a row: its title for this context, and which letters matched what was typed. */
export interface RankedCommand {
  command: PaletteCommand;
  title: string;
  indices: number[];
}

export interface CommandSection {
  id: string;
  label: string;
  items: RankedCommand[];
}

/** How many recently used commands are remembered (in memory, for this window). */
export const RECENT_LIMIT = 5;

/** `id` moved to the front of the recently used list. */
export function rememberIn(recent: readonly string[], id: string, limit = RECENT_LIMIT): string[] {
  return [id, ...recent.filter((other) => other !== id)].slice(0, limit);
}

let recentIds: string[] = [];
/** The commands used most recently in this window, newest first. */
export const recentCommands = (): readonly string[] => recentIds;
export function rememberCommand(id: string): void {
  recentIds = rememberIn(recentIds, id);
}

/**
 * The palette's command list. With nothing typed: the groups for where you are first (This session,
 * Git, Project actions, Terminal, …), then recently used, then the rest. With a query: the best
 * matches by title (or keywords, a little lower), ties going to the commands for where you are.
 */
export function arrangeCommands(commands: readonly PaletteCommand[], ctx: PaletteContext, recent: readonly string[], query: string): CommandSection[] {
  const rank = (command: PaletteCommand): RankedCommand => ({ command, title: titleOf(command, ctx), indices: [] });
  if (query.trim()) {
    const contextFirst = (command: PaletteCommand) => (command.group === 'general' ? 1 : 0);
    const matches = commands
      .map((command) => {
        const title = titleOf(command, ctx);
        const byTitle = fuzzyMatch(query, title);
        const byKeywords = command.keywords ? fuzzyMatch(query, command.keywords) : null;
        const keywordScore = byKeywords ? byKeywords.score - 2 : -Infinity;
        const score = Math.max(byTitle?.score ?? -Infinity, keywordScore);
        return { command, title, score, indices: byTitle && byTitle.score >= keywordScore ? byTitle.indices : [] };
      })
      .filter((match) => match.score > -Infinity)
      .sort((a, b) => b.score - a.score || contextFirst(a.command) - contextFirst(b.command));
    return matches.length ? [{ id: 'matches', label: 'Commands', items: matches.map(({ command, title, indices }) => ({ command, title, indices })) }] : [];
  }
  const sections: CommandSection[] = [];
  const shown = new Set<string>();
  for (const group of CONTEXT_GROUPS) {
    const items = commands.filter((command) => command.group === group);
    if (items.length === 0) continue;
    items.forEach((command) => shown.add(command.id));
    sections.push({ id: group, label: GROUP_LABEL[group], items: items.map(rank) });
  }
  const byId = new Map(commands.map((command) => [command.id, command]));
  const recentItems = recent.flatMap((id) => (byId.has(id) && !shown.has(id) ? [byId.get(id)!] : []));
  recentItems.forEach((command) => shown.add(command.id));
  if (recentItems.length) sections.push({ id: 'recent', label: 'Recently used', items: recentItems.map(rank) });
  const rest = commands.filter((command) => !shown.has(command.id));
  if (rest.length) sections.push({ id: 'general', label: GROUP_LABEL.general, items: rest.map(rank) });
  return sections;
}

