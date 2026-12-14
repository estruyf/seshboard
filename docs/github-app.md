# GitHub App

Seshboard as a bot on GitHub. You create a GitHub App, connect it in Seshboard, and install it on the repositories you choose. GitHub sends each event (a pull request, a comment, a review) to Seshboard as a webhook. Your rules decide what happens:

- **Automatic reviews.** A pull request that matches your conditions gets reviewed by itself. The review shows in the pull request's checks while it runs, and ends with the comments, labels and verdict you defined.
- **Commands.** A comment that names the App, `@acme-bot implement`, starts the work you mapped to that command: implement the issue, fix the review comments, explain the change.

Whatever the work writes back to GitHub, it writes as `acme-bot[bot]`, not as you.

This note is the design, written on 2026-11-27 against `dev` at 1.5.0. Nothing of it is built yet. It builds on [Event triggers](event-triggers.md), [Pipelines](pipelines.md), [Seshboard tools](seshboard-tools.md) and the tunnel code of [Remote access](remote-access.md).

[← Back to the README](../README.md)

## What it adds to triggers

Triggers poll GitHub through `gh` and act as you. The App is the next step: GitHub pushes events, and the work has its own identity and its own place on the pull request.

| | Triggers today | GitHub App |
|---|---|---|
| Who acts on GitHub | your `gh` login | `acme-bot[bot]` |
| How events arrive | polling, every 5 minutes | a webhook, within seconds |
| Who can ask for work | you, through a label or an assignee | your conditions on pull requests, and collaborators with `@acme-bot <command>` |
| What it writes | state labels, an assignee | a check run, reviews, a summary comment, labels, replies, branches, pull requests |
| Where you see it run | Seshboard | Seshboard, and the pull request's checks |
| Access | every scope of your `gh` login | only the repositories and permissions the App has |
| Needs | `gh` signed in | a public `https://` address that reaches this computer |

## The shape

```
┌───────────────────────────── GitHub ─────────────────────────────┐
│ Your GitHub App, installed on the repos you choose               │
│ events: pull_request, issue_comment, check_run,                  │
│         pull_request_review, issues, check_suite                 │
└───────┬─────────────────────────────────────────────▲────────────┘
        │ POST <address>/github/webhook               │ as acme-bot[bot]:
        ▼                                             │ check run, review,
  Your Cloudflare tunnel (Settings › GitHub App)      │ comment, labels,
        │                                             │ push, pull request
┌───────▼──────────────── Seshboard engine ───────────┼────────────┐
│                                                     │            │
│ 1 Webhook listener (127.0.0.1:47616):               │            │
│   verify the signature, answer 202.                 │            │
│   Catch-up: redeliver missed deliveries.            │            │
│       │                                             │            │
│       ▼                                             │            │
│ 2 Event store (trigger_events)                      │            │
│   dedupe on X-GitHub-Delivery                       │            │
│       │                                             │            │
│       ▼                                             │            │
│ 3 Rules: review rules (conditions on PRs)           │            │
│   and commands (@acme-bot <command>)                │            │
│       │                                             │            │
│       ▼                                             │            │
│ 4 Check run queued, then the start path:            │            │
│   limits, queue, worktree, context                  │            │
│       │                                             │            │
│       ▼                                             │            │
│ 5 Session ── github MCP ──▶ 6 GitHub bridge ────────┘            │
│                               holds the token,                   │
│                               writes the rule's                  │
│                               outputs, cards for                 │
│                               anything else                      │
│                                                                  │
│ App credentials (App ID, private key, webhook secret)            │
│ in safeStorage, never in a session's environment                 │
└──────────────────────────────────────────────────────────────────┘
```

