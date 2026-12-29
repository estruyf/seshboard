import { currentPlatform } from "./platform.ts";

/** Keys that can't be written as themselves in the `+`-joined form. */
const NAMED_KEYS: Record<string, string> = { "+": "plus", " ": "space" };

/**
 * Shortcuts follow the platform: the registry's `mod` is ⌘ on macOS and Ctrl elsewhere, and keys show as glyphs
 * (`⌘⇧P`) on macOS and as words (`Ctrl+Shift+P`) elsewhere. Read when called, so tests can switch platforms.
 */
const isMac = () => currentPlatform() === "darwin";

/** The platform's main modifier is down: ⌘ on macOS, Ctrl elsewhere. For handlers that check keys by hand. */
export const modKey = (event: { metaKey: boolean; ctrlKey: boolean }) =>
  isMac() ? event.metaKey : event.ctrlKey;

/**
 * In the terminal, which keys are Seshboard's rather than the shell's: ⌘ keys on macOS, where the shell has ⌃ and
 * ⌥; Ctrl+Shift keys elsewhere, where Ctrl+R, Ctrl+C and the rest are the shell's (as in Windows Terminal and VS Code).
 */
export const appKeyInTerminal = (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) =>
  isMac() ? event.metaKey : event.ctrlKey && event.shiftKey;

/** The order modifiers are written in, as `shortcutFromEvent` writes them. */
const MODIFIERS = ["cmd", "ctrl", "alt", "shift"];

/** `cmd+shift+p` from a key event, or null for a bare modifier press. */
export function shortcutFromEvent(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  key: string;
  code?: string;
}): string | null {
  if (["Meta", "Control", "Alt", "Shift"].includes(event.key)) return null;
  // Option changes the character on macOS (⌥P = π, ⌥1 = ¡, ⌥Space a no-break space); use the physical key instead.
  const raw =
    event.altKey && event.code?.startsWith("Key")
      ? event.code.slice(3).toLowerCase()
      : event.altKey && event.code?.startsWith("Digit")
        ? event.code.slice(5)
        : event.altKey && (event.code === "BracketLeft" || event.code === "BracketRight")
          ? (event.code === "BracketLeft" ? "[" : "]")
          : event.code === "Space"
            ? " "
            : event.key.toLowerCase();
  const key = NAMED_KEYS[raw] ?? raw;
  return [
    event.metaKey && "cmd",
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.shiftKey && "shift",
    key,
  ]
    .filter(Boolean)
    .join("+");
}

/**
 * A stored shortcut in today's form. Earlier versions saved `+` and Space as themselves
 * (`cmd+shift++`, `cmd+ `), which can't be split on `+`; those read as `plus` and `space`.
 */
export function normalizeShortcut(shortcut: string): string {
  if (shortcut === "+" || shortcut.endsWith("++"))
    return `${shortcut.slice(0, -1)}plus`;
  if (shortcut === " " || shortcut.endsWith("+ "))
    return `${shortcut.slice(0, -1)}space`;
  // The registry writes the main modifier as `mod`: ⌘ on macOS, Ctrl elsewhere.
  if (isMac()) return shortcut.replace(/(^|\+)mod(?=\+)/g, "$1cmd");
  // Elsewhere ⌘ is Ctrl too: a shortcut saved on a Mac (a shared project action) says `cmd`, and the Windows key
  // belongs to Windows. A modifier written twice that way counts once.
  const parts = shortcut.split("+").map((part, i, all) => (i < all.length - 1 && (part === "mod" || part === "cmd") ? "ctrl" : part));
  const key = parts.pop()!;
  return [...MODIFIERS.filter((m) => parts.includes(m)), key].join("+");
}

const MAC_GLYPHS: Record<string, string> = {
  cmd: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
  enter: "↩",
  backspace: "⌫",
  escape: "Esc",
  plus: "+",
  space: "Space",
  tab: "⇥",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

/** Keys as Windows and Linux write them, joined with `+`: `Ctrl+Shift+P`. */
const WORDS: Record<string, string> = {
  ...MAC_GLYPHS,
  cmd: "Win",
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  enter: "Enter",
  backspace: "Backspace",
  tab: "Tab",
};

const keyNames = () => (isMac() ? MAC_GLYPHS : WORDS);

/** `cmd+shift+p` as the platform shows it: `⌘⇧P` on macOS, `Ctrl+Shift+P` elsewhere. */
export function formatShortcut(shortcut: string): string {
  const names = keyNames();
  return normalizeShortcut(shortcut)
    .split("+")
    .map((part) => names[part] ?? part.toUpperCase())
    .join(isMac() ? "" : "+");
}

/** macOS key glyphs in text, and the words for them elsewhere. */
const GLYPH_WORDS: Array<[RegExp, string]> = [
  [/[⌘⌃]/g, "Ctrl+"],
  [/⌥/g, "Alt+"],
  [/⇧/g, "Shift+"],
  [/[↵↩]/g, "Enter"],
  [/⌫/g, "Backspace"],
  [/⇥/g, "Tab"],
];

/**
 * Keys written as macOS glyphs (`⌘⇧L`, `⌥-click`, a hint such as `⌘⌫`) as this platform writes them: unchanged
 * on macOS, `Ctrl+Shift+L`, `Alt+click`, `Ctrl+Backspace` elsewhere.
 */
export function localizeKeys(text: string): string {
  if (isMac()) return text;
  let out = text;
  for (const [glyph, word] of GLYPH_WORDS) out = out.replace(glyph, word);
  // Only the words added above are tidied: hints also carry names and paths (`src/c++`, `repo+`) that stay as written.
  return out
    .replace(/(Ctrl\+)+/g, "Ctrl+")
    .replace(/\b(Ctrl|Alt|Shift)\+-click/g, "$1+click")
    .replace(/\b(Ctrl|Alt|Shift)\+(?=$|[\s·,.;:)])/g, "$1");
}

const ARIA_KEYS: Record<string, string> = {
  cmd: "Meta",
  ctrl: "Control",
  alt: "Alt",
  shift: "Shift",
  enter: "Enter",
  backspace: "Backspace",
  escape: "Escape",
  plus: "Plus",
  space: "Space",
  tab: "Tab",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
};

/** `cmd+shift+p` as `aria-keyshortcuts` spells it (`Meta+Shift+P`), so VoiceOver can announce an action's shortcut. */
export function ariaShortcut(shortcut: string): string {
  return normalizeShortcut(shortcut)
    .split("+")
    .map(
      (part) =>
        ARIA_KEYS[part] ?? (part.length === 1 ? part.toUpperCase() : part),
    )
    .join("+");
}

