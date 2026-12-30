# The `seshboard` tools

Every session Seshboard runs that isn't read-only or an orchestrator gets Seshboard's `seshboard` MCP server (#374). Its tools let an agent start sessions and set up Seshboard's automation for you: "plan with Opus, build with Sonnet, review with a fresh Opus, then open a draft PR" becomes a saved pipeline, and "when an issue gets the `bug` label and is assigned to me, run it" a saved trigger. Read tools answer at once. Every tool that saves or starts something asks you on an approval card first, in every permission mode.

The same server serves Claude Code, Copilot, Codex and Antigravity: it is the orchestrator's script (`apps/desktop/src/orchestratorMcp/`) in the `session` role, and each call goes to the engine's `OrchestratorBridge` over a local socket with the session's token ([orchestrator.md](orchestrator.md#any-session-can-ask-to-start-one)). Agents outside Seshboard are #377 (a `seshboard` CLI), which replaces the `seshboard mcp` idea in #374.

## The tools

| Tool | Card | What it does | Built on |
|---|---|---|---|
| `start_session` | Yes (except after Always allow, for this project and profile here or for the project on another computer) | A new session for a separate task, here or on another paired computer (`computer`). A Session update each time its turn ends, unless `report_back` is false | `createSession`, `computers.call` → `session.create` |
| `list_computers` | No | The paired computers, whether each is connected and has this project, and what agents here may do there (what both computers allow, #419) | `computers.status`, `projects.list` and `agents.policy` there |
| `usage` | No | What is left of the plan's limits for the session's profile, and whether a limit stops sessions now | `usage.get`, `limits.state` |
| `start_later` | Yes | A start after the usage limit resets (the queue, by itself) or at a time (a one-time schedule) | `later.add` (`queueHeld`), `schedules.save` |
| `find_sessions`, `read_session` | No | This project's other sessions by words, and a brief of one. Same project only. With `computer` (or a `remote:` id), this project's sessions on another paired computer, where both computers let agents read; the brief leaves out the folder | search, catch-up, session linking; `sessions.find` and `session.brief` there |
| `message_session`, `wait_for_session` | No | Message a session this one started, the one that started it, or one it is linked with (`agent_links`, `AgentLinks.allows`; a paused link or one that works only the other way is refused) (here, or on another computer where both computers allow Message, through `session.message` and `session.reply`; to a computer that isn't connected it waits in `agent_outbox` and goes when it connects, for up to a day, and a refusal then comes back to the sender as a note, `Orchestrator.flushOutbox`), as an agent message the other session sees as its own row, not as yours (`writeAgentMessage`); with `wait`, until its turn ends, then its last reply. With `on_behalf_of_user`, to a session it started (here, or on another computer that accepts your approvals from this one, `relayApprovals`) and after your card with the exact text, the message goes as your own words with a header that says you approved it (`Orchestrator.relayToChild`, [companion.md](companion.md#passing-on-your-approval-on_behalf_of_user)); denied, nothing is sent. On another computer the card offers Always allow, per computer and project ([orchestrator.md](orchestrator.md)). `wait_for_session` waits for its turn to end and reads it. No card: its start had one. At most 20 messages an hour between two sessions, and 8 without a prompt of yours to either of them, both ways together, both set in Settings › Remote (`MessageLimits`); `session.message` carries `waits`, so a wait back across computers is refused too (waits compare sessions by id, `AgentWaits`); a wait that could never end is refused (`AgentWaits.deadlock`), and one stops when the waiting session's turn ends (#419) | `Orchestrator.messageChild`, `waitFor`, `agentWaits.ts` |
| `list_links` | No | The sessions this one may message and wait for, each with its id: those it is linked with (both ways or one way, paused), those it started, and the one that started it, here or on another computer (`Orchestrator.linksText`). A refused message_session points the agent at it. A session started from another computer may message its starter there: it is found by its id in the connected computers' lists, and that computer accepts it by its own `started` row (`linkedFromAfar`) | `Orchestrator.linksText`, `peerOf`, `keyOnComputers` |
| `link_session`, `unlink_session` | `link_session` only | Link this session with another of the same project, on this computer or a paired one (a `remote:` id; `links.create` there, and each computer keeps what it allows: the answer says when a link works only one way), so both may message and wait for each other (#419). A link from ⋯ › Link with a session… needs no card. `unlink_session` removes it without one. The header of both shows "Linked with …" (`data-agent-link`), whose menu pauses or removes it. Started sessions are rows in the same table (`started`), so a session keeps reporting back after a restart and may message the session that started it. A pause or an unlink goes to the other computer too, best effort. A session linked across computers that starts working gets Keep awake until done by itself (`Orchestrator.linkedAcross`), since an agent there may wait on it | `Orchestrator.link`, `agentLinks.ts`, `agentLinks.create` |
| `switch_folder` | Only for a folder of another repository | Moves the session to another folder that exists: the main checkout or another worktree of its repository, without a card, or any other folder after one. Its header, terminal and run buttons use it at once; Claude Code's folder is fixed for the life of its process, so the process starts again there once the session is idle (now, or when the turn is over, never cutting a turn short). The answer tells the agent to make `git worktree remove` its last command, run from the new folder. See [Session folders](#session-folders) | `HostManager.move`, `SessionFolders`, `folderMove.ts` |
| `notify_me` | No | A push to the paired phone. At most one a minute and ten an hour per session | `RemoteHub.pushNote` |
| `hand_off` | Yes | A fresh session in the same folder, with the agent's brief and a link to this one, under it. With `computer`, the fresh session starts on that paired computer, in this project's folder there, through start_session's `computer` and its card, which always asks (#419) | `createSession`, session linking |
| `list_canvases`, `canvas_log`, `canvas_guide` | No | The project's canvases ([canvases.md](canvases.md)), the end of one's log, and how to write one | `CanvasHost.list`, `log`, `CANVAS_GUIDE` |
| `save_canvas` | Yes | Saves the settings of one of your canvases: its projects, the agent and options of the sessions it starts, their instructions, its own settings | `CanvasHost.saveSettings` |
| `open_canvas`, `canvas_action` | No | Shows a canvas in the session's side panel, and runs one of its actions. A canvas runs only after you trusted it in its panel, which is the gate here | `CanvasHost.open`, `action` |
| `list_pipelines`, `get_run` | No | The pipelines the project can run (as `save_pipeline` takes them), and a run's state | `pipelines.list`, `runs.get` |
| `check_pipeline`, `check_trigger` | No | The editor's checks on a draft, without saving | `PipelineSave`, `TriggerSave`, `triggerProblem`, `pipelineProblem` |
| `save_pipeline` | Yes | A new pipeline or a change to one of yours. Built-ins are only copied | `pipelines.save` |
| `run_pipeline` | Yes | A run with a task, under this session or as a run row; its card has a **Steps run with** picker (Claude Code, then each provider profile that runs pipelines) | `pipelines.run` |
| `list_triggers`, `list_schedules`, `list_actions` | No | `list_triggers`: lines on the switches (all triggers and until when, this project's, and the quiet hours and usage guard when they hold triggers back), then each trigger with `why` (what holds it back now: paused by you, paused by Seshboard and why, a switch off, outside its hours, a GitHub rate limit, the usage guard; null when none does, though it can still wait for the day limit or the cap on starts at once), its last events, its own `activeHours` and `quietUntil` while outside them. `list_schedules`: the next run, the rule in words and the runs left. `list_actions`: the project's actions | `triggers.list`, `schedules.list`, `actions.list` |
| `repo_info` | No | What a trigger needs: the gh login, default branch, workflows, collaborators and labels | `triggers.repoInfo`, `gh label list` |
| `save_trigger` | Yes | A trigger, saved paused unless you tick Start watching now. `activeHours` (`{ days, from, to }`, or null) sets its own window of the week; left out of a change, the trigger keeps its own | `triggers.save` |
| `save_schedule` | Yes | A schedule. It runs on the computer the session runs on, also when you approve it elsewhere; with sync on more than one computer the card has a **Runs on** picker (`runsOn`), which only you set. Its rule repeats once, daily, on weekdays, every 1 to 4 weeks from a date (`weekly` with `every` and `from`), on a day or the last day of the month (`monthly`, `day: -1`), or on the nth or last weekday or working day (`monthlyNth`), can run again during the day (`repeatDuring`), and can end on a date or after a number of runs that started or were queued (`ends`; Seshboard counts them in `ends.done` and ignores a `done` sent in) | `schedules.save` |
| `save_action` | Yes | A project action, its command in full; `shared` puts it in `.seshboard.json` and approves it for you | `actions.save` |
| `set_paused` | Yes | Pauses or resumes one trigger or schedule. No tool flips the switch for all triggers, a project's or the schedules': only you do, in the Triggers view, the tray or on the phone | `triggers.setPaused`, `schedules.setPaused` |
| `delete` | Yes | Deletes a pipeline, trigger, schedule or project action of yours | `*.delete` |
| `check_trigger_now`, `run_schedule_now` | Yes | Check now and Run now | `triggers.checkNow`, `schedules.runNow` |
| `run_action` | The first time | Runs a shell action in a terminal you see, in the session's folder, and returns its exit code and the end of its output. Allowed once, the session runs it again without asking (in memory, per action and command) | `actions.run`, the terminal's exit |
| `clean_worktrees` | Yes | Removes the project's worktrees whose branches are merged, with nothing uncommitted and no session working, and deletes their branches after a recovery ref | `worktrees.remove` |

An orchestrator keeps its own four tools and gets `run_pipeline` (a run row of its own, without a card, as its starts go), `get_run` and `list_computers` too; its `start_session` takes `computer`, and its `read_session` reads a session it started there.

**Agents across computers** (#419): what agents here may do on a paired computer is checked here first (`agent_access`, direction `out`; `Orchestrator.refusedOut`), then by that computer's own policy for agents from here ([remote-access.md](remote-access.md#the-methods)). Off, Start (the default), Read or Message. Start also reads and waits for the sessions this session started there (`readOwn`); finding, and reading any other session, needs Read. A start or read sends `agent` (this session's id and title), so that computer's "Started by" names this session. A start there, or an approval you pass on there, in a project you picked Always allow for on its card goes without one ([orchestrator.md](orchestrator.md)).

## The code

- `packages/protocol/src/seshboardTools.ts`: the catalogue. The specs, which tools are the core (`SESSION_CORE_TOOLS`) and which the automation (`AUTOMATION_TOOLS`), `toolsFor(role, set)`, the instructions. The save tools' schemas are the drafts' own (`z.toJSONSchema` of `PipelineSave`, `TriggerSave`, `ScheduleSave`, `ProjectAction`), so the MCP script imports the protocol's zod entry.
- `packages/engine/src/sessionTools/sessionTools.ts`: what each tool does. Everything comes in through `SessionToolsDeps`; `call` is the engine's own RPC handler, checked by the contract (`callRpc` in `engine.ts`), so a tool can't save what a window couldn't.
- `packages/engine/src/sessionTools/cards.ts`: each kind's card, pure.
- `apps/ui/src/components/session/PermissionCard.tsx` (`ApprovalPermission`) and `ApprovalCard.tsx`: the card. `apps/ui/src/components/approval/ApprovalEditorHost.tsx`: Open in editor.

## The approval card

`HostManager.askApproval` and `ProviderHosts.askApproval` (through `RoutedHostManager`) raise Seshboard's own card with `PermissionRequest.approval` (`ApprovalCard` in `host.ts`):

- **A preview** as lines, indented for a pipeline's steps: "Build · Sonnet · forked from Plan · accept edits". The title says what and which: `Claude Code wants to save a pipeline: "Plan, build, review"`.
- **Every prompt and command in full** (`blocks`), never cut: a step's prompt, a trigger's prompt, an action's command, a brief, a task.
- **Risky choices on their own lines, unticked** (`options`): open the pull request without me, approve a step's plan for me, run without stopping for me, state labels, assign to me, issues from anyone, and Start watching now for a new trigger. Only what the draft asked for shows, and what you leave unticked is saved off (`applyPipelineOptions`, `applyTriggerOptions`).
- **Always allow** only where the caller passes `alwaysLabel` (`message_session` with `on_behalf_of_user` to another computer): the answer then says `always`.
- **Never offered:** bypass permissions, on a pipeline step, a trigger or a schedule. The tool refuses it with the reason before any card.
- **Allow** (its label is the action: Save, Run, Delete), **Open in editor** where an editor fits, and **Deny** with the "tell it what to do instead" field, whose text goes back to the agent.
- **Open in editor** opens the pipeline editor (in a dialog), the trigger editor, the schedule dialog or the action editor, filled in from `card.draft` (`{ root, isNew, value }`, the value shaped as the editor reads a saved one). Saving there answers the card with `{ saved: { id, name } }`, and the tool returns what you saved; closing it denies the card. While it is open the card's buttons wait.
- **The editor starts where the card does:** with the risky choices off (`applyPipelineOptions` and `applyTriggerOptions` with nothing ticked), so turning one on is your own edit.
- The answer goes back as the decision's `updatedInput` (`ApprovalReply`); `approvalReplyOf` reads it.
- **On your other computers and your phone too.** A paired Seshboard and the remote app get the whole card (`RemotePrompt.approval`, [remote-access.md](remote-access.md#approval-cards-on-another-device)), drawn there with the same `ApprovalBody`, and any person's answer counts: the first one wins. Open in editor stays on the computer the session runs on, and the card says so. A push about a card still has no Allow (`promptAnswers`), the menu bar has none for it (`canAllow`), and the VS Code companion isn't sent it.
- **An agent never answers one.** `session.respond` refuses a call with `agent`, the engine's path for agents across computers takes only `AGENT_COMPUTER_METHODS`, and the VS Code companion's socket refuses a request with `approval` or `elicitation`.
- **The session needs you while a card is open**, whatever Claude Code says about its turn (`SessionHost.waitingOnYou` counts them: parallel calls can raise more than one).

## Session folders

A session runs in one folder, and Claude Code's own folder is fixed for the life of its process. When an agent removes the worktree its session runs in (`git worktree remove`), its Bash tool fails with "Working directory … no longer exists" and nothing else can run there. Seshboard moves such a session to a folder that is there and never makes the removed one again:

- **Where to:** the main checkout of the repository the folder belonged to (a worktree under `.claude/worktrees/` is found by its path, as the sidebar groups it), else the project the session is filed under, else the nearest folder above it that is still there, else the home folder (`folderInstead` in `packages/engine/src/host/folderMove.ts`).
- **When:** at the end of every turn, before every message (`HostManagerDeps.ensureFolder`), before a session's terminal or run button opens (`terminal.open`, `terminal.run`), and when a session starts (`HostManagerDeps.sessionCwd`). The session shows "Folder … was removed, now running in …".
- **How:** `HostManager.move` sets the running host's folder (header, terminal, run buttons) and starts its process again there with `restart` once the session is idle and Up next has nothing it is about to send (`settledForMove`), so a turn is never cut short. The new folder is kept in `session_folders` (`SessionFolders`): Claude Code records only the folder a session started in, so without it the session would go back to the old one. Resuming from another folder writes to the same transcript.
- **The run button** reuses its shell tab only while the session's folder is the one the tab was opened for (`runInTerminal`), so after a move runs and the agent's shell work in the same folder.
- **switch_folder** does the same on purpose, before the agent removes its worktree. A folder of another repository asks first (card kind `folder`); a folder that isn't there, or a relative path, is refused.
- Another provider's session (Copilot, Codex) gets the new folder for its terminal and run buttons and its next start; its running process is not restarted.

## Which tools a session gets

- **Every session that isn't read-only**, as `start_session` already was. Claude Code allows them up front (`SESHBOARD_TOOL_NAMES` in `allowedTools`), the other providers let Seshboard's own servers through: the card is the gate.
- **A project's setting** (its Settings tab, Seshboard tools in sessions; `ProjectDefaults.sessionTools`): Start sessions lists only the core tools, With automation (the default) all of them. Fewer tools leave context for agents without tool search. The engine picks the set from the session's folder when its server starts (`sessionsServer(sessionId, cwd)`), sets `SESHBOARD_SESSION_TOOLS=sessions` for the script, and the bridge refuses a tool outside the set.
- **Scope:** the session's own project. `project` names another one for the read tools, and the cards say which project.

## Decisions on the issue's open questions

- **The card has Save and Open in editor.** Save is faster, the editor is there for a change. A JSON view in the Files panel's editor was tried and dropped: one way to change a draft is enough.
- **No saves without a card,** for pipelines too: every change of configuration goes through one.
- **One `seshboard` server,** with the project's setting in place of a second server.
- **Approving on the phone comes later.** For now the card is answered on the computer only.

## Not yet

- Agents outside Seshboard: #377.

## Tests

- `packages/engine/src/sessionTools/sessionTools.test.ts`: each tool against fakes, a save after Allow, nothing after Deny, the ticks, the editor's answer, a trigger saved paused, the refusals, `notify_me`'s limit, `run_action`'s first card.
- `packages/engine/src/orchestrator/orchestrator.test.ts`: the bridge per role and set, the remote start, the clone, the orchestrator's remote start.
- `apps/desktop/src/orchestratorMcp/server.test.ts`: the tools listed per role and set, and their schemas.
- Smoke: `npm run smoke:demo -- --only "seshboard tools"` answers the card of a demo pipeline save: Save, Open in editor, and Deny on a delete.
