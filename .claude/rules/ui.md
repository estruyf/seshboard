---
paths:
  - "apps/ui/**"
---

# UI rules

The rules for the Seshboard UI (`apps/ui`). Claude Code loads this file when you work on a file there; other agents read it before they change the UI ([AGENTS.md](../../AGENTS.md#ui) points here). The detail for each area is in [docs/ui-patterns.md](../../docs/ui-patterns.md).

**Copy.** Plain, short sentences. Say what something does ("Allow", "Start session"), not how. No em dashes.

## UI conventions

- **Colours only through theme tokens** (Demo Time's values in `apps/ui/src/styles.css`, overridden by the active theme): `bg`, `sidebar`, `card`, `border`, `edge` (a border that stays visible on dialogs and popovers, for chips and cards inside them), `field` (the edge of fields, 3:1 on every surface; see Fields below), `text`, `muted`, `faint`, `ok`, `warn`, `error`, `link`, and three accents:
  - `accent` is the yellow fill (buttons, tints such as `bg-accent/15`);
  - `accent-ink` is the readable accent for text, icons, dots, spinners and borders (dark mustard in light mode);
  - `on-accent` is text on a yellow fill. Never put `text-white` on `bg-accent`.
  - `profile-<colour>` (yellow, blue, green, purple, red, orange, gray) tells Claude profiles apart; use it through `PROFILE_DOT` / `PROFILE_TEXT` in `components/profiles/ProfileBadge.tsx`.
  - `remote` (violet, `#b197fc` dark, `#7048e8` light; 4.5:1 on `bg`, `sidebar` and `card`) is only for things on another computer: `ComputerChip`, the badge on `ProjectIcon`, the line over a remote session. No state uses violet, so it never reads as needs you, working or unread. A computer given another colour in Settings › Remote overrides `--sb-remote` under its own elements (`useComputerTint`), so always draw through the `remote` utilities.
  - `ultrathink-a` to `ultrathink-d` are the four colours of the gradient on the word ultrathink (the `ultrathink-word` utility). Never a state.
  - `code` (`code-bg`) is the background of code blocks, tool output and diffs; `diff-added` / `diff-removed` are the line tints in diffs. `focus-ring` is the keyboard focus outline.
  - `paper` and `paper-text` are reading mode's background and text (a warm off-white in light, the same as `bg` and `text` in dark).
- **Themes** (`docs/themes.md`) replace every token: a theme is a JSON file validated in `packages/protocol/src/theme.ts`, resolved in `apps/ui/src/lib/themeResolve.ts` (generating what it leaves out, `themeGenerate.ts`) and applied as one generated `<style>` (`themeCss.ts`). So never hard-code a colour or assume Demo Time's: a new colour need is a new token, added to `THEME_TOKENS`, `styles.css`, `demo-time.json`, the generator and docs/themes.md in the same change. Built-in themes are in `apps/ui/src/themes/`; imported ones live in main (`apps/desktop/src/main/themes.ts`).
- **Both light and dark mode** must work; the Settings smoke step switches between them.
- **Narrow panes:** the session view is an `@container`; use `@max-[860px]:` variants to compact headers and bars (sessions side by side in split view).
- **Fields** (an input, a text area or a dropdown in a form: settings, dialogs) use the `field` utility, through `FIELD` in `components/ui/fieldStyles.ts`, plus their size (`${FIELD} h-7 px-2.5 text-ui`). It draws the edge in the `field-border` token (3:1 against every surface, in every theme and in Minimal mode), the hover and the focus. Never a border of their own (`border-edge`, `border-border`): `fields.test.ts` fails on it. A Select without a box is only for toolbars, the message box's line and pane headers.
- **Form controls and tooltips** come from `apps/ui/src/components/ui/`: `Select` (not `<select>`), `Checkbox`, `Radio`/`RadioGroup`, `Switch`/`Toggle`, `Choice`, `Slider` (a themed range, such as the sound volume, that reports its value once it is let go). `Select` takes `onHighlight` to preview the option under the pointer or the keys (Settings › Attention plays the sound). `npm run check` fails on a native `<select>`, checkbox or radio elsewhere. For a tooltip, put `data-tooltip="…"` on the element (the `TooltipLayer` shows it) instead of `title`, and give icon-only buttons an `aria-label` too.
- **Feedback for every trigger.** Anything that takes more than a moment after a click, shortcut or palette command (a model call, a git step, opening a terminal) must show it is happening right away: a spinner and a present-tense label on the control that was used (`Writing message…`, `Starting…`), `aria-busy`, and a second click ignored while it runs. Do the same for the menu entry and say when it is done or failed (a toast or an error). Never leave the user looking at an idle button.
- **Dialogs** use `role="dialog"` / `role="alertdialog"` and close on Escape. Escape in the message box stops Claude, except while a dialog, menu, listbox or popover is open; keep new overlays inside those roles.
- **Long lists are virtualised** (`@tanstack/react-virtual`): rows outside the viewport aren't in the DOM.
- **Command palette** (`components/palette/`): every command is one entry in the registry in `commands.ts` (`id`, `title`, `group`, `keywords`, `shortcut`, `when(ctx)`, and `run`, `next` for a step that asks for more, or `mode`). `when()` reads only the `PaletteContext` (built from the stores in `usePaletteContext.ts`); a command whose `when()` is false is left out, never shown disabled. `run` goes through `PaletteApi` (`paletteApi.ts`). A command that opens a dialog or menu another view owns sends a request through `state/paletteBus.ts` (`useSessionRequests` in the session view); dialogs that outlive the palette are in `PaletteDialogs.tsx`. New features that people run add a command there. Starting a new session, anywhere, goes through `startNewSession` (`newSession/startSession.ts`).
- **Keyboard shortcuts** live in one registry, `SHORTCUTS` in `apps/ui/src/lib/shortcuts.ts`: `id`, `keys` (stored form, `mod` for ⌘ on macOS and Ctrl elsewhere; `mod+1..9` a range, `mod+q mod+q` a sequence, `alt+click` a click), `action`, `section`, `context`, `note`, `when(ctx)` and `where` (the focus it needs). Handlers check `matches(event, id)`; buttons take `shortcut="terminal.toggle"` (or `kbd={keysFor(id)}`), palette commands `shortcut: keysFor(id)`, and text uses `formatKeys(keysFor(id))`. Never write a key out by hand (glyphs typed for a `kbd` or a menu `hint` go through `localizeKeys`, and handlers that check keys themselves use `modKey(event)`, never `metaKey`): `reservedShortcuts()` (the keys project actions can't take), the shortcuts sheet (⌘/, `components/shortcuts/`) and the README table are built from the registry. After changing it, run `npm run docs:shortcuts`; a test fails while the README is out of date, and another when two shortcuts share keys where both work (add an intended overlap to `INTENDED_OVERLAPS` in `shortcuts.test.ts`, with the reason).
- **Preferences** (theme, sidebar style, tool activity, quit prompt) live in main (`apps/desktop/src/main/preferences.ts`); the preload reads them synchronously so the first paint is right. Add new ones to `Preferences` in `packages/protocol/src/bridge.ts`.

## Design system

Every screen follows the same few rules. New UI uses them; don't invent new sizes, colours or patterns for a single spot.

**Type scale.** Four sizes (plus one hero size), as Tailwind tokens from `styles.css`. Use these instead of `text-[12.5px]`-style arbitrary values:

| Token | Size | For |
|---|---|---|
| `text-meta` | 11px | ages, branches, counts, usage, hints under a control |
| `text-ui` | 12px | buttons, chips, menus, list rows, form fields |
| `text-body` | 13.5px | messages in the conversation, the message box, session titles in the sidebar |
| `text-title` | 15px | view and dialog titles (`font-semibold`) |
| `text-hero` | 20px | only the single heading of a focused view (Home, New session) |
| `text-display` | 34px | a headline number in a stat card (the Usage view's % left and total tokens), never a heading |

Monospace (`font-mono`) is for paths, commands, branches in menus and diffs, at `text-ui` or `text-meta`.

**Status colours.** Each colour means one thing, everywhere: the sidebar, headers, cards and notifications.

| State | Token | Shape |
|---|---|---|
| Needs you (a permission or a question) | `warn` (pink) | 3px rail on the row, pulsing dot, pink frame on the card |
| Working | `accent-ink` (yellow) | rail, spinner or the working panel (`WorkingPanel`) |
| Running in the background | `ok` (green) | slow spinner |
| Finished, unread | `unread` (blue) | rail and dot, bold title |
| Failed | `error` | `!` badge |
| Idle | `faint` | no rail |

With more than one Claude profile, the rail on a session row shows the profile's colour instead (`PROFILE_DOT`), on every row; the status then shows through the age's colour, the bold title and the group. Yellow is never used for "unread". Green, orange (`caution`) and red (`error`) are only for levels: use `levelOf()` and `LEVEL_FILL` / `LEVEL_TEXT` / `LEVEL_COLOR` from `lib/levels.ts` (green under 60%, orange to 85%, red from 85%) for usage bars, the context ring and anything else that fills up.

**Selection and hover.** A selected row is `bg-selected` (a neutral fill) plus its status rail; hover is `hover:bg-border/45`. Don't use `bg-accent/15` for selection: it vanishes on the light sidebar. A yellow tint is fine for a pressed toggle or a highlighted menu option.

**Buttons.** One primary action per area, as a yellow fill (`bg-accent text-on-accent font-semibold`, 28px high in toolbars, 30-32px in cards and the message box). A secondary action next to it (Cancel, Close, Choose…) is the `btn-secondary` utility: a bordered button that stays visible on dialogs and popovers. Never a bare text link, and not `border border-border`, which disappears on overlay surfaces. Toolbar icons and inline controls are quiet: `text-muted`, `hover:bg-border/50 hover:text-text`. Related toggles sit together in one segmented control (Uncommitted | vs base in Changes); a session's panels are on its rail of tools ([detail](../../docs/ui-patterns.md#the-rail-of-tools)). Put actions people use less often in the `⋯` menu rather than adding another icon. Things people run all the time stay one click away: project actions are pills above the message box (as many as fit, in the order you drag them to, then "N more"; icon only in a narrow pane), and every action is also in the `⋯` menu.

**Keyboard first.** Every primary action has a shortcut. A button never shows its shortcut on its face: its tooltip names it (`data-tooltip-kbd`, which `Button`, `SplitButton`, `Pill` and `SegmentedControl` set from `shortcut` or `kbd`) and `aria-keyshortcuts` announces it. That goes for rows that are buttons too (the sidebar's nav, the menu bar panel, project rows). Keys are shown as text only where they are the content: the shortcuts sheet, the palette's and menus' rows, list options picked with number keys (Quick start), and hint lines under a list. Choices in a list can be picked with number keys.

**Components.** Use the ones in `components/ui/` (`Button`, `Kbd`, `Pill`, `Meter`, `Dialog`, `ConfirmDialog`, `SplitButton`, `SegmentedControl`, `Notice`, `SectionHeader`, `Stepper`, form controls) instead of writing their class strings by hand; `npm run check` fails on a hand-written `btn-secondary`, raw `<kbd>`, `bg-scrim` or `role="radiogroup"` outside `components/ui/`. `className` is for layout; to change a component's look, change the component. Variants, sizes and props: [docs/ui-patterns.md](../../docs/ui-patterns.md#components).

**Surfaces and lines.** Split the screen by surface, not by line ([detail](../../docs/ui-patterns.md#surfaces-and-lines)):

1. **Surfaces, not lines.** Two tones split the window. The sidebar and the side panels (Changes, Why, the Agents panel and the rest of the right side) use the darker `bg-sidebar`; the conversation uses the lighter `bg-bg`. Don't put a border where two surfaces meet, except the left edge of a panel on the right, which takes its line from `PANEL_EDGE` / `sidePanelClass` (`transcript/PanelSize.tsx`).
2. **A line only when content scrolls under.** A fixed header or footer gets a hairline only while content scrolls beneath it: `edge-b` / `edge-t` with `data-scrolled` from `useScrollEdge`. At the top or bottom of the scroll, it's gone. The one exception is the pane header (`PANE_HEADER`): it always has a line under it, as the browser's toolbar does, to mark where the page starts under the title bar.
3. **Lists use hover, not dividers.** Rows get a hover and a selected background, like the sidebar rows.
4. **Cards are tinted, not outlined.** Notices, the catch-up card and the tray use a tint (a tone, or `bg-text/6` where `bg-card` would be white on white) without a border. The message box keeps its border, since it's where you type.
5. **Buttons without boxes,** except the main action on screen (Commit, Send, Queue).

**Frames around a scroller.** Use `overflow-clip`, not `overflow-hidden`, on a box that only frames a scroller, and `relative` on the scroller. `scrollIntoView` also scrolls a hidden box, and nobody can scroll that back.

Focus rings and lines that show selection stay. In Windows high contrast (`forced-colors: active`) the borders come back (`forced-colors:border-l` on a surface that meets another).

**Surfaces and borders.** Cards (`rounded-xl border border-border bg-card`) are for things that need a decision or hold input: your prompt, a plan, a permission or question card, the message box. Tool runs, agent reports and to-do lists in the conversation are a quiet timeline without borders. Floating things (menus, popovers, dialogs, sheets) use the `overlay` utility. A picked project shows in its own colour (`useProjectColor` in `components/ProjectIcon.tsx`, the colour of its icon): in New session, the route strip's border and the message box's frame.

**Layout.** Group lists by what needs attention first (Needs you, Working), then by what is still yours: To review (finished, not read), then Open (read, not done), newest first. Done (marked done by you, or inactive) is docked under the list; it is Done in all copy, never Archive, while ids, data and `data-*` hooks keep `archive`. Don't group sessions by day; the age on each row says when. Centre focused views in the window. Home and New session are the exceptions: Home uses the width, up to New session's 1620px with its padding (`HOME_WIDTH`), centred, in lanes, and both centre vertically in a view taller than 760px (`HOME_HEIGHT`, `CONTENT_MAX_HEIGHT`) ([Home](../../docs/ui-patterns.md#home)), and New session has three columns, two or one by the view's width ([New session's layout](../../docs/ui-patterns.md#new-sessions-layout)). The catch-up card floats over the conversation at `max-w-4xl`, a size wider than the replies, so the text that scrolls under it stays hidden. Side panels that show content (Changes, terminal) can be resized by dragging, and from the keyboard, and leave the conversation at least 440px (`CHAT_MIN_WIDTH`; the panels on the right cap themselves with `max-w-[min(85%,calc(100%-27.5rem))]`). The terminal panel is always dark (`theme-dark` on its root, which swaps every token to the dark theme), in light mode too, on `bg-terminal` (darker than the conversation) with `terminal-edge-top`/`terminal-edge-left` for its shadow. It docks below or on the right (`effectiveDock` in `terminal/terminalLayout.ts`: below while Changes holds the right or the view is too narrow). Outside a session, ⌘J opens the window's own terminal (`AppTerminalFrame`, keyed `APP_TERMINAL` in the terminals store, engine terminals without a session), shared by Home, project pages, Projects, Usage, New session and Settings (it docks next to the Settings sheet, which covers only the view); `terminalOwner` (`terminal/appTerminal.ts`) says whose panel a key or palette command works on. Never float controls over xterm: put them in the panel's layout, before the terminal in the DOM, because xterm keeps Tab for the shell (see the action run strip).


**Per area.** The detailed rules for these parts of the UI are in [docs/ui-patterns.md](../../docs/ui-patterns.md). Open the section when you change that area:

- [Surfaces and lines](../../docs/ui-patterns.md#surfaces-and-lines): two surfaces instead of borders, the scroll-edge line, rows, tinted cards, high contrast.
- [Components](../../docs/ui-patterns.md#components): variants, sizes and props of `Button`, `Kbd`, `KeyCombo`, `Pill`, `Meter`, `SplitButton`, `Dialog`, `ConfirmDialog`, `Stepper`, `SegmentedControl`, `Notice`, `SectionHeader`.
- [The message box and its tray](../../docs/ui-patterns.md#the-message-box-and-its-tray): what goes in the box and what on the tray under it, the profile, model, effort and mode chips, and how the tray folds.
- [Pasted text](../../docs/ui-patterns.md#pasted-text): a long paste as a card in the context tray.
- [A message back in the box](../../docs/ui-patterns.md#a-message-back-in-the-box): Edit in Up next, Undo after Remove: restoring a message as it was written.
- [Ask about this session](../../docs/ui-patterns.md#ask-about-this-session): the Ask panel and `/btw`, never part of the conversation.
- [Catch-up](../../docs/ui-patterns.md#catch-up): the briefing banner and strip on a finished turn.
- [Reading mode](../../docs/ui-patterns.md#reading-mode): one reply full window, with its outline; the one place outside the type scale.
- [Sidebar states](../../docs/ui-patterns.md#sidebar-states): the title bar, the nav rail and the panel beside it (open or closed), its widths and keys.
- [Split view](../../docs/ui-patterns.md#split-view): the tiling pane tree, drag and drop, dividers, pane keys.
- [Collapsible sections and the queue](../../docs/ui-patterns.md#collapsible-sections-and-the-queue): sidebar section headers, Up next.
- [Sessions by project](../../docs/ui-patterns.md#sessions-by-project): the View button, project headers, folding.
- [Pipelines](../../docs/ui-patterns.md#pipelines): sub-sessions nested in the sidebar's tree, run rows, the step tree.
- [The orchestrator](../../docs/ui-patterns.md#the-orchestrator): Run as › Orchestrator, the overview card, its row and its sessions under it, Session updates.
- [The rail of tools](../../docs/ui-patterns.md#the-rail-of-tools): a session's tools at its right edge, their order, states and badges.
- [The Access panel](../../docs/ui-patterns.md#the-access-panel): what an agent uses now and can reach, and what it may not promise.
- [Unsent messages](../../docs/ui-patterns.md#unsent-messages): the draft pen on rows and buttons.
- [Saved prompts](../../docs/ui-patterns.md#saved-prompts): `{{blanks}}`, the / picker, sharing.
- [Home](../../docs/ui-patterns.md#home): the width, the lanes and their breakpoints, the usage column.
- [New session's layout](../../docs/ui-patterns.md#new-sessions-layout): three columns, two or stacked by the view's width, the focus line, the context.
- [Project rows](../../docs/ui-patterns.md#project-rows): the rows, the columns that follow the list's width, names cut in the middle.
- [What is new in a companion's chat](../../docs/ui-patterns.md#what-is-new-in-a-companions-chat): the pill over Messages, its order, the count on Waiting on you.
- [Other computers](../../docs/ui-patterns.md#other-computers): a paired computer's sessions in the sidebar, the violet `remote` token.
- [Back and forward](../../docs/ui-patterns.md#back-and-forward): the mouse's back and forward buttons, `navHistoryStore`.
- [Settings search](../../docs/ui-patterns.md#settings-search): `settingsIndex.ts`, what search finds and how a result opens.
- [Claude Code mods](../../docs/ui-patterns.md#claude-code-mods): `ModFrame`, bands, panes, status, toasts.
- [Charts](../../docs/ui-patterns.md#charts): the Usage view's `chart-*` tokens, axes, tooltips.
- [Project page and tables](../../docs/ui-patterns.md#project-page-and-tables): a project's page, its tabs and tables.
- [Context menus and confirmations](../../docs/ui-patterns.md#context-menus-and-confirmations): right-click menus, Shift+F10, what asks before acting.

The design mockups these rules come from are in the Seshboard UI suggestions canvas; when a new view needs a pattern that isn't here, add it to docs/ui-patterns.md (or, if every change must follow it, to this section) in the same change.
