# Privacy policy

_Seshboard browser extension. Last updated 2026-12-15._

## Short version

The extension sends what you choose to the Seshboard app on your own computer, and nowhere else. It makes no network
requests and stores nothing persistently. You can send a one-time copy or share a live tab with a session.

## What it reads

- **Share this tab** lets the chosen session's agent see the site and request the page title, visible
  text, headings, links, buttons and textarea drafts without pressing Send. Results can go to the agent's provider.
  Choose one existing session or start a new one. A new session gets access only when you start it.
  **Read only** is the default. **Full control** also lets the agent click, type, press keys, submit forms as you
  and open new tabs. The agent cannot read or control those new tabs unless you share them separately.
  This can send information to the website or change your account. Stop sharing from the extension. Navigation,
  closing the tab, disconnecting and ending the session also stop sharing.
  The browser may save or sync tab groups, including the short session title or identifier in the group name.
  Group membership never grants access, and restoring a group does not restore sharing.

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

Nothing. It keeps no history, no settings and no data in the browser's storage.

## What it does not do

- It sends nothing to the developer or to any other server, and makes no network requests of its own.
- It has no analytics and no tracking.
- It loads no code from outside the package.

## Contact

Questions or problems: https://github.com/estruyf/seshboard/issues
