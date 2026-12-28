# Blocked notice

When a setting, a hidden panel, a login or another computer stops something, Seshboard shows the one thing that fixes it, right where it was stopped. An agent's tool call gets a card in the conversation, under the call. Something you did yourself (a message, a link, a clone) gets the same fix on the error it shows.

`packages/protocol/src/blocked.ts` is the one place that knows every reason (`BLOCKED_CODES`) and its fix (`blockedInfo`: the title, the switch or button, what it allows, and what it needs). Nothing reads the words of a refusal.

## The reasons

| Code | Stopped by | The fix | Where it shows |
|---|---|---|---|
| `browser-off` | Allow browser or Allow Seshboard to control the browser is off | The switch. It turns on Allow browser too when that is off, and says so. | Card |
| `scripts-off` | Allow scripts in pages is off | The switch, with the setting's warning | Card |
| `browser-hidden` | A screenshot of a page that isn't on screen and gave no picture | **Show browser**: opens the session and its panel, and tells the agent to try again | Card |
| `agents-off` | Let agents work across computers is off here | The switch | Card, and the message box for `@companion@computer` |
| `refused-there` | A setting on the other computer (`about.fix`, one of `THERE_FIXES`) | None from here: it names the computer and the setting there, with **Try again** | Card, and the message box |
| `sign-in` | A provider profile isn't signed in | **Sign in**: the profile's own sign-in, in a terminal | Card, the message box and New session |
| `clone-off` | Clone from GitHub is off | The switch, which asks for the folder first when there is none | The clone form and dialog, and Clone here in Sync |
| `links-off` | Allow browser is off and a `seshboard://open` link came in | The switch, which then opens that link | The link's notice |

A session tool's reasons have `about`: the computer, the companion or the profile it is about. That is shown, so it is short, and it makes the reason its own: two computers have two cards.

## The rules

- **Only you can fix it.** The switches change settings through the app's own window: the preferences' IPC, `remote.configure`, `projects.setCloneSettings` and `providers.signIn`. No tool of an agent and no request of a paired phone or computer reaches those (`blocked.test.ts` checks that). What another computer refuses can only be changed there.
- **One card per reason.** `blockedNotices` reads the transcript: a reason's card sits under the last call it stopped.
- **It follows the setting.** `blockedState` says how a card shows. A setting's card folds to a line ("Scripts in pages turned on · 12:04") wherever the setting was turned on, and opens again when it is turned off. The line opens on the switch. A login's card follows the provider's own status, asked again when the sign-in's terminal ends. Another computer's setting isn't known here, so its card folds once you use Try again, and opens again if the agent is refused again.
- **No restart.** **Try again** sends the agent a message (`session.send`, read at its next step while it works). On something you did yourself, the button does it again ("Send again", "Open the link").
- **Elsewhere.** A companion's job thread has the same card. A session on another computer, and the phone, say what to do on that computer and have no switch.

## How a reason gets there

**An agent's call.** The refusal carries `blocked` next to its text: `blockedResult(code)` for a `browser` call, `blocked` on an `OrchestratorToolResult` for the `seshboard` and `orchestrator` tools (`orchestrator/refusedCall.ts`). Not every agent keeps an MCP result's structured parts in its transcript (Claude Code and Vibe keep only the text), so the servers write the code after the text as a marker, with what it names as a query string: `[seshboard:blocked refused-there computer=mystic&fix=message]` (`markedText`). The apps read the marker only on results of Seshboard's own tools, each server only its own codes (`blockedOf`), and take it out of what they show (`withoutMarker`). Any other marker in a result is taken apart, so a page or another session's words can't draw a card.

**Something you did.** The `RpcError` has `blockedDetails(reason)` as its details, and the app reads it with `blockedIn(error)`. `BlockedError` (`components/blocked/BlockedFix.tsx`) shows it in place of the error's sentence.

**Another computer.** Its refusal comes as a sentence. To know which setting it was, the engine asks that computer what it allows this one (`agents.policy`) and works it out the same way that computer does (`reasonThere`, `agentPolicy.ts`). So it also works with an older Seshboard there. When that policy allows the call, it was something else, and there is no card.

**A login.** A provider says in its own status that only its login is missing (`needsSignIn`). Copilot, Codex, Antigravity and Mistral Vibe all do.

## Adding a reason

1. A code in `BLOCKED_CODES`, in the group of who may carry it: the browser's tools, the session tools, or only your own errors.
2. Its words and its fix in `BLOCKED`, or in `blockedInfo` when it names something.
3. The code where it is refused, as above.
4. For a new setting: its switch in `switchSetting` (`BlockedFix.tsx`) and how to know it is on in `useFixed` (`blockedStore.ts`).