/** Modifiers, then a named key (`enter`, `p`, `1`) or one ASCII punctuation character other than `+` (`,`, `\`). */
const STORED =
  /^(?:(?:cmd|mod|ctrl|alt|shift)\+)*(?:[a-z0-9]+|[!-*,-\/:-@\[-`{-~])$/;

/** A stored shortcut (`cmd+enter`, `escape`, `cmd+,`) as opposed to glyphs typed for display (`⌘↵`, `Esc`). */
export const isStoredShortcut = (keys: string) =>
  STORED.test(normalizeShortcut(keys));

const GLYPH_MODIFIERS: Record<string, string> = {
  "⌘": "cmd",
  "⌃": "ctrl",
  "⌥": "alt",
  "⇧": "shift",
};
const GLYPH_KEYS: Record<string, string> = {
  "↵": "enter",
  "↩": "enter",
  "⌫": "backspace",
  esc: "escape",
  "↑": "arrowup",
  "↓": "arrowdown",
  "+": "plus",
  "⇥": "tab",
};

/**
 * Glyphs as people read them (`⌘↵`, `⌘⇧H`, `Esc`) back to the stored form (`cmd+enter`, `cmd+shift+h`,
 * `escape`), so a button that shows `⌘↵` can also announce it. A stored shortcut comes back in today's form.
 */
export function storedShortcut(keys: string): string {
  if (isStoredShortcut(keys)) return normalizeShortcut(keys);
  const parts: string[] = [];
  let rest = keys;
  while (rest && GLYPH_MODIFIERS[rest[0]!]) {
    parts.push(GLYPH_MODIFIERS[rest[0]!]!);
    rest = rest.slice(1);
  }
  const key = rest.toLowerCase();
  if (key) parts.push(GLYPH_KEYS[key] ?? key);
  return parts.join("+");
}

/** What a `<kbd>` shows for either form: a stored shortcut is formatted, glyphs are written the platform's way. */
export const shortcutGlyphs = (keys: string) =>
  isStoredShortcut(keys) ? formatShortcut(keys) : localizeKeys(keys);

/** Whether two stored shortcuts are the same keys, reading older forms the way they are read today. */
export const sameShortcut = (a: string, b: string) =>
  normalizeShortcut(a) === normalizeShortcut(b);

// The registry: every shortcut Seshboard has, in one place. Handlers ask `matches(event, id)`, buttons
// show `keysFor(id)`, the command palette, the shortcuts sheet (⌘/), the actions editor's reserved keys
// and the README table all read from here, so a key is written down once.

/** Where you are, for `when()`. Built from the stores (and where focus was) when the shortcuts sheet opens. */
export interface ShortcutContext {
  view: "home" | "new-session" | "session" | "settings" | "projects" | "project" | "usage" | "upcoming" | "triggers" | "activity" | "browser";
  /** A session is open in the session view. */
  session: boolean;
  /** Claude is working, or waiting for you, in that session. */
  running: boolean;
  /** Claude Code has a command or an agent in the foreground that Run in background can send away. */
  canBackground?: boolean;
  /** A permission or question card is waiting for an answer. */
  pending: "permission" | "question" | null;
  /** The open session's catch-up: in full (the banner), folded into its strip, or none. */
  catchUp: "full" | "strip" | null;
  /** Sessions picked in the sidebar. */
  selection: number;
  /** More than one pane open (sessions side by side or stacked). */
  split: boolean;
  /** The session's branch is behind its upstream, so it can be pulled. */
  behind: boolean;
  /** Where keyboard focus was. */
  focus: "terminal" | "composer" | "other";
  terminal: { open: boolean; maximized: boolean; actionRunning: boolean };
}

export type ShortcutSection =
  | "general"
  | "sessions"
  | "session"
  | "composer"
  | "permissions"
  | "catch-up"
  | "actions"
  | "new-session"
  | "settings"
  | "usage"
  | "projects";

/** The sections' headings, in the sheet and the README. */
export const SECTION_TITLES: Record<ShortcutSection, string> = {
  general: "General",
  sessions: "Sessions and sidebar",
  session: "In a session",
  composer: "Message box",
  permissions: "Permissions and questions",
  "catch-up": "Catch-up",
  actions: "Project actions",
  "new-session": "New session",
  usage: "Usage",
  settings: "Settings",
  projects: "Projects",
};

/** Where focus has to be for a key to do this. Two shortcuts on the same keys in different places don't collide. */
export type ShortcutPlace = "sidebar" | "find" | "composer" | "terminal" | "upnext" | "view" | "reading" | "tab" | "rail" | "files" | "text" | "actions" | "order" | "agent-page";

export interface ShortcutDef {
  id: string;
  /**
   * Alternatives, each in the stored form (`mod+shift+p`, `mod` being ⌘). `mod+1..9` is a range, `mod+q mod+q`
   * a sequence (press it twice), `alt+click` a click and `middleclick` a click with the middle button.
   */
  keys: readonly string[];
  /** What it does, as the sheet and the README say it. */
  action: string;
  section: ShortcutSection;
  /** When it works, in a few words under the action ("While Claude is working"). */
  context?: string;
  /** Something more to know, after the context. */
  note?: string;
  /** Whether it works right now; always, when left out. */
  when?(ctx: ShortcutContext): boolean;
  /** Only while focus is there. */
  where?: ShortcutPlace;
  /** A menu bar item in main handles it, so it never reaches the page. */
  menu?: true;
  /** Not in `reservedShortcuts()`: it works where project actions don't run, so an action may use the keys. */
  reserve?: false;
}

const inSession = (ctx: ShortcutContext) =>
  ctx.view === "session" && ctx.session;
/** ⌘J has a terminal to show: the session's, or outside a session (Settings too) the window's own. */
const withTerminal = (ctx: ShortcutContext) =>
  inSession(ctx) || ctx.view !== "session";
const inMessageBox = (ctx: ShortcutContext) =>
  inSession(ctx) || ctx.view === "new-session";
/** A catch-up is on screen; folded into its strip, only Space, ↩ and S work. */
const withCatchUp = (ctx: ShortcutContext) => inSession(ctx) && ctx.catchUp !== null;
const catchUpCard = (ctx: ShortcutContext) => inSession(ctx) && ctx.catchUp === "full";
/** The Projects view: the list of projects and the open one. */
const inProjects = (ctx: ShortcutContext) => ctx.view === "projects" || ctx.view === "project";

export const SHORTCUTS = [
  // General
  {
    id: "session.new",
    keys: ["mod+n"],
    action: "New session",
    section: "general",
  },
  {
    id: "session.question",
    keys: ["mod+shift+n"],
    action: "Quick question (no project)",
    section: "general",
  },
  {
    id: "session.new-from-selection",
    keys: ["mod+alt+n"],
    action: "New session from the selected text",
    section: "general",
    context: "With text selected in a conversation, a file or the terminal",
    note: "New session opens with the text quoted. Nothing starts until you send",
  },
  {
    id: "palette.commands",
    keys: ["mod+k", "mod+shift+p"],
    action: "Command palette",
    section: "general",
    context: "In the terminal ⌘K clears it, so use ⌘⇧P",
  },
  {
    id: "palette.goto",
    keys: ["mod+p"],
    action: "Go to a session or project",
    section: "general",
    note: "⌥↩ opens a session beside this one",
  },
  {
    id: "search",
    keys: ["mod+shift+f"],
    action: "Search all conversations",
    section: "general",
  },
  { id: "home", keys: ["mod+shift+h"], action: "Home", section: "general" },
  {
    id: "nav.back",
    keys: [],
    action: "Go back",
    section: "general",
    note: "No key by default: use the title bar's Back, the mouse's back button, or the command palette",
  },
  {
    id: "nav.forward",
    keys: [],
    action: "Go forward",
    section: "general",
    note: "No key by default: use the title bar's Forward, the mouse's forward button, or the command palette",
  },
  {
    id: "home.pick",
    keys: ["mod+1..9"],
    action: "Start in a project",
    section: "general",
    context: "On Home",
    note: "With what you typed in the start box as the prompt",
    when: (ctx) => ctx.view === "home" && ctx.focus !== "terminal",
    reserve: false,
  },
  {
    id: "upcoming",
    keys: ["mod+shift+y"],
    action: "Upcoming: queued and scheduled",
    section: "general",
  },
  {
    id: "triggers",
    keys: ["mod+alt+t"],
    action: "Triggers: every trigger and its switches",
    section: "general",
  },
  {
    id: "activity",
    keys: ["mod+shift+t"],
    action: "Activity: what you did per day",
    section: "general",
    // In the Browser view (and in a page) ⌘⇧T reopens the closed tab, as in a browser.
    when: (ctx) => ctx.view !== "browser",
  },
  {
    id: "usage.open",
    keys: [],
    action: "Open usage",
    section: "general",
    note: "No key by default: use the command palette, or click a usage bar",
  },
  {
    id: "settings",
    keys: ["mod+,"],
    action: "Settings",
    section: "general",
    menu: true,
  },
  {
    id: "shortcuts",
    keys: ["mod+/"],
    action: "Keyboard shortcuts",
    section: "general",
  },
  {
    id: "view.minimal",
    keys: ["mod+shift+."],
    action: "Turn Minimal mode on or off",
    section: "general",
    note: "Shows less at once: one-line sessions, no chips, no counts",
  },
  {
    id: "dnd.toggle",
    keys: ["mod+alt+d"],
    action: "Do not disturb for 1 hour, or turn it off",
    section: "general",
    note: "Holds notifications, sounds, the Dock and phone pushes. Sessions keep running",
  },
  // The menu bar's panel (its own window): never in the main window, so they don't count there.
  {
    id: "menubar.start",
    keys: ["mod+enter"],
    action: "Start new work in the background",
    section: "general",
    context: "In the menu bar's panel",
    when: () => false,
  },
  {
    id: "menubar.open",
    keys: ["mod+0"],
    action: "Open Seshboard",
    section: "general",
    context: "In the menu bar's panel",
    when: () => false,
    menu: true,
  },
  // The quick start panel (its own window, opened by a global shortcut): never in the main window, so they don't
  // count there, and project actions may use the panel's keys. The global shortcut itself stays reserved.
  {
    id: "quickstart.open",
    keys: ["ctrl+alt+space"],
    action: "Quick start: start a session from any app",
    section: "general",
    context: "In any app",
    note: "Change it in Settings › General › Quick start",
    when: () => false,
  },
  {
    id: "quickstart.start",
    keys: ["enter"],
    action: "Start the session in the background",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.start-open",
    keys: ["mod+enter"],
    action: "Start it and open Seshboard",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.actions",
    keys: ["mod+k"],
    action: "Quick start actions",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.pick",
    keys: ["mod+1..9"],
    action: "Pick a project",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.worktree",
    keys: ["mod+w"],
    action: "Start in a new worktree",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.model",
    keys: ["mod+m"],
    action: "Change the model",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.mode",
    keys: ["shift+tab"],
    action: "Change the permission mode",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.profile",
    keys: ["mod+p"],
    action: "Change the profile",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.paste",
    keys: ["mod+v"],
    action: "Attach the clipboard",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.screenshot",
    keys: ["mod+shift+s"],
    action: "Take a screenshot and attach it",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.clear-images",
    keys: ["mod+shift+backspace"],
    action: "Remove all attached images",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.later",
    keys: ["mod+l"],
    action: "Add to Later instead",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quickstart.open-started",
    keys: ["mod+o"],
    action: "Open the new session",
    section: "general",
    context: "In the quick start panel",
    when: () => false,
    reserve: false,
  },
  {
    id: "quit",
    keys: ["mod+q mod+q"],
    action: "Quit",
    section: "general",
    context: "Seshboard asks first",
    note: "Press once if you turned that off",
    menu: true,
  },

  // Sessions and sidebar
  {
    id: "sidebar.toggle",
    keys: ["mod+b"],
    action: "Open or close the panel",
    section: "sessions",
  },
  {
    id: "session.next",
    keys: ["ctrl+tab"],
    action: "Next session",
    section: "sessions",
    context: "In the sidebar's order",
  },
  {
    id: "session.previous",
    keys: ["ctrl+shift+tab"],
    action: "Previous session",
    section: "sessions",
    context: "In the sidebar's order",
  },
  {
    id: "session.next-needs-you",
    keys: ["mod+shift+u"],
    action: "Next session that needs you",
    section: "sessions",
  },
  {
    id: "session.next-waiting",
    keys: [],
    action: "Go to the next waiting session",
    section: "sessions",
    context: "The one that waited longest",
    note: "No key by default: use the line under the conversation after you answer, or the command palette",
  },
  {
    id: "session.new-window",
    keys: ["mod+alt+o"],
    action: "Pop out this session into its own window",
    section: "sessions",
    context: "In a session",
    note: "Closing that window puts nothing away: the session keeps running",
    when: (ctx) => ctx.view === "session" && ctx.session,
  },
  {
    id: "sidebar.move",
    keys: ["arrowup", "arrowdown"],
    action: "Move through sessions",
    section: "sessions",
    context: "In the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.select",
    keys: ["mod+click", "shift+click", "shift+arrowup", "shift+arrowdown"],
    action: "Select several sessions",
    section: "sessions",
    context: "In the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.select-group",
    keys: ["mod+a"],
    action: "Select every session in the group",
    section: "sessions",
    context: "In the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.clear-selection",
    keys: ["escape"],
    action: "Clear the selection",
    section: "sessions",
    context: "While sessions are selected",
    when: (ctx) => ctx.selection > 0,
    where: "sidebar",
  },
  {
    id: "sidebar.rename",
    keys: ["f2"],
    action: "Rename the session",
    section: "sessions",
    context: "In the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.delete",
    keys: ["mod+backspace"],
    action: "Delete the session",
    section: "sessions",
    context: "In the sidebar, to the Trash",
    where: "sidebar",
  },
  {
    id: "sidebar.open-beside",
    keys: ["alt+click"],
    action: "Open beside the current session",
    section: "sessions",
    context: "In the sidebar",
    note: "Dragging the session onto a pane opens it there",
    where: "sidebar",
  },
  {
    id: "sidebar.archive",
    keys: ["middleclick"],
    action: "Mark a finished session done",
    section: "sessions",
    context: "In the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.quick-archive",
    keys: ["e"],
    action: "Mark the session done, or reopen it",
    section: "sessions",
    context: "In the sidebar, on the focused or hovered session",
    note: "A working session asks first",
    where: "sidebar",
  },
  {
    id: "sidebar.quick-read",
    keys: ["u"],
    action: "Mark the session read or unread",
    section: "sessions",
    context: "In the sidebar, on the focused or hovered session",
    where: "sidebar",
  },
  {
    id: "sidebar.quick-pin",
    keys: ["p"],
    action: "Pin or unpin the session",
    section: "sessions",
    context: "In the sidebar, on the focused or hovered session",
    where: "sidebar",
  },
  {
    id: "sidebar.note",
    keys: ["n"],
    action: "Write what's left in the session",
    section: "sessions",
    context: "In the sidebar, on the focused or hovered session",
    note: "One line under its title. Empty clears it",
    where: "sidebar",
  },
  {
    id: "sidebar.remind",
    keys: ["l"],
    action: "Remind me about the session later",
    section: "sessions",
    context: "In the sidebar, on the focused or hovered session, or the picked ones",
    note: "It leaves the list until then, and comes back under Reminders",
    where: "sidebar",
  },
  {
    id: "sidebar.undo",
    keys: ["mod+z"],
    action: "Undo the last quick action",
    section: "sessions",
    context: "In the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.section-toggle",
    keys: ["arrowleft", "arrowright"],
    action: "Close or open a section, or a pipeline's steps",
    section: "sessions",
    context: "On a section header or a pipeline's row in the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.sections-all",
    keys: ["alt+click"],
    action: "Close or open every section",
    section: "sessions",
    context: "On a section header in the sidebar",
    where: "sidebar",
  },
  {
    id: "sidebar.fold-projects",
    keys: ["mod+alt+["],
    action: "Collapse or expand all projects",
    section: "sessions",
    context: "While the sidebar groups sessions by project",
  },
  {
    id: "queue.start",
    keys: ["mod+enter"],
    action: "Start a queued item now",
    section: "sessions",
    context: "On a queued item, in the sidebar or Home",
    where: "sidebar",
  },
  {
    id: "queue.edit",
    keys: ["mod+e"],
    action: "Edit a queued item in New session",
    section: "sessions",
    context: "On a queued item, in the sidebar or Home",
    where: "sidebar",
  },
  {
    id: "queue.move",
    keys: ["alt+arrowup", "alt+arrowdown"],
    action: "Move a queued item up or down",
    section: "sessions",
    context: "On a queued item, in the sidebar or Home",
    where: "sidebar",
  },
  {
    id: "queue.move-top",
    keys: ["alt+shift+arrowup"],
    action: "Move a queued item to the top",
    section: "sessions",
    context: "On a queued item, in the sidebar or Home",
    where: "sidebar",
  },
  {
    id: "companions.move",
    keys: ["alt+arrowup", "alt+arrowdown"],
    action: "Move a companion up or down",
    section: "sessions",
    context: "On a companion, in the sidebar",
    note: "Or drag it",
    where: "sidebar",
  },
  {
    id: "queue.remove",
    keys: ["backspace"],
    action: "Remove a queued item",
    section: "sessions",
    context: "On a queued item, in the sidebar or Home",
    note: "Undo puts it back",
    where: "sidebar",
  },
  {
    id: "upnext.edit",
    keys: ["enter"],
    action: "Edit a message in Up next",
    section: "session",
    context: "On a message in Up next, above the message box",
    note: "↑ in an empty message box edits the last one",
    when: (ctx) => inSession(ctx) && ctx.running,
    where: "upnext",
  },
  {
    id: "upnext.move",
    keys: ["alt+arrowup", "alt+arrowdown"],
    action: "Move a message in Up next up or down",
    section: "session",
    context: "On a message in Up next, above the message box",
    when: (ctx) => inSession(ctx) && ctx.running,
    where: "upnext",
  },
  {
    id: "upnext.remove",
    keys: ["backspace"],
    action: "Remove a message from Up next",
    section: "session",
    context: "On a message in Up next, above the message box",
    note: "Undo puts it back",
    when: (ctx) => inSession(ctx) && ctx.running,
    where: "upnext",
  },
  {
    id: "context-menu",
    keys: ["shift+f10"],
    action: "Open the context menu",
    section: "sessions",
    context: "On a session, project or file; or right-click",
  },
  {
    id: "pane.close",
    keys: ["mod+alt+w"],
    action: "Close this pane",
    section: "sessions",
    context: "With more than one pane open",
    note: "The panes next to it take its space",
    when: (ctx) => ctx.split,
  },
  {
    id: "pane.close-other",
    keys: ["mod+\\"],
    action: "Close the other panes",
    section: "sessions",
    context: "With more than one pane open",
    note: "Keeps the pane you are in",
    when: (ctx) => ctx.split,
  },
  {
    id: "pane.focus-left",
    keys: ["mod+alt+arrowleft"],
    action: "Go to the pane on the left",
    section: "sessions",
    context: "With more than one pane open",
    when: (ctx) => ctx.split,
  },
  {
    id: "pane.focus-right",
    keys: ["mod+alt+arrowright"],
    action: "Go to the pane on the right",
    section: "sessions",
    context: "With more than one pane open",
    when: (ctx) => ctx.split,
  },
  {
    id: "pane.focus-up",
    keys: ["mod+alt+arrowup"],
    action: "Go to the pane above",
    section: "sessions",
    context: "With more than one pane open",
    when: (ctx) => ctx.split,
  },
  {
    id: "pane.focus-down",
    keys: ["mod+alt+arrowdown"],
    action: "Go to the pane below",
    section: "sessions",
    context: "With more than one pane open",
    when: (ctx) => ctx.split,
  },
  {
    id: "pane.swap",
    keys: ["mod+shift+x"],
    action: "Swap this pane with the next one",
    section: "sessions",
    context: "With more than one pane open",
    note: "Dragging a pane's header onto the middle of another one does the same",
    when: (ctx) => ctx.split,
  },
  {
    id: "pane.orientation",
    keys: ["mod+shift+o"],
    action: "Stack this pane's split, or put it side by side",
    section: "sessions",
    context: "With more than one pane open",
    note: "Turns the panes this one sits in the other way",
    when: (ctx) => ctx.split,
  },

  // In a session
  {
    id: "read.toggle",
    keys: ["mod+alt+r"],
    action: "Read the last reply, or close reading mode",
    section: "session",
    context: "In a session",
    when: inSession,
  },
  {
    id: "text.select-all",
    keys: ["mod+a"],
    action: "Select all of the text you are in",
    section: "session",
    context: "In the conversation, reading mode and a file preview",
    note: "With this only that text is selected, so a copy has no colours. The conversation is drawn a screenful at a time: it selects the replies drawn.",
    where: "text",
  },
  {
    id: "read.previous",
    keys: ["arrowleft"],
    action: "Go to the previous reply",
    section: "session",
    context: "In reading mode",
    when: inSession,
    where: "reading",
    reserve: false,
  },
  {
    id: "read.next",
    keys: ["arrowright"],
    action: "Go to the next reply",
    section: "session",
    context: "In reading mode",
    when: inSession,
    where: "reading",
    reserve: false,
  },
  {
    id: "read.previous-heading",
    keys: ["k"],
    action: "Go to the previous heading",
    section: "session",
    context: "In reading mode",
    when: inSession,
    where: "reading",
    reserve: false,
  },
  {
    id: "read.next-heading",
    keys: ["j"],
    action: "Go to the next heading",
    section: "session",
    context: "In reading mode",
    when: inSession,
    where: "reading",
    reserve: false,
  },
  {
    id: "read.bigger",
    keys: ["=", "plus"],
    action: "Make the text bigger",
    section: "session",
    context: "In reading mode",
    when: inSession,
    where: "reading",
    reserve: false,
  },
  {
    id: "read.smaller",
    keys: ["-"],
    action: "Make the text smaller",
    section: "session",
    context: "In reading mode",
    when: inSession,
    where: "reading",
    reserve: false,
  },
  {
    id: "read.reply",
    keys: ["r"],
    action: "Reply with the selected text quoted",
    section: "session",
    context: "In reading mode",
    when: inSession,
    where: "reading",
    reserve: false,
  },
  {
    id: "find",
    keys: ["mod+f"],
    action: "Find in the conversation",
    section: "session",
    when: (ctx) => inSession(ctx) && ctx.focus !== "terminal",
  },
  {
    id: "find.next",
    keys: ["enter", "mod+g"],
    action: "Next match",
    section: "session",
    context: "In Find",
    when: inSession,
    where: "find",
  },
  {
    id: "find.previous",
    keys: ["shift+enter", "mod+shift+g"],
    action: "Previous match",
    section: "session",
    context: "In Find",
    when: inSession,
    where: "find",
  },
  {
    id: "transcript.prompt-previous",
    keys: ["mod+shift+arrowup"],
    action: "Previous prompt",
    section: "session",
    note: "Not in a text field that has text, where it selects to the start",
    when: (ctx) => inSession(ctx) && ctx.focus !== "terminal",
  },
  {
    id: "transcript.prompt-next",
    keys: ["mod+shift+arrowdown"],
    action: "Next prompt",
    section: "session",
    note: "After the last prompt, it goes to the end of the conversation",
    when: (ctx) => inSession(ctx) && ctx.focus !== "terminal",
  },
  {
    id: "transcript.run-send",
    keys: ["alt+click"],
    action: "Run a code block and give Claude its output",
    section: "session",
    context: "On a code block's Run button",
    note: "It runs in a tab of its own; when it ends, Claude gets the exit code and the end of what it printed",
    when: inSession,
  },
  {
    id: "transcript.file-link-other",
    keys: ["shift+click"],
    action: "Open a file link the other way",
    section: "session",
    context: "On a file in the conversation",
    note: "A click does what Settings › Conversation sets; this does the other",
    when: inSession,
  },
  {
    id: "files.toggle",
    keys: ["mod+alt+e"],
    action: "Show or hide Files",
    section: "session",
    when: inSession,
    note: "The project's files: browse, read and search them beside the conversation",
  },
  {
    id: "files.quick-open",
    keys: ["mod+alt+p"],
    action: "Quick open a file",
    section: "session",
    note: "Type part of a name; name:42 opens it at line 42. Outside a session, in the selected project",
  },
  {
    id: "files.search",
    keys: ["mod+alt+f"],
    action: "Search in files",
    section: "session",
    when: inSession,
    note: "With text selected in the viewer, it searches for that",
  },
  {
    id: "files.add-lines",
    keys: ["mod+alt+m"],
    action: "Add the selected lines, or the file, to the message",
    section: "session",
    context: "In the Files viewer",
    when: inSession,
    where: "files",
  },
  {
    id: "files.go-to-line",
    keys: ["mod+alt+l"],
    action: "Go to line",
    section: "session",
    context: "In the Files viewer",
    when: inSession,
  },
  {
    id: "files.find",
    keys: ["mod+f"],
    action: "Find in the file",
    section: "session",
    context: "In the Files viewer",
    when: inSession,
    where: "files",
  },
  {
    id: "files.save",
    keys: ["mod+s"],
    action: "Save the file you are editing",
    section: "session",
    context: "In the Files viewer, while editing",
    when: inSession,
    where: "files",
  },
  {
    id: "changes.toggle",
    keys: ["mod+shift+d"],
    action: "Show or hide Changes",
    section: "session",
    when: inSession,
  },
  {
    id: "changes.comment",
    keys: ["mod+shift+m"],
    action: "Comment on the selected lines",
    section: "session",
    context: "In a diff in Changes",
    note: "Or click a line number, and drag or Shift-click for more. Submit puts the comments in the message box",
    when: inSession,
  },
  {
    id: "agents.toggle",
    keys: ["mod+shift+k"],
    action: "Show or hide Agents",
    section: "session",
    when: inSession,
    note: "The agents Claude started in this session, beside the conversation",
  },
  {
    id: "commands.toggle",
    keys: ["mod+shift+e"],
    action: "Show or hide Commands",
    section: "session",
    when: inSession,
    note: "The commands Claude runs in the background, with their output",
  },
  {
    id: "rail.move",
    keys: ["alt+arrowup", "alt+arrowdown"],
    action: "Move a tool or an app on the rail up or down",
    section: "session",
    context: "On a button on the rail at the session's right edge",
    note: "Or drag it. A button moves only inside its group. The same keys move an item on the nav rail at the window's left edge",
    when: inSession,
    where: "rail",
  },
  {
    id: "actions.move",
    keys: ["alt+arrowleft", "alt+arrowright", "alt+arrowup", "alt+arrowdown"],
    action: "Move a project action",
    section: "session",
    context: "On an action above the message box (left or right), or in the list of the actions editor (up or down)",
    note: "Or drag it",
    when: inSession,
    where: "actions",
  },
  {
    id: "triggers.project-move",
    keys: ["alt+arrowup", "alt+arrowdown"],
    action: "Move a project in Settings › Triggers › Projects in order, or a model in Settings › Profiles › Models in the menu",
    section: "settings",
    context: "On a project's or a model's arrows in the list",
    note: "Or drag it",
    when: (ctx) => ctx.view === "settings",
    where: "order",
  },
  {
    id: "web.toggle",
    keys: ["mod+shift+b"],
    action: "Show or hide the session's browser",
    section: "session",
    when: inSession,
    note: "Your running dev server, or with the browser on any page, beside the conversation",
  },
  {
    id: "browser.view",
    keys: ["mod+shift+b"],
    action: "Browser: your tabs outside a session",
    section: "general",
    context: "Outside a session, with the browser on",
    when: (ctx) => !inSession(ctx),
  },
  {
    id: "browser.new-tab",
    keys: ["mod+t"],
    action: "New tab",
    section: "general",
    context: "In a session or the Browser view, with the browser on",
    when: (ctx) => inSession(ctx) || ctx.view === "browser",
  },
  {
    id: "browser.address",
    keys: ["mod+l"],
    action: "Go to the address bar",
    section: "general",
    context: "With a browser on screen",
    when: (ctx) => inSession(ctx) || ctx.view === "browser",
  },
  {
    id: "browser.find",
    keys: ["mod+f"],
    action: "Find in the page",
    section: "general",
    context: "While a page or its address bar has focus, or in the Browser view",
    when: (ctx) => inSession(ctx) || ctx.view === "browser",
    where: "tab",
  },
  {
    id: "browser.reopen-tab",
    keys: ["mod+shift+t"],
    action: "Reopen the closed tab",
    section: "general",
    context: "In the Browser view, or while a page has focus",
    note: "Elsewhere it opens Activity",
    when: (ctx) => ctx.view === "browser",
  },
  {
    id: "browser.move-tab",
    keys: ["alt+arrowup", "alt+arrowdown", "alt+arrowleft", "alt+arrowright"],
    action: "Move the tab up or down, or left or right",
    section: "general",
    context: "On a tab, in the Browser view's list or a session's tab strip",
    note: "Or drag it. Pinned tabs stay before the others",
    when: (ctx) => inSession(ctx) || ctx.view === "browser",
    where: "tab",
  },
  {
    id: "browser.close-tab",
    keys: ["mod+w"],
    action: "Close the tab",
    section: "general",
    context: "While a page or its address bar has focus",
  },
  {
    id: "browser.bookmark",
    keys: ["mod+d"],
    action: "Bookmark the page, or edit its bookmark",
    section: "general",
    context: "While a page or its address bar has focus",
  },
  {
    id: "browser.reload",
    keys: ["mod+r"],
    action: "Reload the page",
    section: "general",
    context: "With a browser page on screen",
    note: "The page on screen, wherever the focus is",
  },
  {
    id: "browser.hard-reload",
    keys: ["mod+shift+r"],
    action: "Hard reload the page",
    section: "general",
    context: "With a browser page on screen",
    note: "Skips the cache, so changed scripts, styles and pictures load fresh",
  },
  {
    id: "browser.history",
    keys: ["mod+y"],
    action: "Browser history",
    section: "general",
    context: "With a browser on screen",
    note: "The pages you opened, by day. In a session's browser it starts on that session's",
    when: (ctx) => inSession(ctx) || ctx.view === "browser",
  },
  {
    id: "browser.back",
    keys: ["mod+["],
    action: "Back in the page",
    section: "general",
    context: "While a page has focus",
  },
  {
    id: "browser.forward",
    keys: ["mod+]"],
    action: "Forward in the page",
    section: "general",
    context: "While a page has focus",
  },
  {
    id: "agent-page.give-back",
    keys: ["shift+escape"],
    action: "Give the page back to the agent",
    section: "session",
    context: "In a page on another computer you took over",
    note: "Other keys you press there, Esc and Tab too, go to the page",
    when: inSession,
    where: "agent-page",
  },
  {
    id: "ask.open",
    keys: [],
    action: "Ask about this session",
    section: "session",
    when: inSession,
    note: "No key by default: use the Ask button next to Send, the command palette, or /btw",
  },
  {
    id: "terminal.toggle",
    keys: ["mod+j", "ctrl+`"],
    action: "Show or hide the terminal",
    section: "general",
    when: withTerminal,
  },
  {
    id: "terminal.maximize",
    keys: ["mod+shift+j"],
    action: "Maximize or restore the terminal",
    section: "general",
    when: withTerminal,
  },
  {
    id: "terminal.restore",
    keys: ["escape"],
    action: "Restore the terminal",
    section: "session",
    context: "While it fills the view, outside the shell",
    when: (ctx) => withTerminal(ctx) && ctx.terminal.maximized,
    where: "terminal",
  },
  {
    id: "terminal.clear",
    keys: ["mod+k"],
    action: "Clear the terminal",
    section: "session",
    context: "In the terminal",
    when: (ctx) => withTerminal(ctx) && ctx.terminal.open,
    where: "terminal",
  },
  {
    id: "terminal.close-tab",
    keys: ["middleclick"],
    action: "Close a terminal tab",
    section: "session",
    context: "On the tab",
    when: (ctx) => withTerminal(ctx) && ctx.terminal.open,
    where: "terminal",
  },
  {
    id: "terminal.stop-action",
    keys: ["ctrl+c"],
    action: "Stop the action",
    section: "session",
    context: "In the terminal, while an action runs",
    when: (ctx) => withTerminal(ctx) && ctx.terminal.actionRunning,
    where: "terminal",
  },
  {
    id: "git.pull",
    keys: ["mod+shift+l"],
    action: "Pull",
    section: "session",
    context: "When the branch is behind",
    when: (ctx) => inSession(ctx) && ctx.behind,
  },
  {
    id: "pr.create",
    keys: ["mod+enter"],
    action: "Create the pull request",
    section: "session",
    context: "In Create pull request",
    when: inSession,
  },
  {
    id: "editor.open",
    keys: ["mod+o"],
    action: "Open the folder in your editor",
    section: "session",
    when: inSession,
  },
  {
    id: "memory.save",
    keys: ["mod+s"],
    action: "Save the memory or instructions you are editing",
    section: "general",
    context: "On a project's Memory tab, or Settings › Memory",
    when: (ctx) => ctx.view === "project" || ctx.view === "settings",
  },
  {
    id: "claude.stop",
    keys: ["escape escape"],
    action: "Stop Claude",
    section: "session",
    context: "While Claude is working",
    note: "Press once if you turned that off in Settings › Conversation",
    when: (ctx) => inSession(ctx) && ctx.running,
    where: "composer",
  },
  {
    id: "claude.background",
    // Ctrl+B as in the CLI on a Mac, where ⌘B is the sidebar; on Windows and Linux Ctrl+B is the sidebar (`mod+b`).
    get keys() {
      return isMac() ? ["ctrl+b"] : ["ctrl+alt+b"];
    },
    action: "Run in background",
    section: "session",
    context: "While Claude runs a command or an agent",
    note: "Sends it to the background and goes on, as Ctrl+B does in the terminal",
    when: (ctx) => inSession(ctx) && ctx.running && ctx.canBackground === true,
    where: "composer",
  },
  {
    id: "composer.send-now",
    keys: ["mod+shift+enter"],
    action: "Send now",
    section: "session",
    context: "While Claude is working",
    note: "Stops what Claude is doing so your message runs right away",
    when: (ctx) => inSession(ctx) && ctx.running,
    where: "composer",
  },
  {
    id: "composer.send-other",
    keys: ["alt+enter"],
    action: "Queue or steer, the other way",
    section: "session",
    context: "While Claude is working",
    note: "Does what Enter doesn't: steers when Enter queues, queues when Enter steers",
    when: (ctx) => inSession(ctx) && ctx.running,
    where: "composer",
  },
  {
    id: "mode.cycle",
    keys: ["shift+tab"],
    action: "Switch permission mode",
    section: "session",
    context: "In the message box",
    when: inSession,
    where: "composer",
  },

  // Message box
  {
    id: "composer.send",
    keys: ["enter", "mod+enter"],
    action: "Send",
    section: "composer",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.newline",
    keys: ["shift+enter"],
    action: "New line",
    section: "composer",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.commands",
    keys: ["/"],
    action: "Commands and skills",
    section: "composer",
    context: "At the start of the message",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.mention",
    keys: ["@"],
    action: "Mention a file",
    section: "composer",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.github",
    keys: ["#"],
    action: "Attach an issue or pull request",
    section: "composer",
    context: "At the start of a word, in a project on GitHub",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.github-new-session",
    keys: ["alt+enter"],
    action: "New session from it",
    section: "composer",
    context: "On an issue or pull request in the # list",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.add-context",
    keys: ["mod+shift+a"],
    action: "Add files as context",
    section: "composer",
    context: "Several at once; they show as chips",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.screenshot",
    keys: ["mod+shift+s"],
    action: "Take a screenshot and attach it",
    section: "composer",
    context: "Pick an area of the screen",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.take-reply",
    keys: ["tab"],
    action: "Put the suggested reply in the box",
    section: "composer",
    context: "In an empty box, after Claude's turn",
    note: "Turn suggested replies off in Settings › Conversation",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.next-blank",
    keys: ["tab"],
    action: "Next blank",
    section: "composer",
    context: "In a saved prompt",
    note: "After the last blank, on to the text under the prompt",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.previous-blank",
    keys: ["shift+tab"],
    action: "Previous blank",
    section: "composer",
    context: "In a saved prompt",
    note: "Backspace in an empty blank takes it out of the prompt",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "composer.history",
    keys: ["arrowup", "arrowdown"],
    action: "Bring back an earlier message",
    section: "composer",
    context: "At the start of your text",
    note: "Esc goes back to what you were typing",
    when: inMessageBox,
    where: "composer",
  },
  {
    id: "companion.reply-pick",
    keys: ["alt+arrowup", "alt+arrowdown"],
    action: "Highlight a message to reply to",
    section: "composer",
    context: "In a companion's chat, with the message box empty",
    note: "Esc takes the highlight off",
    when: inSession,
    where: "composer",
  },
  {
    id: "companion.reply",
    keys: ["r"],
    action: "Reply in thread",
    section: "composer",
    context: "In a companion's chat, with a message highlighted and the message box empty",
    note: "Opens the message's thread, with the text cursor in its box",
    when: inSession,
    where: "composer",
  },
  {
    id: "companion.thread-previous",
    keys: ["alt+arrowup", "k"],
    action: "Previous thread",
    section: "composer",
    context: "In a companion's chat, in the order of its messages",
    note: "K outside a text field; ⌥↑ in the thread's message box while it is empty",
    when: inSession,
    where: "view",
  },
  {
    id: "companion.thread-next",
    keys: ["alt+arrowdown", "j"],
    action: "Next thread",
    section: "composer",
    context: "In a companion's chat, in the order of its messages",
    note: "J outside a text field; ⌥↓ in the thread's message box while it is empty",
    when: inSession,
    where: "view",
  },
  {
    id: "companion.news-next",
    keys: ["alt+shift+arrowdown"],
    action: "Next thread with something new",
    section: "composer",
    context: "In a companion's chat, with the message box empty",
    note: "What needs your answer first, then new replies, each from the newest message up",
    when: inSession,
    where: "view",
  },

  // Permissions and questions
  {
    id: "permission.allow",
    keys: ["mod+enter", "ctrl+enter"],
    action: "Allow, or send your answers",
    section: "permissions",
    context: "When a card is waiting",
    when: (ctx) => inSession(ctx) && ctx.pending !== null,
  },
  {
    id: "permission.deny",
    keys: ["escape"],
    action: "Deny, or skip the question",
    section: "permissions",
    context: "When a card is waiting",
    when: (ctx) => inSession(ctx) && ctx.pending !== null,
  },
  {
    id: "permission.pick",
    keys: ["1..9"],
    action: "Pick an answer",
    section: "permissions",
    context: "When a question is waiting",
    when: (ctx) => inSession(ctx) && ctx.pending === "question",
  },
  {
    id: "decision.pick",
    keys: ["1..4"],
    action: "Answer a Decision",
    section: "permissions",
    context: "When the last reply ends with a Decision, outside the message box",
    when: (ctx) => inSession(ctx) && ctx.pending === null,
  },

  // Catch-up: the banner over a finished session. Never in the message box or another field.
  {
    id: "catchup.primary",
    keys: ["enter"],
    action: "Run the catch-up's main action",
    section: "catch-up",
    context: "Commit, Reply, Review changes or Done",
    when: withCatchUp,
    where: "view",
  },
  {
    id: "catchup.close",
    keys: ["escape"],
    action: "Close the reply, the Changes panel, Details, then the catch-up",
    section: "catch-up",
    context: "One at a time, the nearest first",
    when: withCatchUp,
    where: "view",
  },
  {
    id: "catchup.review",
    keys: ["d"],
    action: "Review changes",
    section: "catch-up",
    context: "Opens or closes the Changes panel",
    when: catchUpCard,
    where: "view",
  },
  {
    id: "catchup.commit",
    keys: ["c"],
    action: "Commit",
    section: "catch-up",
    when: catchUpCard,
    where: "view",
  },
  {
    id: "catchup.reply",
    keys: ["r"],
    action: "Reply to Claude",
    section: "catch-up",
    context: "Puts you in the message box",
    when: catchUpCard,
    where: "view",
  },
  {
    id: "catchup.archive",
    keys: ["e"],
    action: "Mark it done, and go to the next session to review",
    section: "catch-up",
    when: catchUpCard,
    where: "view",
  },
  {
    id: "catchup.skip",
    keys: ["s"],
    action: "Skip to the next session to review",
    section: "catch-up",
    context: "To review first, then Open",
    note: "The skipped session stays as it is",
    when: withCatchUp,
    where: "view",
  },
  {
    id: "catchup.note",
    keys: ["n"],
    action: "Write what's left in the session",
    section: "catch-up",
    context: "Use as note takes what the catch-up says it needs",
    when: catchUpCard,
    where: "view",
  },
  {
    id: "catchup.remind",
    keys: ["l"],
    action: "Remind me later, and go to the next session to review",
    section: "catch-up",
    when: catchUpCard,
    where: "view",
  },
  {
    id: "catchup.expand",
    keys: ["space"],
    action: "Open or close Details, or show the folded catch-up",
    section: "catch-up",
    when: withCatchUp,
    where: "view",
  },

  // New session
  {
    id: "new-session.pick",
    keys: ["mod+1..9"],
    action: "Pick a recent project",
    section: "new-session",
    when: (ctx) => ctx.view === "new-session",
    reserve: false,
  },
  {
    id: "new-session.find",
    keys: ["mod+f"],
    action: "Find a project",
    section: "new-session",
    context: "Opens the full list with its filter",
    when: (ctx) => ctx.view === "new-session" && ctx.focus !== "terminal",
  },
  {
    id: "new-session.start",
    keys: ["mod+enter"],
    action: "Start the session",
    section: "new-session",
    when: (ctx) => ctx.view === "new-session",
    where: "composer",
  },


  {
    id: "new-session.queue",
    keys: ["mod+shift+enter"],
    action: "Add the prompt to the queue",
    section: "new-session",
    context: "Starts when you say so",
    when: (ctx) => ctx.view === "new-session",
    where: "composer",
  },

  // Usage
  {
    id: "usage.limits",
    keys: ["mod+1"],
    action: "Show Limits",
    section: "usage",
    when: (ctx) => ctx.view === "usage",
    reserve: false,
  },
  {
    id: "usage.tokens",
    keys: ["mod+2"],
    action: "Show Tokens",
    section: "usage",
    when: (ctx) => ctx.view === "usage",
    reserve: false,
  },
  {
    id: "usage.period",
    keys: ["1..4"],
    action: "Pick a period",
    section: "usage",
    reserve: false,
    context: "Current window, 24 hours, 7 days, 30 days",
    when: (ctx) => ctx.view === "usage",
  },
  {
    id: "usage.close",
    keys: ["escape"],
    action: "Close Usage",
    section: "usage",
    when: (ctx) => ctx.view === "usage",
  },

  // Projects
  {
    id: "projects.switch",
    keys: ["alt+arrowup", "alt+arrowdown"],
    action: "Previous or next project, same tab",
    section: "projects",
    when: (ctx) => inProjects(ctx) && ctx.focus !== "terminal",
    where: "view",
  },
  {
    id: "projects.move",
    keys: ["alt+shift+arrowup", "alt+shift+arrowdown"],
    action: "Move the open project up or down the list",
    section: "projects",
    context: "The order the sidebar and New session use",
    when: (ctx) => inProjects(ctx) && ctx.focus !== "terminal",
    where: "view",
  },
  {
    id: "projects.find",
    keys: ["mod+f"],
    action: "Find a project in the list",
    section: "projects",
    when: (ctx) => inProjects(ctx) && ctx.focus !== "terminal",
  },
  {
    id: "projects.tab",
    keys: ["mod+1..8"],
    action: "Jump to a tab",
    section: "projects",
    context: "Overview, Sessions, Triggers, Worktrees, Branches, Memory, Actions, Settings",
    when: (ctx) => inProjects(ctx) && ctx.focus !== "terminal",
    reserve: false,
  },
  {
    id: "projects.switcher-settings",
    keys: ["mod+enter"],
    action: "Open the project's Settings",
    section: "projects",
    context: "In the project name's switcher",
    when: inProjects,
    where: "find",
  },

  // Settings
  {
    id: "settings.search",
    keys: ["mod+f"],
    action: "Search settings",
    section: "settings",
    when: (ctx) => ctx.view === "settings",
  },
  {
    id: "settings.close",
    keys: ["escape"],
    action: "Close Settings",
    section: "settings",
    when: (ctx) => ctx.view === "settings",
  },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

const BY_ID = new Map<string, ShortcutDef>(SHORTCUTS.map((s) => [s.id, s]));

export function shortcutById(id: ShortcutId): ShortcutDef {
  return BY_ID.get(id)!;
}

/** Whether a shortcut works in `ctx`. */
export const available = (def: ShortcutDef, ctx: ShortcutContext) =>
  def.when?.(ctx) ?? true;

const RANGE = /^(.*?)(\d)\.\.(\d)$/;

/**
 * The key presses one combo stands for, in today's stored form: a range is each of its keys, a sequence
 * its steps, a click none (it isn't a key press).
 */
export function comboPresses(combo: string): string[] {
  const steps = [...new Set(combo.split(" "))];
  return steps.flatMap((step) => {
    if (step.endsWith("click")) return [];
    const range = RANGE.exec(step);
    if (!range) return [normalizeShortcut(step)];
    const [, prefix, from, to] = range;
    const keys: string[] = [];
    for (let n = Number(from); n <= Number(to); n++)
      keys.push(normalizeShortcut(`${prefix}${n}`));
    return keys;
  });
}

/** One character that isn't a letter or digit (`/`, `@`, `\`): typing it may need ⇧ on some keyboards, so ⇧ doesn't count. */
const SYMBOL = /^[^a-z0-9]$/;
const withoutShiftForSymbols = (press: string) => {
  const parts = press.split("+");
  return SYMBOL.test(parts.at(-1)!)
    ? parts.filter((p) => p !== "shift").join("+")
    : press;
};

/**
 * ⌘⇧. as pressed: Shift turns `.` into another character on most layouts (`>` on US English), so the physical key
 * decides. `matches` covers a layout that keeps `.`.
 */
export const isMinimalKey = (event: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; key: string; code?: string }) =>
  matches(event, "view.minimal") || (modKey(event) && event.shiftKey && !event.altKey && event.code === "Period");

/** Whether a key press is `id`'s shortcut (any of its alternatives). */
export function matches(
  event: Parameters<typeof shortcutFromEvent>[0],
  id: ShortcutId,
): boolean {
  const pressed = shortcutFromEvent(event);
  if (!pressed) return false;
  const key = withoutShiftForSymbols(pressed);
  return shortcutById(id).keys.some((combo) =>
    comboPresses(combo).some((press) => withoutShiftForSymbols(press) === key),
  );
}

/** A shortcut's main keys in the stored form (`cmd+j`), for a button's `kbd` or a palette row. */
export const keysFor = (id: ShortcutId) =>
  comboPresses(shortcutById(id).keys[0]!)[0]!;

/**
 * The click that does `id`, in the stored form (`shift+click`), for text such as a tooltip: `formatKeys(clickKeysFor(id))`.
 * `keysFor` is for key presses and skips clicks.
 */
export const clickKeysFor = (id: ShortcutId) =>
  shortcutById(id).keys.find((combo) => combo.endsWith("click")) ?? "";

/** A shortcut's main keys like `keysFor`, or undefined for one with no key by default (`nav.back`). */
export const keysIfAny = (id: ShortcutId): string | undefined =>
  shortcutById(id).keys.length > 0 ? keysFor(id) : undefined;

/** Every key that runs `id`, as `aria-keyshortcuts` lists them (space-separated). */
export const ariaKeysFor = (id: ShortcutId) =>
  shortcutById(id)
    .keys.flatMap((combo) =>
      combo.includes("..") || combo.includes(" ") ? [] : comboPresses(combo),
    )
    .map(ariaShortcut)
    .join(" ");

/** A piece of a combo as the sheet draws it: a keycap, or a word between keycaps. */
export type KeyPiece =
  | { cap: string; spoken: string }
  | { word: "to" | "then" | "click" | "middle-click" };

const SPOKEN: Record<string, string> = {
  cmd: "Command",
  ctrl: "Control",
  alt: "Option",
  shift: "Shift",
  enter: "Return",
  escape: "Escape",
  backspace: "Delete",
  tab: "Tab",
  space: "Space",
  plus: "Plus",
  arrowup: "Up Arrow",
  arrowdown: "Down Arrow",
  arrowleft: "Left Arrow",
  arrowright: "Right Arrow",
  "\\": "Backslash",
  ",": "Comma",
  "/": "Slash",
  "@": "At",
  ".": "Period",
  "`": "Backtick",
};

/** What screen readers say for keys named differently off macOS. */
const SPOKEN_ELSEWHERE: Record<string, string> = {
  cmd: "Windows",
  alt: "Alt",
  enter: "Enter",
  backspace: "Backspace",
};

const capOf = (part: string): KeyPiece => ({
  cap: keyNames()[part] ?? part.toUpperCase(),
  spoken: (isMac() ? undefined : SPOKEN_ELSEWHERE[part]) ?? SPOKEN[part] ?? part.toUpperCase(),
});

/** One key press as keycaps: `mod+shift+p` is ⌘, ⇧, P. */
const pressPieces = (press: string): KeyPiece[] =>
  normalizeShortcut(press)
    .split("+")
    .map((part) =>
      part === "click"
        ? { word: "click" as const }
        : part === "middleclick"
          ? { word: "middle-click" as const }
          : capOf(part),
    );

/** A combo as keycaps and words: `mod+1..9` is ⌘ 1 to ⌘ 9, `mod+q mod+q` is ⌘ Q then ⌘ Q, `alt+click` is ⌥ click. */
export function keyPieces(combo: string): KeyPiece[] {
  return combo.split(" ").flatMap((step, index): KeyPiece[] => {
    const then: KeyPiece[] = index > 0 ? [{ word: "then" }] : [];
    const range = RANGE.exec(step);
    if (!range) return [...then, ...pressPieces(step)];
    const [, prefix, from, to] = range;
    return [
      ...then,
      ...pressPieces(`${prefix}${from}`),
      { word: "to" },
      ...pressPieces(`${prefix}${to}`),
    ];
  });
}

/**
 * A combo as text: `mod+shift+p` is ⌘⇧P, `mod+1..9` ⌘1 to ⌘9, `mod+q mod+q` ⌘Q then ⌘Q, `alt+click` ⌥-click,
 * `middleclick` Middle-click. Elsewhere the keys of one press are joined with `+`: Ctrl+Shift+P, Alt+click.
 */
export function formatKeys(combo: string): string {
  const join = isMac() ? "" : "+";
  let text = "";
  let afterCap = false;
  for (const piece of keyPieces(combo)) {
    if ("cap" in piece) text += (afterCap ? join : "") + piece.cap;
    else if (piece.word === "click") text += `${text ? (isMac() ? "-" : "+") : ""}click`;
    else if (piece.word === "middle-click") text += "Middle-click";
    else text += ` ${piece.word} `;
    afterCap = "cap" in piece;
  }
  return text;
}

/** A combo as a screen reader should say it: "Command, K"; "Command, Q, then Command, Q". */
export function spokenKeys(combo: string): string {
  const words: string[] = [];
  let press: string[] = [];
  const flush = () =>
    press.length && (words.push(press.join(", ")), (press = []));
  for (const piece of keyPieces(combo)) {
    if ("cap" in piece) press.push(piece.spoken);
    else if (piece.word === "click") press.push("click");
    else if (piece.word === "middle-click") press.push("middle click");
    else (flush(), words.push(piece.word));
  }
  flush();
  return words.join(" ");
}

/** Menu bar keys main and the standard Edit, View and Window menus own: menu shortcuts never reach the page. */
const MAC_MENU_KEYS = [
  "cmd+h",
  "cmd+alt+h",
  "cmd+c",
  "cmd+v",
  "cmd+x",
  "cmd+a",
  "cmd+z",
  "cmd+shift+z",
  "cmd+alt+shift+v",
  "cmd+w",
  "cmd+m",
  "cmd+r",
  "cmd+shift+r",
  "cmd+alt+i",
  "cmd+0",
  "cmd+=",
  "cmd+plus",
  "cmd+shift+plus",
  "cmd+-",
  "cmd+ctrl+f",
];

/** The same on Windows and Linux, where Electron's menu roles use Ctrl (redo is Ctrl+Y) and full screen is F11. */
const MENU_KEYS_ELSEWHERE = [
  "ctrl+c",
  "ctrl+v",
  "ctrl+x",
  "ctrl+a",
  "ctrl+z",
  "ctrl+y",
  "ctrl+shift+z",
  "ctrl+w",
  "ctrl+r",
  "ctrl+shift+r",
  "ctrl+shift+i",
  "ctrl+0",
  "ctrl+=",
  "ctrl+plus",
  "ctrl+shift+plus",
  "ctrl+-",
  "f11",
];

/**
 * Keys project actions may not take over: every shortcut in the registry with a modifier (bare keys such as
 * Esc can't be an action's), and the menu bar's. An action on a menu key would never run. Worked out when
 * asked, as `mod` depends on the platform.
 */
export const reservedShortcuts = () =>
  new Set([
    ...SHORTCUTS.flatMap((s: ShortcutDef) =>
      s.reserve === false ? [] : s.keys.flatMap(comboPresses),
    ).filter((press) => press.includes("+")),
    ...(isMac() ? MAC_MENU_KEYS : MENU_KEYS_ELSEWHERE),
  ]);
