# The browser

How Seshboard shows web pages (the browser, and a session's web preview), why it uses Electron's `<webview>`, the workarounds that choice needs, and when to move to `WebContentsView` instead. Read it before you change the browser, and when a browser bug traces back to `<webview>` itself.

## Decision (2026-11-11): keep `<webview>`

Every browser tab is one `<webview>` element, kept at the end of the window's body and drawn in fixed position over its panel's slot (`apps/ui/src/components/webPreview/webPreviewPages.ts`). Main guards each page (`apps/desktop/src/main/webPreview.ts`, rules in `webPreviewRules.ts`).

We compared it with `WebContentsView`, a native view that main owns and places over the window, the API Electron recommends. We kept `<webview>` because:

- **Things over a page just work.** The command palette, menus, dialogs, toasts and tooltips are DOM and draw over a `<webview>`. A `WebContentsView` is drawn above all of the window's DOM, so each of those would need the page hidden (or swapped for a screenshot) while it is open.
- **Placement is free.** A `<webview>` follows its slot through layout in the same frame, CSS included (the phone width's rounded frame and shadow). A native view lags a frame during animations and loses CSS.
- **Smoke tests** query the page as a DOM element.

Forking Chromium or Firefox (as Helium and Zen do) was ruled out: a rebase every four weeks for security fixes, multi-hour builds, and main's Electron features rewritten in C++ or Firefox's UI.

## What `<webview>` costs us: the workarounds

Each of these exists only because of `<webview>`. If one breaks and can't be fixed in place, that is a reason to move (next section).

| Problem | Workaround | Where |
|---|---|---|
| A key typed in a page that opens the palette (⌘K) leaves the keyboard with the page: the page is a separate web contents inside ours, and the window's document moving its focus isn't a frame change Chromium acts on. | The window reports the focus move (`keysToWindow`); main sends that page's keys to the window (`sendInputEvent`, `keyForWindow`) until the page has the focus again (a click in it). Keys sent this way skip input methods (IME). | `WebPreviewHost.tsx`, `webPreview.ts`, `webPreviewRules.ts` |
| A page parked off screen says it is visible (`visibilityState`), but Chromium slows it: no animation frames, timers once a second, transitions that never end. It still holds its memory. | A page an agent works in runs at full speed (A hidden page keeps running, below). At most `LIVE_PAGES` (8) live pages; the rest are dropped and load again when shown. | `agentPages.ts`, `browserTabs.ts` (`livePages`) |
| A page's focus can't be read reliably: every page of a focused window reports `isFocused()`. | Read `focusedFrame` (null unless the page holds the keyboard), as T3 Code does; smoke steps skip focus checks while another app is in front. | `webPreviewSmoke.ts` |
| A click in a page gives the `<webview>` the focus but no mouse event, so the app's menus stay open. | The page's `focus` event dispatches `pointerdown` and `mousedown` on it. | `webPreviewPages.ts` |
| A window reload kills every page; a session moved to a pop-out, or its browser to a browser window, loads its pages again. | The load is accepted. A browser that moves to or from its own window keeps each page's back and forward list, scroll position and typed text (`KeptPages`), and so does a reload of that window; a reload of the main window and a session's pop-out don't. | `keptPages.ts`, `webPreview.ts` (`restorePage`) |
| Electron's docs advise against `<webview>`, whose base in Chromium keeps changing. | Watch Electron's release notes for `<webview>` changes before each Electron upgrade. | |

## When to move to `WebContentsView`

Recommend the move when any of these happens:

- **Electron deprecates or breaks `<webview>`** (release notes, a regression no workaround fixes).
- **Keyboard or focus bugs keep coming back** in ways the key routing can't cover: input methods (IME) in pages after a forwarded shortcut, accessibility tools, a platform where `sendInputEvent` behaves differently.
- **Background pages cost too much:** CPU or battery from hidden pages that a lower `LIVE_PAGES` doesn't fix (a `WebContentsView` hidden with `setVisible(false)` is slowed by Chromium).
- **Pages must survive a window reload or move to a pop-out without loading again.**
- **The browser becomes the main surface** (tabs and spaces first, sessions beside them), where the native view's focus and lifecycle matter more than drawing over pages.

Don't move for a single overlay or styling problem: those are cheaper to solve in the DOM.

## How others do it

| App | Pages | Things over a page | Focus | Look at |
|---|---|---|---|---|
| T3 Code | `<webview>`, as we do | DOM, as ours | Main calls `host.focus()` before a forwarded shortcut that moves focus; `focusedFrame` says who holds the keyboard | `pingdotgg/t3code`: `apps/desktop/src/preview/Manager.ts` (`beforeInput`), `GuestInput.ts`, `apps/web/src/browser/HostedBrowserWebview.tsx` |
| Claude desktop | `WebContentsView` for everything (`webviewTag: false`, every `will-attach-webview` refused) | Their own small `WebContentsView`s stacked on top (find in page is one) | Native, `focusedFrame` checks | closed source |
| VS Code (integrated browser) | `WebContentsView`, one per tab, owned by main | An overlay manager finds menus, Quick Input, hovers, dialogs and notifications over the page (by class and hit test); the real view hides and a screenshot shows in its place, dimmed with "Paused" for notifications | A container element takes DOM focus and hands it to the native view | `microsoft/vscode`: `src/vs/platform/browserView/electron-main/browserView.ts`, `src/vs/workbench/contrib/browserView/electron-browser/webContentsViewHost.ts`, `overlayManager.ts` |

VS Code's approach is the guide for a move: a page manager in main, a placeholder slot that reports its bounds, an overlay manager that knows the app's overlays (`[role=dialog]`, `[role=menu]`, `[role=listbox]`, the palette, toasts, tooltips), and a screenshot (`capturePage`) shown while one overlaps the page.

## What a move would touch

- Becomes a page manager in main: `webPreviewPages.ts`, the page half of `WebPreviewHost.tsx`, and `webPreview.ts`'s guest guards (they apply to the views main creates instead of attached webviews).
- New: bounds reporting from each slot, an overlay detector over the app's overlay roles, the screenshot placeholder, focus hand-off.
- Goes: the key routing (`keysToWindow`, `keyForWindow`), the `focus` → `pointerdown` relay, parking off screen, `webviewTag` and `will-attach-webview`.
- Stays: the tabs and their store (`browserTabs.ts`, `webPreviewStore.ts`), pins, favourites, the palette commands, `browserActions.ts`, the sidebar.
- Smoke steps query main for views instead of `[data-web-preview-page]` elements.

Start with a spike behind a setting, in the Browser view only, and check three things: typing after ⌘K reaches the palette without key routing, the palette and menus look right over a page with the screenshot swap, and the page keeps up while the sidebar folds.

## Agents in the browser

A session's agent can drive its own Browser panel to check its work: open the dev server, read the page, type and click as a person would. It works for every agent Seshboard runs: Claude Code, Copilot and Codex. Settings › Browser › **Allow Seshboard to control the browser** turns it on (with the browser on); sessions started or resumed after a change get it.

**The server.** Each agent process starts Seshboard's `browser` MCP server over stdio (`apps/desktop/src/browserMcp/`), as Seshboard's own binary run as Node, like `visualize`. Its tools are `open`, `snapshot`, `read`, `click`, `type`, `press`, `screenshot` and `console`, plus `evaluate` and `network`, which run only with Settings › Browser › **Allow scripts in pages** on (`BROWSER_TOOL_SPECS` in `packages/protocol/src/browserSites.ts`). It lists all of them whatever the setting says, so the agent knows they exist and turning the setting on needs no restart. The server's instructions (`browserInstructions`) say to use `read` rather than `snapshot` for a page's full text, and that `evaluate` and `network` may ask the person first or be off, and to call them anyway. It holds no state: each call goes to the engine's bridge over a local socket (a named pipe on Windows), with a token for its session in its environment (`SESHBOARD_BROWSER_SOCKET`, `SESHBOARD_BROWSER_TOKEN`). The bridge (`packages/engine/src/browser/browserBridge.ts`) reads the token's session when a call comes, so a fork or a pre-warmed process taken over by a session works. A read-only pipeline step gets no server.

**Taken over.** While someone on another computer uses the session's page, the bridge refuses every tool of the panel and says why ([The agent's page](remote-access.md#the-agents-page)).

**Which sites.** The bridge checks every call, whatever the agent (`browserAccess`, a pure function in `browserSites.ts`). A page on this computer (`localhost`, `*.localhost`, loopback, and a file page: see Files in the browser) and a site the project allows (`ProjectDefaults.browserSites`, origins) run at once. Any other site shows the session's permission card, naming the site and saying the agent acts there with your login (`askBrowser`, in `HostManager` for Claude Code and `ProviderHosts` for the others, worded by `browserPromptText`); the session shows as needing you meanwhile. The card has three choices: **Allow** (this call), **Allow for this session** and **Always allow**. Allow for this session is kept by the bridge in memory per session (`sessionAllowed`), so an engine restart forgets it. **Always allow** adds the site to the project (`keep`), whose settings list them under Browser sites; a session outside an added project gets no Always allow. Sites match by origin (`siteAllowed`), so allowing `app.example.com` never allows `admin.example.com`. An entry `*.example.com` (kept as `https://*.example.com`) covers every subdomain of example.com at any depth, with the same scheme and port, but not `example.com` itself; a star anywhere else is refused (`normaliseSite`). The entry `*` (`ANY_SITE`) covers every site: Browser sites shows it as the **Any site** check box, which hides the list without dropping it. Scripts in pages takes wildcards but offers no Any site box.

**The script guard.** `evaluate` and `network` reach more than the page shows: tokens in its globals, private responses, and the power to change data with the person's login. So:

- Settings › Browser › **Allow scripts in pages** (`Preferences.browserScripts`) is off by default. It counts at once both ways, also in sessions that run: the bridge (`scripts`, which main sends with each change of the preferences) and main (`deps.scripts`) check it on every call, and refuse with the code `scripts-off` (When Seshboard stops the agent, below). Only the person can change it: preferences change through the window's own IPC, and no tool, engine request or remote request reaches them (`blocked.test.ts` checks that).
- A page on this computer runs them at once. Any other site asks on a card of its own, apart from the site card: "Claude Code wants to run scripts on contoso.sharepoint.com as you", naming the browser profile when it isn't Default (`browserScriptsDescription`). Allowing the site doesn't allow scripts there; allowing scripts covers using the site for those two tools.
- **Always allow** keeps the origin in `ProjectDefaults.browserScriptSites` (like `browserSites`, not in `ProfileDefaults`), listed and removable in the project's settings under **Scripts in pages** (shown with the setting on, or while the list has sites). Allow for this session works as on the site card.
- A read-only pipeline step gets no browser server at all, so neither tool. Claude Code gets the tools in `allowedTools`, and Copilot approves Seshboard's own servers, so the agent's own prompt never asks a second time.

**The path of a call.** Bridge → main (`browser-tool` on the parent port, `apps/desktop/src/engine/index.ts`) → `main/browserAgent.ts`. Main asks the window that shows the session's browser (its browser window, else its pop-out, else the main window) which page to use (`BrowserAgentTargetRequest`, answered by `browserAgentTarget.ts` in the renderer). The agent works in a tab of its own in the session's panel, so your tabs keep their pages; `open` makes it (or loads the address in it) and shows the panel. Main checks the page is one of that window's browser pages, then:

- `snapshot` runs `SNAPSHOT_SCRIPT` in the page: headings, text, and each element you can act on with its role, name, state and a ref (`e12`). Refs live in a map on the page (`__seshboardRefs`), so the DOM never changes. Open shadow roots are read; frames are named, not read.
- `click` scrolls the element into view and sends a real mouse click at its middle (`sendInputEvent`, scaled by the page's zoom). `type` focuses the field, selects what it holds and inserts the text; `press` sends a key. A click gives the page the focus, and Tab can move it on to a button of the window. Both go through `keepFocus` (`pageActs.ts`), as for someone who takes the page over. Whoever types in the window, or in another page of it, gets the keyboard back at once (`keepFocusScript`), and what they type in those few milliseconds waits for that (`HeldKeys`). The page doesn't notice: it goes on as if it had the focus (`FocusedPages`, DevTools' focus emulation), so a list or date picker that closes when it loses the focus is still open at the agent's next call. That ends two minutes after the agent's last call, or when someone clicks or types in the page here. Someone who is in the page itself stays there.
- `screenshot` has the window keep the page drawn for a moment (`draw`), and changes nothing you see: a closed panel stays closed and your tab stays in front (A hidden page keeps running, below), also when the page was dropped to save memory and loads again (`wakeTab`). A page on screen goes through `capturePage`, a repaint and `capturePage` again, then DevTools' `Page.captureScreenshot`. For one that isn't, or in a hidden window, DevTools comes first, since it asks for a new frame (`main/browserShot.ts`, pure). When all of them fail, the agent never sees Chromium's own error names, only a sentence that says what to do (with the panel hidden, the code `browser-hidden`). A page without a background of its own is white in it, as on screen, or dark where the page says it is dark (Watching a page that isn't on screen, below). The picture is at most 1280px wide, as JPEG. `console` lists the page's last 100 messages, errors first, collected from the moment the page exists.
- `read` (`READ_SCRIPT`) returns the page's own text, not the snapshot's outline: `document.body.innerText` for a web page, the source for XML (the original nodes under Chromium's tree viewer, `#webkit-xml-viewer-source-xml`; Atom, which SharePoint's REST API sends, shows as text and is named XML too), and the `<pre>` Chromium wraps JSON and text in. Nothing is squashed. Long text comes in parts of 20,000 characters (`PAGE_CHARS`, `pagedText`): the result gives the total and the next `offset`.
- `evaluate` runs the agent's script in the page's main world (`executeJavaScript`), so page globals such as `_spPageContextInfo` and `fetch` with the person's login work. Main parses it first (`evaluateSource`, `node:vm`, never run there): an expression is returned, statements return with `return`; both can `await`. The page describes the value itself (`evaluateScript`): a string as it is, anything else as JSON (Map, Set, BigInt and cycles handled), a function or symbol as unserialisable text, a thrown error as its message, and undefined says so. It answers after 30 seconds anyway (`EVALUATE_MS`), and keeps at most 5,000,000 characters. The last result is kept per page, so `evaluate` with the same script and an `offset` reads on without running it again.
- `network` attaches `webContents.debugger` (Chrome DevTools Protocol, `Network.enable` with buffers for bodies) on its first call on a page, so it lists from then on: the result says to load the page again. It keeps the last 300 requests per page (`NetworkLog` in `main/browserNetwork.ts`): id (`r12`), method, status, type, MIME type, size and address, never request headers or cookies. With `id` it returns that response's body (`Network.getResponseBody`), paged like `read`; a binary body is described, not sent. When attaching fails (another debugger on the page), or the debugger is detached later, it says so and tries again on the next call. The list goes with the page.

Every result says where the page is after the call, and text from a page is marked as data, not instructions.

`open` takes an optional `profile`: the name of a browser profile (next section), matched without case among the session's project's and the ones for everywhere ("Default" or none is the built-in one). The bridge finds it (`BrowserBridgeDeps.profile`, an unknown name fails with the names there are) and hands main its id, so the agent can't name a partition itself. The agent has a tab of its own per profile, so it can drive two accounts at once; the other tools work on the tab it opened last. The site permission card names the profile when it isn't Default (`browserSiteDescription`).

### When Seshboard stops the agent

A call that a setting or a hidden panel stops shows a card in the conversation, right under the call, that fixes it in one click. [blocked-notice.md](blocked-notice.md) has how it works and how to add a reason. The browser's are:

| Code | Stopped by | The card |
|---|---|---|
| `browser-off` | Settings › General › Allow browser or Settings › Browser › Allow Seshboard to control the browser is off | The switch. It turns on Allow browser too when that is off, and says so. |
| `scripts-off` | Allow scripts in pages is off | The switch, with the setting's warning. |
| `browser-hidden` | A screenshot of a page that isn't on screen and gave no picture, which is rare (a page that hangs) | **Show browser**: opens the session and its panel, and tells the agent to try again. |

Main and the bridge answer with `blockedResult(code)`, whose text tells the agent that only you can fix it. A running session has the tools already, so nothing restarts. The exception is a session started while the browser was off: it has no `browser` server, so nothing is stopped and there is no card. It gets the tools when it is resumed. A `seshboard://open` link with the browser off has the same switch on its notice, and opens once it is on.

### A hidden page keeps running

A session's page is parked off screen while its panel, its session or the window isn't shown. Measured in Electron 44 on macOS (a 50 ms timer, over two seconds): on screen a page gets 120 animation frames and 40 ticks; parked, or in a hidden or minimized window, 0 frames and 2 ticks, its transitions never end, and a page that was never on screen doesn't get the clicks sent to it. A window that is only covered by another is not slowed. So an agent could click a dialog's button and the dialog never went away, until you opened the panel.

`AgentPages` (`main/agentPages.ts`) turns that off for a page an agent works in: `setBackgroundThrottling(false)` at each of its calls, until two minutes after the last one (`AWAKE_MS`), and again after each load, since a load can start a new renderer process with Chromium's default. Your own tabs stay slowed.

A parked page draws nothing to copy, at any speed. For a screenshot it moves into the window for 17 seconds (`DRAWN_MS`), too faint to see and out of the pointer's way (`data-web-preview-faint`, `pagePlace.ts`), at the size it has while parked: the one it last had in its panel, so its layout stays as you leave (800x600 for a page that was never shown, or not since it was dropped to save memory, and never larger than the window). When the agent clicks, types, presses a key or runs a script before that, the page goes back first: a dropdown's menu is a window of its own, which you would see. Calls can overlap, so a click and a picture in one session take turns (`pictureTurns.ts`). The window runs at full speed for as long, which a hidden or covered one needs on Windows and Linux. Below is what this rests on.

### Watching a page that isn't on screen

Measured for the agent's browser on another computer (#551), where nobody has the panel open. The agent's `screenshot` and the picture another computer asks for ([The agent's page](remote-access.md#the-agents-page)) use it, live (`main/pageWatches.ts`, `main/pageStream.ts`) or as a picture. `scripts/offscreen-page-probe.mjs` puts a page in a small window and asks for its picture, a stream of frames (DevTools' `Page.startScreencast`), a click and a key. Electron 44.5.1, macOS on a Mac, Windows and Linux on GitHub's runners:

| The page | The window | macOS | Windows | Linux |
|---|---|---|---|---|
| Parked at -100000px, as now | Any | Nothing | Nothing | Nothing |
| In the window at 0.1% opacity | Shown | Yes | Yes | Yes |
| The same | Behind another window | Yes | Yes | Only with the window awake |
| The same | Minimised | Yes | Only with the window awake, first frame after 1 s | Not known (the runner has no window manager) |
| The same | Hidden | Yes | Only with the window awake | Only with the window awake |

- **Awake** is `setBackgroundThrottling(false)` on the window's own contents. On the page alone (`AgentPages`) it isn't enough on Windows and Linux. In the rows with the window awake the page was awake too, so both stay so while someone watches. Keep the window awake on macOS too: a page in a view that is really hidden isn't drawn there either.
- **Yes** is a first frame in about 30 ms, then 17 of 18 changes in a second. A change mostly arrives within 30 ms, sometimes after 300 ms.
- **Clicks and keys** reach a page that is awake in every case, parked too. The window never took the keyboard.
- **Not behind the app** (`z-index: -1`): the app's own surface lets a page shine through. At 0.1% opacity it can't be seen, and `pointer-events: none` keeps it out of your clicks.
- **A page without a background** streams black, since Electron makes a `<webview>` see-through. The browser's pages are opaque (`transparent: false`, `guardPreferences` in `webPreviewRules.ts`), so they are white, or dark where the page says so. `Emulation.setDefaultBackgroundColorOverride`, which the script uses, does nothing for a page that was drawn before.
- **A reader that falls behind** loses changes: Chromium holds three frames until they are acknowledged and drops what comes then, also the last change before the page stands still. `PageStream` stops the stream and starts it again when more than one waited, which gives the page as it is. Starting without the stop gave nothing in 13 of 267 rounds, with it in 0 of 438. Acknowledging each frame at once took half a processor core for a page that moves all the time.
- **One DevTools connection per page**, which the stream, `network`, a screenshot, a page an agent clicked in (`FocusedPages`) and a page that comes back from another window share (`main/pageDebugger.ts`).
- **A single `Page.captureScreenshot`** works there too, except in a minimised window on Windows, within the second it was given. That background setting does nothing for it.

On a Mac that was locked before the script started, Chromium didn't slow the window at all (`host` stays `visible`), so that says nothing about a slowed one. The macOS column is from before the script printed `host`. Not measured: a screen locked meanwhile, or locked on Windows and Linux, a display that sleeps, a computer without a display. Run the script there with `--wait=30` and lock the screen meanwhile. Run it again after an Electron upgrade.

## Files in the browser

A file on this computer opens in the browser like a web page: a path or a `file:` address typed in the address bar (`readAddress` hands it back as `{ file }`), **Open in Seshboard browser** on a link to a page or a picture (`opensInBrowser`) and in an HTML preview's toolbar (whose sandboxed frame runs no scripts), and the agent's `open` with a path or a `file:` address. A link from another app (`seshboard://open`) still only opens http and https.

- **Never as `file:`.** Main serves files on its own scheme, `seshboard-file://<tag>/<path>` (`packages/protocol/src/localFiles.ts`), registered as standard and secure (`registerSchemesAsPrivileged`, so relative links resolve and `fetch` of the page's own files works) and handled in every browser profile's partition (`guardPartition`, not a canvas's). `webPageUrl` takes these addresses, so a file page stays in its tab, opens links in tabs and gets the agent's tools like a page on this computer (`siteOf` is null for it: no site card).
- **The tag.** The first 32 hex characters of HMAC-SHA256 of the file's folder, under a secret main makes once in the app's folder (`local-file-pages.key`, `localFilePagesSecret`). Only main makes addresses (`LocalFilePages.pageFor`, through `browserFilePage` for the renderer). A request is served only when its tag is that of a folder the file is in, checked from the file's folder up, and the file with links followed is still inside that folder (`fileFor`): a page reaches its own folder and what is under it, never a parent or another folder, and no page can make an address for a file it wasn't given. A folder opens its `index.html`. Responses are never cached, so a reload shows what the agent just wrote.
- **Its own origin.** Each folder is an origin, the same on every run (the secret is kept), so a page's `localStorage` stays and two folders never share it.
- **Shown as the file.** The address bar shows the path (`shortUrl`), a copy takes the `file:` address (`copiedAddress`, Copy address), and Open in default browser opens the file in the system's browser (`browserFileExternal`, pages and pictures only, never a program the system would run).

## A session's browser in its own window

A session's Browser panel can move to a window of its own (a browser window, `?browserpopout=<id>`), to put on another display while the session stays where it is: **Pop out browser** in the panel's toolbar (in ⋯ when the toolbar is narrow) and in the palette.

- **Pages keep your place.** A `<webview>`'s page can't change windows, so it loads again. Before it goes, its window has main keep its navigation history (`keepPagesForMove`, `keepBrowserPages`), which holds each entry's scroll position and form text. The tab's next page says which tab it is for (`webpreferences="seshboardTab=…"`), and main restores the history into it in place of its first load (`navigationHistory.restore`, only possible before anything loaded). It stays in main's memory for at most an hour, never reaches a window, only comes back in the same browser profile and at the same address, and goes when site data is cleared or a profile is reset. Chromium takes a restored page, and what it fetches while it loads, from its cache without asking the server, so the page's cache is off until it is loaded (`Network.setCacheDisabled`, through `pageDebuggers`): it would show older data than before the move. What a frame from another site fetches still comes from the cache, because that frame is a debugger target of its own. Clearing the cache instead takes seconds in a well-used profile, and a reload after the restore loses the typed text. Lost: what is in password fields, session storage, what a page keeps in memory, and what you typed in the last second or so (Chromium saves form text about once a second, and later in a tab behind). Only a tab with a live page has something to keep. The first Back or Forward inside a single-page app after a move loads its document again, from the cache. A page that moves again before its own history has the typed text passes on that entry as it was given (`pageHolds`), which main drops a minute after the page is there.
- **Tabs move, pages load again.** Every tab goes, with its pin, name, browser profile, zoom, phone width and place, and the one in front (`browserHandoff.ts`, pure). The session's window drops them (`takeOut`), main keeps the last list the browser window reported (`browserPopoutTabs`, in memory) and hands it back when the window goes (`browserReturned`): Move back opens the panel on them, the close button only puts them back, the last tab closing puts back none. Like pop-outs, browser windows close with the main window and don't come back after a restart.
- **While it is out.** Every window knows which sessions' browsers are out and how many tabs each has (`useBrowserPopouts`, `onBrowserPopoutsChanged`): the rail's Browser button keeps its count and brings the window to the front, and so do ⌘⇧B, the palette's Open browser and links in the conversation (`open` and `toggleWebPanel` call `popOutBrowser`, with the address). Quote in message and Add element to message go to the session's window through main (`browserToMessage`).
- **The last tab.** Closing it closes a browser window. In the session's panel it leaves an empty New tab instead (`closePanelTab`), in the closed tab's browser profile, and the next page opened takes its place; only the panel's × and its toggle close the panel. The Browser view shows **No page selected**.
- **Pinned tabs** are saved by the browser window while they are there (`useBrowserTabsSync` with `browserPopoutSession`, no restore); the main window doesn't take their leaving for a close (`browserElsewhere`).
- **Agents** work in the browser window: main's `windowFor` asks it first.

## Browser profiles

A browser profile is a separate store for pages: cookies, local storage, IndexedDB, service workers, the caches and its own history, so one web app can be used under several accounts side by side. In code, Settings and docs they are always *browser profiles*: *Profiles* (Settings › Profiles) are Claude's logins. Inside the browser's own menus, "profile" alone is fine.

- **Partitions.** Each profile is one Electron partition, `persist:browser-<uuid>` (`browserProfilePartition` in `packages/protocol/src/webPreview.ts`). The built-in **Default** profile has no row and keeps `WEB_PREVIEW_PARTITION`, so logins from before profiles stay. Main accepts exactly those two shapes (`isBrowserPartition`, used by `webviewAllowed`), so it never needs the database, and guards a profile's session (permissions, downloads, certificates: `guardPartition` in `main/webPreview.ts`) the first time one of its pages attaches. `browserAgent.ts` accepts a page in any guarded session (`isBrowserSession`), and the favicon fetch uses the page's own session.
- **Rows.** The engine keeps them in `browser_profiles` (migration v63, kept on a rebuild): name, colour (the Claude profile palette), project root or null for everywhere, position. `browser_tabs.profile_id` keeps a pinned tab's profile (null: Default), and `browser_history` is keyed by (`url`, `profile_id`), with `''` for Default. Requests: `browser.profiles.list/create/update/delete/reset`, and every window hears `browser.profiles.changed`. Names are unique wherever two profiles would both be offered, without case, and "Default" is taken (`browserProfileNameClash`).
- **Tabs.** A tab keeps its profile for life (`BrowserTab.profileId`); its `<webview>` gets the partition when it is made. A tab in a profile shows its colour (`ProfileMark`). The ⌄ next to the new tab button (and a right click on it) opens a tab in a profile; a tab's menu has **Open in other profile** (the same address in a new tab) and **Reset profile…**. The toolbar's switcher (`ProfileSwitch`, right after the address bar, `data-browser-profile-switch`) shows the tab's profile as its dot and name (a person icon for Default; the dot only in a narrow toolbar), and its menu moves the tab to another profile: as a tab keeps its profile, `switchTabProfile` puts a new tab with the same address, name, place, pin and zoom in its place and drops the old one. Its menu also has Reset profile…, and Browser profiles… (New browser profile… while there are none). A session offers its project's profiles and the ones for everywhere; the Browser view offers all of them.
- **Reset and Delete.** Reset asks what to forget (logins and cookies, site data, cache, history), all ticked. The window first holds the profile's pages off (`useWebPreview.suspend`, so none writes back), main clears the partition (`resetBrowserPartition`, `partitionClearing`) and forgets pages on their way to another window, the engine forgets the history, and the pages load again. Delete closes the profile's tabs, clears everything and removes its row, pinned tabs and history. The empty partition folder stays on disk: deleting is only ever to the Trash, for session files (`trashGuard.ts`).
- **Clear data.** Clear data for this site… works in the tab's profile; Clear all browsing data… clears every profile.

## Passkeys

There are none on macOS and Linux, and pages are told so (#322). Electron 44.5.1 has no window for passkeys, PINs or phones, so Chromium leaves a request that nothing can answer waiting until the page's timeout. What Electron can do there:

| Asked for | macOS and Linux |
|---|---|
| Touch ID, iCloud Keychain | No. Touch ID needs `app.configureWebAuthn` and a keychain entitlement, and gives passkeys for this Mac only. iCloud Keychain needs an entitlement Apple gives to browsers. |
| A phone (hybrid), Bluetooth, NFC | No. |
| Signing in with a passkey on a USB security key (no `allowCredentials`) | No. The key wants its PIN, which Electron can't ask for. A key with a fingerprint reader gets further, but then needs a `select-webauthn-account` listener, and the app has none. |
| A USB security key as second factor (`allowCredentials` with `usb`, or without transports) | Yes, by a touch of the key. |

`noPasskeys` (`apps/desktop/src/preload/noPasskeys.ts`) refuses at once, with the `NotAllowedError` of a cancelled request, what can't work, and answers that there is no conditional passkey sign-in. It leaves the rest to Chromium, so a second factor that no key answers still waits, and so does making a passkey that could go on a key. It decides only on what the page asks, never on whether a key is plugged in, or a page could find that out. On Windows the system shows its own passkey window, so nothing changes there (`lacksPasskeys`).

- **It is a preload** (`page.ts`) of each partition, the only way to run before a page's scripts, in the page and in its sign-in windows. Chromium's own switch (`disableBlinkFeatures: 'WebAuth'`) would take security keys away too. The preload gives the page nothing.
- **Not in frames.** A frame that asks for a passkey still waits. From another site it can only ask with `allow="publickey-credentials-get"`: Chromium refuses the others. Preloads run in frames only with `nodeIntegrationInSubFrames`, and Electron then sends main's whole environment to the process of every frame, ads' too, and gives it a way to send to main. That is too much for a rare case. A `Permissions-Policy` header for frames would take their security keys away.
- **The page's own process has both already**, with or without a preload (measured on 44.5.1). Page scripts can't reach either, only a page that broke out of its renderer. `refusePages` (`ipcSenders.ts`) makes every `ipcMain` handler refuse a page of the browser. It doesn't cover Electron's own channels, so it does nothing about the environment.
