# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Copilot and others) working on Seshboard, a macOS desktop app (that runs on Windows and Linux too, see [docs/windows-support.md](docs/windows-support.md) and [Building: Linux](docs/building-and-signing.md#linux)) for managing Claude Code sessions. People should start with [README.md](README.md); the design and roadmap are in [PLAN.md](PLAN.md).

## Architecture

Seshboard is an Electron app in five npm workspaces, plus its VS Code companion extension, its website and the remote app for phones:

| Path | What it is | Rules |
|---|---|---|
| `packages/protocol` | zod contract and typed RPC over MessagePorts | The single source of truth for every request and event. Entry points: `.` (with zod, for the engine), `./client` (types and RPC client only, no zod, for the renderer), `./bridge` (IPC channels and preferences, plain TypeScript, for main and preload), `./companion-client` (the VS Code extension's client and socket transport, no zod). |
| `packages/engine` | Plain Node; runs in an Electron `utilityProcess` | **No Electron imports.** Owns the SQLite cache, the session index and search, Claude Code processes (through the Agent SDK), git, terminals, project actions and usage. |
| `packages/canvas` | The canvas SDK (`@seshboard/canvas`) and what the engine and a canvas's process say to each other | A project's canvas (`.seshboard/canvases/<name>/canvas.mjs`) imports it; the engine starts the canvas with the runner, which resolves the import. Plain TypeScript, no dependencies, no zod. Entry points: `.` (the SDK), `./wire` (the messages, for the engine). See [docs/canvases.md](docs/canvases.md). |
| `apps/desktop` | Electron main process, preload, and the engine entry | Main does what needs Electron: windows, menus, dialogs, notifications, the Trash, preferences. The preload is sandboxed and exposes `window.seshboard`. |
| `apps/ui` | React 19 renderer, Tailwind 4, zustand | Talks to the engine only through the RPC client, and to main only through `window.seshboard`. |
| `website` | The website and docs (Astro + Starlight), published to GitHub Pages by `website.yml` | Pages are MDX in `website/src/content/docs/`. Colours come from the app's `--sb-*` tokens (`website/src/styles/switchboard.css`); keys use `<Kbd shortcut="…">` from the shortcuts registry, which renders them for macOS and Windows (the reader picks in the header), and `<Os>`/`<OnlyOn>` hold words and passages that differ by platform. Every feature is listed in `website/src/content/features.json`, which a test checks against the palette commands, shortcuts, Settings sections and project tabs. |
| `apps/remote` | The remote app (React, Tailwind), built into the website at `/remote/` | A paired phone's view of the sessions, over an end-to-end encrypted channel through a tunnel ([docs/remote-access.md](docs/remote-access.md)). Talks to the engine only through `@seshboard/protocol/remote-client` (no zod) and the remote contract, never the app's. Transcripts are rendered as text, never HTML. Pure logic (links, transcript merging, the layout's breakpoints, the thresholds of swipes, the drawer and pull to refresh) lives in `src/lib` with tests next to it. Overlays the back gesture closes (sheets, the sessions drawer) go through `useOverlayHistory`. |
| `apps/vscode-extension` | The VS Code companion, bundled with esbuild into `dist/extension.cjs` | Talks to the engine only over its Unix socket (`packages/engine/src/companion/`), through `@seshboard/protocol/companion-client` (no zod). Pure logic (payloads, exclusions, discovery, which session) lives in modules without `vscode` imports, with tests next to them. Released on its own (`release-vscode.yml`, tags `vscode-vX.Y.Z`); see [docs/vscode-companion.md](docs/vscode-companion.md). |

The path of a feature is usually: add the request or event to `packages/protocol/src/contract.ts`, handle it in `packages/engine/src/engine.ts` (logic in a module next to it), and call it from the UI with `client.call(...)` / `client.on(...)`.

### Claude Code

- Sessions run through `@anthropic-ai/claude-agent-sdk` (pinned), using the user's own `claude` binary and login. Only `packages/engine/src/host/sessionHost.ts` and `hostManager.ts` drive `query()`, plus the helpers listed below in `host/usageMonitor.ts`, `autoModel/router.ts` and `catchUp/summary.ts`. Keep it that way.
- Read transcripts through the SDK (`listSessions`, `getSessionMessages`, `forkSession`, …) in `packages/engine/src/claude/sessionSource.ts`. Parse Claude Code's on-disk formats only where the SDK has no answer (the live registry in `~/.claude/sessions`, `agent-*.meta.json`, `installed_plugins.json`, `oauthAccount` in `~/.claude.json`, `enabledPlugins` in the settings files), and degrade quietly when a format changes.
- Short-lived helper processes (command lists, Tools) never get a prompt, except these, each in its own place:
  - `/usage` (`host/usageMonitor.ts`): the local command, which uses no tokens.
  - Auto model (`autoModel/router.ts`) and the catch-up summaries, commit messages and day in short (`catchUp/summary.ts`): one Haiku question each, in the home folder with no tools, MCP servers or settings files. When Claude Code can't run (no `claude` to start, or no working login; not a timeout or a bad answer), a catch-up summary, "why" or commit message for a provider session goes to that session's provider profile instead (`catchUp/providerFallback.ts`, through `ProviderDriver.answerOnce` and its `cheapModel`, Copilot's; at most 2 at once, its tokens in `catchup_usage` as `catchup-` rows on the provider profile's scope); a Claude Code session never does, and the day in short has no session to follow. Settings › Conversation › Helper model swaps Haiku for a provider profile's model in all of them and in Auto model (`preferredHelper`, one shared `ProviderAsker` for the limit and the model list; any failure goes back to Haiku); keep a new Haiku helper behind it, unless it needs the session's context or tools.
  - Ask about this session (`HostManager.askAbout`): the question goes to a fork of the session, behind a read-only PreToolUse hook.
  - A companion's runs of its own (`HostManager.lookAround`, #424): its brief on the days and time you set, an event's Do it and a duty's run or try, each one turn in a fresh session with the companion's system text and notes index (not a fork of its chat, which would carry the whole chat into every step) and its `seshboard` server in the `work` role, behind a PreToolUse hook (`workCheck` in `companions/lookGuard.ts`) that lets through only reading within its reach, `gh` on the repositories its GitHub source covers (`companions/ghScope.ts`), ToolSearch (Claude Code defers the server's tools) and the tools that run may use (`sourceTools`: its sources at their levels, and what its event or duty needs); the engine refuses the rest too. The older `look` role (suggest, read_notes, write_notes, find_notes, notify_me) stays for a companion without a work runner. Its tokens are recorded under the companion's session. On another agent it goes through the provider's own `ProviderDriver.look` instead (`ProviderHosts.lookAround`; Mistral Vibe's: a throwaway fork with only reads and the look's tools approved, stopped when Vibe's own config runs anything else unasked (`vibeUnasked.ts`), its tokens from Vibe's stats, recorded on the provider profile's scope; Copilot's: the same throwaway fork as its Ask, with only reads and the look's tools approved, its tokens from `assistant.usage`; Codex's: a fresh ephemeral `thread/start` (not a fork of its chat) with the companion's system text as developer instructions, the look's server on that thread alone and `enabled_tools` set to the look's tools, its tokens from the growth of its `thread/tokenUsage/updated` totals; Antigravity has none: its own permission settings can run a tool with no request, so a guard would not see it); a provider without one has no look, never a Claude Code fallback.
  - A duty's proposal (`HostManager.answerOnce` through `CompanionsDeps.propose`): one question on the companion's profile and model with no tools, that turns your sentence into a duty's fields as JSON; nothing is saved.
  - Fit with AI (`HostManager.answerOnce`, Duplicate to… and Sync from… on a trigger): one question without a session, like Auto model's, plus a PreToolUse hook that refuses any tool, with the target project's files fenced as data. On a provider profile it goes through the provider's own `ProviderDriver.answerOnce` instead (`ProviderHosts.answerOnce`; Copilot's: a throwaway session with every tool excluded and every request refused, in an empty folder, deleted after, its tokens recorded as `fit-` rows on the provider profile's scope); a provider without one (Codex, Antigravity: no way to turn their tools off; Vibe: not built yet, though `session/start` takes `agentConfig.enabledTools`) has no Fit with AI, never a Claude Code fallback.

  All of them use `persistSession: false`, register their ids as ephemeral so they don't show up as sessions, and record the tokens they use for Usage.
- The SDK can throw asynchronously after interrupts: every session is wrapped so one failing session can't take the engine down.
- **Browser control**: every agent Seshboard runs (Claude Code, Copilot, Codex) gets its `browser` MCP server (`apps/desktop/src/browserMcp/`), which sends each call to the engine's bridge (`packages/engine/src/browser/browserBridge.ts`) over a local socket, with the session's token. The bridge lets pages on this computer and the project's `browserSites` through, asks in the session's permission card for any other site, and main runs the call on the session's page (`main/browserAgent.ts`). See [docs/browser.md](docs/browser.md#agents-in-the-browser).
- **The orchestrator** (`packages/engine/src/orchestrator/`, [docs/orchestrator.md](docs/orchestrator.md)): a session started with Run as › Orchestrator hands tasks to sessions it starts. Whatever agent runs it gets Seshboard's `orchestrator` MCP server (`apps/desktop/src/orchestratorMcp/`), built like the `browser` one: each call goes to the engine's `OrchestratorBridge` over a local socket, with the session's token, and runs only for a session that is an orchestrator. A start goes through `createSession` behind the focus and usage limits, never around them. Only an orchestrator gets the server's four tools (and `run_pipeline`, `get_run`, `list_computers`); keep it that way. Every other session gets the `seshboard` server (the same script, the `session` role): `start_session` and the tools that read and set up pipelines, triggers, schedules and actions ([docs/seshboard-tools.md](docs/seshboard-tools.md)). Whatever saves or starts asks you on an approval card first (`askApproval`), in every mode; keep that the gate.
- **Providers** (`packages/engine/src/providers/`): other agents (GitHub Copilot CLI), through profiles: a profile is Claude Code's or another provider's (`ClaudeProfile.provider`, Settings › Profiles), with its own folder and login. Each provider profile gets one `ProviderAdapter` (`registry.ts`, `ProviderProfiles`): its sessions are read from its own files, and a provider with a `driver` runs them through its own CLI and login (never a credential of Seshboard's). `profiles.runtimes()` is Claude Code's profiles only; `profiles.providerProfiles()` the others. `RoutedHostManager` sends a provider's sessions to `ProviderHosts`; Claude Code's own actions refuse them (`READ_ONLY_SESSION`) unless the provider lists them in `supports` (Copilot: all of them, through its own APIs and the same git steps at start; a pipeline step picks its tool, and a run moves to a provider only when the user picks it: `pipelines.run`'s `runOn`, sent by New session's Run as on that provider's profile and by a provider session's Run pipeline menu, a trigger's own or project profile, and the pick in the `run_pipeline` approval card's Steps run with; every inferred start (the `seshboard` tool unless you pick there, the phone, another computer) stays Claude Code's). How to add one: [docs/providers.md](docs/providers.md).
- **Claude profiles** (`packages/engine/src/profiles/`): each is a config folder with its own login. Anything that starts Claude Code gets the profile's environment (`envFor` in `engine.ts`); never set `CLAUDE_CONFIG_DIR` for the built-in profile. The SDK's transcript readers only read `process.env.CLAUDE_CONFIG_DIR`, so they go through `ConfigDirLane`; don't call them around it.

## Development branch

The default branch on GitHub is `main`, but development happens on **`dev`**. Treat `dev` as the base for everything:

- **New worktrees and feature branches** start from `origin/dev`, never from `main`. If a tool starts from `main`, rebase onto `origin/dev` before the first commit.
- **Pull requests** target `dev` (`gh pr create --base dev`). Only a release or a hotfix goes to `main` (see Releases).
- **Diffs and reviews** compare against `origin/dev`, not `main`.

## Commands

```bash
npm install
npm run dev          # Electron + Vite with hot reload
npm run check        # typecheck every package + unit tests (Vitest)
npm run smoke        # build, launch the real app with a throwaway profile, drive the UI
npm run smoke:demo   # the same in a made-up home folder (what CI and agents run); add -- --only "pop-out" for some steps
npm run screenshots  # retake the README screenshots in a made-up demo home folder
npm run dev:vscode   # rebuild the VS Code companion on every change (F5 in VS Code runs it in a dev host)
npm run dev:remote   # the remote app at http://localhost:5199/remote/ (start the app with SESHBOARD_REMOTE_APP_URL set to it)
npm run website:dev  # the website and docs with hot reload
npm run website:build          # build the website; fails on a broken internal link
npm run website:screenshots    # retake the website's screenshots in a made-up demo home folder
npm run chaos -- --phase repro # chaos testing in a sandbox (macOS; docs/chaos-testing.md)
npm run dist         # package the app for this OS: Seshboard.app and a .dmg, the Windows installer, or the Linux AppImage, .deb and .rpm
```

Before you report a feature as done, `npm run check` and the smoke steps for what you changed must pass. The full `npm run smoke:demo` runs only on the pull request (`.github/workflows/check.yml`, on macOS, Windows and Linux) and before a release, never while you build or update a feature (see Working on a feature).

## Working on a feature

Most of the time in a feature goes into rerunning slow checks and re-reading the same code. Keep each run small:

- **Check only what you touched while you build.** After a change, run the tests next to it (`npx vitest run <files>`) and `npm run typecheck` (or one workspace's: `npm run typecheck -w @seshboard/ui`). Run the smoke steps for your area with `npm run smoke:demo -- --only "<part of the step label>"` (the labels are the `step(...)` lines in `runSmokeStep`; repeat `--only` for more, and steps inside "projects" run with it). Run `npm run check` once, at the end of the feature. Don't run the full `npm run smoke:demo`: the pull request runs it on every platform and shows what the feature broke elsewhere. When you change shared code (the palette, the composer, the stores, `main/index.ts`), also run the steps of the features that use it. The full run is only for a pull request and a release: not for a feature that goes to `dev` without a pull request, and not when a feature's brief asks for it at the end (run the steps for what changed instead). To see whether a failing step already fails on `dev`, run that step with `--only` on a clean checkout, not the whole suite.
- **Agents run the demo smoke** (`smoke:demo`, what CI runs): a made-up home folder with the same projects and sessions on every run, so a step always works on the same session and a failure can be reproduced. It is also faster, and the agent's own session is not in it. The plain `npm run smoke` runs against your real `~/.claude`, so its results depend on your recent sessions; started from Claude Code, some of its steps fail by design (the agent's session and folder are off limits, see Smoke test). Leave it to a person in a terminal with no Claude session in this repository.
- **A step that fails every time is not flaky.** Check whether a recent change altered what the step expects (`git log -p` on the component) before rerunning: a rerun of a step that is out of date costs a full run and tells you nothing.
- **One agent per feature.** An agent that already read this file and the code it needs keeps that: continue it (SendMessage) for the next step instead of starting a fresh one, which reads everything again.
- **Small specs.** Split a spec that is several features (a view, its actions, its sidebar entry) into a core that ships first and follow-ups. Each run stays short and is less likely to hit a rate limit.
- **Features side by side** go in their own git worktree (the Agent tool's `isolation: "worktree"`). A new worktree has no `node_modules` of its own and would resolve packages from the main checkout, on another branch: run `npm install` in it first (if npm skips install scripts, run `node node_modules/electron/install.js` for Electron). Smoke runs take turns; use `--only` in each worktree.
- **Node 24 or later** (`engines`). If `node -v` says otherwise, put a newer Node first on the `PATH` (on a Mac with Homebrew, `/opt/homebrew/bin`).
- **Docs and screenshots wait for the release** ([docs/releasing.md](docs/releasing.md)). Per feature, add its `CHANGELOG.md` line and its `website/src/content/features.json` entry (`npm run check` needs it); the pages and screenshots are written at release time.
- **Read the detail only for your area**: [.claude/rules/ui.md](.claude/rules/ui.md) and then the one section of [docs/ui-patterns.md](docs/ui-patterns.md) you need for the UI, and the subsystem docs in `docs/` (remote access, session linking, mods, themes, Windows, the browser) when you change that subsystem. For a browser bug that traces back to `<webview>` (focus, keys, hidden pages), read [docs/browser.md](docs/browser.md): it says when to recommend moving to `WebContentsView`.

## Conventions

- **TypeScript strict, ESM, Node 24+.** Files import each other with explicit `.ts`/`.tsx` extensions. There is no formatter or linter: match the surrounding code (2-space indent, single quotes, semicolons, long lines are fine).
- **Comments** explain why, in plain sentences, at the density of the surrounding code. JSDoc on exported functions and on non-obvious fields.
- **Testable logic lives in pure modules.** Unit tests must not import modules that touch `window` or `localStorage` at load time; put pure helpers in their own file (see `toolSummary.ts`, `agentRuns.ts`, `lib/fuzzy.ts`, `lib/unifiedDiff.ts`). Tests sit next to the code (`*.test.ts`).
- **Engine tests** use real temporary directories, real git repositories and a real SQLite file, not mocks. The SDK is injected (`SdkRuntime`), so host tests fake Claude Code.
- **macOS, Windows and Linux.** Code that differs per platform goes through one helper for each question, never a path or key written for macOS:
  - paths: `isAbsolutePath`, `isSameOrInside`, `pathInside`, `joinPath` (`packages/protocol/src/paths.ts`) and `basename` (`apps/ui/src/lib/format.ts`), never `split('/')` or `startsWith('/')`; the zod `AbsolutePath` takes only this platform's form;
  - the shell: `userShell()` (`packages/engine/src/system/shell.ts`), for the file, its arguments, `quote` and `sequence`;
  - starting a `.cmd`: `viaCmd()` (`system/windowsCommand.ts`);
  - keys: `mod` in the registry, `modKey(event)` in handlers;
  - wording: `fileManagerName()` and `trashName()` (`apps/ui/src/lib/platform.ts`).

  Linux takes the POSIX side of each (paths, `$SHELL`, the Ctrl keys of Windows); where macOS calls an app by its bundle (`open -a`), Linux uses a command on `PATH` or `xdg-open`.

  Pure helpers take the platform as a parameter, so the macOS tests run on Windows and the other way round.
- **`~/.seshboard`** is Seshboard's folder in the home folder, for files people read and edit (the sync's clone, later canvases), through the one helper, `seshboardHome()` (`apps/desktop/src/main/seshboardHome.ts`), which main hands the engine as `--seshboard-home`; `~/.seshboard-dev` for development builds, a folder in the throwaway profile for scripted runs, `SESHBOARD_HOME` to override. The app's own data stays in its support folder.
- **Schema changes** go through a new migration appended to `packages/engine/src/db/migrations.ts`. The cache is derived from `~/.claude` and may be dropped and rebuilt; `owned_sessions`, `session_flags`, `project_settings`, `project_actions`, `action_order`, `provider_notes`, `browser_tabs`, `browser_favorites`, `browser_bookmarks`, `browser_profiles`, `browser_visits` and `browser_visit_icons` (the History view), `orchestrators`, `orchestrator_workers`, `agent_links`, the switches and Triggers settings in `automation_settings` and `trigger_project_switches`, a trigger's history in `trigger_versions` and what Clear history removed in `trigger_cleared_versions`, the worktree clean-up's settings in `worktree_cleanup_settings` and its history in `worktree_cleanup_runs`, device sync's `sync_settings`, `sync_projects`, `sync_base` and `sync_activity`, what agents may do across computers in `agent_access`, and their messages for an offline computer in `agent_outbox`, the folder a session moved to in `session_folders`, Claude's answers to messages you sent while it worked in `mid_turn_replies`, your personas in `personas`, and companions in `companions`, `companion_projects`, `companion_sessions`, `companion_rules`, `companion_suggestions`, `companion_questions`, `companion_looks`, `companion_asks`, `companion_relays`, `companion_seen`, `companion_cards`, `companion_event_fires`, `companion_sources`, `companion_duties`, `companion_later` and `companion_follows` hold user choices or what nothing else has, and must survive.

### UI

The UI rules (theme tokens, light and dark, narrow panes, form controls, dialogs, the command palette and shortcut registries, the type scale, status colours, buttons, components, layout) are in [.claude/rules/ui.md](.claude/rules/ui.md). Claude Code loads it when you work in `apps/ui`; other agents, read it before you change the UI. The detail for each area (split view, catch-up, mods, charts and more) is in [docs/ui-patterns.md](docs/ui-patterns.md); open only the section you need.

**Copy.** Plain, short sentences. Say what something does ("Allow", "Start session"), not how. No em dashes.

**Shortcuts on buttons.** A button never shows its shortcut on its face, only in its tooltip. Pass `shortcut` (or `kbd`) to `Button`: it puts the keys in the tooltip and in `aria-keyshortcuts`. Never put a `Kbd` inside a button or a clickable row. Details in [.claude/rules/ui.md](.claude/rules/ui.md) (Keyboard first).

### Smoke test

`apps/desktop/src/main/index.ts` holds the smoke steps (`run…Step` functions); `runSmokeStep` runs each through `smokeRun.step(label, …)` (`smokeRunner.ts`: timed, 30s limit, cleaned up after), and `apps/desktop/scripts/smoke.ts` prints their results and times. A new step is one `step(...)` line there, returning `ok: …` or what went wrong; `npm run smoke -- --only "<label>"` runs it with the two steps that open the session (`always: true`) and nothing else. A step that needs an earlier one's state says so in a comment, so `--only` can name both. Wait for conditions (`waitInPage`, `until`, `settle`), never for a fixed time, except to show that something did *not* happen. Steps find elements by `data-*` attributes, so give new UI a `data-` hook when you add it. Steps must be **read-only on real data**: the app runs against the user's real `~/.claude` and projects, with a throwaway app profile. Never stage, revert, delete or send anything outside the sandbox. Never type into, or run anything in the folder of, a session that is running in Claude Code right now (often the agent's own session, which started the run): steps that pick a session skip `runningSessions()`, and the one whose folder later steps use also skips sessions in a running session's folder or inside it (`inRunningFolder`).

### Live tests (real Claude Code, costs a little)

Opt-in and only in a throwaway git repository:

```bash
SESHBOARD_LIVE_CWD=/path/to/throwaway-repo npx vitest run claude.live
SESHBOARD_SMOKE_LIVE_CWD=/path/to/throwaway-repo npm run smoke
# Canvases: an agent builds one of your canvases, then the message box beside it starts a Haiku session
SESHBOARD_SMOKE_LIVE_CANVAS_CWD=/path/to/throwaway-repo SESHBOARD_SMOKE_LIVE_CANVASES=/path/to/throwaway-canvases npm run smoke -- --only "live canvas"
```

**Never point these at a real project.** The live smoke step refuses to submit unless the folder field shows the sandbox; keep that guard.

## Documentation

- `README.md` is for people using the app: what it does, how to install it, shortcuts, settings. No implementation details.
- Technical material goes in `docs/` (`development.md`, `building-and-signing.md`, `project-actions.md`) and is linked from the README.
- Update `PLAN.md` when a phase or roadmap item changes status.
- The website (`website/`) documents every feature for people using the app. A change people can see gets its `features.json` entry with the change; its page and screenshots are updated before the release (the [docs checklist](docs/releasing.md#docs-checklist)).
- Keep `CHANGELOG.md` up to date: when a change is visible to people using the app, add a line to the `## [Unreleased]` section at the top (create it if it's missing), written for them, not about the implementation. At release time that section becomes `## [X.Y.Z] - YYYY-MM-DD` (see Releases).

## Releases

### Branches

- **`dev`**: where work lands, by commit or pull request. Betas are tagged here.
- **`main`**: what is released, nothing else. It only moves when a release is merged into it (or for a hotfix), and the website deploys from it, so the docs go live with the release that has the feature.

The release workflow fails when a release is tagged off `main` or a beta off `dev` (`.github/scripts/release-branch.sh`).

### Release

The steps to prepare and publish a release, a hotfix or a beta, the release workflow, the VS Code companion's release and the docs checklist are in [docs/releasing.md](docs/releasing.md). Read it only when the user asks for a release.

## Safety

- Commit, push, tag or publish only when the user asks.
- Never handle passwords, certificates or app-specific passwords, and never change keychain or system settings. The user runs `notarytool store-credentials` and adds CI secrets themselves.
- Deleting is always to the Trash (`shell.trashItem` in main), guarded by `apps/desktop/src/main/trashGuard.ts`: session files only, new files inside a git repository for a revert, memory files, and (device sync's scope, `isTrashableSyncPath`) only the files sync owns in a tool's config folder or a memory folder, when an item deleted on another device comes off this one.
