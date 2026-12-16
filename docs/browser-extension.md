# Browser extension

The browser extension (`apps/browser-extension`) sends what you look at in Chrome, Edge, Brave or Firefox to a Seshboard session. **Send once** puts a copy in the message box. Nothing from that copy goes to the agent until you press send.

For **Share live**, enable [browser control](browser.md#agents-in-the-browser), then right-click the page and choose **Seshboard → Share this tab…** or open the toolbar popup. Check the site, pick an existing session or **New session for this page** and choose an access level. Once shared, sending a copy to another session does not change who has access.

For a new session, the extension shows WAIT and opens New session in Seshboard. Write your first message and start within five minutes. Only this start gets the tab, not another session in the same folder, a link or a queued prompt. Dismiss the notice to start without sharing. Preparing another tab for New session in that window replaces the pending one. Share additional tabs after starting.

- **Read only** (default, READ badge): the agent can request live text and textarea drafts without you pressing send.
- **Full control** (FULL badge): the agent can also click, type, press keys, submit forms, open a new tab in the same browser window and run scripts with browser permission. Page controls that require trusted browser input may not respond. The extension does not offer password or file fields as targets.

Ask the agent to “Read the example.org tab”. `read` and `snapshot` accept a unique shared hostname as `sharedTab`. When several shared tabs match, use the specific ID from `shared_tabs` instead. Actions always require the ID.

In Chrome or Edge, **Network inspection** starts automatically when a Full control share becomes live, including when a draft starts, a Read only tab is upgraded or an agent-opened tab joins the share. Chromium requires the `debugger` permission at installation and displays a debugging banner during inspection. Repeat the interaction without reloading and ask “Which requests failed in my shared tab?” `shared_network` lists the last 60 matches out of 100 recent HTTP requests (method, origin and path, status and type). It omits query strings, headers and captured bodies. A `filter` matches part of the address. With `get: "/api/health"` instead, it makes a same-origin GET without credentials or redirects and returns the status and up to 16 KiB of text or JSON. Neither feature needs **Allow User Scripts**.

Switching to Read only, ending the share or cancelling in the browser banner stops inspection and clears the log for that tab. Firefox does not have the Chromium debugger API.

**Full control** includes scripts without per-script review. Chrome and Edge show a debugging banner during a script. The debugger detaches afterwards unless Network inspection is already on. Scripts alone do not start network logging. Firefox uses `userScripts.execute` with document targeting instead. Click **Grant browser access for scripts** if Firefox needs site or script permission. Seshboard's **Allow scripts in pages** only controls the built-in Browser panel.

`shared_script` checks the site as usual. Switch to Read only or stop sharing to prevent future scripts. Scripts run in an isolated world on the original document. They can change the DOM but do not see the page's JavaScript globals. Use a final expression or an async IIFE. The script limit is 20,000 characters and results are truncated at 24,000 characters. No offset is supported.

Ask the agent to “Open https://example.org in a new tab in the browser window of my shared tab”. `open` with `sharedTab` checks the destination site, then `tabs.open` opens it in the session group. Without `sharedTab`, `open` still uses the built-in Browser panel.

Under **Full control**, enable **Share tabs the agent opens** to give the same session Full control of these new tabs. The browser asks for optional HTTP and HTTPS site permissions because `activeTab` does not transfer and the next site is unknown. Only the tab created by an approved open on its requested origin can join automatically. The engine binds a new ID to that pending request once. A redirect to another origin, a slow load or missing permission leaves the new tab for manual sharing. Turning the option off affects future opens. Stop sharing all in Seshboard to revoke the session's existing grants.

Chrome and Firefox put shared tabs in a named **Seshboard** group per session in each window. Pinned tabs and tabs already in a group stay where they are. Moving a tab into or out of a group does not change access. Check the READ or FULL badge, not the group, to see whether a tab is shared. Sharing also works if grouping is unavailable.

The strip below the session header shows how many tabs are shared and highlights Full control. Hover over it to see each site's access level. **Stop sharing** (or **Stop sharing all** for multiple tabs) ends access for this session without closing any tabs. To stop just one tab, use its extension popup, navigate away or close the tab. Use the popup to change its level or bring its session to the front.

The background connection owns `tabs.share` and `tabs.stop`. The agent's `shared_tabs` lists only that session's IDs, origins and modes. Calls with `sharedTab` go through the usual site check, then a `tabs.read` or `tabs.act` event to that connection only. The extension checks the original document and mode and replies with `tabs.result`. Only control mode returns element refs, valid until the next snapshot. Disconnecting, ending the session or disabling browser control revokes shares and cancels pending calls. This does not undo code already run. Reload the page to clear script timers and listeners.

[← Back to the README](../README.md)

## The connection

A browser extension can't open the engine's Unix socket, and a port on `localhost` would be open to every page. So the extension talks to a **native messaging host**: a small program the browser starts for it, and only for it, over stdin and stdout.

1. **Settings › Extensions › Browser extension › Connect browsers** (`browserExtensionHost` in the bridge, `main/browserExtensionHost.ts`) writes the host to `<app data>/browser-extension/`:
   - `host.mjs`: the host (`src/browserHost/`, built as `out/main/browser-host.js`). It imports nothing but Node, so the copy runs on its own, also after an AppImage's mount is gone.
   - `host.json`: the `engine.json` files to try (this app's first, then the installed app and a dev build) and how to open Seshboard (`open` on the bundle, or the binary; none for a dev build).
   - `seshboard-host.sh` (`.bat` on Windows): runs `host.mjs` with Seshboard's own binary as Node (`ELECTRON_RUN_AS_NODE`).
   - `chromium.json` and `firefox.json`: the manifests, named `app.seshboard.companion`, which let in only the extension's ids (`BROWSER_EXTENSION_IDS` in `companionConstants.ts`).
2. Each browser found on the computer gets the manifest in its own folder (`~/Library/Application Support/Google/Chrome/NativeMessagingHosts`, `~/.mozilla/native-messaging-hosts` and the others in `browserTargets`). On Windows a key under `HKCU\Software\…\NativeMessagingHosts` points at it instead. Once installed, the files are written again at each start, since the app may have moved.
3. The extension calls `runtime.connectNative('app.seshboard.companion')`. The host reads `engine.json`, connects to the socket and says `hello` with the token and `client.name: 'browser'`. The token never reaches the browser.
4. Then it passes companion messages both ways, each in a native messaging frame: `{ type: 'wire', message }`. It reports its own state as `{ type: 'status', state }` (`connecting`, `connected`, `not-running`, `incompatible`), and takes `{ type: 'launch' }` to open Seshboard. While Seshboard isn't running it answers requests with `NOT_RUNNING` and looks again every 2 seconds.

Chrome drops a host that sends a message over 1 MB, so the host never does: a response that large becomes a `TOO_LARGE` error.

**Disconnect** removes the manifests that point at this app's host, the registry keys on Windows, and the folder.

## Messages

The extension uses the companion contract (`packages/protocol/src/companion.ts`), through `@seshboard/protocol/companion-client`:

| Request | What the extension uses it for |
|---|---|
| `sessions.list` / `sessions.watch` with no folders | Every session the sidebar lists: the badge (sessions waiting for you), the popup's list, and the session on screen in Seshboard (`focused`). |
| `projects.list { url }` | The projects, most recently active first, and `matched`: the project whose GitHub remote that page is on (`github.com/owner/name/…`, through `findCheckout`). |
| `context.add` | The selection and the page as `text` items with `source: 'page'`, console errors with `source: 'console'`, and a screenshot in `images` (added to the message box as Attach images adds them), to a session or to New session on a project. |
| `session.reveal` | A click on a waiting session in the popup. |

`companion.status` counts browsers (`browsers`) apart from editor windows (`clients`), by the name each client said in `hello`.

## The extension

Built with [Extension.js](https://extension.js.org/), React and Tailwind, from one source for Chromium (Manifest V3, a service worker) and Firefox (Manifest V3, a background script). Pure logic (the items, the targets, the badge) is in `src/lib/payload.ts`, with tests next to it.

- **Right-click › Send “…” to Seshboard** (on a selection), **Send page to Seshboard** and **Start session from this page** show a panel on the page (`lib/pageDialog.ts`): what goes, and a search over where it goes, starting on the session on screen in Seshboard (Send) or New session in the page's project. Enter or **Add to Seshboard** adds it, Esc closes it. When Seshboard isn't running or the browser isn't connected, the panel says so (with **Open Seshboard** when it can).
- The panel is injected with `scripting.executeScript({ func, args })` through the `activeTab` the right-click gives, so it needs no access to other sites. The function is copied into the page on its own: it uses nothing from outside its body, draws in a shadow root, and asks the background script with `runtime.sendMessage` (`DIALOG_MESSAGE`). Extension.js bundles a file injected with `files` as a classic script without calling it, so the panel is not one.
- **The popup** lists the sessions waiting for you, then what to send (Selection, Page address, Screenshot, Console errors) and where: a picker with a search field over the sessions, then New session in each project, the page's own first.
- **Screenshot**: `tabs.captureVisibleTab` as a JPEG when you tick it (through `activeTab`), sent in `images`.
- **Console errors**: on `localhost` and `127.0.0.1` only, two content scripts run from the start of the page. `content/console-main.ts` runs in the page's own world and records `console.error`, uncaught errors, unhandled rejections and failed `fetch` calls. `content/console-bridge.ts`, in the extension's world, keeps the last 50 and gives them to the popup. The browser's own network errors (`net::ERR_…`) are not seen: only the debugger API reaches those.

It asks for `nativeMessaging`, `contextMenus`, `activeTab` (the tab you invoked it on: its selection and screenshot), `tabGroups` (to name and color session groups) and `scripting` (to read that selection and show the panel). Its static content scripts run on local pages only. Optional site access for agent-opened tabs is described above.

## Developing the extension

Run `npm run demo:browser` and open [the local order desk](http://127.0.0.1:4329/). Follow the prompts on the page to try Send once, Read only, Full control, scripts, network inspection and a second shared tab. **Run checks** makes real local requests: stock returns 200 and shipping deliberately returns 503. The health endpoint reports a queue of 7. **Reset desk** restores the sample without navigating away from the shared document. Stop the server with Ctrl+C.

```bash
npm run dev -w @seshboard/browser-extension          # Chrome, with a profile of its own
npm run dev:firefox -w @seshboard/browser-extension  # Firefox
npm run build -w @seshboard/browser-extension        # dist/chrome and dist/firefox
```

First press **Connect browsers** in Settings › Extensions › Browser extension of the Seshboard you run (`npm run dev` writes to `Seshboard Dev`). Chrome reads a user's native messaging hosts from its profile folder, and Extension.js runs Chrome with a profile of its own, so `npm run dev` copies the manifest there first (`scripts/dev-host.mjs`). Firefox reads one folder for every profile.

If the installed app and Seshboard Dev are both running, connect browsers in **Seshboard Dev** before starting the Chrome extension. If Chrome already connected to the installed app, restart `npm run dev -w @seshboard/browser-extension` after connecting in Dev. Reloading the popup alone does not change the background connection.

The Chromium id comes from the `key` in `src/manifest.json`, so a build loaded unpacked keeps it. The store gives the published extension an id of its own: add it to `BROWSER_EXTENSION_IDS.chromium` before the first store release, and leave `key` out of the store's build.