- **Apart from Remote.** The App has its own listener, its own port, its own settings and its own address. Remote can be off. The two can share one hostname (see [The webhook address](#the-webhook-address)), but neither depends on the other.
- **The address you set is the one GitHub uses.** Seshboard writes `<address>/github/webhook` into the App's webhook settings whenever the address changes, and checks it at every start.

## Two flows, worked through

### An automatic review

The project *acme-store* has a review rule: *pull requests to `main` that are not drafts and touch `src/**`; post a review, keep a summary comment, add the label `needs-tests` when tests are missing*.

1. Bob opens pull request #318 against `main`.
2. GitHub sends `pull_request.opened` through the tunnel to the listener. The listener checks the signature and answers `202`.
3. The rule's conditions match. Seshboard creates the check run **acme-bot / Review** on the head commit, as *Queued*. It shows in the pull request's checks at once.
4. A session starts in a worktree of the pull request's head. It runs read-only: it reads the code, but cannot edit files or run commands. The check run turns *In progress*, with *Reading the change* as its title.
5. Claude calls the `github` tools: a review with line comments, the summary comment, and the label `needs-tests`. All three are outputs the rule defined, so they need no card.
6. The check run ends as *Neutral* (comments only) with the summary as its text. A rule can also end it as *Failure* when the review requests changes.
7. Bob pushes a fix. `pull_request.synchronize` starts the rule again on the new commit. The summary comment is edited in place, not posted again.

### A command on an issue

The same project has a command `implement`: *start the pipeline Plan, build, validate; it may push a branch and open a draft pull request*.

1. Alice comments on issue #212: *@acme-bot implement*.
2. The listener receives `issue_comment.created`. Alice is a collaborator, and `implement` is a command of the project.
3. The bot reacts with 👀 on Alice's comment and replies *On it*, with the session's name.
4. The pipeline runs in a new worktree. The issue, its comments and Alice's comment go in as context to read, not as instructions (as `githubContext.ts` does today).
5. The last step pushes a branch and opens a draft pull request as `acme-bot[bot]`, both outputs of the command. The bot replies on #212 with the link.
6. The new pull request gets its own check run, **acme-bot / Implement**, which follows the run. The thread now belongs to that run: a comment `@acme-bot add a test` on the pull request goes to it as a message.

## Settings › GitHub App

A new Settings section, next to Remote. It holds the App, its address and its status. The rules live on each project's page, on a new **GitHub App** tab.

### Explained where you set it

You never need the docs to set this up. Each screen explains what it does, why it is needed, and what to do when it fails. The website's page says the same things, for people who read before they start.

**The setup guide.** Until the App works, the section is a list of steps. Each step has one sentence on what it is for, its state (to do, done, failed) and its button. A step opens only when the one before it is done.

| Step | What the section says | Done when |
|---|---|---|
| 1 Address | *GitHub sends events to this address. It must reach this computer, for example through a Cloudflare tunnel.* With the three choices, the `ingress` snippet and **Check address**. | `/github/health` answers through the address |
| 2 App | *The App is the bot's account on GitHub. Seshboard creates it for you, or uses one you have.* With the permissions it asks for, and why each one (the table in [The App's permissions](#the-apps-permissions)). | The App ID, key and secret are stored |
| 3 Repositories | *Install the App on the repositories it may work on. It sees nothing else.* | One installation with one repository |
| 4 Projects | *Each repository needs a project on this computer, where its sessions run.* With **Add project…** for a repository without one. | Each repository has a project |
| 5 First rule | *A rule says what starts the work, what runs, and what it may write.* With the templates below. | One rule is on |
| 6 Test | *GitHub sends a test event. Seshboard shows that it arrived.* | The `ping` arrives |

- **After the guide,** the section shows the status. **Show the setup guide** opens the list again, with each step's state.
- **Every problem names its fix** in a sentence and a button: *GitHub cannot reach `https://bot.example.com`. Check that the tunnel runs, then press Check address.*
- **Time away is explained before it matters.** Step 1 and the status both say: *GitHub keeps missed events for 3 days. If this computer is off for longer, older events are lost.*

### First the address

The App's setup and its webhooks both go through the address, so you set it first. The address is the public `https://` URL of your Cloudflare tunnel, which forwards to the listener's port. It is set here, apart from Settings › Remote.

| Choice | What it is | Fits |
|---|---|---|
| **My own address** (the default) | A named Cloudflare tunnel on your domain (or another tunnel or proxy) that forwards to `127.0.0.1:<port>` | Every day: the address never changes |
| **Remote's address** | The address Settings › Remote has now. Remote's server passes `/github/*` to the listener and keeps the rest. | One tunnel for both, without editing its config. Works only while Remote is on. |
| **Quick tunnel** | A Cloudflare quick tunnel of its own (`cloudflared`, no account), started by the `Tunnel` class of `remote/tunnel.ts` | Trying it out. The address is new at each start, so Seshboard updates the App each time. |

**Sharing a hostname with Remote.** A named Cloudflare tunnel can send one path to the listener and the rest to Remote. Both settings then hold the same hostname. The section shows this snippet, filled in with your hostname and both ports:

```yaml
ingress:
  - hostname: seshboard.example.com
    path: ^/github/
    service: http://127.0.0.1:47616
  - hostname: seshboard.example.com
    service: http://127.0.0.1:47615
  - service: http_status:404
```

**Checking the address.** Before an App exists, **Check address** calls `<address>/github/health` and expects the listener's answer. After that, **Send a test** asks GitHub to send the App's `ping` again and waits for it. The section then says *GitHub reaches this computer*, or what failed: no answer, a wrong signature, or a tunnel error page.

**Keeping GitHub in step.** When the address changes, the engine calls `PATCH /app/hook/config` with the App's JWT (a short-lived token signed with the App's private key). It sets `url`, `content_type: json` and the secret. At each start it reads `GET /app/hook/config` and fixes a URL that someone changed on github.com, with a line in the section's log.

### Then the App

Two ways:

- **Create one for me.** Seshboard uses GitHub's [manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest) (a page that creates an App from a JSON description you confirm). You pick the name, the owner (your account or an organisation) and whether it may push. The manifest's `hook_attributes.url` is `<address>/github/webhook` and its `redirect_url` is `<address>/github/setup`, both through your tunnel. GitHub sends the browser back to `/github/setup?code=…`. The listener trades the code (`POST /app-manifests/{code}/conversions`) for the App ID, the private key and the webhook secret. The code is good for an hour, and the route answers only while a setup waits, with a `state` value it made.
- **Use an App I have.** You enter the App ID and the webhook secret, and pick the private key file (`.pem`). Seshboard then sets the App's webhook URL to your address.

**Install on repositories…** opens the App's install page on github.com. The section lists each installation and its repositories (`GET /app/installations`, then each one's repositories).

