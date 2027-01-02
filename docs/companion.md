# Companions

A companion is an agent you name, that stays in Seshboard and works across your projects. You message it from the app, the phone or another session. It starts sessions for you, follows them, remembers what it learnt, and looks for work while you are away. Inspired by OpenAI's [Dots](https://openai.com/index/introducing-dots/) (an always-on agent in ChatGPT), built from parts Seshboard already has.

```
Sidebar
  ★ Nova            XYZ, seshboard          2 working · 1 question
  ★ Atlas           A                       idle
  Projects
    XYZ
      Fix login on Windows   (started by Nova)
      ...
```

Status: built, and released in 1.6.0. This document is the design it was built from, so some details read as a plan. What people see is on the website under [Companions](https://seshboard.app/companions/overview/).

## Why

Today every piece of work starts with you: you open a session, write the prompt, watch it, and carry what one session learnt to the next. The orchestrator helps for one job in one project, and you close it when the job is done. Nothing stays between jobs, nothing spans projects, and nothing looks for work by itself.

## A companion is not an orchestrator

Both stay separate features. They share code (the bridge, `createSession`, the queue), not a concept.

| | Orchestrator | Companion |
|---|---|---|
| Lifetime | One job, then you close it | Always there |
| Who starts work | You, with one goal | You, or the companion after a background look |
| Scope | One project | One or more projects |
| Memory | The session's transcript | Its own notes, kept across jobs |
| Name | A session title | A name you give it, used as an address |
| Where | Run as › Orchestrator in New session | Its own section at the top of the sidebar, and Settings › Companions |

A companion starts an orchestrator for a large job: Nova sees five related fixes in XYZ, starts an orchestrator there and follows it to the end.

## The parts

### 1. A companion

| Field | What it is |
|---|---|
| Name | Given by you. Setup suggests one from a short built-in list (Nova, Atlas, Juno…). Unique per computer, up to 24 characters, no `@` or spaces. Rename in its menu. |
| Projects | All, or the ones you pick. One project is a valid setup. Two companions may share a project. |
| Reach | Its projects (the default), Its projects and these folders, or Anywhere on this computer. See [Reach](#reach). |
| Profile | The Claude Code or provider profile it runs with. Work and personal stay apart this way. |
| Model and effort | Its own defaults. Sessions it starts use each project's defaults. |
| Notes | A Markdown file in `~/.seshboard/companions/<id>/notes.md`. It reads them at each start and updates them after each task. You read and edit them too. |
| Instructions | Your own text for how it works (up to 16,000 characters), as Orchestrator instructions are per project. |
| Persona | How it writes and the angle it takes: a persona it links to, its own text, or none. See [Personas](#personas). |
| Background look | Off, or a schedule (see 5). |

You can have several companions. Each gets its own pinned row, notes and history.

### 2. Its session

- **One long-lived session per companion**, in its own folder (`~/.seshboard/companions/<id>/`), not in a project. When the context fills, Seshboard compacts it or continues in a fresh session with the notes and a brief (as `hand_off` does). The row stays the same.
- **Its role** is a `COMPANION_PROMPT` after the agent's system prompt: who it is (its name), which projects it reaches, that it delegates work to sessions and keeps its notes, then your instructions.
- **Its tools** come from the same MCP script as the orchestrator's (`apps/desktop/src/orchestratorMcp/`), in a new `companion` role. See 4.
- **Sessions it starts** sit under their project, with "Started by Nova" in their header and a link back. The companion's row lists them too.

#### Its chat stays free (#581)

The chat is where you ask the next thing, so a companion answers there what takes a few quick look-ups, and hands anything longer to a session: research, another repository, comparing and reviewing too. It says in one line what is running and ends its turn. The session reports back (`report_back`, on by default) and the companion then gives the answer in its own words, in the thread of the message that started the session (`readThreads`). A report on a session you only sent a follow-up to goes to the thread that session is in, not to the follow-up's. Asked to do it in the chat or to wait, it does.

- **In its role text:** `COMPANION_HAND_OVER`. One that can't start sessions (`Companions.canStart`: it reaches no project, or its rules block Start sessions in all of them) or talks in Simple chat (a coach, a diary) gets `COMPANION_IN_CHAT` instead (`worksInChat`): it works in the chat, says first in one line that it takes a while, and hears nothing about handing over. A rule that changes this restarts its session before the next message, as other role changes do.
- **A wait in its chat is short:** `wait_for_session`, and `message_session` with `wait`, end after `CHAT_WAIT_MINUTES` (2), and say to end the turn (`Companions.chatWait`). The full `timeout_minutes` (up to 60) counts with `user_asked` (you asked it to wait), in a run of its own (the brief, an event, a duty), on another companion (it doesn't report back), and while another agent waits for this turn's reply, such as a companion on another computer that handed it the work. Waits of other sessions and the Orchestrator are as they were.
- **One reminder per turn** (`chatTurns.ts`), once the turn has worked for a minute: answer now with what you have, say what is left, hand the rest to a session. Time it waits for you (a card, a question) doesn't count. Not in runs of its own, and not while another agent waits for the reply. It never shows as a message and never stops a step:

| Agent | How the reminder reaches the running turn |
|---|---|
| Claude Code | A PostToolBatch hook's `additionalContext`, after the step's tools ran (`turnNote` in `sessionHost.ts`) |
| GitHub Copilot | The SDK's `onPostToolUse` and `onPostToolUseFailure` hooks' `additionalContext` (`ProviderDriver.turnNotes`) |
| OpenAI Codex, Mistral Vibe, Google Antigravity | No clean way: what steers a turn there is a message from you. The next result of one of Seshboard's own tools carries it as a last line, so a turn that only uses the agent's own tools (its shell, reading files) gets none |

#### One request, one answer

You keep talking to the companion: it starts the sessions, gathers what they found and comes back with one answer and a proposal. You open a session only when you want to.

- **In its role text:** `COMPANION_ONE_ANSWER`, for one that hands work over (not with `COMPANION_IN_CHAT`). One request is one session unless its parts are really separate. Then each session gets its own scope and the companion tells you the split in one line. A session that already has the subject gets a message instead of a second session next to it. While others of the request run, it says only what is new, in one line or nothing. After the last one it gives one answer, combined and without repeats, with what it proposes as a numbered list. Your "do 1 and 3" goes on to the right sessions through `message_session`, or a new one.
- **In the Session update:** a request is the message of yours that began the turn a session started in (`startedFrom`). The update's last line, which only the agent reads, names the sessions of the same request that still run, or says this was the last one and asks for the one answer (`Companions.requestAround`, `updateReply`). Only sessions that report back count. A start that waits in the queue counts as running. A session whose turn ended counts as running until its catch-up is written and its own update can go.
- **A session it messages** for a later message of yours joins that request, unless others of its own request still run (`joinRequest`). This is kept until a restart. After one, a session is in the request that started it again.
- **A session you stop** sends no update, as before. When you stop the last one of a request, the companion doesn't hear that it was the last: ask it for the answer.

### 3. Its name is an address

- **In the app:** `@Nova` at the start of a message in any session's composer sends the message to Nova, with that session as context. The session's own agent gets nothing.
- **From other agents:** `find_sessions` and `list_computers` return companions as targets for `message_session` (from #419). Any session asks Nova for help by name, behind the same card as a first message.
- **On the phone:** each companion is a chat at the top of the remote app.
- **In notifications:** "Nova: the Windows build passes." `notify_me` from a companion carries its name.
- **Later:** Slack or Teams, through the same channel as the remote app.

### 4. Tools in the `companion` role

| Tool | Card | Change |
|---|---|---|
| `start_session` | Yes, until you allow it per project | Takes `project` (one of its projects), and `computer` as today |
| `start_orchestrator` | Yes | New: an orchestrator in one of its projects, with a goal |
| `list_sessions`, `read_session`, `find_sessions` | No | Across its projects, not one |
| `message_session`, `wait_for_session` | First time per target | From #419. A wait in its chat is at most 2 minutes ([why](#its-chat-stays-free-581)) |
| `message_session` with `on_behalf_of_user` | Each time, unless Pass on your approvals is Allow | Passes on a decision you told it, as your own words (see below) |
| `read_notes`, `write_notes` | No | Its own notes file only |
| `notify_me` | No | With its name, same limits as today |
| `list_canvases`, `open_canvas`, `canvas_action`, `canvas_log` | The first action on a canvas that isn't its own | The canvases of its projects and the user's own ([canvases.md](canvases.md#the-agent-and-the-canvas)) |
| `usage`, `start_later` | As today | As today |
| The automation tools (pipelines, triggers, schedules, actions) | As today | Take `project` |

Every start goes through `createSession`, behind the focus and usage limits. A session it starts uses that project's mode, model, worktree base and instructions. A companion never picks a mode that skips permission prompts.

### 5. Background look (opt-in)

What makes a companion more than a chat: while you are away, it looks for work and suggests it.

- **When:** on a schedule you set (every hour, at 8:00 on weekdays), never by itself.
- **What it reads:** its projects' recent sessions, git state, open pull requests and their checks, triggers' recent events, failing project actions. Through the read-only tools only.
- **What it may do:** write suggestions to its Activity feed and its notes, and `notify_me` for something urgent. A read-only PreToolUse hook (a check that runs before each tool call) refuses anything else: no starts, no edits, no messages.
- **What you do:** each suggestion has Start, Not now and Never for this. Start sends it to the companion as a task. Your choices go into its notes, so it learns what you want.
- **Cost:** each look is one turn. The Activity feed shows its tokens, and Usage counts them under the companion.

#### What is new in its chat

A card a companion puts in its chat on its own (its brief, an event, a duty's result, a draft, a notice) comes from a run of its own, so the chat's transcript never changes for it. `SessionIndex` therefore counts the newest card that still stands (`companionNewsOf`) next to the last turn: later than your last look (`viewedAt`), the chat is unread, and the sidebar, the rail and the phone show it as a new reply. The line of a skipped brief is no news.

- **Needs you** (`companionAsks`): an open question (`ask_user`), until you answer it or pick Not now; or a proposed duty or a change to one, until you have seen it. The buttons on a brief, an event or a draft are offers: those cards are only new.
- **On this computer, no notification:** `unreadCardOnly` keeps such a chat out of the Dock's badge and the nudges.
- **On a phone, a push for two kinds of cards** (`cardNotice` in `remote/pushEvents.ts`), once, when the card is added: a duty's result (**Finished**), with the first plain line of what it found, and a card that waits for you (**Needs you**): a proposed duty or event, a change to one, and a duty whose session got stuck. Everything else stays quiet: the brief, a skipped brief, other events, what it did on its own, drafts and notices. A duty that found nothing adds no card, so nothing goes. The switches, the one per companion, the Away choice and "not while the app is on screen" hold as for any push.
- **On another computer:** its list says when each companion last put a card (`newsAt`) and whether it asks (`asks`). `RemoteReadState` keeps the chat unread here until you read it here. A computer from before 1.6.0 final sends neither, so its cards mark nothing.

#### What a duty found

A duty's result is a message from the companion, not a card with buttons (`isDutyResult` in `companionCards.ts`: an event card with the duty's icon and no Try again). It is still stored as a card, so results from before show the same way and nothing migrates. Simple chat draws it in the companion's bubble, Detailed as a message in Messages, in its place by time. It has no Later: nothing waits. It has **Open session** where that session can open.

- **What it shows:** with `answer_from` or `visual_from` in `duty_result`, the session's answer in its own words with its visuals in place (`card.parts`, on this computer only until asked for), and no short text beside it. Without, the card's title and line. When the duty waits for one schedule and its run forgot `answer_from`, the engine adds that session's answer itself; `own_words` says the run left it out on purpose.
- **On a phone and another computer:** `companion.cards` says only that there is more (`answer`, `visual`), and `companion.cardParts` gets it once the message is near the screen (`hello` says `companion-card-parts`; without it the title and line show). Visuals run in the same sandboxed frame as a session's (`PhoneVisual`, `RemoteVisual`). Over 600,000 characters a visual's code stays behind and is asked for alone, and over 5,000,000 it doesn't travel.
- **Access:** a companion's own app may ask for parts only of its own companion's cards. That is what the duty passed on, not a way to read that session.
- **Kept with the card:** the answer is copied when the duty runs, so it stays when the session goes on, is in Done or is deleted. Limits: 40,000 characters of text, the newest 200 cards of a companion, and no picture files of the other session on a phone or another computer (their description shows).
- **Writing back:** the chat's agent never saw the result, as another run wrote it. Your next message takes along the results it has not been told (`withResultNote`, at most 5 of the last 3 days), or the one you reply to, as a note you don't see. `told` on the card says to which chat session, so a fresh one is told again.

#### Duties and the mode

A duty runs while its own switch is on, in every mode (`tickDuties`, `dutyEvent`). The mode decides the brief and the events; a pause stops everything.

- **In the brief, On demand:** there is no brief, so `waitsForBrief` gives the duty the status "Waits for a brief" (on the phone too, since the engine writes it) and Settings offers `ownTime`: the brief's days and time as the duty's own. A proposal or a change made On demand (`proposeDuty`, `propose_duty`, `update_duty`) gets `ownTime` right away.
- **Do it:** a duty on its own schedule acts within its sources' levels in every mode, as it did under Check in: its outcome is what you chose for that duty. A duty in a Check in brief drafts at most (`runBrief`).
- **From when it counts:** its last run or `since` (saved, switched on), whichever is later, so a time that passed while it was off never runs late.
- **Upgrading (migration v132):** duties that were on under On demand did nothing before. The migration marks each companion with a duty on (`duties_untold`), and `tellDutiesRun` puts one card in the chat of those that work On demand, with Switch them off, before any of them runs. They count from that moment. A paused companion, or one whose agent can't run duties, hears it once it can.
- Companions and their duties don't sync, and a paired phone or computer only shows the engine's status line and cards, so an older version there needs nothing.

#### Limits

Limits (Settings › Companions, a section of its own under Duties, since the limits hold duties in every mode and the mode only switches the brief and events) has three limits for the brief, events and duties: quiet hours, wake-ups a day and tokens a day (`WorkLimits` in `packages/protocol/src/companionWork.ts`). Each has a box, and each is off by default (`null`, `DEFAULT_LIMITS`), so a new companion runs without limits while you watch "used today" and learn what it uses. Ticking a box turns the limit on at its last value, or at the suggested one the first time (`SUGGESTED_LIMITS`: 20:00 to 07:00, 6 wake-ups, 200k tokens).

- `workHold` is the one check, for the brief, events and duties: a limit that is `null` never holds a run, and there is no hidden default behind it. `readWork` reads a limit that isn't a number as off.
- The "token limit used up" notice comes from `TOKENS_REASON`, so it never shows while the token limit is off.
- Upgrading (migration v112): edits aren't recorded, so only a companion whose three limits are all still the old defaults (quiet hours 20:00 to 07:00 without weekends, 6 wake-ups, 200k tokens) moves to no limits. Any other value is one the user chose and stays. A companion never saved reads from its look with the new defaults.

### 6. Rules

The approval card stays the gate. Rules only lower the number of cards.

- **Per companion, per project:** Ask (default), Allow or Block for starting sessions, starting orchestrators, messaging sessions, passing on your approvals and each automation tool. No preset sets Pass on your approvals, and a preset leaves its rule as it is (`NOT_IN_PRESETS`).
- **Built-in, never changed:** no bypass mode, no deletes outside the Trash guard, no tool from the background look that writes.
- **Shown in Settings › Companions › Nova › Rules** as one list, with when each rule last applied.

### Reach

Where a companion's own chat may work, set per companion in New companion's Where step and in Settings › Companions (`companions.reach`, `CompanionReach`, one `CompanionReachField` for both). Its rules apply either way, and the cross-computer agent policy (`agentPolicy.ts`) is a separate setting that reach doesn't change.

| | Its projects (the default) | Its projects and these folders | Anywhere on this computer |
|---|---|---|---|
| File tools (Read, Edit, Write, Grep, Glob, LS, notebooks) | Only in its projects and its own folder. Another path asks on a card that offers its folder, or is refused when there is none to offer (`OUT_OF_SCOPE_REASON`) | The same, with its folders counted like projects | Any folder. The chat's permission mode decides |
| Shell, Run shell commands on Ask or Block | Asks on a card for each command, or refuses it | The same | The same |
| Shell, Run shell commands on Allow | The chat's mode decides, but a command that reaches outside its projects still asks (`shellReachesOutside`: absolute, `~` or `..` paths, `cd`, `git -C`, `gh` on another repository or across repositories) | The same, with its folders counted like projects, and `gh` on a folder's GitHub repository counted as its own | The chat's mode decides, wherever the command reaches |
| Seshboard tools (`start_session`, `start_orchestrator`, `find_sessions`, `read_session`, the automation tools) | Its projects | Its projects. A folder is never a project | Any project in Seshboard, its own first. Never a folder that is no project |
| Its role text | Work only in its projects | Its projects, then "Folders you also reach", which its tools never take | Its reach is Anywhere, within its rules. Its tools take any Seshboard project, never another folder |

#### Its folders

- **Stored** per companion in `companions.folders_json` (v95), each normalised (`normaliseFolder`: resolved, no trailing separator). They stay when you switch to another reach, but count only under Its projects and these folders. The root of a disk, the home folder and any folder above it are refused (`holdsEverything`): that is Anywhere. At most 50.
- **Checked like projects:** the scope guard gets them as roots, after `..` is resolved. Symlinks are not followed, as for projects: a link inside a folder that points outside is not caught, for either.
- **`gh`:** a folder that is a git repository counts for its GitHub remotes (`reposOf`, read from its git config as for projects), so `gh -R owner/name` on it doesn't ask.
- **Edited** in New companion and in Settings › Companions › Reach: Add folder… (a folder picker), × to remove, paths shown with `~`. In Settings, Reach is its own section, after Background look and above Rules, and applies at once (`companions.setReach`), as they do. Anywhere asks first in a dialog. The General fields (name, projects, look, model, persona, instructions) save together: while one differs, a bar with Discard and Save stays at the bottom of the pane.

#### Always allow a folder (on its card)

When one of its calls asks or is refused because a path reaches outside its projects and folders, its card offers **Always allow** that folder (`PermissionRequest.alwaysFolder`, answered with `folder: true`). The click adds the folder (`Companions.allowFolder`), switches Its projects to Its projects and these folders, and lets the call through. Anywhere already reaches every folder, so it never offers one.

- **Which folder** (`offerFolder`): the path's own folder (the file's folder for a file; the nearest folder that exists for a path that doesn't yet), widened to its git repository's root when it is in one, so one click covers the repository. Never a folder that is too broad (`tooBroadFolder`): a disk's root, a folder right under it (`/etc`, `/tmp`, `/Users`), the home folder or above, a folder in the home folder that holds many unrelated things (`~/Documents`, `~/Developer`, `~/Library`…), a system folder like `/usr/local`, or anything in a hidden folder at the top of the home folder (`~/.ssh`, `~/.aws`, `~/.config/gh`), where logins and keys live. When the repository's root is too broad (a home folder kept in git), the folder itself is offered.
- **File tools:** a refusal shows no card, so outside its folders a file tool's call now asks instead (Allow once, Always allow the folder, Deny) when there is a folder to offer. With none (a key in `~/.ssh`) it is refused as before.
- **Shell:** only a command that asks *because* it reaches outside (Run shell commands on Allow) offers it, for its first path outside. With the rule on Ask every command asks anyway, so no folder is offered. `gh` on another repository names no folder.
- **How the card knows:** the scope hook gets the call's id (`tool_use_id`); the host notes the offered folder by that id (`HostManager.scopeGuardOf`) and puts it on the card Claude Code raises next for the same call.
- **Its chat** reads the new role text before its next message (`systemOutdated`), so it knows the folder from then on.

- **Why not sessions in any folder:** a session needs a project's settings (mode, model, agent, worktree base, instructions) and the rules per project. A folder that is no project has none of these, and nothing in the sidebar would hold the session. A companion that needs one asks you to add the folder to Seshboard. Its own shell and file tools already reach the folder for one-off work.
- **`list_projects`** names its own projects, then the other Seshboard projects its tools take. Without `project`, a tool picks its only own project, never one of the others.
- **Its chat restarts** with the new role text when reach changes (`systemOutdated`), as it does when its projects change.
- **Its runs of its own** (the look, the brief, events and duties) keep their own hook (`lookCheck` and `workCheck` in `lookGuard.ts`, with a `RunScope`). What they can't do is refused, since nobody is there to ask:
  - **Files:** reading stays in its reach (its projects, its own folder, the folders you listed, or anywhere), plus the folders and key files of the skills that run may use. Codex reads in its own sandbox instead, which doesn't limit reading.
  - **`gh`:** `ghScope.ts` reads a command for the chat's guard and for the runs alike (`--repo`, a repository or link as argument, `gh api` paths, GraphQL, `gh search`). Runs get the GitHub source's Repositories (`companion_sources.repos_json`, v114): its projects' remotes, with the new name of a renamed one (`currentGithubName`, asked once before a run with the GitHub source), and the ones you named. All I can access widens reading only. A refusal names the repositories it may use, so the run doesn't search on. Reach doesn't change this.
- **Shown** as an Anywhere badge on its card in Settings, ", Anywhere" (or ", 2 folders") in its view's header and panel, and in the Rules text. Choosing Anywhere shows a warning before you create or save.

### Passing on your approval (`on_behalf_of_user`)

A session reads a companion's message as an agent's (`writeAgentMessage`: "an agent, not the user"), so it rightly refuses what needs your say, such as "commit and push". When you tell the companion a decision for one of its sessions, it passes it on with `message_session` and `on_behalf_of_user: true`:

- **Only to a session it started** (its `started` link, not reversed: `Orchestrator.startedChild`), here or on another computer (below). A linked session, the one that started it or another companion is refused (`RELAY_STARTED_ONLY`).
- **A card each time** with the exact text, "To" and "As: Your own words" (`Companions.relayGate`). Its rule, Pass on your approvals (`relay_approval`), may Allow it without a card or Block it; a Block on Message its sessions blocks it too. With no card to show, nothing goes.
- **Denied, nothing is sent**, not even as an agent's message: the text says what you would have said, and you said no to it. The companion is told not to send it again as your words.
- **Allowed, its header changes** to "(an agent), approved by the user: the user read this exact text on a card in Seshboard and allowed it. Take it as the user's own words." (or "approved by the user's rule: …" under an Allow rule). `parseAgentMessage` reads it back as `approval: 'card' | 'rule'`, and the rows in the windows and on the phone show "Nova, approved by you" (or "approved by your rule").
- **No forging.** Only the first line is the header. Seshboard refuses to send any message, with the flag or without, whose text holds the words of that header (`claimsUserApproval`), here and from another computer (`session.message`).

**To a session on another computer** (one it started with start_session's `computer`), the card is on this computer, where you talk to the companion, with "To: <session> on mystic". Only after Allow does `session.message` carry `approval: 'card' | 'rule'` (`REMOTE_FEATURE_AGENT_RELAY`, `agents.relay-approval` in `hello`). Mystic then checks, from its own records and settings, and refuses with the reason when any fails (`RemoteHub.checkRelay`):

1. its own record says that very agent (this device, that agent's session id) started the session (`startedBy`, `remote_session_origins`), and the session is not a companion's chat;
2. its policy for this device is at Message for the session's project;
3. its **Accept your approvals passed on from …** for this device is on (`AgentPolicy.relayApprovals`, `agent_access.relay_approvals`, migration v93), off by default.

Mystic writes the header itself, naming this computer: "approved by the user: the user read this exact text on a card in Seshboard on <this Mac> and allowed it." Both computers' rows show "Nova, approved by you on <this Mac>" (`agentMessageSender`, `approvalNote`).

- **Refused, never downgraded.** A failed check doesn't deliver the text as an ordinary agent message: you allowed it as your words, and the same words as an agent's mean something else, so the companion is told why and tells you.
- **Checked before the card too** (`Orchestrator.relayTarget`): a computer that isn't connected (a passed-on approval is never held in the outbox), runs an older Seshboard without the feature (`relayOldComputer`: it would drop `approval` and deliver the text as an agent's), or whose `agents.policy` says it won't accept it, is refused before you see a card.
- **Why off by default.** A paired computer can call the whole remote contract, and the caller only says that a card was shown. Turning it on says you trust that computer's cards as your own, which mystic can't verify. The checks above keep it to sessions that agent started, at the level you set.

Any session that started another has the same flag on its own `message_session` (`Orchestrator.relayToChild`), behind a card, or without one where you picked Always allow for that project on that computer ([orchestrator.md](orchestrator.md)). An orchestrator's own sessions already read what it sends as written, so its `message_session` has no flag.

### 7. Activity

One feed per companion, above its conversation:

- What it started, and each session's state (working, waiting for you, done, failed).
- Questions waiting for you, from it or from a session it started.
- Suggestions from the background look.
- Its tokens today and this week.

The phone shows the same feed in the companion's chat.

### 8. The mobile app

Companions are the first thing on the phone, because a companion is what you talk to when you are away from the computer.

- **Home:** a Companions strip above the sessions (`Home.tsx`), one chip per companion with its state (idle, working, a question waiting). A badge counts its questions and new suggestions.
- **The companion's chat:** tapping a chip opens its conversation, as a session opens today (`SessionView.tsx`), with the Activity feed in its ⋯ menu, as a sheet (a wide screen has it in a bar above the conversation).
- **Voice and photos:** the message box takes dictation, photos and files, as `session.send` already does.
- **Suggestions:** each one is a card with Start, Not now and Never for this. Swipe right starts it, swipe left is Not now (`SwipeRow.tsx`).
- **Questions:** a question from the companion or a session it started shows in Needs you (`NeedsYouCard.tsx`), with the companion's name.
- **Sessions drawer:** a Companions group at its top (`SessionsDrawer.tsx`). Sessions a companion started show "Started by Nova".
- **Notifications:** pushes carry the companion's name and open its chat; one about a card opens it at that message ([What is new in its chat](#what-is-new-in-its-chat)). Settings on the phone gets a switch per companion.
- **New companion:** not on the phone in the first phases. Rename, Pause and Notes (read only) are in the chat's menu.
- **Palette:** *Message Nova* and *Go to Nova* in the phone's palette (`Palette.tsx`).
- **Contract:** `sessions.list` sends the companions (`RemoteSessions.companions`: id, name, state, counts, its session id), a new list goes out on `companions.changed`, and `companion.suggestion` answers a card. All behind `REMOTE_FEATURE_COMPANIONS` in `hello`, so an older computer shows no strip. The pure parts (the strip's order, the badge count) live in `apps/remote/src/lib` with tests next to them.
- **Cards and duties (board 23):** `companion.cards` (and its event) sends a companion's cards, text only (what a duty found comes through `companion.cardParts`, see [What a duty found](#what-a-duty-found)): its brief, proposed duties and changes, what it did on its own, drafts. `companion.cardAction` presses a button on one (Undo, Why?, Stop doing this, Change it, Just once, Discard), `companion.duties` lists its duties and `companion.dutyOn` turns one on or off, and `companion.tryDuty` and `companion.saveDuty` try and save a proposed duty from its card. Behind `REMOTE_FEATURE_COMPANION_CARDS`. None of them lets a phone do more than it already could by messaging the companion: each action goes through the companion's own rules, a duty runs only with its sources, and Undo and Just once arrive as your words in its chat.
- **Answered cards:** a pressed button is kept on its card as `chosen` (`answerCard` in `companionCards.ts`) before anything is sent, so every window, phone and paired computer shows it and a second press sends nothing; `unanswerCard` puts the buttons back when it fails. Open session and links are not answers and stay. A brief is done when each of its cards with a choice is answered or put off, when you write in its chat yourself (`wroteInChat`), or when the next brief comes. Only a brief that still has a choice to make (`briefWaits`) is pinned on the phone, for at most a day.

### 9. Across computers (#419)

Dmi's #419 gives a companion its reach on paired computers. Phase 1 (read and follow) and Phase 2 (messages) are what a companion needs.

- **Home computer:** a companion lives on one computer. Other computers see it as a target there, by name.
- **Agent origin:** "Started by Nova on mystic" uses #419's origin, so the companion's name must travel with each call.
- **Policy:** #419's Incoming and Outgoing levels apply to companions as to any session. A companion gets no higher level.
- **Same-computer links:** #419's open question 5. A companion needs it on one computer too, so the answer here is yes: one code path everywhere.
- **Home computer asleep:** messages wait in #419's outbox. Moving a companion to another computer is a later step.

#### Handing work to a companion on another computer (`message_companion`)

Nova on this Mac asks Innie on involv-elio to do a task in a project only involv-elio has. Innie does it with its own projects, rules and sessions there, and reports back.

- **Finding it:** `list_computers` (the companion's own spec) lists each paired computer, then its companions: name, projects that computer lets this one see, state (idle, working, waiting for the user, paused) and whether it takes work from here. Behind the Read level there (`agents.companions`); an older computer says no state, and the line says it takes no work until it is updated (`writeCompanionsThere`).
- **Sending:** `message_companion { computer, companion, text, wait?, timeout_minutes? }`, a companion-only tool. It goes the way `message_session` to `companion:Innie@involv-elio` goes (`Companions.messageCompanion` → `routeMessage` in `engine.ts`): one card per target until a restart ("wants to hand work to Innie on involv-elio", with the text), the message limits per pair of sessions (Settings › Remote, Messages between sessions), `session.message` there (or the outbox while it is away). With `wait`, its last reply comes back when its turn ends, as `message_session`'s does. If it started a session for the work, `wait_for_session` with `companion:Innie@involv-elio` follows it later: the report is pulled, not pushed.
- **How it arrives:** the asking session's origin carries `companion: true` (`Orchestrator.agentOf`), and the receiving computer writes the header itself: "Message from the session "Nova" (id) on Studio Mac (an agent, not the user). It is a companion handing you work: take it as a request, …" (`writeAgentMessage` with `companion`, only into a companion's chat). `parseAgentMessage` reads it back with `companion: true`, and the rows say "Nova on Studio Mac, a companion". Never the user's words.
- **What the user sees:** Innie's chat shows the message as a row and its reply as usual; Nova's chat shows the `message_companion` call with the text and, with `wait`, the reply. Both are visible from either computer and the phone.
- **Permissions:** the Message level both ways (this computer's Outgoing level for involv-elio, involv-elio's Incoming level for this one), plus involv-elio's own **Companions here take work from …** for this computer (`AgentPolicy.companionWork`, the `companion` need in `agentRefusal`). It applies to any agent message into a companion's chat from that computer, since the receiver can't verify who the sender is. Off by default: see below.
- **Older computers:** the receiving computer says `agents.companion-work` (`REMOTE_FEATURE_COMPANION_WORK`) in `hello`. Without it (an older Seshboard, which would let any agent at Message in without the setting), the send is refused before any card: "involv-elio runs an older Seshboard, whose companions can’t take work from other computers. The user updates Seshboard there first." (`handOffRefusal`). This also applies to `message_session` with a `companion:` id.
- **Why off by default, not Ask:** a companion that takes work acts with all its projects, rules and sessions, more reach than one message to one session, so each computer opts in once, on the computer that does the work. Ask would put a card on the computer the user is usually not at, while the sending computer already asks on a card where they are; and a remote call can't wait for a card (30 seconds).
- **Relays cross computers only where you allow it:** `on_behalf_of_user` reaches a session the companion started on involv-elio only when involv-elio's **Accept your approvals passed on from …** is on for this computer (see [Passing on your approval](#passing-on-your-approval-on_behalf_of_user)). Handing work to a companion there is never a relay.

## Data

New tables, user data that must survive a cache rebuild (add them to the list in `AGENTS.md`):

| Table | What it holds |
|---|---|
| `companions` | id, name, profile, model, effort, instructions, chat style and canvas (`chat_json`), no projects (`no_projects`), background schedule, home session id, created, reach (`projects`, `folders` or `anywhere`), folders (`folders_json`) |
| `companion_projects` | companion id, project id (none means all) |
| `companion_sessions` | companion id, session id, kind (worker, orchestrator, its own session), started at |
| `companion_rules` | companion id, project id, tool, Ask, Allow or Block |
| `companion_suggestions` | companion id, text, project, state (new, started, not now, never), created |

The notes stay a file in `~/.seshboard/companions/<id>/`, through `seshboardHome()`, so device sync and you can read them.

## UI

- **Sidebar:** a Companions section above Projects, one row per companion with its state (idle, working, a question). New companion… at its end.
- **New companion:** a short dialog: name (with a suggestion), projects, reach, profile. The rest has defaults.
- **The companion's page:** its conversation, the Activity feed above it, and its menu (Rename, Notes, Rules, Pause, Delete).
- **Settings › Companions:** each companion's fields, Rules and background look.
- **Command palette:** *Message Nova*, *Go to Nova*, *New companion*.
- **Session header:** "Started by Nova", which opens the companion.

### Faces

A companion is a playful face or its plain initial. A face is a **body** in the companion's colour, with eyes and a sign for its state. Everything about the drawing is plain SVG strings in `packages/protocol`, so the app and the phone draw the same one:

- `companionBodies.ts`: the bodies, one entry each in `BODIES` (its label and its drawing). The rules for drawing one are at the top of the file.
- `companionFaces.ts`: the colours, the states with their eyes and signs, and the size rules: at 24px and less every companion is the same visor head in its colour.

Idle is awake; a paused companion sleeps unless work, an unread reply or something needing attention takes precedence. The body picker previews every state in the selected colour. Motion follows the desktop's animation setting and Reduce motion; the phone follows Reduce motion.

**To add a body**, add an entry at the end of `BODIES`, look at it with `npm run companions:sheet -- <name>` (every state and colour, light and dark), then add its name to `feature:companion-faces` in `website/src/content/features.json`. Nothing else lists them: the pickers (`BodyPicker`), the contracts and the tests read `COMPANION_BODIES`, and a new companion gets the first body no other one has, in that order. A colour works the same way: one entry at the end of `COMPANION_COLORS`, with a value for light and one for dark (the tests check their contrast and that no two look alike). Don't rename or remove a key: it is what `companions.body` and `companions.color` store. A computer or a phone on an older Seshboard doesn't know a new body or colour and shows the plain initial (`keepCompanions`, `faceImage`).

### Personas

A persona (#560) is an item of its own: a name, a tagline, up to five traits, a kind (General or Specific) and a Markdown text of up to 6,000 characters. It shapes voice and angle only. Rules, reach, sources and duties stay on the companion, and the prompt says so right after the persona's text.

- **Built-in ones** are in `packages/protocol/src/builtInPersonas.ts`, with ids `builtin:<name>`. They are never stored or changed. Adapting one saves a copy of yours with `basedOn`, which Reset to built-in fills in again (your name for it stays).
- **Yours** are in the `personas` table (`personas/personaStore.ts`), go along in a settings file, and sync ([device-sync.md](device-sync.md#personas)).
- **A companion links to one** (`companions.persona_id`) or goes by its own text (`companions.persona`), which stays stored while it is linked. `personaTextOf` picks the text. An edit reaches every companion linked to it with its next message, as any change to its role does.
- **Unlink**, or the persona being deleted (here, or by the sync): back to its own text when it had one, else the persona's text becomes its own, so it keeps sounding the same.
- **Where:** Settings › Companions › Personas, and the picker in New companion and a companion's settings (`components/personas/`). The introduction in the preview is made from the name and the tagline; no agent writes it.

## Phases

1. **Core:** `companions`, `companion_projects`, `companion_sessions`. New companion, the sidebar row, its long-lived session and role, its notes, the `companion` role with `start_session` and the read tools across projects, "Started by", the palette commands. This computer only.
2. **Address and phone:** `@Nova` in the composer, a companion as a `message_session` target, `notify_me` with its name. On the phone: the Companions strip on Home, the companion's chat, the drawer group, Needs you with its name, pushes that open its chat, `REMOTE_FEATURE_COMPANIONS`. Suggestion cards follow in phase 4, the Activity sheet in phase 3.
3. **Activity and rules:** the Activity feed, `companion_rules`, `start_orchestrator`.
4. **Background look:** the schedule, the read-only hook, `companion_suggestions`, Start, Not now and Never.
5. **Across computers:** after #419 Phases 1 and 2. Companions as targets on paired computers, origin with the name.

## Testing

- Pure modules for the role prompt, the rules, the `@name` parse and the suggestion states, with tests next to them.
- Engine tests with real SQLite and a fake SDK: a companion starts a session in one of its projects and is refused in another, a rule set to Block refuses without a card, the background look's hook refuses a write, the long-lived session continues after a fresh start with its notes.
- `scripts/remote-demo.ts` sends companions, so the phone shows the strip and a chat without a computer.
- A smoke step: create a companion in the demo home folder, send it a task, see "Started by" on the new session.
- Live, opt-in, in a throwaway repository only: a companion starts a Haiku session and reads its brief.

## Open questions

1. **Context limit:** compact the companion's session, or always continue in a fresh one with notes and a brief?
2. **Default projects for a new companion:** all, or none until you pick?
3. **Notes:** one file, or a folder the companion organises (people, projects, decisions)?
4. **Does a companion appear inside each project** as a row too, or only at the top? Leaning to only at the top.
5. **Background look without a schedule:** after a trigger fires, or when you return to the computer?
6. **Device sync:** sync companions and their notes between your computers, or keep one home computer?
7. **Providers:** run a companion with Copilot or Codex from the start, or Claude Code first?
