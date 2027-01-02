/**
 * Remote's limits that the remote app needs as values too, without zod (see `remoteClient.ts`).
 *
 * The most images one message from a phone takes, and the most base64 each may be. The phone resizes a photo to
 * 2,000px on its longest side (JPEG at 0.8) first, so a few fit in one line of the channel (4 MB, `remoteServer.ts`),
 * which splits it into frames itself.
 */
export const REMOTE_MAX_IMAGES = 4;
export const REMOTE_IMAGE_BYTES = 900_000;

/**
 * Files a message takes besides its images (a PDF, a log, a spreadsheet), sent as they are: the other computer keeps
 * them in its data folder and the prompt mentions them by path. A message's images and files take at most
 * `REMOTE_ATTACHMENT_BYTES` of base64 together, so the line stays under the channel's 4 MB.
 */
export const REMOTE_MAX_FILES = 4;
export const REMOTE_ATTACHMENT_BYTES = 3_600_000;

/** The longest name a paired device or computer may have (`DeviceName`): a computer pairing with another sends its own. */
export const REMOTE_DEVICE_NAME_MAX = 60;

/** In `hello`'s `features`: `session.send` takes files, and `session.create` images and files. */
export const REMOTE_FEATURE_ATTACHMENTS = 'attachments';

/** In `hello`'s `features`: `usage.tokens` answers, so the Usage view can count that computer's tokens. */
export const REMOTE_FEATURE_USAGE_TOKENS = 'usage.tokens';

/** In `hello`'s `features`: `activity.range` answers, so Activity can count that computer's sessions. */
export const REMOTE_FEATURE_ACTIVITY = 'activity.range';

/** In `hello`'s `features`: `projects.branches` answers, and `session.create` and `later.add` take `checkoutBranch`. */
export const REMOTE_FEATURE_BRANCHES = 'branches';

/**
 * In `hello`'s `features`: `projects.branches` lists the remote branches too, and `session.create` and `later.add` take
 * `worktreeBase`, so a new worktree can start from another branch than the default.
 */
export const REMOTE_FEATURE_WORKTREE_BASE = 'worktree.base';

/** In `hello`'s `features`: `session.setFlags` with `archived` stops a turn that still goes on first, with its background tasks, so Done asks first. */
export const REMOTE_FEATURE_STOP_ON_DONE = 'session.setFlags.stop';

/** In `hello`'s `features`: `session.markUnread` answers, so Mark as read can be undone. */
export const REMOTE_FEATURE_MARK_UNREAD = 'session.markUnread';

/** In `hello`'s `features`: `projects.clonePlan`, `projects.clone` and `projects.cancelClone` answer (Clone from GitHub). */
export const REMOTE_FEATURE_CLONE = 'projects.clone';

/**
 * In `hello`'s `features`: `push.subscribe` takes the device's own VAPID key (and a label), and pushes carry the
 * device's id. A phone paired with more than one computer gives them all the same key, so one subscription gets every
 * computer's notifications.
 */
export const REMOTE_FEATURE_PUSH_KEY = 'push.vapid';

/**
 * In `hello`'s `features`: `push.subscribe` takes `onlyWhenAway`, so the moments it names wait while someone uses this
 * computer (no keyboard or mouse for 5 minutes, locked or asleep counts as away).
 */
export const REMOTE_FEATURE_PUSH_AWAY = 'push.away';

/**
 * In `hello`'s `features`: `usage.sessionCost` and `usage.windowCosts` answer, and `usage.tokens` rows carry their
 * `cost`, so a session there and the plan windows show their estimated API cost here.
 */
export const REMOTE_FEATURE_COSTS = 'costs';

/** In `hello`'s `features`: `limits.get`, `limits.resume` and `limits.arm` answer, and `limits.changed` follows a watched session. */
export const REMOTE_FEATURE_LIMITS = 'limits';

/**
 * In `hello`'s `features`: pipelines (#179). `sessions.list` has the runs and each session's `parentId`, and
 * `pipelines.list`, `pipelines.run` and the `runs.*` methods answer: start a run, its buttons, Push and a run row's
 * message box.
 */
export const REMOTE_FEATURE_PIPELINES = 'pipelines';

