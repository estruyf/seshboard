<p align="center">
  <img src="apps/desktop/build/icon.png" alt="Seshboard app icon" width="128" height="128">
</p>

<h1 align="center">Seshboard</h1>

<p align="center"><b>See which coding agent needs you.</b><br>One window for your Claude Code, GitHub Copilot, Codex, Antigravity and Mistral Vibe sessions, on Mac, Windows and Linux.</p>

<p align="center">
  <a href="https://github.com/estruyf/seshboard/releases/latest"><b>Download for Mac, Windows or Linux</b></a> · <a href="https://seshboard.app/">Docs</a> · <code>brew install --cask estruyf/tap/seshboard</code>
</p>

<p align="center">
  <a href="https://visitorbadge.io/status?path=https%3A%2F%2Fgithub.com%2Festruyf%2Fswitchboard"><img src="https://api.visitorbadge.io/api/visitors?path=https%3A%2F%2Fgithub.com%2Festruyf%2Fswitchboard&labelColor=%2315181f&countColor=%23ffd43b" alt="Visitors"></a>
</p>

Running several coding agents means checking several terminals. Seshboard puts all their sessions in one list and says which ones are working, which are done and which wait for you.

It runs the agents you already have installed, with your logins, settings, commands and skills. It is free and open source.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/session-dark.png">
  <img src="docs/screenshots/session-light.png" alt="Seshboard with a finished session open: the session list on the left, its rails coloured by Claude profile (personal in yellow, work in blue), the conversation in the middle and its git changes on the right">
</picture>

**Watch the one-minute tour:**

<p align="center">
<a href="docs/videos/promo-720p.mp4"><img src="docs/videos/promo.gif" alt="A one-minute tour of Seshboard: Home, Claude profiles, a project's page and worktrees, the VS Code companion, split view, Changes, the command palette and search" width="720"></a>
</p>

## What you can do

