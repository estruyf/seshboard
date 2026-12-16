# Privacy policy

_Seshboard browser extension. Last updated 2026-12-15._

## Short version

The extension sends what you choose to the Seshboard app on your own computer. You can send a one-time copy or share a live tab with a session. The optional controls below let agents interact with websites and make requests.

## What it reads

- **Share this tab** lets the chosen session's agent see the site and request the page title, visible
  text, headings, links, buttons and textarea drafts without pressing Send. Results can go to the agent's provider.
  Choose one existing session or start a new one. A new session gets access only when you start it.
  **Read only** is the default. **Full control** also lets the agent click, type, press keys, submit forms as you
  and open new tabs. **Share tabs the agent opens** is optional. It requests browser access to all HTTP and
  HTTPS sites because the next site isn't known yet. The extension uses that permission to give the same session
  Full control of tabs it opens through Seshboard on the approved site, not other tabs in the browser group.
  Without it, share each new tab separately. Disabling the option affects future opens, not existing shares.
  You can revoke the browser permission in your browser's extension settings.
  This can send information to the website or change your account. Stop sharing from the extension. Navigation,
  closing the tab, disconnecting and ending the session also stop sharing.
  The browser may save or sync tab groups, including the short session title or identifier in the group name.
  Group membership never grants access, and restoring a group does not restore sharing.

- **Network inspection** starts automatically on each Chromium tab shared with Full control, including automatically shared tabs. Switch to Read only or stop sharing to end inspection. The extension keeps up to 100 recent request methods, origins, paths, types and statuses in memory until inspection ends. Paths may contain personal data. It does not keep query strings, headers or captured bodies. The agent can also make GET requests to the same origin without cookies or redirects. Request lists and up to 16 KiB of text per GET can go to the session and its provider.

- **Full control** includes running JavaScript without per-script prompts. Firefox requires user script and site permission. Scripts can read or change the page, make requests and send data. Results go to the session and may go to its provider. Stopping a share does not undo a script or stop its timers. Reload the page to clear them.

- **The page you invoke it on**, when you right-click it or open the extension on it: its title and address, and the
  text you selected.
- **A screenshot** of the visible part of that page, only when you tick Screenshot.
- **Console errors on pages you run on your own computer** (`localhost` and `127.0.0.1`): `console.error` calls,
  uncaught errors, unhandled promise rejections and failed `fetch` calls. They stay in that page, at most the last 50,
  until you tick Console errors and add them. The extension reads no other site's console.

## Where it goes

To the Seshboard desktop app on the same computer, through your browser's native messaging, a channel between the
extension and a program on your computer. For one-time copies, Seshboard puts it in a session's message box. Nothing goes to Claude, or
anywhere else, until you press send in Seshboard. What Seshboard does with a message you send is covered by Seshboard
and by Claude Code, not by this extension.

The extension also asks Seshboard for your sessions and projects, to show where you can send and which sessions wait
for you. That list stays in the extension's memory while it runs.

## What it stores

The extension remembers Send once or Share live locally in this browser profile. It does not save page content, scripts, sessions or tab grants there. The browser manages its own site permissions.

## What it does not do

- It sends nothing to the developer for analytics or tracking.
- It has no analytics and no tracking.

## Contact

Questions or problems: https://github.com/estruyf/seshboard/issues