/** In `hello`'s `features`: `session.queue.sendNow` answers, so a message in Up next can be sent now (Claude stops first). */
export const REMOTE_FEATURE_QUEUE_SEND_NOW = 'session.queue.sendNow';
/** In `hello`'s `features`: `session.queue.move` answers, so the messages in Up next can be put in another order. */
export const REMOTE_FEATURE_QUEUE_MOVE = 'session.queue.move';
/** In `hello`'s `features`: `session.send` takes images or files without text, as a message on the computer does. */
export const REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY = 'session.send.attachmentsOnly';
/** In `hello`'s `features`: `theme.get` answers and `theme.changed` follows, so the phone can look like this computer. */
export const REMOTE_FEATURE_THEME = 'theme';

/**
 * In `hello`'s `features`: each listed session says who started it (`RemoteSession.startedBy`), so another computer
 * sharing this one can name the other people's sessions. Without it, a session's starter isn't known.
 */
export const REMOTE_FEATURE_STARTED_BY = 'sessions.startedBy';

/** In `hello`'s `features`: `session.setMine` answers, so Add to my sessions names the calling device there too. */
export const REMOTE_FEATURE_SET_MINE = 'session.setMine';

/**
 * In `hello`'s `features`: `app.update.get`, `app.update.check`, `app.update.install` and `app.update.cancel` answer
 * and `app.update.changed` follows, so Seshboard on another paired computer can update Seshboard there (never a phone).
 */
export const REMOTE_FEATURE_UPDATE = 'app.update';

/** In `hello`'s `features`: `sessions.archived` answers, and `session.setFlags` reopens a session it lists. */
export const REMOTE_FEATURE_ARCHIVED = 'sessions.archived';

/**
 * In `hello`'s `features`: `session.lookup` says where a session that left the list is (in Done, or deleted), and one in
 * Done is read there as it is: its transcript, its visuals and its files, without a reopen. A computer without it
 * answers "No such session" for both.
 */
export const REMOTE_FEATURE_READ_DONE = 'session.lookup';

/**
 * In `hello`'s `features`: `files.read` and `files.image` answer, so a file the session made (a Write of Claude's, or
 * one in the session's scratchpad) opens on the phone or on another computer.
 */
export const REMOTE_FEATURE_FILES = 'files.read';

/**
 * In `hello`'s `features`: `files.read` and `files.image` also give the files of the session's project folder, by a
 * relative path too, `files.read` gives other text files (`text`), and `files.resolve` says which paths open.
 */
export const REMOTE_FEATURE_PROJECT_FILES = 'files.project';

/** In `hello`'s `features`: `session.commands` answers, so the / menu of another computer's session lists its skills and commands. */
export const REMOTE_FEATURE_COMMANDS = 'session.commands';

/**
 * In `hello`'s `features`: `session.create` takes `orchestrator`, so New session there offers Run as › Orchestrator.
 * The sessions an orchestrator starts sit under it (`RemoteSession.parentId`) on any computer.
 */
export const REMOTE_FEATURE_ORCHESTRATOR = 'session.orchestrator';

/**
 * In `hello`'s `features`: `automation.get` and the calls beside it answer, so the phone lists the triggers with Pause and
 * Resume and flips the switches over all triggers and all schedules (off for a while, or until you turn them on).
 */
export const REMOTE_FEATURE_AUTOMATION = 'automation';

/**
 * In `hello`'s `features`: agents across computers (#419). `agents.policy`, `sessions.find` and `session.brief` answer,
 * and `session.create` takes `agent`, which the computer's policy for agents applies to.
 */
export const REMOTE_FEATURE_AGENTS = 'agents';

/**
 * In `hello`'s `features`: `session.message` and `session.reply` answer (#419), so an agent on another computer can
 * message a session it started here and read its reply, where the policy for agents allows Message.
 */
export const REMOTE_FEATURE_AGENT_MESSAGES = 'agents.messages';

/**
 * In `hello`'s `features`: `links.create`, `links.update` and `links.remove` answer (#419 phase 3), so a session on
 * another computer can be linked with one here, and `session.message` and `session.reply` take a linked session.
 */
export const REMOTE_FEATURE_AGENT_LINKS = 'agents.links';