- **See what needs you.** Sessions from every project and account are in one list. You get a notification when one has a question or finishes.
- **Answer in one place.** Approve permissions, answer questions and review plans in the conversation, or [from your phone](https://seshboard.app/remote-access/).
- **Run tasks in parallel.** Give each session its own [git worktree](https://seshboard.app/new-session/worktrees/), and watch them [side by side](https://seshboard.app/sessions/split-view/).
- **Review and ship.** Read the [diff](https://seshboard.app/terminal-changes-git/changes/), comment on lines, then commit, push and open the pull request.
- **Find anything again.** [Search every conversation](https://seshboard.app/sessions/search/) and continue it where you left off.

<table>
  <tr>
    <td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png">
  <img src="docs/screenshots/home-light.png" alt="Home: a session that needs you, one that is working, your projects, and your two Claude profiles">
</picture><br><b>Home</b>: what needs you, what is working, your projects and your Claude profiles.</td>
    <td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/new-session-dark.png">
  <img src="docs/screenshots/new-session-light.png" alt="New session: pick a project, a branch or a worktree, and write the first prompt">
</picture><br><b>New session</b> (⌘N): pick a project, then work on a branch or in a new worktree.</td>
  </tr>
  <tr>
    <td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/split-dark.png">
  <img src="docs/screenshots/split-light.png" alt="Two sessions side by side, one finished on the personal profile and one still working on the work profile">
</picture><br><b>Side by side</b>: ⌥-click a session to open it next to the current one.</td>
    <td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/search-dark.png">
  <img src="docs/screenshots/search-light.png" alt="Search across every conversation, with the matching words highlighted">
</picture><br><b>Search every conversation</b> (⌘⇧F) and jump straight to the message.</td>
  </tr>
  <tr>
    <td colspan="2" align="center"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/palette-dark.png">
  <img src="docs/screenshots/palette-light.png" width="70%" alt="The command palette on New session: recent projects with their branch, status and a ⌘1 to ⌘4 shortcut each">
</picture><br><b>Command palette</b> (⌘K): the commands for where you are, and a new session without leaving the keyboard: pick a project, write the prompt, ⌘↵.</td>
  </tr>
</table>

### When you want more

| | |
|---|---|
| **Work that starts by itself** | [Queue](https://seshboard.app/new-session/queue/), [schedules](https://seshboard.app/new-session/schedules/), [triggers](https://seshboard.app/projects/triggers/) and [pipelines](https://seshboard.app/sessions/pipelines/) |
| **Agents that manage sessions** | [Companions](https://seshboard.app/companions/overview/) and the [orchestrator](https://seshboard.app/sessions/orchestrator/) |
| **Your tools beside the session** | [Browser](https://seshboard.app/browser/overview/), [terminal](https://seshboard.app/terminal-changes-git/terminal/), [files](https://seshboard.app/sessions/files/) and your own [canvases](https://seshboard.app/canvases/overview/) |
| **More accounts and computers** | [Profiles](https://seshboard.app/settings/claude-profiles/), [other agents](https://seshboard.app/settings/other-agents/), [other computers](https://seshboard.app/other-computers/) and [sync](https://seshboard.app/settings/sync/) |
| **From your editor** | The [VS Code companion](https://seshboard.app/vscode-companion/), also for Cursor and Windsurf |

See [all features](https://seshboard.app/features/).

## Requirements

- A Mac with Apple Silicon or Intel (macOS 13 or later), a PC with Windows 10 or 11, or Linux (x64 or Arm64)
- [Claude Code](https://github.com/anthropics/claude-code) installed and signed in (`claude` works in your terminal)

What works differently on Windows is in [Windows support](docs/windows-support.md), and on Linux in [Seshboard on Linux](https://seshboard.app/getting-started/linux/).

## Install

Download the `.dmg` from the [latest release](https://github.com/estruyf/seshboard/releases/latest), `arm64` for Apple Silicon or `x64` for Intel, open it and drag Seshboard to Applications.

On Windows, download `Seshboard-<version>-setup.exe` from the same release and run it. It installs for you only, without admin rights, and updates itself.

On Linux, download the `.deb` (Debian, Ubuntu), the `.rpm` (Fedora, RHEL, openSUSE) or the AppImage (any distribution) from the same release, for x64 or Arm64:

```bash
sudo apt install ./Seshboard-<version>-amd64.deb     # or
sudo dnf install ./Seshboard-<version>-x86_64.rpm    # or
chmod +x Seshboard-<version>-x86_64.AppImage && ./Seshboard-<version>-x86_64.AppImage
```

All three update themselves: the AppImage in place, the `.deb` and `.rpm` through your package manager.

Or install it with [Homebrew](https://brew.sh):

```bash
brew install --cask estruyf/tap/seshboard
```

Seshboard updates itself, so `brew upgrade` skips it; `brew upgrade --cask estruyf/tap/seshboard` updates it through Homebrew instead.

Seshboard checks for updates and asks before it installs one. See [Updates](https://seshboard.app/settings/updates/). To build it yourself, see [Development](docs/development.md).

If macOS blocks the app the first time you open it, see [Building, signing and notarisation](docs/building-and-signing.md).

## Getting started

1. **Start a session** with ⌘N. Pick a project, write what the agent should do, and choose this checkout or a new worktree.
2. **Start another one.** The sidebar shows which session is working and which one needs you.
3. **Bring in your other sessions.** Turn on *Show sessions from other apps* in Settings › Appearance to see the ones from your terminal and editor.
4. **Add another agent** or a second account in Settings › Profiles.

The [first session guide](https://seshboard.app/getting-started/first-session/) goes through it step by step.

## Keyboard shortcuts

Press **⌘/** in the app to see every shortcut. On Windows and Linux, ⌘ is Ctrl, ⌥ is Alt and ⇧ is Shift.

| Shortcut | What it does |
|---|---|
| ⌘N | New session |
| ⌘K | Command palette |
| ⌘P | Go to a session or project |
| ⌘⇧F | Search all conversations |
| ⌘⇧D | Changes |
| ⌘J | Terminal |

<details>
<summary>All shortcuts</summary>

<!-- shortcuts:start (written by npm run docs:shortcuts from apps/ui/src/lib/shortcuts.ts; edit the registry, not this table) -->

**General**

| Shortcut | What it does |
|---|---|
| ⌘N | New session |
| ⌘⇧N | Quick question (no project) |
| ⌘⌥N | New session from the selected text (with text selected in a conversation, a file or the terminal; New session opens with the text quoted. Nothing starts until you send) |
| ⌘K or ⌘⇧P | Command palette (in the terminal ⌘K clears it, so use ⌘⇧P) |
| ⌘P | Go to a session or project (⌥↩ opens a session beside this one) |
| ⌘⇧F | Search all conversations |
| ⌘⇧H | Home |
|  | Go back (No key by default: use the title bar's Back, the mouse's back button, or the command palette) |
|  | Go forward (No key by default: use the title bar's Forward, the mouse's forward button, or the command palette) |
| ⌘1 to ⌘9 | Start in a project (on Home; with what you typed in the start box as the prompt) |
| ⌘⇧Y | Upcoming: queued and scheduled |
| ⌘⌥T | Triggers: every trigger and its switches |
| ⌘⇧T | Activity: what you did per day |
|  | Open usage (No key by default: use the command palette, or click a usage bar) |
| ⌘, | Settings |
| ⌘/ | Keyboard shortcuts |
| ⌘⇧. | Turn Minimal mode on or off (Shows less at once: one-line sessions, no chips, no counts) |
| ⌘⌥D | Do not disturb for 1 hour, or turn it off (Holds notifications, sounds, the Dock and phone pushes. Sessions keep running) |
| ⌘↩ | Start new work in the background (in the menu bar's panel) |
| ⌘0 | Open Seshboard (in the menu bar's panel) |
| ⌃⌥Space | Quick start: start a session from any app (in any app; Change it in Settings › General › Quick start) |
| ↩ | Start the session in the background (in the quick start panel) |
| ⌘↩ | Start it and open Seshboard (in the quick start panel) |
| ⌘K | Quick start actions (in the quick start panel) |
| ⌘1 to ⌘9 | Pick a project (in the quick start panel) |
| ⌘W | Start in a new worktree (in the quick start panel) |
| ⌘M | Change the model (in the quick start panel) |
| ⇧⇥ | Change the permission mode (in the quick start panel) |
| ⌘P | Change the profile (in the quick start panel) |
| ⌘V | Attach the clipboard (in the quick start panel) |
| ⌘⇧S | Take a screenshot and attach it (in the quick start panel) |
| ⌘⇧⌫ | Remove all attached images (in the quick start panel) |
| ⌘L | Add to Later instead (in the quick start panel) |
| ⌘O | Open the new session (in the quick start panel) |
| ⌘Q then ⌘Q | Quit (Seshboard asks first; Press once if you turned that off) |
| ⌘⇧B | Browser: your tabs outside a session (Outside a session, with the browser on) |
| ⌘T | New tab (in a session or the Browser view, with the browser on) |
| ⌘L | Go to the address bar (with a browser on screen) |
| ⌘F | Find in the page (while a page or its address bar has focus, or in the Browser view) |
| ⌘⇧T | Reopen the closed tab (in the Browser view, or while a page has focus; Elsewhere it opens Activity) |
| ⌥↑ or ⌥↓ or ⌥← or ⌥→ | Move the tab up or down, or left or right (on a tab, in the Browser view's list or a session's tab strip; Or drag it. Pinned tabs stay before the others) |
| ⌘W | Close the tab (while a page or its address bar has focus) |
| ⌘D | Bookmark the page, or edit its bookmark (while a page or its address bar has focus) |
| ⌘R | Reload the page (with a browser page on screen; The page on screen, wherever the focus is) |
| ⌘⇧R | Hard reload the page (with a browser page on screen; Skips the cache, so changed scripts, styles and pictures load fresh) |
| ⌘Y | Browser history (with a browser on screen; The pages you opened, by day. In a session's browser it starts on that session's) |
| ⌘[ | Back in the page (while a page has focus) |
| ⌘] | Forward in the page (while a page has focus) |
| ⌘J or ⌃` | Show or hide the terminal |
| ⌘⇧J | Maximize or restore the terminal |
| ⌘S | Save the memory or instructions you are editing (on a project's Memory tab, or Settings › Memory) |

**Sessions and sidebar**

| Shortcut | What it does |
|---|---|
| ⌘B | Open or close the panel |
| ⌃⇥ | Next session (in the sidebar's order) |
| ⌃⇧⇥ | Previous session (in the sidebar's order) |
| ⌘⇧U | Next session that needs you |
|  | Go to the next waiting session (The one that waited longest; No key by default: use the line under the conversation after you answer, or the command palette) |
| ⌘⌥O | Open this session in a new window (in a session; Closing that window puts nothing away: the session keeps running) |
| ↑ or ↓ | Move through sessions (in the sidebar) |
| ⌘-click or ⇧-click or ⇧↑ or ⇧↓ | Select several sessions (in the sidebar) |
| ⌘A | Select every session in the group (in the sidebar) |
| Esc | Clear the selection (while sessions are selected) |
| F2 | Rename the session (in the sidebar) |
| ⌘⌫ | Delete the session (in the sidebar, to the Trash) |
| ⌥-click | Open beside the current session (in the sidebar; Dragging the session onto a pane opens it there) |
| Middle-click | Mark a finished session done (in the sidebar) |
| E | Mark the session done, or reopen it (in the sidebar, on the focused or hovered session; A working session asks first) |
| U | Mark the session read or unread (in the sidebar, on the focused or hovered session) |
| P | Pin or unpin the session (in the sidebar, on the focused or hovered session) |
| N | Write what's left in the session (in the sidebar, on the focused or hovered session; One line under its title. Empty clears it) |
| L | Remind me about the session later (in the sidebar, on the focused or hovered session, or the picked ones; It leaves the list until then, and comes back under Reminders) |
| ⌘Z | Undo the last quick action (in the sidebar) |
| ← or → | Close or open a section, or a pipeline's steps (on a section header or a pipeline's row in the sidebar) |
| ⌥-click | Close or open every section (on a section header in the sidebar) |
| ⌘⌥[ | Collapse or expand all projects (while the sidebar groups sessions by project) |
| ⌘↩ | Start a queued item now (on a queued item, in the sidebar or Home) |
| ⌘E | Edit a queued item in New session (on a queued item, in the sidebar or Home) |
| ⌥↑ or ⌥↓ | Move a queued item up or down (on a queued item, in the sidebar or Home) |
| ⌥⇧↑ | Move a queued item to the top (on a queued item, in the sidebar or Home) |
| ⌥↑ or ⌥↓ | Move a companion up or down (on a companion, in the sidebar; Or drag it) |
| ⌫ | Remove a queued item (on a queued item, in the sidebar or Home; Undo puts it back) |
| ⇧F10 | Open the context menu (on a session, project or file; or right-click) |
| ⌘⌥W | Close this pane (with more than one pane open; The panes next to it take its space) |
| ⌘\\ | Close the other panes (with more than one pane open; Keeps the pane you are in) |
| ⌘⌥← | Go to the pane on the left (with more than one pane open) |
| ⌘⌥→ | Go to the pane on the right (with more than one pane open) |
| ⌘⌥↑ | Go to the pane above (with more than one pane open) |
| ⌘⌥↓ | Go to the pane below (with more than one pane open) |
| ⌘⇧X | Swap this pane with the next one (with more than one pane open; Dragging a pane's header onto the middle of another one does the same) |
| ⌘⇧O | Stack this pane's split, or put it side by side (with more than one pane open; Turns the panes this one sits in the other way) |

**In a session**

| Shortcut | What it does |
|---|---|
| ↩ | Edit a message in Up next (on a message in Up next, above the message box; ↑ in an empty message box edits the last one) |
| ⌥↑ or ⌥↓ | Move a message in Up next up or down (on a message in Up next, above the message box) |
| ⌫ | Remove a message from Up next (on a message in Up next, above the message box; Undo puts it back) |
| ⌘⌥R | Read the last reply, or close reading mode (in a session) |
| ⌘A | Select all of the text you are in (in the conversation, reading mode and a file preview; with this only that text is selected, so a copy has no colours. The conversation is drawn a screenful at a time: it selects the replies drawn.) |
| ← | Go to the previous reply (in reading mode) |
| → | Go to the next reply (in reading mode) |
| K | Go to the previous heading (in reading mode) |
| J | Go to the next heading (in reading mode) |
| = or + | Make the text bigger (in reading mode) |
| - | Make the text smaller (in reading mode) |
| R | Reply with the selected text quoted (in reading mode) |
| ⌘F | Find in the conversation |
| ↩ or ⌘G | Next match (in Find) |
| ⇧↩ or ⌘⇧G | Previous match (in Find) |
| ⌘⇧↑ | Previous prompt (Not in a text field that has text, where it selects to the start) |
| ⌘⇧↓ | Next prompt (After the last prompt, it goes to the end of the conversation) |
| ⌥-click | Run a code block and give Claude its output (on a code block's Run button; It runs in a tab of its own; when it ends, Claude gets the exit code and the end of what it printed) |
| ⇧-click | Open a file link the other way (on a file in the conversation; A click does what Settings › Conversation sets; this does the other) |
| ⌘⌥E | Show or hide Files (The project's files: browse, read and search them beside the conversation) |
| ⌘⌥P | Quick open a file (Type part of a name; name:42 opens it at line 42. Outside a session, in the selected project) |
| ⌘⌥F | Search in files (with text selected in the viewer, it searches for that) |
| ⌘⌥M | Add the selected lines, or the file, to the message (in the Files viewer) |
| ⌘⌥L | Go to line (in the Files viewer) |
| ⌘F | Find in the file (in the Files viewer) |
| ⌘S | Save the file you are editing (in the Files viewer, while editing) |
| ⌘⇧D | Show or hide Changes |
| ⌘⇧M | Comment on the selected lines (in a diff in Changes; Or click a line number, and drag or Shift-click for more. Submit puts the comments in the message box) |
| ⌘⇧K | Show or hide Agents (The agents Claude started in this session, beside the conversation) |
| ⌘⇧E | Show or hide Commands (The commands Claude runs in the background, with their output) |
| ⌥↑ or ⌥↓ | Move a tool or an app on the rail up or down (on a button on the rail at the session's right edge; Or drag it. A button moves only inside its group. The same keys move an item on the nav rail at the window's left edge) |
| ⌥← or ⌥→ or ⌥↑ or ⌥↓ | Move a project action (on an action above the message box (left or right), or in the list of the actions editor (up or down); Or drag it) |
| ⌘⇧B | Show or hide the session's browser (Your running dev server, or with the browser on any page, beside the conversation) |
| ⇧Esc | Give the page back to the agent (in a page on another computer you took over; Other keys you press there, Esc and Tab too, go to the page) |
|  | Ask about this session (No key by default: use the Ask button next to Send, the command palette, or /btw) |
| Esc | Restore the terminal (while it fills the view, outside the shell) |
| ⌘K | Clear the terminal (in the terminal) |
| Middle-click | Close a terminal tab (on the tab) |
| ⌃C | Stop the action (in the terminal, while an action runs) |
| ⌘⇧L | Pull (when the branch is behind) |
| ⌘↩ | Create the pull request (in Create pull request) |
| ⌘O | Open the folder in your editor |
| Esc then Esc | Stop Claude (while Claude is working; Press once if you turned that off in Settings › Conversation) |
| ⌃B on macOS, Ctrl+Alt+B on Windows and Linux | Run in background (while Claude runs a command or an agent; Sends it to the background and goes on, as Ctrl+B does in the terminal) |
| ⌘⇧↩ | Send now (while Claude is working; Stops what Claude is doing so your message runs right away) |
| ⌥↩ | Queue or steer, the other way (while Claude is working; Does what Enter doesn't: steers when Enter queues, queues when Enter steers) |
| ⇧⇥ | Switch permission mode (in the message box) |

**Message box**

| Shortcut | What it does |
|---|---|
| ↩ or ⌘↩ | Send |
| ⇧↩ | New line |
| / | Commands and skills (at the start of the message) |
| @ | Mention a file |
| # | Attach an issue or pull request (at the start of a word, in a project on GitHub) |
| ⌥↩ | New session from it (on an issue or pull request in the # list) |
| ⌘⇧A | Add files as context (Several at once; they show as chips) |
| ⌘⇧S | Take a screenshot and attach it (Pick an area of the screen) |
| ⇥ | Put the suggested reply in the box (in an empty box, after Claude's turn; Turn suggested replies off in Settings › Conversation) |
| ⇥ | Next blank (in a saved prompt; After the last blank, on to the text under the prompt) |
| ⇧⇥ | Previous blank (in a saved prompt; Backspace in an empty blank takes it out of the prompt) |
| ↑ or ↓ | Bring back an earlier message (at the start of your text; Esc goes back to what you were typing) |
| ⌥↑ or ⌥↓ | Highlight a message to reply to (in a companion's chat, with the message box empty; Esc takes the highlight off) |
| R | Reply in thread (in a companion's chat, with a message highlighted and the message box empty; Opens the message's thread, with the text cursor in its box) |
| ⌥↑ or K | Previous thread (in a companion's chat, in the order of its messages; K outside a text field; ⌥↑ in the thread's message box while it is empty) |
| ⌥↓ or J | Next thread (in a companion's chat, in the order of its messages; J outside a text field; ⌥↓ in the thread's message box while it is empty) |
| ⌥⇧↓ | Next thread with something new (in a companion's chat, with the message box empty; What needs your answer first, then new replies, each from the newest message up) |

**Permissions and questions**

| Shortcut | What it does |
|---|---|
| ⌘↩ or ⌃↩ | Allow, or send your answers (when a card is waiting) |
| Esc | Deny, or skip the question (when a card is waiting) |
| 1 to 9 | Pick an answer (when a question is waiting) |
| 1 to 4 | Answer a Decision (when the last reply ends with a Decision, outside the message box) |

**Catch-up**

| Shortcut | What it does |
|---|---|
| ↩ | Run the catch-up's main action (Commit, Reply, Review changes or Done) |
| Esc | Close the reply, the Changes panel, Details, then the catch-up (One at a time, the nearest first) |
| D | Review changes (Opens or closes the Changes panel) |
| C | Commit |
| R | Reply to Claude (Puts you in the message box) |
| E | Mark it done, and go to the next session to review |
| S | Skip to the next session to review (To review first, then Open; The skipped session stays as it is) |
| N | Write what's left in the session (Use as note takes what the catch-up says it needs) |
| L | Remind me later, and go to the next session to review |
| Space | Open or close Details, or show the folded catch-up |

**New session**

| Shortcut | What it does |
|---|---|
| ⌘1 to ⌘9 | Pick a recent project |
| ⌘F | Find a project (Opens the full list with its filter) |
| ⌘↩ | Start the session |
| ⌘⇧↩ | Add the prompt to the queue (Starts when you say so) |

**Projects**

| Shortcut | What it does |
|---|---|
| ⌥↑ or ⌥↓ | Previous or next project, same tab |
| ⌥⇧↑ or ⌥⇧↓ | Move the open project up or down the list (The order the sidebar and New session use) |
| ⌘F | Find a project in the list |
| ⌘1 to ⌘8 | Jump to a tab (Overview, Sessions, Triggers, Worktrees, Branches, Memory, Actions, Settings) |
| ⌘↩ | Open the project's Settings (in the project name's switcher) |

**Settings**

| Shortcut | What it does |
|---|---|
| ⌥↑ or ⌥↓ | Move a project in Settings › Triggers › Projects in order, or a model in Settings › Profiles › Models in the menu (on a project's or a model's arrows in the list; Or drag it) |
| ⌘F | Search settings |
| Esc | Close Settings |

<!-- shortcuts:end -->

</details>

## Your data

Seshboard reads the session files Claude Code already keeps in `~/.claude` (and in the folders of any other Claude profiles you add) and runs your own `claude` to do the work, so your sessions stay in one place whether you use the terminal or the app. Apart from asking GitHub whether there's a new Seshboard release (which you can turn off in Settings → About), it doesn't send anything anywhere else, and it never handles your Claude login: you sign in with Claude Code itself. Deleting a session moves its files to the Trash.

## Documentation

The full guide to every feature is on the website: **[seshboard.app](https://seshboard.app/)**.

- [Themes](docs/themes.md): the theme file format, every colour and where it shows, and code colours.
- [Claude Code mods](docs/mods.md): how Seshboard relays mods' requests and draws their trees, and the limits it keeps.
- [Project actions](docs/project-actions.md): add buttons for your own commands and prompts, and share them with your team.
- [Memory](docs/memory.md): where Claude Code's memory lives, the file format, what loads in a session, the personal folder and the Claude export import.
- [Links](docs/deep-links.md): open Seshboard from a `seshboard://` URL, with examples for the shell, READMEs, Raycast, Alfred and alerts.
- [VS Code companion](docs/vscode-companion.md): how the extension talks to Seshboard, what it keeps private, and how it is released.
- [Building, signing and notarisation](docs/building-and-signing.md): packaging the app, and signing it with an Apple Developer ID.
- [Development](docs/development.md): running from source, tests, and how the code is organised.
- [Homebrew](docs/homebrew.md): the cask and how each release updates the tap.
- [Changelog](CHANGELOG.md): what's new in each release.
- [Plan](PLAN.md): the roadmap and design decisions.

## Why the name?

*Sesh* is short for sessions: the sessions your agents run. *Board* is the one app where you manage them all.

## License

Seshboard and its VS Code companion are released under the [MIT License](LICENSE).

## Credits

Seshboard's colour theme and syntax colours come from the [Demo Time theme](https://github.com/estruyf/vscode-demo-time-theme) (MIT). Solarized is [Ethan Schoonover's palette](https://ethanschoonover.com/solarized/) (MIT), Nord is ported from [nordtheme/visual-studio-code](https://github.com/nordtheme/visual-studio-code) (MIT) and Catppuccin from [catppuccin.com](https://catppuccin.com/) (MIT); see [Themes](docs/themes.md#credits-and-licences).
