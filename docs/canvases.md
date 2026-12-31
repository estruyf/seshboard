# Canvases (plan)

Status: phases 1 to 5 of #382 and of #384 are built (2026-11-28). Sync with #59 (#384's phase 6) waits for #59.

A canvas is a web app from a project that Seshboard shows in a session's rail panel. The canvas does the work you see (a content dashboard, an editor, a media library), and the session beside it helps: the agent reads what you have open, runs the canvas's actions and edits the same files. Every agent Seshboard runs (Claude Code, Copilot, Codex) gets the same canvas.

**Decision: Seshboard has its own canvas format and SDK** (`@seshboard/canvas`). It learns from GitHub Copilot's canvas extensions but takes nothing from them: no `@microsoft/copilot-sdk`, no `.github/extensions`, no Copilot names. Seshboard decides when the API changes.

## What we learn from Copilot

Copilot's canvases (in the SDK the Copilot app ships, `copilot-sdk/canvas.d.ts`, and the docs: [GitHub](https://docs.github.com/en/copilot/how-tos/github-copilot-app/working-with-canvas-extensions), [VS Code](https://code.visualstudio.com/docs/agents/run/canvases), [a worked example](https://montemagno.com/building-a-blog-post-workbench-canvas-with-copilot/)):

| Copilot | What Seshboard does |
|---|---|
| A folder per extension in the repo (`.github/extensions/<name>/extension.mjs`), so it follows the branch | The same idea in our own folder: `.seshboard/canvases/<name>/canvas.mjs` |
| The host starts the extension as a Node child process and hands it the SDK, so there is nothing to install | The same: the engine starts it with Electron as Node and resolves `@seshboard/canvas` itself |
| JSON-RPC over stdio, so `console.log` breaks the connection | Node's IPC channel (`fork`) instead: stdout and stderr go to the canvas's log, and `console.log` is fine |
| `open` starts a local web server and returns its URL. The host shows the URL in a panel | The same |
| Actions with a name, a description and a JSON Schema, which the agent calls through three tools | The same shape, through Seshboard's `canvas` MCP server, for every agent |
| The page has no bridge to the host. The extension's Node side puts chips in the message box or sends a prompt | The same split. The Node side can fill the message box but never sends |
| Marked experimental, may change without notice | An `api` version in every canvas. Seshboard keeps old versions working |

## The SDK

`@seshboard/canvas`, a new workspace (`packages/canvas/`). The engine resolves the import for the canvas process, so a canvas has no `package.json` for it. The types are published to npm for editors.

```js
// .seshboard/canvases/frontmatter/canvas.mjs
import { canvas, serve } from '@seshboard/canvas';

serve(canvas({
  api: 1,
  name: 'Front Matter',
  description: 'The posts, media and front matter of this site',
  async open(ctx) {
    // ctx: { instance, folder, input, host }
    const url = await startServer(ctx.folder);
    return { url, title: 'Front Matter' };
  },
  async close(ctx) { await stopServer(ctx.instance); },
  actions: {
    list_content: {
      description: 'List the posts, newest first',
      input: { type: 'object', properties: { drafts: { type: 'boolean' } } },
      run: async (input, ctx) => listContent(ctx.folder, input),
    },
  },
}));
```

A canvas's id is its folder's name (lowercase letters, digits and dashes), so two canvases of a project can't share one. Started by hand (`node canvas.mjs`, with the import resolved some other way) `serve` opens one instance in the current folder and prints the page's address.

What the canvas can call back (`ctx.host` in a handler, `host` from `serve`). The calls that answer go as a `call` message with the canvas's own number, and Seshboard sends one `answer` for each, with the value or the reason it refused (which goes to the canvas's log too). A call this Seshboard doesn't know answers with an error, so a canvas written for a newer Seshboard fails with a reason and never waits:

| Call | What it does |
|---|---|
| `host.log(message, level)` | A line in the canvas's log. Built |
| `host.compose({ text, chips })` | Fills the message box of the session that shows the canvas. A chip is a file and lines, or a title with data. It never sends. `target: { companion }` fills the box of a companion's chat instead (see A message for a companion) |
| `host.send({ text, target })` | Sends what you entered in the canvas to a companion or a session, after your yes. See [Sending a message](#sending-a-message) |
| `host.companions()` | The canvas's companions that are on this computer: the ones its settings.json attaches, or for a project's canvas the ones that work in its project (or the ones you picked in Configure) (`companions.infos()`): id, name, paused, and their projects' folders (null for all) |
| `host.openUrl(url)` | Opens a web page in Seshboard's browser: the Browser panel of the session that shows the canvas, or the Browser view across the main area. Only http and https, five in ten seconds, and only from the panel that would take a compose (`composeHere`), so a canvas nobody looks at opens nothing. The browser off, the system browser |
| `host.sessions(filter)` | The sessions the sidebar shows outside Done, as the VS Code companion lists them (`companionSessions`), with each project's GitHub repository, narrowed by repository, folder, branch or status (`canvasCalls.ts`) |
| `host.onSessions(fn)` | Called when sessions change, at most once a second (`sessionsChanged`, from the engine's session events), once the canvas asked (`watchSessions`) |
| `host.usage()`, `host.tokens(query)`, `host.activity(query)` | The Usage and Activity views' numbers: each profile's plan usage, `usage.breakdown` and `activity.range`, in this computer's time zone |
| `host.showSession(id)` | Brings a listed session to the front, in the window whose panel would take a compose, or on the phone you tapped the canvas on in the last 30 seconds, when that phone lists the session |
| `host.openFile(path, line)` | Opens a file in the default editor (`openPathInEditor`), five in ten seconds |
| `host.badge(value)` | A count (99+ above 99) or a word of at most 12 characters on the canvas's icon: the rail, the activity bar's button and the Canvases list (`CanvasListed.badge`, `MyCanvas.badge`). It goes when the canvas stops |
| `host.startSessions(starts)` | At most 10, each as a queued item starts (`startScheduled`), with the canvas's session settings over the project's, a pull request in a worktree on its branch (`draftWorkspace`). Only while a window has the canvas open; the engine checks every start first (the project, the pull request through gh), then asks (`canvases.startAsk`): the panel that would take a compose shows `CanvasStartDialog`, and `canvases.startAnswer` says yes or no. No answer in five minutes is a no. `canvases.startDone` closes the dialog in every window |
| `host.notify({ title, body })` | A notification from main's notifier (`canvases.notice`, kind `canvas`), one a minute and ten an hour per canvas |
| `host.context()` | The session beside it, its folder and branch, light or dark |
| `host.onContext(fn)` | Called when that changes |

## How Seshboard runs a canvas

1. **Discovery.** `.seshboard/canvases/*/canvas.mjs` in the nearest folder up from the session's (`canvasFolder`), so a worktree uses its own. Seshboard reads the folder names and hashes the files, but runs nothing to list them. A canvas shows under its folder's name until it runs. User-wide canvases (`~/.seshboard/canvases/`) come later.
2. **Trust.** The first time, the panel shows the canvas's folder and asks. A changed `canvas.mjs` asks again (its hash). The answer is kept per project in `trusted_commands`, next to the shared actions' (`canvasTrustKey`), so a worktree of a trusted project doesn't ask again.
3. **Start.** The engine forks `canvas.mjs` with Electron as Node (`ELECTRON_RUN_AS_NODE`, as the `browser` server runs) in the session's folder, with the IPC channel. One process per canvas and folder: sessions in the same folder share it, and a worktree gets its own. `serve` registers the canvas and its actions, and the engine checks them against the `api` version.
4. **Open.** The engine calls `open` with one `instance` per canvas and folder, so every session in that folder shows the same page and unsaved edits survive. The `url` must be loopback (`127.0.0.1`, `localhost`).
5. **Stop.** A canvas stops in four ways, each with `close`, then SIGTERM, then SIGKILL after 5 s:
   - **Stop** in the panel's header (`canvases.stop` with `hold`). It then stays stopped, in every session, until **Start**: no panel starts it by itself.
   - **Nobody has it open.** Each window tells the engine which canvases its sessions have open (`canvases.view`, from `useCanvasSync`), and a window that goes away drops its part. A canvas no window has open stops after five minutes (`CANVAS_IDLE_MS`), so opening it again within them is instant. An agent's `open_canvas` or `canvas_action` starts the wait over.
   - Its file changed and you trusted it again: the old process is the old canvas.
   - The app quits.

### The log

Every canvas has a log of its last 200 lines (`CanvasLogLine`: time, level, who wrote it): its stdout (info), its stderr (warn), `host.log(message, level)`, and Seshboard's own lines (Started, Opened, each action with its time, why it stopped). The panel's header has a **Log** button: the log opens under the page and follows new lines (`canvases.logged`, at most four times a second). A canvas that failed shows its log under the reason. The agent reads the same lines with `canvas_log`. A stopped canvas keeps its log until it runs again.

### The code

| Part | Where |
|---|---|
| The SDK (`canvas`, `serve`), the messages, the runner | `packages/canvas/src/` (`index.ts`, `wire.ts`, `runner.ts`) |
| Finding, trusting, starting and stopping canvases | `packages/engine/src/canvas/canvasHost.ts` |
| Requests and the event (`canvases.*`), `CanvasListed` | `packages/protocol/src/contract.ts`, `canvases.ts` |
| How a canvas starts in the app (`canvasRunner`), its bundles (`canvas-runner.js`, `canvas-sdk.js`) | `apps/desktop/src/main/index.ts`, `electron.vite.config.ts` |
| The page's guards: a canvas partition, this computer only | `apps/desktop/src/main/webPreview.ts`, `webPreviewRules.ts` (`isCanvasPartition`) |
| The panel, its states, the list, the pages kept alive | `apps/ui/src/components/canvas/` |
| Which canvases a session has open, and what the window tells the engine | `apps/ui/src/state/canvasPanelStore.ts`, `useCanvasSync.ts` |

## Where it shows

- **The rail panel.** Each canvas gets a button on the rail of tools (a letter in a circle), in a group of its own after the mods' panes. It opens in the side panel with its sizes (Side, Half, Full): at Half the canvas and the conversation sit side by side, which is the layout for writing.
- **Later: apps in the Activity panel**, for canvases that are not about one session.

The page runs in a `<webview>` in a partition of its own per canvas and project, with no Node, no `window.seshboard` and no preload. It stays on this computer: other links open in the system browser, and `host.openUrl` opens one in Seshboard's. Its `prefers-color-scheme` follows Seshboard's light or dark. It gets the theme's colours as CSS variables: `useCanvasSync` turns the active theme into a style sheet (`canvasThemeCss` in `packages/protocol/src/canvasTheme.ts`: `CANVAS_THEME_VARS`, the light colours on `:root` and the dark ones under `prefers-color-scheme: dark`, plus `--sb-font-sans` and `--sb-font-mono`), and `canvasPages.ts` inserts it into every page on `dom-ready` (`insertCSS`), and again in place of the old one when the theme changes. It holds variables only, so a page that doesn't use them looks the same. `canvas_guide` lists the same names and tells the agent to use them, with fallbacks, unless you ask for other colours. The page lives outside the panel (`canvasPages.ts`), at the end of the window's body, drawn over the panel's slot and parked off screen while the panel is behind another one or its session is not on screen, as the browser's pages are. So it is as you left it when you come back. A window keeps six pages; the one shown longest ago goes first. A page goes when its canvas is closed in the session, stops or changes.

### On another device

A canvas always runs on its own computer. A paired phone, a companion's app and another computer show its page; nothing of it runs there, and nothing of it goes through the website's server or in an address that reaches it.

**Which ones.** `canvases.list` gives a device the canvases of one session it lists: the project's, yours that work on it, and in a companion's chat its own canvas, the ones of its projects and the ones it opened there (`companions.sharedCanvases`). A key (`canvasKey`, a hash of the folder and id) names one, so no folder leaves the computer. `canvases.changed` follows them. `hello` says `canvases` (`REMOTE_FEATURE_CANVASES`); without it a device shows no canvases, or that the computer needs an update where the companion has one.

**Trust stays on the computer.** `canvases.open` starts a canvas that is trusted and not stopped. One that isn't is refused (`UNTRUSTED`, `HELD`, `NEEDS_PROJECT`), and the device says what to do on that computer. No device trusts one, stops one, or starts one somebody stopped. It needs no Full access: the canvas already runs with the computer's rights, and a device reaches only its page.

**One canvas per handle.** Opening gives a handle, which only that connection can use (`packages/engine/src/remote/canvasPages.ts`). The computer builds every request itself, to that canvas's own address: a path can't name another host or port, a redirect that leaves the canvas isn't followed, and the headers that say who asks are set here. Whether the device may still see the canvas is checked again for each request (at most 2 seconds old).

**On a phone** the page can't come from an address, so `/remote/canvas.html` (`apps/remote/canvasPage.ts`, `src/canvasFrame/`) stands in for it:

- The app shows it in an `<iframe sandbox="allow-scripts allow-forms">`, never `allow-same-origin`. Its origin is opaque: no pairing keys, no storage, no other canvas, no way to the page around it. The canvas itself is a second sandboxed `srcdoc` frame inside, which inherits the policy (`canvasPageCsp`): `connect-src 'none'`, and no image, frame, form or script from any site.
- Every request (scripts, styles, pictures, `fetch`, `XMLHttpRequest`, `EventSource`, a form, a link to another page of the canvas) is a message to the app, which passes it on for that one canvas (`CanvasLine`, 32 at once) as `canvases.request` and `canvases.read`. Modules are rewritten to `blob:` addresses (`modules.ts`).
- It has no WebSocket, workers, dialogs, downloads, frames of its own or data from other sites, and what it keeps in `localStorage` lasts while it is open. The app says so when a page asks for one.
- A link to a web page is offered, and opens after a tap. A link to the remote app's own site is never offered: it could be a pairing link.

**On another computer** the engine opens a port on `127.0.0.1` for each canvas on show (`remoteCanvasViews.ts`), whose connections go over a `stream` socket to that canvas's page. The page is a `<webview>` in a partition of its own (`persist:remote-canvas-…`). Main cancels every request of that partition but the ones to its own port and to public `https:` sites (`remoteCanvasRequest`), so it reaches no other server of this computer or its network. `useCanvasPanels` has which ones a session has open, by key, and `remoteCanvasStore.ts` their ports: a port goes when its tab closes, and opens again when the computer is back.

**An agent that opens one** (`open_canvas`), or names one in a reply, gets it offered above the message box of the other device (`offeredCanvas`, read from the conversation). It never opens by itself there.

To try it: the made-up computer of `scripts/remote-demo.ts` has canvases (`scripts/demo-canvases.ts`), and "show me the week" in Coach's chat or in Tidy up the release notes has the agent open one.

## The agent and the canvas

The canvas tools are part of Seshboard's `seshboard` MCP server ([seshboard-tools.md](seshboard-tools.md)), which every session that isn't read-only already gets, whatever its agent. They are among the core tools, so a project that gives its sessions only Start sessions has them too. A server of their own was the first plan; one server keeps one place where a session's tools are decided.

| Tool | What it does |
|---|---|
| `list_canvases` | The project's canvases: id, name, description, whether you trusted it, its state, and the actions of the open ones |
| `open_canvas` | Shows a canvas in the session's side panel (`canvases.show`) and starts it. An untrusted one opens its panel on the trust question and the tool says so: the agent asks you, and tries again |
| `canvas_action` | Runs an action of an open canvas and returns its JSON, marked as data, not instructions |
| `canvas_log` | The end of a canvas's log, marked as data |
| `canvas_guide` | How to write a canvas: the folder, the SDK, an example, the rules (`packages/protocol/src/canvasGuide.ts`) |

None of them raises an approval card: the trust question is the gate, and only you answer it, in the panel.

**Writing goes through files.** The agent edits the Markdown with its own tools. The canvas watches its files and reloads, and asks which version wins if you have unsaved edits. Actions are for finding and showing ("open the newest draft"), not for writing.

**Making a canvas.** `canvas_guide` takes the place of a skill: it reaches every agent the same way. The agent writes the folder, calls `open_canvas`, and you trust what it wrote in the panel.

**`/create-canvas`** (`apps/ui/src/components/savedPrompts/builtInPrompts.ts`). A prompt Seshboard ships, in the message box's / list and as **Create a canvas…** in the palette. It fills the box as a saved prompt does: a choice of this project (the default) or all my projects, and what it does. The box shows only the request. Its steps for the agent (`instructions` in `builtInPrompts.ts`) are added under it when it sends (`fillMessage`), for the scope you picked: read `canvas_guide`, where to put the folder, to ask which projects one of yours works on (`save_canvas`), to use the theme colours and to `open_canvas` at the end. A line under the prompt says so, with the steps in its tooltip. So you say less, and the agent knows from the first message that it builds a canvas and for where. It is not a skill or a file in a tool's folder: it is plain text, so every agent gets it. It is in none of the saved prompts' lists and is never counted.

**Saying what changed.** Any action may return `changed`, next to anything else: `{ title, lines?: [{ label?, before?, after? }], show?: { action, input? }, undo?: { action, input? } }` (the SDK's `CanvasChanged`), with at most 5 lines. It is the same for every canvas (a training week, a diary calendar, a reading list): Seshboard knows a canvas's name, description and actions and what those return, never what it shows. `canvasGuide.ts` has an example of each. The chat then shows a card in place of the tool line: the title, each line's old value struck through above the new one, **Show in <canvas>** and, with `undo`, **Undo**. `readCanvasChange` (`packages/protocol/src/canvasChange.ts`) reads it strictly and cuts it to size, because it comes from the canvas's own code. Without a title or with more than 5 lines there is no card: the call shows as any other. `show` and `undo` name actions of that same canvas and nothing else: the buttons go through `canvases.action`, which runs `canvas_action` with the canvas of the original call.

**Companions.** A companion has `list_canvases`, `open_canvas`, `canvas_action` and `canvas_log` too, on the canvases of its projects and the user's own, also when its reach is Anywhere. Its **Use canvases** rule decides (Ask by default: one card per canvas until a restart; Block refuses all but the list). The canvas you picked as its own (Settings › Companions › Its canvas) needs no card unless a rule of yours says Ask. It may use a canvas while its panel is closed: the canvas starts without showing, unless you stopped it.

## The canvas and the chat

- **`host.compose({ text, chips })`** goes to the engine, which checks the chips (`composeItems`: a file with lines, or text under a title, at most 10) and tells the windows (`canvases.compose`). The panel whose page has the keyboard takes it, else the one in the active pane (`composeHere`): the chips go into the message box's tray and the text into the box, which takes the focus. Nothing is sent.
- **`host.context()`** is `{ folder, branch, theme, session }`. The panel that shows the canvas tells the engine its session and the look (`canvases.shown`), and again when either changes; the engine passes it on only when it differs. `host.onContext(fn)` hears each change.

## Your canvases (#384)

A project's canvas follows the branch: on a branch without it, it is gone. Your canvases live outside any repository, in your canvases folder, and have `~` before their id (`~prs`) everywhere the app passes one (`CANVAS_ID`, `isMyCanvas` in `packages/protocol/src/canvasPrefs.ts`).

**The folder.** Seshboard owns `~/.seshboard` (`%USERPROFILE%\.seshboard` on Windows) and creates `canvases/` in it the first time a feature needs it: Show in the file manager in Settings, Promote to my canvases, or an agent reading `canvas_guide`. Settings › Canvases › Change picks another folder (`canvasesFolder`); `myFolderProblem` refuses the home folder itself, and anything in or around `~/.seshboard/sync/`, where #59 will keep its sync items. The app's own data stays in its support folder: a canvas's `ctx.dataDir` is `<app data>/canvases/<hash>/data`, next to `info.json`, what the canvas said about itself on its last run (its name, description and settings schema), so Settings shows them while it is stopped.

**Where it runs.** `CanvasHost.target` resolves a canvas for where it is used: a session's folder (`cwd`), or none (the activity bar). A project's canvas runs in the checkout that holds it. One of yours runs by the projects in its `settings.json` (Settings per canvas, below): with none, in its own folder; with a list, in the session's checkout when the session's project is on it (by folder, or by git remote, `originRemote`), and on its only project without a session; without settings, in whichever project's checkout it is opened from. A canvas that needs a project picked answers `NEEDS_PROJECT`. One process runs per canvas and folder, as before.

**On a session's rail.** `canvases.list` gives the project's canvases (less the ones its settings turned off, `ProjectDefaults.canvasesOff`), then yours that are on and work on this project, leaving out one with the name of a project canvas: the project's wins. Your canvases are trusted once for the computer (under `MY_TRUST`), not per project. A project canvas's right-click menu, and the ⋯ menu in its panel's header, have **Promote to my canvases** (`promoteCanvas`, `canvases.copyToMine`): it copies the folder without `node_modules`, under a free name, with a `settings.json` whose `projects` is that project (and its remote), and the copy asks for trust. The project keeps its own.

**Settings › Canvases** (`CanvasesSettings.tsx`): the folder, **Stop a canvas after it is idle for** (`canvasIdleMinutes`, 1, 5, 15 or 60, default 5; it replaces the fixed `CANVAS_IDLE_MS`), and each of your canvases, off ones too (`canvases.mine`), with Trust, an On switch and **Stop when idle** (Default, a time, or Never). Off, a canvas runs nowhere, shows on no rail and the agent does not list it; a running one stops. Never keeps it running and starts it with the app (`startKept`) where it needs no project picked. The choices are preferences (`canvasPrefs`, by id), sent to the engine as the `canvasPrefs` standing message; trust stays in the engine. A project's settings have an On switch for each of its canvases.

**On the activity bar** (the nav rail, `NavRail.tsx`). One **Canvases** item, after Activity, shows once one of your canvases is on (`NavRailAvailable.canvases`); like Home and Activity it is in the rail's Customize menu, so it can be hidden. A click lists your canvases that are on in the panel (`CanvasList.tsx`, the `canvases` panel list), as Upcoming and Activity put their lists there: each row has the canvas's icon, its name, a dot while it runs and a shield while it waits for your trust, and a filter field shows once there are eight or more (`CANVAS_FILTER_FROM`). A click on a row opens it across the main area; an untrusted one opens on the trust question. **Show on activity bar** (on a row's hover, and in its right-click menu) gives a canvas a button of its own, right below the Canvases item (`navCanvases`, `canvasNav.ts`); the button's right-click menu has **Remove from activity bar**, and the canvas stays in the list. A session's rail has **Pin to the activity bar** on one of your canvases, which does the same. Only your canvases go there: a branch can take a project's away. One mark on the bar for your canvases (`canvasMarks`): with a canvas on screen, its own button when it has one, else the Canvases item, never both; with none on screen, the Canvases item while the panel shows its list.

**Across the main area** (`CanvasView.tsx`, `MainView` `canvas`, a place in back and forward). A click on the bar's button shows the canvas there, with the same panel as on a session's rail (`CanvasPanel`, `variant="view"`). With no project, or one, it runs where that says; with several, or any, a picker in its header picks the project (`pickerProjects`: the canvas's list, or the projects you added, else every project with sessions), and it runs once per project. The pin starts nothing: the click does, and the canvas stops after its idle time once the view is not on screen (the window tells the engine through `canvases.view`). Its page stays alive while another view is in front (`viewPageKey`).

**Icons** (`packages/protocol/src/canvasIcon.ts`, `CanvasIcon.tsx`). Every canvas, a project's or yours, shows an icon on the session's rail, the activity bar, the Canvases list, Settings and the `save_canvas` card. In order: an `icon.svg` next to `canvas.mjs` that passes `checkCanvasIcon`; the lucide name in `settings.json` (`icon`); the one in its definition (`icon`, kept in `info.json` from its last run); else its letter in a circle. Names come from `CANVAS_ICONS`, a set the app ships. `checkCanvasIcon` refuses an SVG over 8 KB, without `viewBox="0 0 24 24"`, or with scripts, `foreignObject`, other embedded or outside content, event handlers, text, gradients, filters, masks, styles, a DOCTYPE or a link outside the picture, and drops its width and height. A refused one shows the letter, and the canvas's log says why when it starts. The window draws an `icon.svg` as a CSS mask filled with `currentColor` (an `<img>` can't take the text colour), so it follows light and dark and the selected state; colours in it don't show. `icon.svg` is drawn, never run, so it is not in the trust hash: changing it asks nothing. It syncs with the canvas (#59). `canvas_guide` has the guidelines and an example, so the agent writes one when it builds a canvas or when you ask for an icon.

**On another project in a session's panel.** One of your canvases with a projects list gets a picker in the panel's header (`CanvasProjectPicker`, `panelProjects`) when the list has several projects or the session's project is not on it. A pick runs it on that project for this session (`canvasPanelStore.projects`, told to the engine with `canvases.useProject`); the rail keeps its button while it is open there (`useCanvasesAt`). `open_canvas` takes `project` (a name or folder from its list) for the same, and `canvas_action` and `canvas_log` follow the session's pick. Without it, a canvas that does not work on the session's project answers with the projects it works on.

**Run on its own.** `serve` without Seshboard (the runner by hand, as `canvas_guide` prints with this app's paths: `canvasTryCommand`) opens one instance in the current folder and prints the page's address. Its `ctx.dataDir` is `<tmp>/seshboard-canvas/<canvas folder>` (`standaloneDataDir`), never the project. Calls to Seshboard throw "needs Seshboard", unless `SESHBOARD_CANVAS_STANDIN` is `1` (empty answers) or a JSON file with `sessions`, `usage`, `tokens` and `activity` (`standInAnswers`). In both modes `serve` logs an unhandled rejection or uncaught exception at level error and keeps the canvas running.

**The message box beside it** (`CanvasChatPane.tsx`). Across the main area, a pane on the right holds the New session message box for the canvas's project (its draft is New session's for that project). There is no session until you send: the first message starts one through `startNewSession`, with the agent, model, effort, mode and workspace from the canvas's settings over the project's defaults, and it starts with a line that says which canvas is open, on which project (`canvasLine`), then the canvas's instructions. The session is a normal one in the sidebar, and it stays in the pane. Seshboard remembers the sessions each canvas started, per canvas and project (`canvasSessions` in the preferences, at most 20), and the pane's header picks one of them (the newest by default, while it is not done) or **New session**. After `/clear` the new id comes right after the old one in that list (`followCanvasSession`, in main), and the pane follows it at once, before it has a transcript (`canvasChat`). When that one ends with no message, the pane is a New session box, never the older conversation. A session that failed to start shows in the pane with its error, and your message back in its box. `host.compose` goes into the session the pane shows, or the new session's box, and shows a hidden pane; nothing is sent. A session in a window of its own is open there only: the pane says so until that window closes, and `host.compose` goes to that window's message box, text and chips together (`state/fillBox.ts`). The pane hides from its header, and the canvas's header shows it again.

**Settings per canvas** (`settings.json` next to `canvas.mjs`, `CanvasSettings` in `packages/protocol/src/canvases.ts`). Data, not code: a change does not ask for trust again. Every one of your canvases has the file: one without it gets the defaults written the first time the engine reads it (`readSettings`).

- `projects`: `"none"`, a list of `{ folder, remote }` (the remote is filled in on save, `originRemote`, so #59 can find the project on another computer), or left out (whichever project it is opened on). A change stops the canvas where it runs.
- `session`: the profile (Claude Code's, Copilot's or Codex's), model, effort, workspace and permission mode the sessions it starts run with (never Bypass permissions, `CanvasPermissionMode`), and instructions sent with their first message. Left out, the project's defaults.
- `companions`: the companions it works with, by name (ids work too), so the file means the same on every computer. The message box beside it (across the main area) offers their chats in its picker, after its projects (`attachedCompanions`, `paneCompanion` in `canvasCompanions.ts`), and `host.compose` hands work only to them; `host.companions()` lists the ones on this computer.
- `values`: the canvas's own settings, as the JSON Schema in its definition (`settings`) describes them. Seshboard keeps that schema from its last run (`info.json`) and draws it as a form (`canvasSettingsForm.ts`: strings, numbers, booleans, string enums). The canvas gets them in `ctx.settings`, and a running one hears a change through `host.onContext` at once.

A project's canvas has no settings.json. Its companions are the ones that work in its project, or the ones you pick with **Configure** in its header (`ProjectCanvasSettings.tsx`), kept on this computer in `canvas_companions`.

Settings › Canvases › **Settings…**, and **Configure** in the canvas's header (`CanvasConfigure.tsx`, a dialog), edit it as a form (`CanvasSettingsEditor.tsx`, `canvases.saveSettings`), Companions included. The agent saves it with **`save_canvas`** (in the `seshboard` server): the projects (`"this"`, `"none"` or names), the agent (`"this"` or a profile's name) and the rest, on an approval card that shows the projects, agent, options and instructions before anything is written. `canvas_guide` tells it to ask you which projects first.

**A message for another project** (`host.compose` with `target`, and GitHub chips). A canvas with no project, such as one that lists the pull requests waiting for you, composes for the project the message is about: `target: { repo: 'owner/name' }` (or `{ folder }`), and `{ github: { repo, number, type? } }` chips, which the engine looks up with `gh` (`githubItem`: title, link, kind; a guess when gh can't say) and turns into the same chip `#` makes. The engine finds the repository among your projects by their origin (`projectByRepo`) and sends `target` with the event. `composeRoute` then decides: the box beside it for its own project; across the main area, the pane switches to the other project on a new session (a pull request chip makes that a new worktree on its branch, `prBranch`); in a session's panel, New session opens on that project with the chips, as the VS Code companion's do (`composeElsewhere`); a repository that is none of your projects gets a toast with **Clone…** (`cloneInNewSession`). Nothing is sent. A canvas with no project picks the project its sessions start in from a picker in the pane's header (`paneProjects`).

**A message for a companion** (`host.compose` with `target: { companion }`, #424). A canvas that hands out work names one of the companions its `settings.json` attaches, by name (any case) or id; `host.companions()` lists the ones here. The engine finds it (`companionNamed`, `canvasHost.composed`), checks it is attached (`attachedTo`), and sends its id and name with the event; an unknown or unattached name fails the compose with the reason in the canvas's log. Across the main area, the pane beside it switches to that companion's chat with the message in its box. `composeRoute` sends it to the companion (`composeElsewhere`): its view opens (`openCompanionTarget`, which starts its session if it has none), the chips go into its chat's tray and the text into its box. A compose from a canvas open in that companion's own chat stays there. Nothing is sent. Another computer's companions are not offered.

### Sending a message

`host.send({ text, target: { companion: 'Coach' } })` or `target: { sessionId }` sends a message, where `host.compose` only prepares one. It answers `{ sessionId, queued, repeated }`, and the canvas links to the reply with `host.showSession(sessionId)`. An agent wrote the canvas, so the canvas is not you. `CanvasSender` (`canvasSend.ts`) checks each send:

1. **A tap of yours.** Only within 30 seconds of a click, tap or key in the canvas's page, so a timer, a page nobody looks at and an agent's `canvas_action` send nothing. Here main reports the input the browser process gave the page (`reportTouches` in `webPreview.ts`), which a page's script can't make up. On a phone the app says `tapped` with the page's request while the browser counts a tap in it (`navigator.userActivation`). 30 seconds is time for the canvas's own save. The gap of a minute between messages is longer, so one tap is never two messages.
2. **A target within reach.** A companion of the canvas (`host.companions()`), or a session of its projects that the sidebar lists. A companion's chat counts as the companion. Companions and sessions on another computer are refused.
3. **Your permission**, for this canvas and this target. The question names the canvas, the target and the text: **Allow once**, **Always allow** or **Don't allow** (`canvases.sendAsk`, `canvases.sendAnswer`). It shows in the window or on the phone you tapped, nowhere else. No answer in five minutes is a no. If the phone's connection goes, or it closes the canvas, nothing is sent.
4. **The limits.** At most 4,000 characters, one message a minute and ten an hour for each canvas and target. After a no, the same target can't be asked about for a minute.

**Always allow** (`canvas_send_allows`) is kept for the canvas, the target's real id and the hash of the canvas's scripts. Another companion with the same name has none, and changed code asks again, as trust does. Its page (`web/`) doesn't count, as with trust. A companion that is paused is asked about every time, and the question says that it is paused. Deleting the companion, removing the project and revoking the phone that gave it take it away. **Configure** in the canvas's header lists them with **Take back** (`canvases.sending`, `canvases.forgetAllow`). It is yours to give on the question only: never from a file, a tool or device sync.

**From a phone** a canvas never reaches further than that phone does: the target must be in its own list, checked at each send, also with Always allow. In a companion's own app only that companion can be a target (`appAccess.ts`). An older app doesn't say that it can ask (`REMOTE_FEATURE_CANVAS_SEND`), so a send there is refused with `no-tap`. A canvas shown on another computer can't send either: its window doesn't report taps.

**The message** goes as any other: into the companion's chat (its session starts when it has none), behind what works there. `writeCanvasMessage` (`canvasMessage.ts`) puts a line before it that says which canvas it is from, that the text is data you entered there, and that it never approves anything. Every line of the text is quoted and characters that hide or turn text are taken out, so the text can't pass for anything else. The chats show it as yours with the canvas's icon and name over it (`CanvasFrom`), and a click opens the canvas.

**Never twice.** The same text to the same target within 5 minutes answers with the first result and `repeated: true`. So a page that lost its connection can ask again.

**Errors** have a `code`: `not-allowed`, `no-tap`, `unknown-target`, `too-long`, `too-many`, `offline` or `failed`, with a message for the canvas's author. In an older Seshboard `host.send` is missing: check for it.

```js
// The page posts what you saved. Answer it first: a request from a phone ends after 25 seconds, and the question may wait longer.
let sent = { status: 'idle' };

async function save(training) {
  await writeTraining(training);
  void tellCoach(`Ran ${training.km} km in ${training.minutes} minutes. ${training.note}`);
}

async function tellCoach(text) {
  if (!host.send) return;
  sent = { status: 'sending' };
  try {
    const { sessionId } = await host.send({ text, target: { companion: 'Coach' } });
    sent = { status: 'sent', sessionId };
  } catch (error) {
    sent = { status: 'failed', code: error.code, message: error.message };
  }
}

// The page asks for `sent` until it is no longer 'sending', then shows "Open the reply", which posts here.
const openReply = () => host.showSession(sent.sessionId);
```

`tests/fixtures/send-canvas/` is the whole canvas.

**The reply in the canvas** is not built, since it would let a canvas read a chat. It would be a second call, `host.reply(id)`, that waits for the end of the turn that this one message started and gives only the text of its last reply. It would need its own line in the question ("and read the answer"), kept apart in the permission.

## The Front Matter canvas (the first test)

A personal canvas for the blog: `.seshboard/canvases/frontmatter/` in `web-eliostruyf-astro`, so it follows the branch. It is not a copy of the VS Code extension: its dashboard sends about 70 kinds of messages to listeners built on the `vscode` API. A new, smaller app that reads the same configuration:

- **Configuration:** `frontmatter.json` with `frontMatter.extends` and the dynamic config file (`frontMatter.config.dynamicFilePath`), content folders, content types and their fields, the public folder.
- **Dashboard:** the posts as cards (title, date, draft, tags, cover), newest first, with search and filters for drafts and changed (against git).
- **A post:** the front matter as a form from its content type, the Markdown with a preview, autosave, reload on a change from outside.
- **Media:** the media folders as a grid, drop to add, alt text and caption in Front Matter's media data file, insert into the post.
- **Writing help:** select text, then **Ask**: the selection goes to the message box as a chip with its file and lines (`compose`). Suggest a description and Suggest tags fill the message box with a prompt.
- **Actions:** `list_content`, `open_post`, `current_post` (the post and selection you have open), `list_media`.

Test it on a branch: the agent edits real posts.

## Phases

1. **Core (built).** `@seshboard/canvas` with `canvas`, `serve` and `host.log`, discovery, trust, starting per folder, `open`, the rail button and the panel.
2. **The agent's tools (built).** `list_canvases`, `open_canvas` and `canvas_action` in the `seshboard` server.
3. **The canvas and the chat (built).** `host.compose` with chips, `host.context` and `host.onContext`.
4. **Making canvases (built).** `canvas_guide`.
5. **Running them well (built).** Stop and Start, stopping a canvas nobody has open, the page kept alive behind other panels, the log in the panel and `canvas_log`. The packaged app runs canvases (`npm run smoke:packaged -- --demo --only "canvas"`, on an unsigned macOS build).
6. **Later.**
   - Apps in the Activity panel. Phones and other computers show them too ([On another device](#on-another-device)). Your canvases sync between devices with device sync ([device-sync.md](device-sync.md#your-canvases)).
   - The log in Settings › Diagnostics.
   - `@seshboard/canvas` on npm. A canvas doesn't need it: Seshboard hands the module to the canvas when it starts it. npm would only give an editor the types, so the package stays private until someone asks for them.

The Front Matter canvas is next: it needs nothing more from Seshboard.

## Tests

- `packages/engine/src/canvas/canvasHost.test.ts`: a real canvas process per test. Discovery, the trust hash, one page per folder, Stop that holds, the stop when nobody has it open, the log, a page that is not on this computer, a canvas that throws or is written for another API, a changed file, actions, `host.context` and `host.compose`.
- `packages/engine/src/sessionTools/sessionTools.test.ts`: the four tools against fakes.
- `apps/ui/src/components/canvas/canvasPanel.test.ts`: the panel's states and which panel takes a compose.
- `apps/desktop/src/main/webPreviewRules.test.ts`: a canvas's `<webview>` attaches only in a canvas partition, on this computer.
- `packages/engine/src/canvas/canvasSend.test.ts`: `host.send` against fakes and a real database: the tap, the question and its answers, Always allow (another target, changed code, taken back), the limits, targets out of reach, a phone, and no message twice. `packages/protocol/src/canvasMessage.test.ts` has the marking.
- Smoke: `npm run smoke:demo -- --only "canvas sends a message"` sends one from `tests/fixtures/send-canvas/` to a test companion, in the window and on the phone.
- Smoke: `npm run smoke:demo -- --only "canvas"` copies `tests/fixtures/smoke-canvas/` into the demo session's folder: the rail button, the trust question, the page in its own partition, an outside link, the page kept behind Changes, the log, Stop and Start, then the tools as the agent calls them, the context and the message box.
- Live (opt-in, uses your Claude Code login): `SESHBOARD_SMOKE_LIVE_CANVAS_CWD=<throwaway repo> SESHBOARD_SMOKE_LIVE_CANVASES=<throwaway folder> npm run smoke -- --only "live canvas"`. A Sonnet session in the sandbox builds one of your canvases from a plain request (checks: the folder in the throwaway canvases folder, `canvas_guide` and `save_canvas` in the transcript, this project only, an icon that passes the check, trusted and shown with no errors in its log). Then the message box beside it starts a Haiku session in the sandbox (checks: the canvas line in its first message, the sidebar, the pane's picker). It refuses to send unless the folder field shows the sandbox, and points your canvases folder at the throwaway one for the run.