/**
 * In `hello`'s `features`: `pair.back` answers (#419 phase 4), so a computer that just paired with this one can ask it
 * to pair back, for messages and links both ways. The pairing still waits for Allow on the asking computer.
 */
export const REMOTE_FEATURE_PAIR_BACK = 'pair.back';

/**
 * In `hello`'s `features`: companions (#424). `sessions.list` and `sessions.changed` carry `companions`, and
 * `companion.start`, `companion.rename`, `companion.pause` and `companion.notes` answer.
 */
export const REMOTE_FEATURE_COMPANIONS = 'companions';

/**
 * In `hello`'s `features`: replies in a companion's chat can go straight to one of its sessions (To the session, #424
 * board 10): `companion.relay` and `companion.relays` answer. A computer without it takes replies to the companion only.
 */
export const REMOTE_FEATURE_COMPANION_RELAY = 'companion-relay';

/**
 * In `hello`'s `features`: a job's thread talks to its session (#424, board 16): `companion.relay` takes a message with
 * no quote, kept for the companion to read with its next turn. Without it the phone sends to the session as a prompt.
 */
export const REMOTE_FEATURE_THREAD_RELAY = 'companion-thread-relay';

/** A companion relay accepts the working session's delivery mode and images. */
export const REMOTE_FEATURE_COMPANION_RELAY_MODE = 'companion-thread-delivery';

/**
 * In `hello`'s `features`, to a phone or browser only: `companion.relay` also takes a session the companion started that
 * is in Done, or on another paired computer (`remote:<computer>:<session>`), and `startedSessions` says which can't take
 * one now (`cantSend`). Without it the phone sends only to the sessions in its list.
 */
export const REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE = 'companion-relay-anywhere';

/**
 * In `hello`'s `features`: `session.send` takes a session in Done too, and the message reopens it. Without it, a computer
 * answers "No such session" for one that left its list, so nobody offers to send there.
 */
export const REMOTE_FEATURE_SEND_REOPENS = 'session.send.reopens';

/**
 * In `hello`'s `features`: what you have seen of a companion's jobs is the computer's (#424, board 14): `companion.seen`
 * and `companion.markSeen` answer, and `companion.seen` comes when it changes. Without it the phone keeps its own.
 */
export const REMOTE_FEATURE_COMPANION_SEEN = 'companion-seen';

/**
 * In `hello`'s `features`: a companion's cards in its chat (#424, board 23): its brief, proposed duties and changes,
 * what it did on its own and drafts (`companion.cards`, `companion.cardAction`), and its duties (`companion.duties`,
 * `companion.dutyOn`, `companion.tryDuty`, `companion.saveDuty`). `companion.cards` comes when they change.
 */
export const REMOTE_FEATURE_COMPANION_CARDS = 'companion-cards';

/**
 * In `hello`'s `features`: a card says whether it shows a session's `answer` or a `visual`, and `companion.cardParts`
 * gives them, so what a duty found shows whole. Without it, the card's title and line show.
 */
export const REMOTE_FEATURE_COMPANION_CARD_PARTS = 'companion-card-parts';

/**
 * In `hello`'s `features`: each companion in `sessions.list` and `sessions.changed` carries `startedSessions`, the
 * sessions it started with their titles, those on other paired computers with that computer's name and their last
 * state there, so the phone shows its panel (Needs you, Running, Done today). Without it the phone has only `started`.
 */
export const REMOTE_FEATURE_COMPANION_PANEL = 'companion.panel';

/**
 * In `hello`'s `features`: `sessions.list` always has each companion's own chat, however long it was idle, and Done
 * (`sessions.archived`) never does, so it opens from the companion and takes messages. A computer without it leaves a
 * chat idle past the archive days out of its list: reopen it (`session.setFlags` with `archived: false`) to open it.
 */
export const REMOTE_FEATURE_COMPANION_CHATS = 'companion.chats';

/**
 * In `hello`'s `features`: `agents.companions` answers, so an agent on another computer finds this computer's companions
 * by name (#424, section 9), behind the Read level of this computer's policy for that device.
 */
export const REMOTE_FEATURE_AGENT_COMPANIONS = 'agents.companions';

