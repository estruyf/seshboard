# Device sync

Sync keeps a person's setup the same on every device (Macs, Windows PCs, Linux): Claude Code's, Codex's and Copilot's settings, instructions, skills and memory, and Seshboard's own settings. It is local-first: no Seshboard server, off by default. Issue [#59](https://github.com/estruyf/seshboard/issues/59) holds the design discussion and its comments; the screens are on the design canvas linked there. This note is the design as it is built.

> Status: being built on `feat/device-sync`. Slices 1 to 3 (the engine: core, item sources, encryption) are in; see [As built](#as-built-slices-1-to-3). Each later slice updates this note when it lands.

Sync works through the sync location alone (a folder or a Git repository). It never depends on Remote or paired computers.

## Decisions

These were settled in the discussion on #59. Don't reopen them without asking.

- **Seshboard owns the sync format.** It never mirrors `~/.claude` (or `~/.codex`, `~/.copilot`) directly. Each device exports items to the sync location and imports what other devices wrote. Claude Code never sees half-synced files, and Git conflict markers never reach a tool.
- **One file per item** (a skill, an agent, a command, a setting file, a memory, a Seshboard preset) with its id, timestamp, device id and schema version. Different items never conflict. For the same item the newest wins, and the older version stays in history ("restore previous version").
- **Tombstones** for deletes, so a delete on one device isn't read as a missing file on another.
- **Whitelist only.** Never synced: logins and credentials (`.credentials.json`, Codex's `auth.json`, Copilot's `config.json`), `~/.claude.json`, transcripts, databases (`*.sqlite`), project trust (kept by absolute path), Copilot's `permissions-config.json`.
- **Two backends.** Folder (iCloud Drive, Dropbox, OneDrive, Syncthing: the cloud does transport, Seshboard watches the folder) and Git (Seshboard runs the loop).
- **Git: the user's own `git`**, shelled out through the engine's `git()` helper, never a bundled library. Auth is the user's Git setup (SSH agent, credential helper, `gh`, Git Credential Manager on Windows). Seshboard never stores a Git token.
  - Its own clone in the app's data folder, never inside `~/.claude`.
  - On a local change: debounce a few seconds, write item files, commit, `pull --rebase`, push.
  - Pull on launch, on a timer (every few minutes), after sleep, and before a session starts.
  - The user never sees a Git conflict: clashes resolve by item timestamp, the losing version goes to history.
  - Offline commits wait and push when the network is back.
  - A public repo is refused unless encryption is on (check with `gh api` when `gh` is there, else by an unauthenticated `git ls-remote`).
- **Only Seshboard commits** to the sync clone. Agents never write there.
- **Encryption (optional): Node's built-in crypto, no new dependency.** scrypt derives a wrapping key from the passphrase. A random 256-bit data key encrypts each item with AES-256-GCM and a random nonce, the item id bound as associated data. The data key is stored wrapped twice in `keyfile.json` in the sync location: by the passphrase and by the recovery key (shown once at setup, Copy and Save as .txt). Locally the data key is kept with Electron `safeStorage` (main). File names are random ids when encrypted; name, kind and timestamp live inside the ciphertext. Change passphrase re-wraps the key. Format versions in every item and in the keyfile, so an older Seshboard never corrupts newer data.
- **Devices**, not "Macs": a device has a name, an OS, Seshboard's version and a last-synced time (set each time that device finishes a sync), kept in the device registry in the sync data. A device on an older version says it needs an update to read newer items.
- **Projects are identified by their Git remote, never by path.** The project id is the normalised remote (`git@github.com:owner/repo.git` and `https://github.com/owner/repo` both become `github.com/owner/repo`). A monorepo project adds its subfolder (`github.com/acme/app#apps/web`). Match on `origin` first, then `upstream` (a fork). A repo without a remote gets a made-up id and is linked by hand on each device, or stays on this device. Two clones of one repo on a device: ask which one. Worktrees belong to their main repo's project.
- **Each device keeps its own map** from project id to path. That map never syncs.
- **Profiles match per tool by a "Sync as" name.** A Codex profile only ever matches a Codex profile. Profile ids are made up per computer (`ExportedProfile`), so the name is the key.
- **Project memory** syncs keyed by project id: export reads each linked project's folder through `memoryDirFor` (`packages/engine/src/memory/folders.ts`), import writes to `memoryDirFor` for this device's path. A project not on this device keeps its memory in the sync until it is linked.
- **`MEMORY.md` never syncs as an item.** Each device rebuilds it from the memory files' frontmatter. The personal index links files by full `~/…` path, which differs per device.
- **Secrets.** Before anything leaves the device, `findSecrets` (`packages/engine/src/memory/secrets.ts`) runs over each item. Tokens in MCP server settings are taken out and kept in the Keychain (`safeStorage`) on this device; each device asks for its own. A memory with a token is held back on this device until the user fixes it.
- **Per tool:**
  - Claude Code: `settings.json`, `CLAUDE.md` and `rules/`, skills (large or binary files skipped), agents, commands, the plugin list (enabled plugins and marketplaces, never plugin code), personal memory, project memory.
  - Codex: `config.toml`, `AGENTS.md`, `rules/`, `hooks.json`, `agents/*.toml`, skills, memories (`~/.codex/memories/`). Codex calls memories generated state: Seshboard writes them only while no Codex session runs on that profile.
  - Copilot CLI: `settings.json`, `mcp-config.json` (without tokens), `copilot-instructions.md`, `instructions/`, `agents/`, `skills/`, `hooks/`. Copilot Memory lives on GitHub: show its on or off state, nothing to sync.
  - Antigravity: nothing yet (no documented format).
  - Seshboard: the sections of the settings backup (`BACKUP_SECTIONS`, `packages/engine/src/settings/settingsTransfer.ts`), project defaults keyed by project id.
  - Each provider says where its items live through its adapter (`packages/engine/src/providers/registry.ts`); a tool without a sync part syncs nothing.
- **First sync on a device with its own setup:** a preview grouped as Different, New, Only here and Same, then **Merge** (default: newest wins per item, things only here are kept and synced) or **Replace with synced** (the current setup goes to Backup first).
- **New settings reach running sessions only after a restart.** After an import, each running session whose profile or project the change touches gets a banner: "New settings from MacBook Air: settings.json and 2 skills. Restart to use them." Restart stops the process and resumes the same session. It never restarts during a turn: a busy session restarts after its turn ends. Settings › Sync has "Restart idle sessions". New memory files need no restart. Copilot applies changed instructions from the next prompt, so for Copilot only its settings need a restart.
- **Config issues on this device** (a synced project not here or moved, an MCP server that needs its token here, an expired Git sign-in, this app too old for the synced data) get a system notification once per issue, a "Sync needs you" card on Home until fixed, "N to fix" in the caution colour in the sidebar footer, and the list at the top of Settings › Sync. "Sync paused" (error colour) is only for when sync itself fails.

## Shared memory for every tool

The personal memory folder is the one source that reaches every tool. Seshboard generates what each tool reads from it, and nobody edits that by hand. Each tool gets the `MEMORY.md` index (links by full path), not every memory, and opens a file when it needs it. The instructions also say where to save a new memory about the user (a file in the personal folder plus a line in `MEMORY.md`). Sync carries the folder, never the generated parts: each device writes its own with its own paths. Project memory stays per tool for now.

| Tool | Sessions Seshboard starts | Sessions started in a terminal |
|---|---|---|
| Claude Code | The import line in `CLAUDE.md`, as today | The same |
| Codex | Developer instructions (`codexDriver.ts`, `developerInstructions`), plus the personal folder as a writable root of the thread's sandbox | A marked block in `~/.codex/AGENTS.md` (Codex reads one file per folder) |
| Copilot CLI | The appended system message (`copilotDriver.ts`), plus the personal folder allowed by Seshboard's own permission answer | Seshboard's own file `~/.copilot/instructions/seshboard-memory.instructions.md` (under `COPILOT_HOME`) |

Size: Claude Code loads the first 200 lines or 25 KB of `MEMORY.md`; Codex stops adding instruction files at `project_doc_max_bytes` (32 KiB by default). The memory meter shows the smallest limit.

## Phases 2 and 3

- **Hand-off** ("Continue on another device" in the session menu): pack the transcript and memory, push a WIP branch of the project, and put a hand-off bundle in the sync. The other device gets a Home card with Continue: it remaps paths through the project map, checks out the branch and resumes the session. The other device finds the hand-off bundle on its next pull (timer, launch, wake, before a session starts); that is the only route. Bundles are deleted once picked up. Claude Code prunes transcripts after 30 days by default: a hand-off older than that says so.
- **Device list:** Settings › Sync lists each device from the device registry in the sync data, with its name and when it last synced. No online or offline state, no new channel.

## Slices

Each slice is a commit (or a few) on `feat/device-sync`, with its tests, `CHANGELOG.md` line and `website/src/content/features.json` entry.

1. **Engine core:** item format, history, tombstones, device registry, the folder and Git backends, the sync loop, the project linker (normalised remote, device map, auto-link, monorepo, forks, two clones, no remote), and the contract in `packages/protocol/src/contract.ts`.
2. **Item sources:** Claude Code, personal and project memory, Seshboard settings, Codex, Copilot; the secrets scan and MCP token handling; `MEMORY.md` rebuild.
3. **Encryption** and the recovery key.
4. **UI:** the setup steps (Where, This device, What, Projects, Protect, Review), join and first sync on a second device, Settings › Sync when on (status, devices, projects, activity, history restore, the links at the bottom).
5. **Notices:** the restart banner and Restart idle sessions, Sync needs you, the sidebar footer states, notifications.
6. **Shared memory for every tool.**
7. **Hand-off.**
8. **Device list with last sync time, from the device registry.**

## Testing

Engine tests simulate two or three devices with temporary config folders against one sync folder and one bare Git repository: conflicts, deletes, offline queues, encryption on and off, path remapping (a macOS device and a Windows device, through the platform-parameterised path helpers), project matching, profile matching, secrets held back. Smoke steps are read-only on real data and drive the setup steps with a sync folder in the sandbox, never a real repo.
