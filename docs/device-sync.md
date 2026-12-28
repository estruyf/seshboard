# Device sync

Sync keeps a person's setup the same on every device (Macs, Windows PCs, Linux): Claude Code's, Codex's and Copilot's settings, instructions, skills and memory, and Seshboard's own settings. It is local-first: no Seshboard server, off by default. Issue [#59](https://github.com/estruyf/seshboard/issues/59) holds the design discussion and its comments; the screens are on the design canvas linked there. This note is the design as it is built.

> Status: being built on `feat/device-sync`. Slices 1 to 6 and 8 are in (6: shared memory, below; 8: the device list); slice 7, hand-off, waits for an SDK call that imports a session into the local folder (see [Hand-off: not built yet](#hand-off-not-built-yet)): the engine (see [As built](#as-built-slices-1-to-3)), Settings › Sync and backup with its setup (see [Settings › Sync and backup](#settings--sync-and-backup-slice-4)) and the notices (see [Notices](#notices-slice-5)). Each later slice updates this note when it lands. The app offers the Git backend only.

Sync works through the sync location alone (a folder or a Git repository). It never depends on Remote or paired computers.

## Decisions

These were settled in the discussion on #59. Don't reopen them without asking.

- **Seshboard owns the sync format.** It never mirrors `~/.claude` (or `~/.codex`, `~/.copilot`) directly. Each device exports items to the sync location and imports what other devices wrote. Claude Code never sees half-synced files, and Git conflict markers never reach a tool.
- **One file per item** (a skill, an agent, a command, a setting file, a memory, a Seshboard preset) with its id, timestamp, device id and schema version. Different items never conflict. For the same item the newest wins, and the older version stays in history ("restore previous version").
- **Tombstones** for deletes, so a delete on one device isn't read as a missing file on another.
- **Whitelist only.** Never synced: logins and credentials (`.credentials.json`, Codex's `auth.json`, Copilot's `config.json`), `~/.claude.json`, transcripts, databases (`*.sqlite`), project trust (kept by absolute path), Copilot's `permissions-config.json`.
- **Two backends.** Folder (iCloud Drive, Dropbox, OneDrive, Syncthing: the cloud does transport, Seshboard watches the folder) and Git (Seshboard runs the loop). **For now the app offers Git only:** the Folder backend's code and tests stay in the engine (they test the shared parts), but no request the app calls reaches it (the contract's `SyncBackendInput` is a Git URL, and `sync.checkFolder` is gone).
- **Git: the user's own `git`**, shelled out through the engine's `git()` helper, never a bundled library. Auth is the user's Git setup (SSH agent, credential helper, `gh`, Git Credential Manager on Windows). Seshboard never stores a Git token.
  - Its own clone in Seshboard's folder in the home folder (`~/.seshboard/sync`), never inside `~/.claude`.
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
- **Each device says which of its profiles stands for which shared profile.** A shared profile belongs to one tool and goes by a name (the key, without case: profile ids are made up per computer). The names two devices give a profile, or its folder, say nothing: `~/.claude` can be your own account here and your work account there. See [Profiles on each device](#profiles-on-each-device).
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
- **New settings reach running sessions only after a restart.** After an import, each running session whose profile or project the change touches gets a banner: "New settings from MacBook Air: settings.json and 2 skills. Restart to use them." Restart stops the process and resumes the same session. It never restarts during a turn: a busy session restarts after its turn ends. Settings › Sync and backup has "Restart idle sessions". New memory files need no restart. Copilot applies changed instructions from the next prompt, so for Copilot only its settings need a restart.
- **Config issues on this device** (a synced project not here or moved, an MCP server that needs its token here, an expired Git sign-in, this app too old for the synced data) get a system notification once per issue, a "Sync needs you" card on Home until fixed, "N to fix" in the caution colour in the sidebar footer, and the list at the top of Settings › Sync and backup. "Sync paused" (error colour) is only for when sync itself fails.

## Shared memory for every tool

The personal memory folder is the one source that reaches every tool. Seshboard generates what each tool reads from it, and nobody edits that by hand. Each tool gets the `MEMORY.md` index (links by full path), not every memory, and opens a file when it needs it. The instructions also say where to save a new memory about the user (a file in the personal folder plus a line in `MEMORY.md`). Sync carries the folder, never the generated parts: each device writes its own with its own paths. Project memory stays per tool for now.

| Tool | Sessions Seshboard starts | Sessions started in a terminal |
|---|---|---|
| Claude Code | The import line in `CLAUDE.md`, as today | The same |
| Codex | Developer instructions (`codexDriver.ts`, `developerInstructions`), plus the personal folder as a writable root of the thread's sandbox | A marked block in `~/.codex/AGENTS.md` (Codex reads one file per folder) |
| Copilot CLI | The appended system message (`copilotDriver.ts`), plus the personal folder allowed by Seshboard's own permission answer | Seshboard's own file `~/.copilot/instructions/seshboard-memory.instructions.md` (under `COPILOT_HOME`) |
| Antigravity CLI | The appended system prompt (`agyDriver.ts`, `_meta.antigravity.systemPrompt.append`, on `session/new` only: Antigravity saves it with the session, so only new sessions get a change); writes in the folder ask on the permission card as any write outside the project | A marked block in `~/.gemini/GEMINI.md` (its global rules, in the profile's `--gemini-dir`: checked live that `agy` reads `<dir>/GEMINI.md`; Gemini CLI reads `~/.gemini/GEMINI.md` too), never synced |
| Mistral Vibe | The personal folder in `agentConfig.accessRoots` on start and resume (`vibeDriver.ts`): readable and writable without a prompt, never opened as a project. The text is not sent: Vibe puts `$VIBE_HOME/AGENTS.md` in every session's prompt | A marked block in `$VIBE_HOME/AGENTS.md` (its user-level instructions, in the profile's folder), never synced |

Size: Claude Code loads the first 200 lines or 25 KB of `MEMORY.md`; Codex stops adding instruction files at `project_doc_max_bytes` (32 KiB by default); Antigravity cuts each rule file at 24,000 bytes, and the block is at the end of `GEMINI.md`, so it goes first. The memory meter shows the smallest limit.

**As built (slice 6):** `packages/engine/src/memory/sharedMemory.ts`, the switches in Settings › Memory (`SharedMemoryTools.tsx`), requests `memory.shared`, `memory.sharedPreview` and `memory.setShared`.

- **What they read** (`memoryInstructions`): where the folder is, how to add a memory (a file with `name`, `description` and `metadata.type`, and one line in `MEMORY.md`), and the index with each `~/…` link written as a full path (Codex, Copilot and Antigravity don't expand `~`).
- **Codex, sessions Seshboard starts** (`codexDriver.ts`): the text joins the thread's `developerInstructions`, and the folder is a writable root: `sandbox_workspace_write.writable_roots` in the thread's `config` (the same key as in Codex's `config.toml`) on `thread/start` and `thread/resume`, and `sandboxPolicy.writableRoots` on each `turn/start`. The read-only sandbox (Ask first, Plan) has no writable roots: a write there asks, as anywhere.
- **Codex, terminal sessions:** a block between `<!-- seshboard:memory start -->` and `<!-- seshboard:memory end -->` in each Codex profile's `AGENTS.md` (its `CODEX_HOME`), with `withBlock`/`withoutBlock` from `personal.ts` (now taking the markers): the preview first, and turning it off gives the file back byte for byte (the block is added after one line break and nothing around it is trimmed, so a file without a final newline or with blank lines at its end comes back as it was). A file Seshboard made (there was none) stays, empty, when its block is taken out: Seshboard never moves a rules file to the Trash. Sync strips the block on the way out and keeps this device's own on the way in (format `codex-md`).
- **Antigravity and Codex read the file too in a session Seshboard starts** (decided): Codex reads `AGENTS.md` itself and Antigravity `GEMINI.md`, so the memory is in the session's instructions and in the file. Seshboard doesn't take it out of either (the file is the switch's own, and a terminal session needs it), and the text is short. Settings › Memory says Gemini CLI reads `~/.gemini/GEMINI.md` too only for the profile whose folder that is.
- **Mistral Vibe gets the file only** (checked live: the app server puts `$VIBE_HOME/AGENTS.md` in the prompt of a session Seshboard starts too), so the driver sends the folder as `accessRoots` and no text, and the instructions don't repeat the index. Vibe has no size limit on it, so the memory meter has nothing to add for it. Turning it off takes the block out and leaves the file as it was, as for Codex.
- **Copilot, sessions Seshboard starts** (`copilotDriver.ts`): the text joins the appended system message; Seshboard answers reads (and, unless the session only reads, writes) of paths inside the folder itself (`inPersonalMemory`, `copilotPermissions.ts`). Nothing else is approved that way.
- **Copilot, terminal sessions:** `<COPILOT_HOME>/instructions/seshboard-memory.instructions.md` (`applyTo: "**"`), never synced. Turning it off moves it to the Trash, through a scope of its own in `trashGuard.ts` (`isTrashableCopilotMemoryFile`: that one file, nothing else).
- **Kept current:** the files are written again a moment after the personal index changes (Seshboard's own writes, the folder watcher, a sync). Copilot reads its instructions on the next prompt and Codex at its next start, so neither needs the restart banner.
- **The switches:** Claude Code's is the CLAUDE.md block (on as before); Codex, Copilot and Antigravity are off until turned on (`memory.shared.codex`, `memory.shared.copilot`, `memory.shared.antigravity` in app state), and show only with a profile of theirs.
- **Offered once (decided):** for each of Codex, Copilot and Antigravity that has a profile here, is off, and wasn't dismissed, Settings › Memory shows a card "Use your personal memory in Codex too" with the preview of what changes (`memory.sharedPreview`), **Turn on** and **Not now**. Not now hides it for good on this device (`memory.dismissSharedOffer`, `<key>.offerDismissed` in app state); turning the tool on also retires the card. Nothing changes in a tool's files without that OK. Which cards show is `sharedMemoryOffers` (`apps/ui/src/components/memory/sharedMemoryOffer.ts`, tested). The meter under them is the smallest limit among the tools on: Claude Code's 200 lines or 25 KB, or Codex's `project_doc_max_bytes` (read from the top level of `config.toml`, 32 KiB by default) less the rest of its `AGENTS.md` and the text around the index.


## Phases 2 and 3

- **Hand-off** ("Continue on another device" in the session menu): pack the transcript and memory, push a WIP branch of the project, and put a hand-off bundle in the sync. The other device gets a Home card with Continue: it remaps paths through the project map, checks out the branch and resumes the session. The other device finds the hand-off bundle on its next pull (timer, launch, wake, before a session starts); that is the only route. Bundles are deleted once picked up. Claude Code prunes transcripts after 30 days by default: a hand-off older than that says so.
- **Device list:** Settings › Sync and backup lists each device from the device registry in the sync data, with its name and when it last synced. No online or offline state, no new channel.

## Slices

Each slice is a commit (or a few) on `feat/device-sync`, with its tests, `CHANGELOG.md` line and `website/src/content/features.json` entry.

1. **Engine core:** item format, history, tombstones, device registry, the folder and Git backends, the sync loop, the project linker (normalised remote, device map, auto-link, monorepo, forks, two clones, no remote), and the contract in `packages/protocol/src/contract.ts`.
2. **Item sources:** Claude Code, personal and project memory, Seshboard settings, Codex, Copilot; the secrets scan and MCP token handling; `MEMORY.md` rebuild.
3. **Encryption** and the recovery key.
4. **UI:** the setup steps (Where, This device, What, Projects, Protect, Review), join and first sync on a second device, Settings › Sync and backup when on (status, devices, projects, activity, history restore, the links at the bottom).
5. **Notices:** the restart banner and Restart idle sessions, Sync needs you, the sidebar footer states, notifications.
6. **Shared memory for every tool.**
7. **Hand-off.** Waits for an SDK call that imports a session into the local folder (see [Hand-off: not built yet](#hand-off-not-built-yet)).
8. **Device list with last sync time, from the device registry.**

## Testing

Engine tests simulate two or three devices with temporary config folders against one sync folder and one bare Git repository: conflicts, deletes, offline queues, encryption on and off, path remapping (a macOS device and a Windows device, through the platform-parameterised path helpers), project matching, profile matching, each line as Shared, Own and Off (`lineSync.test.ts`), secrets held back. Smoke steps are read-only on real data and drive the setup steps with a sync folder in the sandbox, never a real repo.

## As built (slices 1 to 3)

The engine side, in `packages/engine/src/sync/`, with the contract in `packages/protocol/src/sync.ts` and `contract.ts` (`sync.*`). No UI yet.

| File | What it does |
|---|---|
| `itemFormat.ts` | The item record, its hash, `isNewer` (the clash rule), readable file names. |
| `syncCrypto.ts` | scrypt, AES-256-GCM, the keyfile, the recovery key, keyed file names. |
| `syncStore.ts` | The files in a sync location: manifest, keyfile, devices, items, history; a cloud drive's second copies folded in. |
| `reconcile.ts` | What one sync does with each item, from this device's files, the sync's version and the base (pure). |
| `backends.ts` | The Folder and Git backends; `repoVisibility`; Git failures worded. |
| `projectIds.ts`, `projectLinker.ts` | Project ids from remotes, matching folders, the device's own map. |
| `syncState.ts` | What sync keeps on this device (migration v70: `sync_settings`, `sync_projects`, `sync_base`, `sync_activity`). |
| `itemIds.ts` | Item ids by tool and shared profile, project memory by project id. |
| `profileMap.ts` | Pure: the devices' profiles, the account tag, and an item's profile to and from the shared one. |
| `profileMatches.ts` | This device's matches: first names, a new match, what waits for a profile, and the table in Settings. |
| `itemSources.ts` | A tool's config folder as items (Claude Code, Codex, Copilot), moving aside what sync takes off a device. |
| `memoryItems.ts` | Memory folders as items, and `MEMORY.md` rebuilt from the files. |
| `seshboardItems.ts` | Seshboard's settings as items, through `settingsTransfer.ts`. |
| `syncSecrets.ts`, `secretVault.ts` | Tokens taken out of JSON and TOML settings, kept per device through main. |
| `syncService.ts` | The loop, setup, turn off, unlock, change passphrase, history, restore, status and issues. |
| `syncWiring.ts` | Builds the sources from the profiles and projects, and the `sync.*` handlers, for `engine.ts`. |

### The sync location

```
seshboard-sync.json            { kind: "seshboard-sync", format: 1, encrypted, createdAt }
keyfile.json                   the wrapped data key (encrypted only)
devices/<device id>.json       { format, id, name, os, appVersion, readsFormat, lastSyncedAt, profileMap, lines }
items/<name>.json              each item's current version (a tombstone once deleted)
history/<name>/<version>.json  older versions, the newest 20 per item
scopes/device-<device id>/     that device's own versions: scope.json, items/ and history/, as above
```

Every file is written whole (to a hidden file, then renamed). A file that is missing or doesn't read yet (a cloud drive still bringing it, a newer Seshboard's) is never read as a delete and never written over: only a tombstone deletes. A cloud drive's second copy of an item (`name 2.json`, `name (… conflicted copy …).json`, `name (1).json`) is folded in: the newer stays, the other goes to history.

### The item format

```json
{ "format": 1, "id": "claude/personal/skills/review", "kind": "claude", "version": "<uuid>", "updatedAt": 1764355200000,
  "deviceId": "<uuid>", "deleted": false, "files": { "SKILL.md": "…", "scripts/run.sh": "…" }, "label": "skills/review" }
```

- Ids never hold a path: `claude/<sync as>/…`, `codex/<sync as>/…`, `copilot/<sync as>/…`, `memory/personal/<file>`, `project-memory/<project id>/<file>`, `seshboard/…`. The shared profile's name (`<sync as>`) is lowercased (profiles match without case) and URI-encoded, like the project id.
- `files` maps a path inside the item to its text: one entry for a file, several for a skill. Only text syncs: a file with a NUL byte or that isn't UTF-8 is left out, and so is a file over 256 KB or a skill past 2 MB.
- Not encrypted, the file name is the id made safe plus a hash of the exact id (`claude-personal-skills-review-1a2b3c4d5e.json`), so ids that differ only in case get their own files on a Mac or Windows disk.
- The hash is worked out again on read, never trusted.

### One sync

`syncService.ts` `runOnce`: pull (Git), read the store, link projects, read this device's items, `reconcile`, apply, write this device's record, publish (Git). One sync runs at a time; a request while one runs adds one more after it.

- **Reconcile** (`reconcile.ts`) compares this device's files, the sync's current version and the base (what both were at this device's last sync, `sync_base`). One side changed: it goes to the other. Both changed: the newer change wins on every device (`updatedAt`, then device id, then version), the loser goes to history. An edit beats a delete either way. A new version is always later than the one it replaces, whatever a file's modified time says.
- **JSON settings files merge key by key** (`jsonMerge.ts`, decided): Claude Code's `settings.json` of each profile and Copilot's `settings.json` and `mcp-config.json`. When both sides changed one (or both have it on a first sync with Merge), reconcile gives a `merge` action: a three-way merge against the base (the version this device last synced, found in the item's history), on the token-stripped form so a token never moves through it. Objects merge key by key; a key changed on one side only takes that side's value, one removed on one side only is removed; a key changed on both to different values takes the newer file's; arrays of primitives (`permissions.allow`) merge as sets (what both kept, plus each side's additions, minus each side's removals); other arrays are values. Without a base it is the union (keys on one side kept, values on both recursed, primitive lists joined, other clashes to the newer file). The result is written here and sent as the new version; this device's previous version stays in history (Restore mine); the activity says "Merged settings.json with MacBook Air's", and the first-sync preview shows it as merged. Replace with synced still takes the synced file whole. Two pushes that clash in Git merge the same way, against the version both came from (each item now records its `parent` version). Markdown and every other item stay whole-file, and so does Codex's `config.toml`: TOML isn't merged yet.
- **First sync** on a device: Merge takes the newer of two (Seshboard's preferences and themes: always the synced ones) and keeps what is only here; Replace takes the synced version, takes what is only here off this device, and writes a backup of every item first (`<data>/sync/backups/before-replace-<time>.json`).
- **Scope**: only what this device syncs now is compared (its tools and profiles, its linked projects, the groups turned on). An item out of scope (a project not here, an entry for a folder that isn't a synced project) is left alone, never read as deleted.
- **Deferred**: an item that can't be written now (a Codex session runs on the profile; a schedule's project isn't linked here) keeps its old base and is tried on the next sync.
- **Deleting here**: a tombstone from another device moves the files to the Trash through main (`shell.trashItem`), behind the Trash guard's sync scope (`isTrashableSyncPath` in `apps/desktop/src/main/trashGuard.ts`): only a file sync owns in that tool's config folder (settings, instructions, rules, agents, commands, hooks, Codex memories, a skill's folder or a file in it) or a memory file directly in a memory folder, never `MEMORY.md`, the folder itself, the home folder, a hidden file or anything through a link. The sync's history keeps the version too.
- **The device record** is written when a sync changed something, when the name or version changed, and otherwise at most every 15 minutes, so an idle device doesn't make a Git commit every five minutes.
- **When**: on launch (3 seconds after the engine starts), every 5 minutes (the overdue tick after sleep syncs on wake), 5 seconds after a change here (the sources' folders are watched one level deep; the config folder only for the files that sync, as Claude Code writes its state there all the time; and after Seshboard saves memory, actions, profiles, schedules or triggers), when a sync folder changes (Folder backend), and before a session starts when the last pull is over two minutes old (`createSession` waits 3 seconds at most).

### The Git loop

`GitBackend` in `backends.ts`, with the engine's `git()` (never a shell) and the user's own sign-in.

- The clone is `sync` in Seshboard's folder in the home folder (`~/.seshboard/sync`; see [Seshboard's folder](#seshboards-folder-seshboard)). A clone of another repository there (sync was moved) is renamed aside, never deleted. An empty repository's first device names the branch `main`.
- The clone's own Git settings, over the user's: `user.name Seshboard (<device name>)` (this device's name from the registry, set again before each commit, so a rename applies to the next one), `user.email sync@seshboard.invalid`, `core.hooksPath` an empty folder in `.git`, `core.autocrlf false`. Git runs with `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never`: a missing sign-in fails and says so.
- Signing is the user's own (see [Signed commits](#signed-commits)): the clone sets no `commit.gpgsign`, and removes the `commit.gpgsign false` an older Seshboard wrote there.
- Pull: `fetch --prune origin`, then `rebase origin/<branch>` (this device's commits on top). A clash on a file is settled without a conflict: an item file by `isNewer`, the loser written into `history/` in the same step; `keyfile.json` by its `updatedAt`; this device's own record by this device; anything else by the repository's side. Then `rebase --continue` (or `--skip` when nothing is left), until done; `rebase --abort` if it can't.
- Publish: `add --all`, `commit --no-verify`, pull as above, push; a push refused because another device pushed first fetches, rebases and tries again (three times). A push the repository's own rules refuse (GitHub's `GH013` rulesets, a protected branch, a `pre-receive hook declined`) is not tried again: it is an error, worded by `gitProblem`.
- Offline (`Could not resolve host`, connection refused, timed out): commits wait, the status is `offline` with how many wait, and the next sync pushes them. A sign-in failure is an issue to fix (`signIn`), and sync is `paused`.
- Public: `repoVisibility` asks GitHub with gh when it is there (`gh api repos/<owner>/<repo> --jq .private`), else runs `git ls-remote` over https with no credential helper, no askpass and without the user's own Git config (an `insteadOf` there could turn it back into SSH). A repository that answers is public, and is refused unless the sync is encrypted. A repository on this computer (a path, `file://`) is `local`.
- Setup checks a repository with a shallow clone into `<data>/sync/probe-<random>` (removed after).
- **The README** (`syncReadme.ts`): the repository's `README.md` says what it is, what syncs (by profile and kind, with each item's file and where it is applied; nothing by name when encrypted), the computers' names with which profile of each stands for which shared one and which lines aren't shared (from v2; never an account), and how to stop or restore. Each round writes it from the sync's items after this round's writes and the device names, sorted by code units, with no times, so every computer writes the same bytes. It goes in a commit of its own (`docs: add README`, `docs: update README`) only when the text differs. A README without the `<!-- seshboard:sync-readme vN -->` marker on its first line is the person's own and stays; one of a newer `vN` is a newer Seshboard's and stays; a round with an item from a newer Seshboard leaves it. A Git clash on it takes the repository's side, and the next round writes it again if it is behind. It is never an item: the store reads only `items/`, `devices/`, `history/` and `scopes/`. A cloud drive's folder gets none.

#### Signed commits

A repository can require signed commits (GitHub's ruleset "Commits must have verified signatures"). The sync's commits follow the user's own Git signing setup, from their system and global config and what it includes: `commit.gpgsign`, `gpg.format` (openpgp, ssh, x509), `user.signingkey`, `gpg.program`, `gpg.ssh.program` (such as 1Password's `op-ssh-sign`). Seshboard never passes `--no-gpg-sign` or turns signing off.

- When the user signs (`commit.gpgsign true`), each run that writes commits (commit, the pull's rebase, re-signing) gets `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` from the user's own `user.name` and `user.email` (`git config --show-scope`, skipping the clone's local values). A host calls a commit verified only when the committer's email is a verified email of the signer, so `sync@seshboard.invalid` can't be the committer. The author stays `Seshboard (<device name>) <sync@seshboard.invalid>`, and gpg finds the key by `user.signingkey`, or else by the committer.
- When the user doesn't sign, nothing changes: the commits are unsigned, by Seshboard as author and committer.
- A push refused for unsigned commits makes the `signing` issue ("Commit signing for the sync repository"), and sync is `paused`, with what to do: turn on commit signing in Git, and add the key to the Git host as a signing key, with the config's email verified there. A commit Git couldn't sign (gpg failed, a cancelled 1Password prompt) is the same issue, and its files stay staged for the next try. Sync tries again on its timer (every five minutes), once per try.
- Re-signing: before a push, when the user signs and commits waiting here have no signature (`git log --pretty=raw <upstream>..HEAD`, a `gpgsig` header, which needs no key to see), they are made again with `rebase --force-rebase --gpg-sign <upstream>` (`--root` before the repository has a commit). Each keeps its files, message and author, now signed. They are only the sync's own commits that never reached the repository, so nothing another device has is rewritten. The commits as they were stay at `refs/seshboard/unsigned` (until the next re-signing) and in the reflog. A failed re-signing is aborted and leaves them as they were.
- Conditional includes (`includeIf "gitdir:…"`) don't match the clone's folder, so signing set up only there doesn't apply to sync.

### Encryption and the keyfile

`syncCrypto.ts`, Node's own crypto only: scrypt, AES-256-GCM and HMAC-SHA256, all in BoringSSL (Electron's Node).

```json
{ "kind": "seshboard-sync-keyfile", "format": 1, "kdf": { "name": "scrypt", "N": 131072, "r": 8, "p": 1 }, "updatedAt": 1764355200000,
  "passphrase": { "salt": "…", "nonce": "…", "data": "…", "tag": "…" },
  "recovery":   { "salt": "…", "nonce": "…", "data": "…", "tag": "…" } }
```

- A random 256-bit data key, wrapped twice with AES-256-GCM under keys scrypt derives (16-byte salt each) from the passphrase and from the recovery key. The recovery key is 160 random bits in Crockford base32, `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`, answered once by `sync.setUp`; case, spaces and dashes don't matter when it is typed back.
- Each record (`items/`, `history/`, `devices/`) is `{ "encrypted": { "v": 1, "nonce", "data", "tag" } }`, AES-256-GCM with a random 96-bit nonce per write and a key derived from the data key (HMAC-SHA256 of the data key and a label).
- **File names** are a keyed hash of the item id (HMAC-SHA256 with another derived key, 32 hex characters), not random per item: the same item gets the same file on every device, so two devices writing it never make two files, and Git sees a clash on one file. The name gives nothing away.
- **The item id is bound through the file name:** the associated data is `item:<file name>` (`device:<id>` for a device record), and after decrypting, the file name must be the keyed hash of the id inside. A record moved under another name doesn't open or isn't used.
- Change passphrase wraps the same data key again (the recovery key stays); devices that have the key go on.
- The data key is kept on each device by main with `safeStorage` (`apps/desktop/src/main/syncSecrets.ts`, one encrypted file `sync-secrets.bin` in the app's data folder), asked for through a `sync-secret` message (`get` or `set`, by name); a scripted run keeps values in memory. Without the key (a keychain reset), sync is `locked` until `sync.unlock`.
- Formats: every item, blob and keyfile has its format; a newer one is reported (`newer`, `needsUpdate`, `appTooOld`), never written over.
- Turning encryption on or off for a sync that exists isn't there: set up a new sync.

### Tokens and held items

- JSON settings (`settings.json`, Copilot's `mcp-config.json`, Codex's `hooks.json`) and TOML (`config.toml`) have each token replaced by `<seshboard: token needed on this device>` before export: a value `findSecrets` flags, or a non-trivial value under a name like `token`, `secret`, `password`, `api_key`, `authorization`. A reference to a variable (`${GITHUB_TOKEN}`) is not a token. JSON without tokens syncs byte for byte.
- Coming in, a placeholder is filled from this device's file, else from the tokens this device kept (through main, `sync-tokens`); else it stays, and the item is a `missingToken` issue here. The round trip is exact, so nothing syncs back and forth.
- Text (instructions, skills, agents, memory) with a token in it is held back on this device (`heldItem`) and left out of the sync until fixed.

### Per tool

- Claude Code (each profile's config folder, its `envFor` folder; never `CLAUDE_CONFIG_DIR` for the built-in one): `settings.json`, `CLAUDE.md` (Seshboard's memory block taken out going out, this device's own kept coming in), `rules/**/*.md`, `skills/<name>/`, `agents/*.md`, `commands/**/*.md`, and the plugin marketplaces (`plugins/known_marketplaces.json`, names and sources only). A marketplace this device lacks comes in through `extraKnownMarketplaces` in the profile's `settings.json`, which Claude Code installs from; enabled plugins sync with `settings.json`.
- Codex (`CODEX_HOME`): `config.toml`, `AGENTS.md`, `rules/`, `hooks.json`, `agents/*.toml`, `skills/`, `memories/`. Memories are written (or moved aside) only while no Codex thread is open on the profile: no `*.lock` in `thread-writer-locks/` (`codexInUse.ts`).
- Copilot CLI (`COPILOT_HOME`): `settings.json`, `mcp-config.json`, `copilot-instructions.md`, `instructions/` (not `seshboard-memory.instructions.md`, which each device writes for itself in slice 6), `agents/`, `skills/`, `hooks/`.
- Restart scope (for slice 5's banner, `sync.applied`): Claude Code's and Codex's files need a restart, except memory; Copilot only its settings, MCP config and hooks.
- Memory: the personal folder (`memory/personal/<file>`) and each linked project's folder of its own profile (`project-memory/<project id>/<file>`). `MEMORY.md` is written on each device after a change: lines for files that are gone taken out, a line for each file without one, every other line as it is.
- Seshboard (`seshboardItems.ts`): one item each for the preferences and the themes (reported by the renderer with `sync.setAppSettings`, handed back with `sync.appSettings`), the app choices that mean the same everywhere (`editor.default`, `claudeUpdate.enabled`; not the personal folder's path or New session's folder), and one per project (`seshboard/project/<project id>`: name, icon, defaults), per action (global, or by project id), per schedule, trigger and pipeline. A folder in an entry is written `seshboard-project:<project id>/<folder inside>`; an entry for a folder in no synced project stays here. Coming in, an entry goes through `planImport` (Replace, for that one entry: `keepUnlisted`), so a shell action needs approval again and a trigger comes in paused. Not synced: profiles (each device has its own folders; they match by "Sync as"), sessions (transcripts never sync).

### Where a schedule runs

A schedule runs on one computer, by its device id, or on every one. `SchedulePlaces` (`schedules/schedulePlaces.ts`) keeps it per schedule in `automation_settings` (`schedule.place:<id>`), and `SharedSchedules` (`sync/sharedSchedules.ts`) syncs it.

- **An item of its own**, `shared-schedule/<id>`: who runs it (`places`, newest first, at most two, each with the moment it starts, `since`), the pause, the count of an `after` end and the runs you skipped. Not a field of `seshboard/schedule/<id>`: 1.6.0 drops fields it doesn't know and sends the schedule back without them. It leaves a kind it doesn't know alone. Two changes at once merge by key.
- **Only the sync decides.** A pick is `next` until a round that reached the location sends it and reads it back. Until then the computer that had it runs it. A move starts 2 minutes after it is sent (`HANDOVER_MS`): runs due up to then are the old computer's. Offline, a move is held, never written with a moment that has passed by the time it goes out.
- **Before a run** of a synced schedule, the scheduler syncs (at most 45 seconds) and looks again. Without an answer, the last state it read decides.
- **1.6.0 and older** get the schedule paused, with "Runs on <name>. Update Seshboard on this computer." A pause with that reason never comes in here: the real one is in the shared item. Not for every computer, an undecided schedule, or one whose own computer has the old version. A device record without `scheduleRuns` is an old one.
- **Schedules without a computer** (`decidePlace`): the only computer that synced in the last 7 days; else the one that made it, when no other ran it later; else the only one that ever ran it. Not clear: `ScheduleComputers.ask`, one question for all. Computers publish when they ran undecided schedules in `scheduleRuns`, which also counts how often they ran twice.
- **Schedules off in What to sync:** the copies here are this computer's own (`settle`, and `pulled` leaves them alone).
- **Shared again**: see [Shared, Own or Off](#shared-own-or-off). With any choice there, where a schedule runs and its pause follow the sync. When the sync has no computer for a schedule, `SchedulePlaces.comeBack` leaves it undecided: you are asked, it doesn't run here until then, and it never becomes this computer's by itself while another one syncs.
- **Never by itself:** a computer that is off keeps its schedules. `ownerGone` (protocol) says it was last seen, once runs came due.
- **What can still go wrong.** Twice: the old computer can't reach the sync at the time of a run, or the push takes over 2 minutes; a 1.6.0 that hasn't pulled the paused copy yet. Not at all: the computer is off, also while a move away from it waits to be sent; runs it missed before the move are not made up for.

### Personas

`personaItems.ts` (#560): the **Personas** line, one item per persona of yours (`persona/<id>`). Built-in ones never sync, and neither does which companion uses one: companions stay on their computer.

- **Not under `seshboard/`.** An older Seshboard answers for every id there, takes in one it doesn't know without keeping it, and then syncs it as deleted. It leaves an unknown kind alone.
- **A persona with a secret or an email address is held back**, as memory is, and Settings › Sync and backup says why.
- **One that doesn't read here** (a newer Seshboard's) waits instead of counting as synced, so this device never reads it as your delete.

### Your canvases

`canvasItems.ts` (#384): the **Your canvases** group, one item per canvas in your canvases folder (`canvas/<folder name>`).

- **What syncs:** the canvas's text files up to the size limits: `canvas.mjs`, its own files, `settings.json` and `icon.svg`. Hidden files, `node_modules` and the other dependency folders, and files that aren't text stay on each device. So do trust, On, Stop when idle, the activity bar and `ctx.dataDir` (Seshboard's preferences, not the folder). A canvas with a token in it is held here.
- **Paths never sync:** a project in `settings.json` goes out as `seshboard-project:<project id>` (the linker's id for its folder, else its remote), and comes in as this device's folder for it. One that isn't here stays `seshboard-project:…`: the canvas host leaves it out (`projectsNotHere`), and the canvas says to clone or link it in Settings › Sync and backup. The text reads back the same, so nothing syncs back and forth.
- **The folder:** the default one is made when a canvas comes in; one picked in Settings › Canvases must be there, else its items are out of scope (a drive that isn't plugged in isn't every canvas deleted). A canvases folder that is a Git repository is held: two syncs of one canvas clash.
- **Coming in:** files the new version lacks go to the Trash (`isTrashableCanvasPath`: a canvas's folder straight in the canvases folder main knows, or a file in one, never hidden, never in `node_modules`, never through a link); a canvas deleted elsewhere goes there whole.
- **Trust:** the trust hash of one of your canvases covers `canvas.mjs` and every script beside it outside `web/` and `node_modules` (`canvasCodeHash`), so a change from another device to its Node code asks again. With `canvas.mjs` alone it is that file's hash, as before. A running canvas keeps its version and its page; its panel says a newer one is here (`CanvasListed.newer`), and Restart runs it, after the trust question.
- **Clashes:** `settings.json` alone merges field by field (it is data). A clash in code (`canvasCodeDiffers`) is a `conflict` action: nothing is written, the base stays, and it is a `canvasConflict` issue until you choose in Settings › Canvases or the canvas's panel (`sync.resolveCanvas`): **Keep this one** (the base moves to the other version, so this one goes out over it, and it lands in history), **Use the other one** (written here, this one to history), **Keep both** (the other becomes `<name>-<device>`, then as Keep this one), **Ask the agent to merge** (`aside`: the other version in `<data>/sync/canvas-merge/`, a session in the canvas's folder with it as a chip; the clash stays until Keep this one). Two pushes at once count too: a version whose parents don't lead back to this device's last one (`diverged`) is a clash, though Git kept the other.
- **Older Seshboards** read an item kind they don't know as written by a newer one, from this version on.

### Projects

- `normaliseRemote`: `host/path`, lowercased, without scheme, user, port and `.git`; Azure DevOps' https and SSH forms are one id. A remote that is a folder names nothing.
- A folder's ids, best first: `origin`'s, then `upstream`'s, then any other remote's. A synced project links by itself to the one folder here whose `origin` (or, without one, first remote) is it; failing that, the one fork whose `upstream` is it. Two: `choose` (and an issue) until `sync.linkProject`. Worktrees and folders of one repository count once, as the main checkout.
- The projects added in Seshboard (Settings › Projects and sessions) that aren't linked are linked under their own id, so their memory and settings sync. What git says about a folder is kept for an hour. Folders Seshboard only knows from sessions never sync: add a project to sync it.
- A repository without a remote: `noRemote` in the list; `sync.syncWithoutRemote` gives it a made-up id (`local:<uuid>`), which other devices link by hand. `sync.keepProjectHere` keeps a project on this device only; `sync.unlinkProject` leaves a synced project off it.

### Profiles on each device

Each device's record (`devices/<id>.json`) has its `profileMap`: for every profile its tool, its id and name there, its folder (`~/…`, or the last part of one outside the home folder), the shared profile it stands for (null: it doesn't sync) and an account tag. Only the device itself writes it, so an older Seshboard can't change it, and reads past the field.

- **The first time**, every profile keeps the "Sync as" name it had, so nothing changes for a setup that was right. After that a match never changes by itself. A new profile here whose name nobody has gets that name; one whose name is taken waits for you (`profileMatch`).
- **The account tag** (`accountTag`) is an HMAC of the tool, keyed with the account's and organization's random ids, so it can only be compared, never guessed back. The email address is used for it only where the ids are missing and the sync is encrypted, with the sync's data key. Two devices with different tags on one shared profile are `accountsDiffer`, until Keep it. Only Claude Code's accounts are known.
- **A new match** (`sync.previewMatch`, `sync.setMatch`): the folder's synced files are backed up (`sync/backups/before-match-….json`), the bases of the shared profile it leaves and of the one it gets are forgotten, and a sync runs whose first pass over the new one is a Merge or a Replace. Without a base, what isn't in the folder was never deleted, so no tombstone is written for either. With Merge, a file that only came here with the shared profile it leaves (another device wrote it, unchanged here) is no change of this device: the new one's version wins, and a file only the old one has leaves the folder (`matchCopies`). Otherwise a copy that sync wrote here yesterday would win over the other account's own file on every device. A shared profile with nothing in the sync starts with everything in the folder.
- **Items with a profile** (schedules, triggers, queued prompts, the helper model, a canvas's agent) hold a reference in their `profileId`: `seshboard-profile:<tool>/<shared id>`, or `seshboard-profile:device/<device>/<id>` for a profile that doesn't sync. This device's own database holds its own id while the profile is matched, and the reference while it isn't. Nothing starts with a reference: a schedule's run fails with the reason, a trigger doesn't check, a queued prompt waits, and their rows say "Uses the profile Work, which isn't matched on this computer" with Match….
- **On a new match**, what was set up here keeps running with the profile here; what another device set up stays with the shared profile it named.
- **Plain ids from before** are translated once their device's map says which profile an id was (its history says which device chose it). Until then they stay as they are in the sync and wait here, and Settings says to update that device or pick a profile.
- **A folder that is gone** (an unplugged disk, a broken link) is left out of the sync with an issue (`profileFolder`), never read as emptied; nor is a source that fails to read. Bases belong to a folder: the same shared profile in another folder starts over.

**An older Seshboard (1.6.0) beside this one** keeps syncing the agents' files as it did, by its Sync as names. It keeps a reference in an item as it is, but doesn't know it: there a schedule, trigger or queued prompt with one runs with the project's profile. Triggers come in paused there, and a queued prompt doesn't start by itself. The ids it writes itself wait on newer devices until it is updated.

### Shared, Own or Off

Each of Seshboard's lines in What to sync (`SYNC_LINES` in `syncLines.ts`: its settings by kind, your canvases, personal and project memory) is Shared, Own or Off on each device. The agents' own files have no such choice: they sync per profile.

- **Shared** is what a ticked line was. **Off** is what an unticked one was. **Own** keeps this device's version in the sync, under this device. An upgrade changes nothing by itself: lines that were off and hold something are offered as Own once (`offer` in `sync.lines`, `sync.declineOwn`).
- **In the settings** a line on Own is `SyncWhat.own[key]` with `parts[key]` false, so everything that asks "is it shared?" reads it as off, also an older Seshboard after a downgrade.
- **In the sync** (`ownVersions.ts`) it lives in `scopes/device-<id>/`, a store of its own with items, tombstones and 20 older versions. Only the device itself writes it, one way: the scope follows the device, so it never clashes, and a round with nothing changed writes nothing. The scope's name is part of what is authenticated in an encrypted sync, so a file moved to another scope doesn't open there. A later scope for a group of devices would be `group-<id>`.
- **The device's record** has `lines`: each line's choice. Null is an older Seshboard, shown as Not known.
- **To Own**: starts from what is in use here. The shared version stays for the others.
- **To Shared** (`sync.linesShared` lists what differs, then `sync.setWhat` with `back`): this device's version goes to its scope (if it was Own) and to `<data>/sync/backups/before-shared-….json`, then a round settles each item (`comingBack` in `reconcile.ts`, kept in `sync_settings` until each is done, so an offline device does it later). `replace`: the shared version wins, and what is only here leaves this device. `merge`: the shared version wins, and what is only here goes to the others. `mine`: this device's version becomes the shared one, and nothing is deleted elsewhere. Nothing is picked first when something is only here.
- **Copy from a device** (`sync.copyOwn`): a backup, this device's version to its scope, then the other one's items written here. What is only here stays, and the lines are Own from then on, so a copy never changes the shared version. Schedules that weren't here come in paused. Items of a project that isn't here are named, not copied. Its own id brings back the version it kept from before, and a device that left the list can still be copied, so a reinstalled computer gets its settings back.
- **Joining** offers the shared ones, this device's own, another device's own, or what this device had before.
- **Suggested as Own** (a line of text, nothing more): Preferences (notifications, sounds, the menu bar, what agents may do in the browser) and App choices (the code editor, the folder for new clones).
- **Not built:** exceptions inside a line. Single entries (one canvas, one project's defaults) would be ids in `SyncWhat.own` next to the lines. Preferences are one item, so a single preference needs an overlay of its own fields on the shared item. Both need Own here, Use shared and Make this the shared one on every place that edits such a setting.

**An older Seshboard (1.6.0) beside this one** reads only `items/`, `devices/` and `history/`. It keeps syncing what is shared, and never takes, changes or deletes an own version.

### Decisions made while building

These go past what the design said; each is small, and open to change.

- File names when encrypted are a keyed hash of the id, not random per item (see above), and the id is bound through the name.
- Seshboard's settings sync per entry, not per backup section, so a schedule for a project not on a device never pauses it on the others.
- Entries without their own timestamp (projects, actions, choices) count as changed at time 0 in a first-sync clash: the synced version wins over them.
- The commit author in the sync repository is `Seshboard (<device name>) <sync@seshboard.invalid>`. When the user signs their commits, the committer is the user (see [Signed commits](#signed-commits)).

## Settings › Sync and backup (slice 4)

`apps/ui/src/components/sync/`, with the state in `state/syncStore.ts`, `state/useSyncSync.ts` and the wording and rules in `state/syncView.ts` (pure, tested).

- **Off:** what sync covers and **Set up sync…**. The setup dialog (`SyncSetup.tsx`) asks for a private Git repo and checks it as you type (`sync.checkGit`: reachable with your Git login, private or public, empty or holding sync data). An empty repo goes through Where, This device (its name; each profile's Sync as name and switch), What (`sync.what`: a group per tool with its parts, sizes, the tokens that stay here and the files held back), Projects (`sync.projects` with `scan`: matched by remote, two clones to pick from, folders without a remote to keep here or sync and link by hand), Protect (optional; required for a public repo: the passphrase, then **Make the recovery key** runs `sync.prepareEncryption` so the key shows with Copy and Save as .txt before anything is written, and Continue waits for the tick) and Review (Start syncing: the choices, then `sync.setUp`).
- **Joining:** a repo that has sync data switches the dialog to Join sync: the passphrase or Use the recovery key and the device's name; then Profiles and first sync (what each profile here stands for, picked first from `sync.profiles` by account, then by name; `sync.preview` again with every pick: Different, New, Only here, Same, and Merge or Replace with synced); Join runs `sync.setUp`; then the projects not matched here, with Clone here (GitHub, through Clone from GitHub), Locate… (`sync.linkProject`, refused with the reason when the folder's remote is another repository's) and Ignore.
- **On:** the status line with Sync now, what needs you (each issue with its fix), the restart notice with Restart idle sessions, the devices from the registry (name, OS, profiles, Seshboard's version, last synced; never online or offline), the projects (those not here; Show all), the activity (Restore mine on a clash this device lost, `sync.restoreMine`), the profiles on each device (`SyncProfiles.tsx`), Shared or own for each line and device (`SyncLines.tsx`, with the rules in `state/syncLines.ts`), and What to sync…, Change passphrase…, Recovery key… (`sync.newRecoveryKey`: a key is shown once, so this makes a new one) and Turn off sync….
- **When preferences changed:** each report stores the preferences and the themes with the time each last really changed on this device (`reportAppSettings` in `syncState.ts`): now when it differs from the last report, its old time when it doesn't, and 0 on the first report, whose history isn't known. Where a device never synced the preferences or the themes, the synced ones win whatever the times say (`syncedWinsFirst` in `itemIds.ts`): all preferences are one item, so a device that picked a theme before it joined would otherwise write its defaults over every other device. Its own go to history (Restore mine), and its first real change afterwards wins everywhere. Synced ones are kept with the time of the change that brought them.
- **Seshboard's preferences and themes:** the main window reports them (`sync.setAppSettings`, preferences without `notificationsPausedUntil`, `fileLinkClickRevision` and `updateChannel`, themes sorted by name) a second after a change while sync is on, and applies `sync.appSettings` (preferences through `usePreferences.update`, themes added or replaced by name).
- **Highlights in replies** (`replyHighlights`) sync only once you changed them (`chosen`, `syncedHighlights`): it is on by default, and that default must not replace an off chosen on another computer. An earlier version saved its default off with the other preferences and has no mark; coming in, such an off is left out (`chosenHighlights`), so this computer's own setting stays.
- **Smoke:** `sync: set up` (a bare repository inside the throwaway profile, every step, encrypted, checks the repository has `keyfile.json`, item files with random names and the device as the commit author) and `sync: join` (turns sync off, joins the same repository with a wrong then the right passphrase, Merge, Join, Done, turns it off). `sync: profiles on each device…` plays a device whose `~/.claude` is another shared profile: the table in columns and in a small window, a schedule that waits with Match…, the preview of a new match, and Don't sync and back. `sync: shared, own or off…` plays a device with prompts of its own and an older one: the table in columns and in a small window, Own leaves the shared prompt alone, the question before Shared, a copy of the other device's, and the choice when joining.
- What to sync has a check box per group of an agent and one per line in it (`partOf` in `syncWiring.ts` names the lines: `claude:skills`, `seshboard:trigger`, `codex:memories`…), and Shared, Own or Off for Seshboard's own lines. A line turned off (`SyncWhat.parts`) is out of scope (`SyncServiceOptions.partOn`): its items are neither sent nor brought in, and never read as deleted. An agent's line turned on again settles what changed meanwhile as any change does; one of Seshboard's asks which version wins.
- The command palette has **Sync now** (while sync is on; it runs in a pop-out too) and **Set up sync…** (while it is off). No shortcut: none in the registry fits.

## Notices (slice 5)

- **Restart banner** (`SyncRestartNotice` in `apps/ui/src/components/sync/SyncNotices.tsx`, above the message box): `sync.applied` lists the restart scopes of what came in (provider, profile or every profile, project or every project, the items' labels); `touchedSessions` (`state/syncView.ts`) finds the running sessions they reach, and each gets "New settings from <devices>: <what>. Restart to use them." Restart calls `session.restart` (the engine stops the process and starts it again on the same session, nothing sent; another provider's session is only stopped, and its next message starts it). A session in a turn is marked to restart after it (`afterTurn`); its sidebar row says "restarts after this turn", or "new settings" while the banner waits. Later hides it. **Restart idle sessions** in Settings › Sync and backup restarts every one not in a turn. Memory never gives a restart scope; Copilot only for its settings, MCP config and hooks.
- **Sidebar footer** (`SyncFooterState`, `footerView`): Sync paused (error colour, only when sync itself fails), N to fix (caution), Sync locked, Update to sync, Offline (N waiting), Syncing…, Synced; the tooltip says why; a click opens Settings › Sync and backup. Nothing while sync is off.
- **Home** (`SyncNeedsYouCard`): the things to fix, until fixed, with Open Sync. Synced projects that aren't on this device are one issue (`displayIssues`); Settings › Sync and backup lists each with its fix.
- **Notifications** (`apps/desktop/src/main/syncAlerts.ts`, main's notifier, kind `sync-issue`): one per issue (the projects not here as one), not again while it stays, again if it comes back after a fix, forgotten when sync is turned off. The keys notified are kept in `sync-notified.json` in the app's data folder, so a restart doesn't notify again. A click opens Settings › Sync and backup.
- **Proof of the restart:** `HostManager.restart` is covered by an integration test with the injected `SdkRuntime` (`host.test.ts`: the first process lets go, a second resumes the same session with nothing sent, and the next message goes to it). The smoke step `sync: restart banner on a running session` covers the rest end to end in the demo home: the session on screen runs as the engine's stand-in (`smokeQueueHost`; `session.restart` stops and starts a stand-in as a host restarts, never Claude Code), another device sends a skill, the banner shows, Restart while it works waits for the turn (banner and row say so), and the turn's end restarts it. A real Claude Code process isn't started by a smoke step, as none may call a model.
- **Smoke:** `sync: notices (footer, Home, Settings)` plays a second device by writing its record and a project's memory into the sandbox repository: the footer goes from Synced to "1 to fix", Home shows the card, Settings › Sync and backup lists the issue with Locate… and Ignore and the other device with when it last synced, and Ignore clears it.

## Device list (slice 8)

Settings › Sync and backup › Devices, from the device registry in the sync data (`devices/<id>.json`): each device's name, OS, how many tool profiles it syncs, Seshboard's version, "Last synced 4 min ago" (`syncedAgo`), and, for a device that reads an older item format than the sync now has, "needs a Seshboard update to get the newest settings". No online or offline state.

- **Rename** on this device's row: `sync.renameDevice`; the record is written on the next sync, and the next commit is by the new name.
- **Remove from the device list…** in the ⋯ menu of another device, after a confirm: `sync.removeDevice` takes its record out of the sync (its items stay). A device that syncs again writes its record back. This device can't be removed there: Turn off sync… is for that.
- **Smoke:** the `sync: notices` step renames this device and removes the other one.

## Hand-off: not built yet

Slice 7 stopped at its first question: whether the Agent SDK can bring a session from another device into this one so it resumes as an ordinary session. It can't, today (`@anthropic-ai/claude-agent-sdk` 0.3.288):

- `importSessionToStore()` copies a local session into a `SessionStore` (the way out is fine).
- The only way back in is resuming with `sessionStore` on `query()`. The SDK then writes the stored transcript to a temporary config folder (`claude-resume-*`, with copies of the credentials, `.claude.json` and `settings.json`), runs Claude Code with `CLAUDE_CONFIG_DIR` set to it, and deletes it after. The session never lands in this device's `~/.claude/projects`, new turns reach only the store, and the profile's skills, rules, `CLAUDE.md` and plugins aren't in that folder.
- `forkSession()` with `sessionStore` reads and writes the store, not the local folder.

So the session can't continue as a normal local session without Seshboard writing Claude Code's transcript file by hand, which AGENTS.md doesn't allow. **Decided:** hand-off waits for an SDK call that imports a session into the local folder. Nothing of it is on this branch; the design above stays as it is for then.

## Seshboard's folder: `~/.seshboard`

People look for their files in their home folder, so the sync's Git clone lives in Seshboard's own folder there (issue #384's "The `~/.seshboard` folder"): `~/.seshboard/sync` (`%USERPROFILE%\.seshboard\sync` on Windows). Seshboard makes the folder when a feature first needs it. #384's canvases will be `canvases/` beside it, and can never be `sync/` or inside it. The app's own data (the cache, preferences, the setup's probe clones, Replace's backups, the keychain file) stays in the app's support folder.

- **One helper:** `seshboardHome()` in `apps/desktop/src/main/seshboardHome.ts` (pure, tested). Main works it out once and passes it to the engine as `--seshboard-home`; the engine has it as `EngineOptions.seshboardHome` and hands `<it>/sync` to sync (`SyncServiceOptions.cloneDir`). Canvases take the same option.
  - The installed app: `~/.seshboard`.
  - A development build (`!app.isPackaged`): `~/.seshboard-dev`, so a dev build next to the installed app never shares a clone with another sync state.
  - `SESHBOARD_HOME` (an absolute path) overrides both: tests and odd setups.
  - A scripted run (the smoke test, the screenshots, a driven app): `.seshboard` in its throwaway profile. The plain `npm run smoke` runs against the real home folder and must never write to the real `~/.seshboard`; `smoke:demo` fakes the home folder as well.
  - The engine without the option (its tests) uses `seshboard-home` in its data folder.
- **The move:** on start, a clone in the old place (`<app data>/sync/repo`) moves to the new one once, when nothing is there yet (`moveClone` in `backends.ts`): a rename on the same disk, else a copy and then the old one taken away. Tested with a real repository.
- **Shown:** `sync.status` has `cloneDir`. The setup's Review says where the clone goes; Settings › Sync and backup shows it with **Show in Finder** (Explorer, Files: `fileManagerName()`), through the engine's `editors.open` with the file manager.
- **Trash:** the folder isn't a Trash scope. Nothing in the clone goes to the Trash; the sync scope (`isTrashableSyncPath`) is for the files sync owns in a tool's config folder or a memory folder, and doesn't look at the clone.
