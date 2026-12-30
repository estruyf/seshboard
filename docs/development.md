# Development

Running Seshboard from source, testing it, and how the code is organised. See [PLAN.md](../PLAN.md) for the roadmap and design decisions, and [spike/FINDINGS.md](../spike/FINDINGS.md) for what the Phase 0 spike verified about the Agent SDK.

[← Back to the README](../README.md)

## Requirements

- macOS, Node 24+, npm 11+
- Claude Code installed and signed in (`claude` on your PATH)

On Windows 10 or 11 the same commands work, with [Git for Windows](https://gitforwindows.org) and PowerShell 7 recommended (Windows PowerShell 5.1 works). `node-pty` ships prebuilt binaries, so no Visual Studio build tools are needed. A few tests make symbolic links and are skipped unless Developer Mode is on (Settings › System › For developers). Run `npm run check` and `npm run smoke` on both platforms before a change goes in: see [Windows support](windows-support.md) for what differs.

## Commands

```bash
npm install
npm run dev        # Electron + Vite dev server with hot reload
npm run check      # typecheck every package + unit tests
npm run smoke      # build, launch, drive the UI, kill the engine once, verify it recovers
npm run build      # production bundles in apps/desktop/out
npm run icon -w @seshboard/desktop   # regenerate the app icon from its SVG
npm run dist       # package Seshboard.app and a .dmg (signed when a Developer ID is available)
npm run dist:notarized   # sign, notarise and staple
npm run smoke:packaged   # run the smoke test against the packaged app
npm run smoke:demo       # run the smoke test in the made-up home folder of the README screenshots
npm run chaos -- --phase repro   # chaos testing in a sandbox (see Chaos testing)
npm run dev:vscode       # rebuild the VS Code companion on every change
npm run build:vscode     # build it once (apps/vscode-extension/dist)
npm run package:vscode   # a .vsix in apps/vscode-extension
```

To run the VS Code companion, open the repository in VS Code and press F5 (**Run Extension**): it starts the *Watch extension* task (bundle and typecheck) and opens this repository in an Extension Development Host. See [VS Code companion](vscode-companion.md#developing-the-extension).

Packaging and signing are covered in [Building, signing and notarisation](building-and-signing.md).

### Next to the installed app

Development builds (`npm run dev`, `npm start`) keep their data in `~/Library/Application Support/Seshboard Dev` instead of the installed app's `Seshboard` folder. They have their own single-instance lock and their own database, so a dev build runs side by side with the installed app, and its migrations never touch the installed app's cache or your saved choices. The first launch copies the installed app's `preferences.json`. To run a second dev build at the same time (another worktree), give it its own folder:

```bash
SESHBOARD_DATA_DIR="$HOME/Library/Application Support/Seshboard Dev 2" npm run dev
```

## Tests

`npm run check` runs the TypeScript checks and the unit tests (Vitest).

`npm run smoke` launches the real app with a throwaway profile and drives it. It checks:

- startup time and the first session list
- the transcript, and that it opens scrolled to the end
- summarised tool activity, the Changes panel (read-only), search (⌘⇧F), the command palette (⌘K, ⌘⇧P and ⌘P, its modes, and New session up to the prompt without starting anything; ⌘K in the terminal clears it), the Tools window and two panes side by side
- the ⌘Q prompt, Settings (theme, sidebar style, tool activity, quit prompt), the terminal, project actions and syntax highlighting
- the app's own controls: resizing the sidebar, the themed dropdowns (keyboard and Escape), tooltips and pointer cursors
- the drop target on the message box while files are dragged over a session: images to attach, other files to mention (synthetic drag events, nothing is dropped)
- the usage band
- recovery after the engine process is killed

Each check is a step run by `SmokeRun` (`apps/desktop/src/main/smokeRunner.ts`): it is timed, a throw becomes a failed result, and a dialog or menu the step left open is closed before the next one. A step has 30 seconds; one that takes longer stops the run, and the steps after it are reported as not run, instead of failing one by one on a page in an unknown state. The output lists every step with its time and the slowest ones. A scripted run never takes the focus: its windows open without activating the app, and every page runs with Chromium's focus emulation, so it behaves as the focused window (toasts count down, focus moves as with a person at the keyboard). You can keep working in another app while it runs. Show, focus and activate windows through `windowFront.ts` (`presentWindow`, `focusWindow`, `stealAppFocus`), never with `win.show()` or `win.focus()` directly, so a new window keeps to this. When you add a step, wait for something on the page (`waitInPage`, or `settle` for an animation to finish) rather than for a fixed time: `shot` already settles before it takes a picture.

Screenshots and `result.json` go to `apps/desktop/.smoke`. Set `SESHBOARD_COLOR_SCHEME=light` or `dark` to force a colour scheme for a run without saving it.

`npm run smoke:demo` runs it in the made-up home folder the README screenshots are taken in (`scripts/screenshot-demo.ts`: a few git projects, their sessions, one of them running) instead of yours, so it finds the same things on every machine. It has no login: the usage band step is skipped there. Every push to `dev`, and every pull request that isn't opened by a maintainer, runs `npm run check` and then `npm run smoke:demo` on macOS, Windows and Linux (`.github/workflows/check.yml`, on Linux under Xvfb), since a runner's home folder has no `~/.claude`. On a maintainer's pull request the job is skipped; run it by hand on any branch with `gh workflow run check.yml --ref <branch>`. The screenshots and `result.json` of each run are attached to it as an artifact.

### Performance budgets

Counts, not timings, so they do not flake on CI. A unit test that guards a cost has a name starting with `BUDGET:`; run them with `npx vitest run -t BUDGET`, and the render check with `npm run smoke:demo -- --only "render budget"`. A change that raises one of these numbers should say why.

| What it guards | Where |
|---|---|
| A big transcript is read in full once, however many writes follow (`TranscriptCache` stats: one full read, one append per write) | `packages/engine/src/claude/transcriptCache.test.ts` |
| During a turn this app runs, the transcript hub reads the file once at the end, not on every write | `packages/engine/src/sessions/sessions.test.ts` |
| A busy session's writes send no `sessions.changed` and store no summary within the 15 s hold, and one change goes out after it (fake timers) | `packages/engine/src/sessions/sessions.test.ts` |
| Search indexes a session being written only when it is quiet or its turn ended, and adds only the new messages of a transcript that grew | `packages/engine/src/sessions/search.test.ts` |
| The plan-usage helper starts at most once a minute per profile for nudges, however often a turn ends | `packages/engine/src/host/usage.test.ts` |
| The Dock animation's Light mode: a frame every 300 ms at 256 px | `apps/desktop/src/main/dockActivity.test.ts` |
| A sidebar row is the same object while what it is built from is, and a host event for one session builds one row | `apps/ui/src/state/rowsStore.test.ts` |
| While a session streams 30 deltas a second, the sidebar renders at most 3 times and its rows at most 5 (the conversation and the message box are counted and printed; their limits wait for the streaming change) | the `render budget` smoke step in `apps/desktop/src/main/index.ts` |

The smoke step counts renders through `apps/ui/src/lib/renderCounts.ts`: `Sidebar`, `SessionRow`, `TranscriptView` and `Composer` call a counter, which exists only in a smoke build (`npm run smoke…` compiles `__RENDER_COUNTS__` in, see `electron.vite.config.ts`), so releases and development builds carry none of it. The step skips itself in a build without it (the packaged smoke).

### When the engine is stuck

A second or more without a turn for the engine's own thread gets a line in `engine.log` (`apps/desktop/src/engine/stallLog.ts`), two seconds after it ends:

```
Stalled for 2.8s: garbage collection 0.0s, CPU 2.7s, 173 page faults, watcher thread 0.0s late, at indexEverything (engine.js:2) < … Memory: heap 35 of 57 MB, …
```

| What the line says | What it was |
|---|---|
| CPU about as long as the stall, little garbage collection | Work on the engine's thread, at the function named |
| Mostly garbage collection | Too much in memory. With far less CPU than collection it also waited: for memory that was swapped out, or for its turn |
| Little CPU, `in a native call …` | The thread waited: for the disk, for a program it started, for memory that was swapped out, or for its turn |
| Little CPU, plain `at …` | Many short waits in a row, or one that ended just as the stack was read. The names are the first JavaScript after a wait, so look at what those functions call, or what ran just before: a file read, a query, a program. If nothing there waits: memory that was swapped out, or its turn |
| Watcher thread late for most of the stall | Nothing in the process ran: a computer with too much to do, or sleep the system didn't report |
| `(the computer slept)` | Sleep |

- Waiting for its turn goes with a `load` well above the number of cores, also when the watcher is on time: that thread needs next to no time. CPU at about half the stall is work that had to share the processor.
- Swapped out memory goes with a heap much larger than what is `in RAM`.
- The stack is one sample, taken a second in. One long task and many short ones in a row look the same.
- `in a native call, garbage collection or waiting for its turn, then at …` names the first JavaScript after that. That is where the thread was or what made the call, unless the call was the last thing its function did.
- `at an unknown place` is normal when nothing in the process ran, and possible for a stall of just over a second.
- `no watcher thread`: it stopped, so the line can't tell whether the whole process was held up. A warning earlier in the log says why.
- Page faults count new memory too, so only compare them between lines.
- `Still stuck after 10s` comes from the watcher thread while a long stall lasts, so one that ends in a restart leaves a line too.

### README screenshots

```bash
npm run screenshots
```

Builds the app and takes the screenshots in the README, in light and dark mode, into `docs/screenshots`. It runs against a made-up home folder (`apps/desktop/scripts/screenshot-demo.ts`): a few small git projects, their Claude Code sessions, and two sleeping processes in the live registry that stand in for sessions working and waiting in a terminal. `HOME` and `CLAUDE_CONFIG_DIR` both point there, so your own projects and transcripts never show up, and Claude Code finds no login, so nothing is sent. `apps/desktop/src/main/screenshotTour.ts` walks through the views; `scripts/screenshot-frame.mjs` puts each one in a window frame on a backdrop. The unframed captures stay in `apps/desktop/.screenshots`.

Run it again after a visible UI change, and always before a release (it is a step in [Releasing](building-and-signing.md#releasing-automated-in-github-actions)). The tour waits for each view's `data-` hooks and fails when one is gone, so a failing run means the tour is out of date with the UI. To add a view, add a step to the tour and the image to the README.

From VS Code's terminal it needs Node 24 on the PATH (the script itself unsets `ELECTRON_RUN_AS_NODE` for Electron).

### Chaos testing

```bash
npm run chaos -- --list
npm run chaos:round -- --seed 7000 --targeted
```

Drives the built app at random and at its edges (fast clicks, odd input, a changing world, a killed engine, corrupted files) in a sandbox of the same made-up home folder, and logs everything that goes wrong; its repro cases check findings with a verdict. macOS only. See [Chaos testing](chaos-testing.md).

Tests that call the real Claude Code (a few cents of Haiku each) are opt-in and need a throwaway git repo:

```bash
SESHBOARD_LIVE_CWD=/path/to/throwaway-repo npx vitest run claude.live
SESHBOARD_SMOKE_LIVE_CWD=/path/to/throwaway-repo npm run smoke
```

The live smoke step drives the real window. It starts a session in that folder, attaches an image, approves a permission prompt, waits for the reply, runs a `/` command, checks the live Tools window, previews undoing file changes, forks from the reply, opens the Claude Code terminal tab and deletes the session. It refuses to submit if the folder field shows anything else.

## Layout

| Path | What it is |
|---|---|
| `apps/desktop` | Electron main process, preload, and the engine utilityProcess entry |
| `apps/ui` | React 19 renderer |
| `packages/engine` | The engine: plain Node, no Electron imports. Cache DB and search index, Claude Code sessions, git, terminals, project actions, usage |
| `packages/protocol` | zod contract + typed RPC over MessagePorts, shared by engine and UI |
| `apps/vscode-extension` | The VS Code companion, which talks to the engine over a Unix socket. See [VS Code companion](vscode-companion.md) |
| `spike/` | Phase 0 throwaway experiments against the Agent SDK |
| `docs/` | These pages |

`@seshboard/protocol` has four main entry points:

- `.` has everything, including the zod schemas. The engine uses it.
- `./client` is the RPC client only, so the renderer bundle stays free of zod.
- `./bridge` holds the IPC constants and preferences types for main and preload.
- `./companion-client` is the VS Code companion's: its RPC client, the line transport for the socket and the companion contract's types, without zod.

## Preferences

Main keeps the app's preferences (theme, sidebar style, quit prompt) in `preferences.json` in the app's data folder (`~/Library/Application Support/Seshboard`, or `Seshboard Dev` for a development build). The preload reads them synchronously at page load, so the first paint already has the right theme and layout. Changes go through main, which saves them and broadcasts them to every window.

The colours are the [Demo Time theme](https://github.com/estruyf/vscode-demo-time-theme)'s, as CSS variables in [`apps/ui/src/styles.css`](../apps/ui/src/styles.css). Code blocks use its syntax colours from [`apps/ui/src/lib/themes`](../apps/ui/src/lib/themes).

## App icon

The icon is a patch panel with two cables hanging between its jacks. Its source is [`apps/desktop/build/icon.svg`](../apps/desktop/build/icon.svg). Edit that, then run `npm run icon -w @seshboard/desktop` to regenerate:

| File | Used for |
|---|---|
| `apps/desktop/build/icon.png` | 1024×1024; the Dock icon while developing, and the About panel |
| `apps/desktop/build/icon.icns` | Every macOS size, for the packaged app |
| `apps/ui/src/assets/app-icon.png` | 64×64, without the macOS margin, for the sidebar header |

The SVG is rendered with Electron (Chromium), and the `.icns` is built with macOS's `sips` and `iconutil`, so nothing extra needs installing.