### Status

- On or off, the port (default `47616`, changeable, with the next free port offered when it is taken, as Remote does with `freePort.ts`), and the address.
- The last delivery: when, which event, which repository, and what came of it.
- Problems, each with its fix: the address does not reach this computer, the private key was revoked, the App lost access to a repository, `cloudflared` is missing.
- **While this computer is off,** with the warning in [When this computer is off](#when-this-computer-is-off).

## When this computer is off

The App works only while Seshboard runs and the tunnel is up. You need to know what that means, so the app says it in four places: the Settings section, the rule editor, the website's page, and a notification after a long time away.

- **GitHub does not retry a failed delivery.** It keeps a record of each delivery for 3 days, and Seshboard can ask it to send one again within that time. GitHub's docs ([Redelivering webhooks](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks), checked on 2026-11-27) give the same 3 days for every App, whether a person or an organisation owns it, on every plan. Seshboard asks as the App itself, with its JWT, so it needs no role in the organisation.
- **Away less than 3 days:** at start and after the computer wakes, the engine lists the App's deliveries since the last one it handled (`GET /app/hook/deliveries`). It asks GitHub to send each failed one again (`POST /app/hook/deliveries/{id}/attempts`). Nothing is lost, it only starts late.
- **Away longer:** older deliveries are gone. The notification says *Seshboard was off for 5 days. GitHub keeps missed events for 3 days. Events before 24 November are lost.* with **Review open pull requests…**.
- **Review open pull requests…** lists the open pull requests of each repository with a review rule whose head commit has no check run of the App. You pick which to review. Commands from that time are not replayed: a comment does not ask twice.
- **Check runs in progress when Seshboard quits** are ended as *Cancelled*, with *Seshboard stopped on this computer*, at the next start. A check run that was only *Queued* is ended the same way, or started when its slot comes.
- **A required check.** You can make the App's check run a required status check in the repository's branch protection. Then no pull request merges while this computer is off. The rule editor warns about it when you name the check.

## The webhook listener

A module of its own, `packages/engine/src/githubApp/`, with its own `node:http` server on `127.0.0.1`.

- **Routes.** `POST /github/webhook`, `GET /github/health`, and `GET /github/setup` while a setup waits. Everything else gets `404` with no body.
- **The signature first.** The body is read up to 5 MB, then checked against `X-Hub-Signature-256` with `timingSafeEqual`. Only a signed body is parsed. An unsigned or wrongly signed request gets `401`, and the client address goes into the same backoff Remote uses.
- **Answer at once.** GitHub waits 10 seconds for an answer. The listener answers `202` after the check and the dedupe, and handles the event after that.
- **Dedupe.** `X-GitHub-Delivery` is the key. A redelivery of a delivery already handled is answered `202` and dropped.
- **Known installations only.** An event from an installation or repository that has no project here is recorded as *no project* and dropped.
- **Its own events are dropped.** An event whose `sender` is the App itself never matches a rule, so the bot cannot start itself.

## Tokens and secrets

- **Where they live.** `safeStorage` is Electron's, so main keeps the private key and the webhook secret, encrypted. It hands them to the engine over the MessagePort when the engine starts. The engine keeps them in memory only, never in its database, a log or a session's environment.
- **The App's JWT.** RS256, signed with `node:crypto`, valid for 10 minutes. It is used only for the App's own calls: its webhook settings, its deliveries, its installations.
- **Installation tokens.** One per installation (`POST /app/installations/{id}/access_tokens`), valid for an hour, cached, and renewed 5 minutes before they end. The bridge cuts each one down to one repository and the permissions the call needs.
- **A small client.** Calls go through `fetch` in `githubApp/appClient.ts`, with the error sorting of `git/github.ts` (offline, rate limited, no access). `gh` stays your own login and is not used for the bot.

## Which project an event is for

The event's `repository.full_name` is matched to the projects whose GitHub remote is that repository (`githubRepo.ts`). When more than one project has it (two clones), the section asks which one, per repository. When none has it, the event is recorded as *no project*. The section offers **Add project…** with a clone.

## Rules

A project's **GitHub App** tab holds its rules. There are two kinds: review rules, which start by themselves on pull requests, and commands, which people start with a comment. Each rule says what starts it, what it runs, and what it may write on GitHub.

Under the hood a rule is a trigger with a new source, `githubApp`. It reuses `trigger_events`, `maxAtOnce`, `maxWaiting`, the queue at the focus and usage limits, pipelines, the bolt on the session row, and Upcoming's Triggers filter. The webhook replaces the poll.

### Review rules

A review rule runs on pull requests that match its conditions, on every new commit or only the first.

```ts
type ReviewRule = {
  kind: 'review';
  name: string;                              // the check run's name: "acme-bot / Review"
  /** Which pull requests. Every part that is set must match. */
  when: {
    baseBranches: string[];                  // empty: any
    paths: string[];                         // globs; a change must touch one. Empty: any
    ignorePaths: string[];                   // a change that touches only these is skipped
    labels: string[];                        // has one of these
    skipLabels: string[];                    // has none of these
    drafts: boolean;                         // also review drafts
    authors: { kind: 'anyone' } | { kind: 'collaborators' } | { kind: 'logins'; logins: string[] };
    skipBots: boolean;                       // skip Dependabot and other bots
  };
  /** On every push to the pull request, or only when it opens (or leaves draft). */
  rerun: 'everyCommit' | 'onlyFirst';
  /** What runs: the rule's prompt in a session, or a pipeline. */
  run: { kind: 'session'; prompt: string; draft: LaterDraft } | { kind: 'pipeline'; pipelineId: string };
  outputs: Outputs;
};
```

- **Read-only.** A review rule's session can read the code, search it and call the `github` tools. It cannot edit files or run commands. A read-only PreToolUse hook enforces this, as for Ask about this session (`HostManager.askAbout`). This is what makes *anyone* safe enough to offer: a pull request from a stranger cannot make the session run its code.
- **The worktree** is the pull request's head, fetched as `refs/pull/<n>/head`, so pull requests from forks work too.
- **A newer commit wins.** When a new commit arrives while a review of an older one runs or waits, the older one stops and its check run ends as *Cancelled*, with *A newer commit came in*.
- **The default prompt** reviews for bugs, security and the repository's own rules (its `CLAUDE.md` and `AGENTS.md`). You can change it per rule.

### Commands

A command runs when a comment names the App: `@acme-bot <command> [text]`. The text after the command is part of the context, never the instruction.

```ts
type CommandRule = {
  kind: 'command';
  command: string;                           // "implement", "fix", "review", "explain"
  /** Where the command may be used. */
  on: 'issues' | 'pullRequests' | 'both';
  /** Who may use it. Never anyone. */
  authors: { kind: 'collaborators' } | { kind: 'logins'; logins: string[] };
  run: { kind: 'session'; prompt: string; draft: LaterDraft } | { kind: 'pipeline'; pipelineId: string };
  outputs: Outputs;
  /** Ask me in Seshboard before it starts. Off by default: the comment is the ask. */
  askFirst: boolean;
};
```

- **`@acme-bot help`** is built in: the bot replies with the project's commands and what each does.
- **An unknown command** gets a reply with the list, and nothing starts.
- **Someone who may not use it** gets no reply and no reaction. The event's history says why.
- **A review rule can be a command too:** `@acme-bot review` runs that rule on the pull request now, whatever its conditions say.
- **The thread.** A command takes the thread it was used on. A new table, `github_threads` (repository, number, session or run id, the comment that started it), in a new migration, keeps that. It must survive a cache rebuild, like `owned_sessions`. A pull request the work opens joins the thread too. A comment that names the App on a thread with busy work goes to that work as a message, held in Up next. When the work is archived or deleted, the thread is free again.

### Profile, provider and model

Each rule picks its own: the profile (and with it the provider, Claude Code or Copilot), the model and the effort. For a rule that starts a pipeline, each step keeps its own, and the rule picks only the profile, as triggers do today. A rule never follows the project's default by itself, so a change to the project does not change what the bot runs.

The rule editor guides the choice:

- **It starts filled in** with the project's defaults, and says so: *From the project's defaults. Change them for this rule.*
- **Each choice has one line on what it changes:** *Reviews read a lot of code. A faster model costs less per pull request.*
- **A recommendation per kind of rule,** marked *Recommended*, with its reason in the same line.
- **Only what can run the rule.** A review rule needs a read-only session. Claude Code does that with its read-only hook, and other providers through their driver's `readOnly`. A provider without it shows in grey, with the reason.
- **The cost.** After a few runs, the rule shows its average tokens per run, from the usage Seshboard already records.

### Outputs

Outputs are what a rule may write on GitHub as the bot, without asking you. You define them per rule. Anything else the session wants to write gets an approval card in Seshboard, and the session waits for you.

```ts
type Outputs = {
  /** The check run is always there: it shows the work in the pull request's checks. */
  checkRun: {
    /** How it ends after a review that requests changes. */
    onChangesRequested: 'neutral' | 'failure';
    /** Buttons on the check run (GitHub shows up to three). */
    buttons: Array<'rerun' | 'stop' | 'fix'>;
  };
  review: 'off' | 'comments' | 'commentsAndRequestChanges';   // never approve
  summaryComment: boolean;                   // one comment, edited in place on every run
  labels: string[];                          // labels the work may add or remove; empty: none
  replies: boolean;                          // comments on the thread
  push: 'off' | 'branch';                    // push a branch of its own, never the default branch
  pullRequest: 'off' | 'draft' | 'ready';    // open a pull request from that branch
};
```

| Rule | Its outputs by default |
|---|---|
| Review | check run, review with comments, summary comment |
| Command on an issue | check run (on the pull request it opens), replies, push a branch, a draft pull request |
| Command on a pull request | check run, replies, review with comments |

- **Never an output:** approving a pull request, merging, closing, pushing to the default branch or to someone else's branch, changing settings. The bridge refuses these, and no card offers them.
- **Labels** outside the rule's list need a card. A label the list names but the repository lacks is created once, as state labels are.
- **A rule from a pull request's author** cannot widen its own outputs: outputs come from Seshboard, never from the repository.

### The rule editor

The editor explains each part in the place you set it, so a rule makes sense without the docs.

- **Templates.** **New rule** offers *Review pull requests to main*, *Implement an issue on command*, *Fix review comments on command* and *Empty rule*. Each fills in the conditions, the prompt, the outputs and a recommended model.
- **One line per field** under its label: what it does, and an example. *Paths: only pull requests that change a file matching one of these. Example: `src/**`.*
- **A sentence that says what the rule does,** rebuilt on every change: *When someone opens a pull request to `main` that changes `src/**`, acme-bot reviews it read-only with Claude Code (Sonnet). It posts a review with comments and a summary comment, and may add the label `needs-tests`.*
- **A preview of the pull request:** the check run's name and states, and where the review and summary comment appear.
- **Try it on a pull request.** You pick an open pull request. The editor says which conditions match and which do not, without running anything.
- **Warnings in place:** *anyone* on a review rule (*Fine, because review rules are read-only*), a check name that is a required check, a label the repository lacks, outputs that need a permission the App lacks.

There is no file for rules. You set them here, in Seshboard, and nowhere else.

## The check run

The check run is how the work shows on GitHub. Each rule has one, named after the App and the rule (`acme-bot / Review`), on the head commit of the pull request.

| When | Status | Title |
|---|---|---|
| The event is accepted | Queued | *Waiting for a slot* when the limits hold it |
| The session or run starts | In progress | Its current step, or the session's last line, updated at most every 30 seconds |
| A review without changes requested | Completed: Success | The summary's first line |
| A review with comments | Completed: Neutral | *3 comments* |
| A review that requests changes | Completed: Neutral or Failure, per rule | *Changes requested: 2* |
| The work needs you (a card) | In progress | *Waiting for the owner of acme-bot* |
| Stopped, or Seshboard quit | Completed: Cancelled | Why |
| An error | Completed: Failure | The error, in short |

- **Its text** is Markdown: the summary, the files it looked at, and the session's name. Its `details_url` points at the summary comment, or the pull request, since a link into Seshboard works only on your computer.
- **Buttons.** GitHub's own **Re-run** sends `check_run.rerequested`, which runs the rule again on the same commit. The rule's buttons (`requested_action`) can be **Stop** and **Fix these**, which starts the `fix` command on the review's comments.
- **For a command on an issue,** the check run appears on the pull request the work opens. Until then the bot's reply on the issue says where the work is.
- **In Seshboard,** the session's header links to the check run and to the pull request.

## Acting as the bot: the `github` server

Every session a rule starts gets Seshboard's `github` MCP server. It is built like the `browser` and `orchestrator` servers: a script in `apps/desktop/src/githubMcp/` sends each call to the engine's `GithubBridge` over a local socket, with the session's token. The bridge holds the installation token, and the session never sees it.

| Tool | What it does |
|---|---|
| `review` | A pull request review: a body and line comments, with the verdict the outputs allow |
| `summary` | Writes the summary comment, or edits the one the rule already has |
| `reply` | A comment on the session's thread |
| `react` | A reaction on a comment of that thread |
| `labels` | Adds or removes labels on the thread's issue or pull request |
| `update_check` | The check run's title and text |
| `push` | Pushes the session's worktree branch, as the bot |
| `open_pull_request` | Opens a pull request from that branch |

- **Inside the outputs:** the call runs, and the session's transcript shows it. **Outside:** an approval card (`askApproval`, see [The approval card](seshboard-tools.md#the-approval-card)) with the comment, the review or the labels in full. **Never allowed:** refused with the reason.
- **Scope.** Only the event's repository, and only the session's own thread.
- **Pushing as the bot.** The bridge runs `git push` in the engine with the token in `http.extraHeader`, passed through `GIT_CONFIG_*` variables, never on disk. The branch is new and named after the work (`acme-bot/212-login-redirect`).
- **Your own `gh`.** The session can still run `gh`, which acts as you. Its instructions say to use the `github` tools for GitHub. A `gh` write is not allowed up front, so the permission prompt shows it. A review session cannot run commands at all.

## Ask me first

A command's `askFirst` is off by default, since the comment is the ask. When you turn it on, a matching event waits as an item in Upcoming, under the rule, with a notification:

> **acme-store** · @alice on #212: implement
> Start · Ignore

- **Start** runs the rule. **Ignore** drops it, and the bot writes nothing on GitHub.
- While it waits, the bot reacts with 👀 and the reply says *Waiting for the owner of acme-bot*.
- On a phone, the push says the same, and the item shows in the remote app's Upcoming. Answering it there needs a remote method (`github.answerAsk`).
- An item that waits more than a day is dropped, with a line in the rule's history.

## The App's permissions

The manifest asks for these. You can lower them on github.com later, and the section says what stops working.

| Permission | For |
|---|---|
| Metadata: read | Required by GitHub |
| Checks: read and write | The check runs and their buttons |
| Pull requests: read and write | Reviews, the summary comment, opening pull requests |
| Issues: read and write | Replies, reactions, labels |
| Contents: read and write | Fetching pull requests, pushing branches (read only when you turn off *May push*) |
| Actions: read | Logs of failed runs, as context |

Events: `pull_request`, `pull_request_review`, `pull_request_review_comment`, `issue_comment`, `issues`, `check_run`, `check_suite`.

## Guardrails

The App turns other people's pull requests and comments into work on your computer. That decides most rules:

- **Signed deliveries only,** checked before the body is parsed.
- **Review rules are read-only.** That is what lets a review rule take pull requests from anyone.
- **Commands are for collaborators,** or a list of logins. Never anyone.
- **Event text is context, not instructions.** The rule's prompt is the instruction. Pull requests, comments, reviews and logs go in as context blocks.
- **Outputs are the only writes without a card.** They come from Seshboard, never from the repository.
- **Never `bypassPermissions`,** for a rule or a pipeline it starts, as triggers refuse it today.
- **Limits:** `maxAtOnce`, `maxWaiting`, the focus limit and usage limits. One run per event key, one run per thread, and a newer commit replaces an older review.
- **Pause on repeat failure:** five failed starts in a row pause the rule with the reason, and its check runs say so.
- **A revoked key or a lost installation** turns the App off with the reason, and nothing retries in a loop.

## More than one computer

An App has one webhook URL, so one computer receives its events. In phase 1, the App belongs to that computer. Another computer can still run the work: a rule can start its session on another computer through Other computers, as the orchestrator does (`orchestrator/remoteStart.ts`).

Several Seshboards on one App need a relay: a small service with a fixed address that keeps events and hands each one to a single computer. A relay also keeps events while every computer is off. That is a later phase, after its own design.

## Decisions

- **Listen, apart from Remote.** [Event triggers](event-triggers.md#decisions) chose to poll because a webhook needs a public address. The App is a separate choice you turn on, with its own address and port, signed deliveries and catch-up. Triggers keep polling through `gh`.
- **The address is yours to set,** and the setup goes through it too. Seshboard offers Remote's address as one choice and helps you share a hostname.
- **Automatic within the outputs.** A rule writes what you defined without asking. Anything else asks, and some things are never possible.
- **The check run is always there.** It is how the pull request shows the work, also when the work only waits.
- **Rules are triggers.** A rule is a trigger source, not a new system. Upcoming, history, limits and pipelines work the same.
- **Rules are set in Seshboard only.** A repository cannot suggest or change rules, not in `.seshboard.json` or any other file. Who may push to a repository does not decide what runs on your computer.
- **Each rule has its own profile, provider and model.** The editor fills them in from the project and guides the choice, but the rule keeps them.
- **Explained in the app.** The setup guide and the rule editor say what each part does, so the docs are not needed to set it up.

## The code

| Where | What |
|---|---|
| `packages/protocol/src/githubApp.ts` | Settings, status, the rule and output schemas, the remote methods |
| `packages/protocol/src/githubAppRules.ts` | Pure: matching an event to rules, path globs, commands in a comment, event keys, check run states, the `ingress` snippet |
| `packages/protocol/src/githubAppGuide.ts` | Pure: the setup guide's steps and their state, the rule's sentence (`describeRule`), the templates, the editor's warnings, Try it on a pull request (`explainMatch`) |
| `packages/engine/src/githubApp/listener.ts` | The HTTP server, the signature, dedupe, setup |
| `packages/engine/src/githubApp/appClient.ts` | The JWT, installation tokens, the App's REST calls |
| `packages/engine/src/githubApp/catchUp.ts` | Deliveries missed while away, and the open pull requests without a check run |
| `packages/engine/src/githubApp/checkRuns.ts` | The check run of each run, from the work's state |
| `packages/engine/src/githubApp/githubBridge.ts` | The `github` tools, outputs, cards, the token |
| `packages/engine/src/githubApp/threads.ts` | `github_threads` |
| `packages/engine/src/triggers/sources/githubApp.ts` | The source the watcher calls on a delivery |
| `apps/desktop/src/githubMcp/` | The MCP script |
| `apps/desktop/src/main/githubAppSecrets.ts` | `safeStorage` for the key and the secret |
| `apps/ui/src/components/settings/GithubAppSection.tsx` | Settings › GitHub App: the setup guide, then the status |
| `apps/ui/src/components/githubApp/` | The project's GitHub App tab, the rule editor and its templates |

## Phases

1. **Connect and review.** Settings › GitHub App with the setup guide: the address, both ways to connect, the listener, catch-up, Send a test, and the warning about time away. Review rules with conditions, their own profile and model, read-only sessions, the check run, the review, the summary comment and labels. The rule editor with its templates, its sentence and Try it on a pull request.
2. **Commands.** `@acme-bot <command>` on issues and pull requests, `help`, threads, replies, `push` and `open_pull_request`, commands that start a pipeline, and the check run's buttons.
3. **The phone.** Ask me first answered from the remote app, and the check runs' state in the session list.
4. **A relay** for more than one computer and for time away, after its own design and security review.

## Tests

- `githubAppRules.test.ts` (protocol): each rule against real webhook payloads, path globs, drafts, bots, commands in quotes and code blocks (not a command), unknown commands, the App's own comments, event keys, check run states.
- `githubAppGuide.test.ts` (protocol): each step's state from a status, `describeRule` for each template and for rules with every part set, `explainMatch` against real pull requests, each warning.
- `listener.test.ts` (engine): a good, a wrong and a missing signature, a body over the limit, a redelivery, an unknown installation, the `202` before the work, setup with a wrong `state`.
- `appClient.test.ts`: the JWT against a known key, token renewal, revoked keys, rate limits, against a local fake of GitHub's API.
- `catchUp.test.ts`: failed deliveries since the last one, a gap longer than 3 days, open pull requests without a check run.
- `checkRuns.test.ts`: every state of a session and a run, a newer commit, a quit in progress.
- `githubBridge.test.ts`: inside and outside the outputs, the never-allowed calls, scope to the thread, the token never in the session's environment.
- Smoke: `smoke:demo` gets Settings › GitHub App with a demo App, and a signed test delivery that lands in a rule's history with its check run.