/**
 * In `hello`'s `features`: companions here take work from another computer's companions (#424, message_companion).
 * `session.message` into a companion's chat needs the policy's `companionWork` as well as the Message level, writes a
 * companion's message as one (`writeAgentMessage` with `companion`), and `agents.companions` says each one's state and
 * whether it takes work. A computer without it would let any agent at Message in, so a companion here doesn't hand it work.
 */
export const REMOTE_FEATURE_COMPANION_WORK = 'agents.companion-work';

/**
 * In `hello`'s `features`: `companion.question` takes `text`, an answer in your own words to a companion's question. A
 * computer without it only takes one of the question's choices.
 */
export const REMOTE_FEATURE_COMPANION_OWN_ANSWER = 'companion-own-answer';

/**
 * In `hello`'s `features`: `sessions.list`'s companions say how their chat looks (`chatStyle`: Simple chat or Detailed)
 * and the name of the canvas beside it. A computer without it sends neither, so its companions show Detailed.
 */
export const REMOTE_FEATURE_COMPANION_SIMPLE = 'companion-simple';

/**
 * A companion's chat as threads: what you answered, put off and follow comes with the companion, `companion.question`
 * takes Later, Dismiss and Edit, and `companion.later` and `companion.follow` work. Without it, a phone or a computer
 * shows the threads (they come from the conversation) and leaves those out.
 */
export const REMOTE_FEATURE_COMPANION_THREADS = 'companion-threads';

/**
 * In `hello`'s `features`: `session.message` takes `approval`, a relayed approval (`on_behalf_of_user`) the user allowed
 * on the calling computer. This computer takes it only for a session that asking agent started here, at the Message
 * level with the policy's `relayApprovals`, and writes the header itself. Without it, the calling computer refuses
 * before its card: an older Seshboard would deliver the text as an agent's.
 */
export const REMOTE_FEATURE_AGENT_RELAY = 'agents.relay-approval';

/**
 * In `hello`'s `features`: `session.brief` lets an agent on the calling computer read a session it started itself here
 * at the Start level (this computer's record of who started it, `remote_session_origins`). A computer without it needs
 * Read for that too, so the calling computer says so when one refuses.
 */
export const REMOTE_FEATURE_AGENT_READ_STARTED = 'agents.read-started';

/**
 * In `hello`'s `features`: `agents.policy` takes `engineKey` (#419 follow-up), and answers which of its paired
 * devices the calling computer is (`deviceId`) and what its own agents may do there (`out`), so Settings › Remote
 * shows each computer once, with both directions.
 */
export const REMOTE_FEATURE_AGENTS_PEER = 'agents.peer';

/**
 * In `hello`'s `features`: `providers.ready` sends each model's own effort levels (`efforts`) and the models the
 * profile's menu hides (`hidden`), so a phone can offer a provider's effort chip with the right levels.
 */
export const REMOTE_FEATURE_PROVIDER_EFFORT = 'providers.effort';

/**
 * In `hello`'s `features`: an agent's Run pipeline approval card reaches the phone as a prompt with its `choices` (the
 * tool the steps run with), and `session.respond`'s `updatedInput.choices` answers them. Other approval cards stay on the
 * computer. A phone from before gets no approval card at all: it can't show the picker.
 */
export const REMOTE_FEATURE_APPROVAL_CHOICES = 'approval.choices';

/**
 * In both `hello`s' `features`: every approval card crosses with its own structure (`RemotePrompt.approval`), its long
 * texts by `session.approvalText`, and `session.respond` takes the ticks and picks. A client that doesn't say it keeps
 * what it had (`approval.choices`); one that does also hears what it can't be shown (`RemoteSessions.waiting`).
 */
export const REMOTE_FEATURE_APPROVAL_CARDS = 'approval.cards';

/** In `hello`'s `features`: an MCP server's form crosses as `RemotePrompt.elicitation`. A page to open never does: it opens on the computer it runs on. */
export const REMOTE_FEATURE_ELICITATION_FORMS = 'elicitation.forms';

/**
 * In `hello`'s `features`: `access.get` and `access.changed` say what the calling computer may do there (`COMPUTER_ACCESS`,
 * #551). One without it knows no Full access.
 */
export const REMOTE_FEATURE_ACCESS = 'access';

/**
 * In `hello`'s `features`, to a paired computer only: it takes `stream` sockets (raw bytes, #551) next to this connection.
 * Never open one without it: an older Seshboard counts the handshake as a refused attempt, and then makes the address wait.
 */
export const REMOTE_FEATURE_STREAMS = 'streams';

/** In `hello`'s `features`: `servers.list` has a session's dev servers, and a stream reaches one (`RemoteStreamRequest`, #551). */
export const REMOTE_FEATURE_SERVERS = 'servers';

/** In `hello`'s `features`: the `terminals.*` methods, and a stream shows one (`RemoteStreamRequest`, #551). */
export const REMOTE_FEATURE_TERMINALS = 'terminals';

/** In `hello`'s `features`: `changes.stage`, `changes.revert`, and `staged` in `changes.get` and `changes.commit` (#551). */
export const REMOTE_FEATURE_CHANGES_EDIT = 'changes.edit';
/** The most files `changes.get` lists, and `changes.stage` and `changes.revert` take: a folder git should ignore can have so many that the answer is too long for the channel. */
export const REMOTE_CHANGED_FILES = 5_000;

/** In `hello`'s `features`: `files.list`, `files.search` and `files.grep`, to browse a session's folder (#551). */
export const REMOTE_FEATURE_FILES_BROWSE = 'files.browse';
/** The most matches one `files.grep` returns, as Search in files asks for on its own computer. */
export const REMOTE_GREP_LIMIT = 2_000;

/** In `hello`'s `features`: the `git.*` methods, to pull, commit, push and make a pull request in a session's checkout (#551). */
export const REMOTE_FEATURE_GIT = 'git';

/** In `hello`'s `features`: `browser.picture`, and `browser` in `access.get`: a picture of the page a session's agent has open (#551). */
export const REMOTE_FEATURE_AGENT_BROWSER = 'agent.browser';

/** In `hello`'s `features`: the `canvases.*` methods, and for a paired computer the `canvas` stream (docs/canvases.md, On another device). */
export const REMOTE_FEATURE_CANVASES = 'canvases';
/** In a phone's `hello` (`client.features`): it shows a canvas's question before `host.send` (`canvases.sendAsk`), and says when you tapped (`tapped`). */
export const REMOTE_FEATURE_CANVAS_SEND = 'canvases.send';
/** The most of a canvas's answer in one message, in bytes: small enough that a chat on the same connection doesn't wait for it. */
export const REMOTE_CANVAS_PIECE = 192 * 1024;
/** The same in base64. */
export const REMOTE_CANVAS_BODY_CHARS = 256 * 1024;
/** The most a canvas's page may send in one request, in bytes, under the channel's 4 MB line, and the same in base64. */
export const REMOTE_CANVAS_UPLOAD = 2_500_000;
export const REMOTE_CANVAS_UPLOAD_CHARS = 3_333_336;

/** In `hello`'s `features`, to a paired computer only: `projects.icons` answers, with the pictures and emoji of the projects there. */
export const REMOTE_FEATURE_PROJECT_ICONS = 'projects.icons';

/**
 * The most text of a file `files.read` sends (1 MB) and the largest image `files.image` sends (2.5 MB, 3.4 MB as
 * base64), so an answer stays under the channel's 4 MB line. A bigger text file comes with its size and no content.
 */
export const REMOTE_FILE_TEXT_BYTES = 1_000_000;
export const REMOTE_FILE_IMAGE_BYTES = 2_500_000;
/** The most paths one `files.resolve` takes. */
export const REMOTE_FILE_PATHS = 100;

/** The first version that can be updated from another computer (`REMOTE_FEATURE_UPDATE`), for "needs … or later". */
export const REMOTE_UPDATE_SINCE = '1.3.0';

/** The keys that reach an agent's page on another computer by name, as a browser's `KeyboardEvent.key` names them; other keys go as text. */
export const PAGE_KEYS = ['Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'SelectAll'] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

/** Where a companion as its own app lives on the same site (docs/remote-access.md): beside the remote app, not inside it. */
export const REMOTE_APPS_PATH = '/apps/';
/** The longest an app's name may be: what a home screen shows, and a companion's own limit. */
export const REMOTE_APP_NAME_MAX = 24;
