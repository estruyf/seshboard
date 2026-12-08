# The Simulator panel

How Seshboard shows an iOS Simulator or an Android emulator beside a session, and lets the agent use it. "Simulator" covers both: Seshboard already says "device" for paired phones, other computers and device sync. Read this before you change `packages/engine/src/simulator/`, the `simulator` agent tools or the Simulator panel.

## SimDeck

[SimDeck](https://github.com/NativeScript/SimDeck) (MIT, by NativeScript) reads a simulator's screen, sends taps, swipes, typing and buttons, and reads the accessibility tree. Seshboard runs one pinned version (`SIMDECK_VERSION` in `simulator/helper.ts`) and nothing else:

- **Download on first use**, into `<dataDir>/simulator/simdeck/<version>/`, checked against the SHA-256 written in `helper.ts`. A file that doesn't match is removed and never run. macOS gets the universal binary from SimDeck's GitHub release (signed and notarized by nStudio). Windows and Linux (x64) get theirs out of the npm package, until the releases carry them (NativeScript/SimDeck#96). Other platforms have none: `helper.status` is `unsupported`.
- **A child of the engine:** `simdeck-bin service run` on a free loopback port, with a token of ours (`--access-token`) and its state in `<dataDir>/simulator/simdeck-home` (`SIMDECK_HOME`). It never registers SimDeck's LaunchAgent. It stops with the engine. Its output carries the token, so it is kept in memory for error messages and never written to Seshboard's log.
- **SimDeck 0.2.1 still writes `~/.simdeck/service.json`**: it reads `SIMDECK_HOME` only from NativeScript/SimDeck#97 on.
- **Retry:** when SimDeck fails to download or start, or stops by itself, it is tried again after a minute, then two, four, up to half an hour. A download that doesn't match its checksum is not tried again until the app restarts. A download that stalls for 30 seconds is given up. Android input never waits for a download: it goes through adb meanwhile.
- **Its environment** is only what it needs (`simdeckEnv`: PATH, HOME, the temporary folder, Xcode's and Android's variables), never the user's API keys.

Why SimDeck and not T3 Code's pair (expo-device-hub with agent-device) or our own helper: decision 0013 in the maintainers' notes, measured on 2026-12-08. In short: the fastest live view, one binary, Android on all three platforms, and it worked under Xcode 27's Device Hub. agent-device next to SimDeck does not work: after SimDeck sends input, agent-device's taps fail until the simulator restarts.

## Booting is Seshboard's

`SimulatorService` (`simulator/simulators.ts`) lists, boots and shuts down simulators itself, never through SimDeck:

- iOS: `xcrun simctl list devices available --json`, `simctl boot` and `simctl bootstatus -b`, `simctl shutdown`. iPhones and iPads only.
- Android: the SDK from `ANDROID_HOME`, `ANDROID_SDK_ROOT` or Android Studio's folder (`androidSdkPath`). `emulator -list-avds`, then `adb devices` and `adb emu avd name` for the running ones. A boot starts the emulator detached, without a window, with gRPC and shared video on, the flags SimDeck uses for its own boots (`emulatorArgs`), and waits for `sys.boot_completed`.

So a simulator outlives SimDeck and the engine, and one simulator is never booted twice at once: a double boot crashed the iOS Simulator's home screen in our tests (`once`).

## Without SimDeck

Android keeps working through `adb`: screenshots (`screencap`), taps and swipes (`input`, in pixels from `wm size`), typing and buttons. There is no tree. iOS gets screenshots (`simctl io screenshot`) and nothing else: input there needs SimDeck.

## One session per simulator

`SimulatorLeases`: a session holds a simulator from its first call on it until it ends, lets go, or leaves it alone for 30 minutes. Another session's call is refused with who holds it. The person can always take it back in the panel. In memory only.

## Agents in the simulator

Every agent Seshboard runs (Claude Code, Copilot, Codex) gets the `simulator` MCP server, the way it gets `browser`. It is on while Settings › Simulator › Allow Seshboard to control the simulator is (`Preferences.simulatorControl`), for sessions started or resumed after a change. A read-only pipeline step gets none, and Claude Code has the tools in `allowedTools` (`SIMULATOR_TOOL_NAMES`): none of them erases, uninstalls or changes permissions, so there are no permission cards.

**The tools** (`SIMULATOR_TOOL_SPECS` in `packages/protocol/src/simulatorTools.ts`):

| Tool | Does |
|---|---|
| `list` | The simulators: name, id, platform, OS, booted, and who uses it |
| `boot` | Boots one by name (any case) or id, or takes a booted one, and makes it the session's simulator |
| `install`, `launch`, `open_url` | An `.app` or `.ipa` (iOS) or `.apk` (Android), by full path. An app by bundle id or package name. A deep link or web address |
| `snapshot` | The accessibility tree as text, with refs |
| `tap`, `swipe`, `type`, `press` | By ref, or by x and y. `type` with a ref taps the field first. `press`: `home`, `lock`, `back` (Android) |
| `screenshot`, `logs` | The screen as a PNG. The last log lines |

**Refs and coordinates.** `snapshot` lists each element that has a label, identifier or value (and buttons and fields without one) as `[e12] Button "General" (x, y, width, height)`, indented by what it sits in (`snapshotView.ts`). The frames and the x and y of `tap` and `swipe` are in the tree's units: points on iOS, pixels on Android. The bridge keeps the refs and the screen's size of each session's last snapshot and turns them into the 0 to 1 `SimulatorPoint` the service takes (`pointOf`). A ref points at the middle of the visible part of its frame. A point outside the screen is refused with the screen's size, which catches a screenshot's pixels used as points. Without a tree, x and y count in the pixels of the last screenshot, on both platforms, and the bridge converts with its size; before the agent has seen a snapshot or a screenshot it is asked for one, because it can't say what x and y count in. `swipe`, `press`, `launch` and `open_url` drop the refs, so the next tap asks for a new snapshot. Without a tree (Flutter without semantics, React Native without accessibility labels, or no SimDeck) `snapshot` says so and points at `screenshot`.

**One session per simulator.** The bridge holds each session's current simulator (set by `boot`, dropped when the session ends). Every call takes the session's lease (`simulators.take`) and is refused with "<name> is in use by <title>. Use list to pick another." while another session holds it. Booting another one lets go of the first. The lease ends when the session closes or its Claude Code process fails (`catchUpOnInfo` in `engine.ts`; a Copilot or Codex session whose turn failed goes on, so `endsSimulatorUse` leaves it its simulator), and after 30 idle minutes. When a token's session id changes in place (a new `init`, a fork), the bridge moves the session's simulator and lease to the new id.

**The person takes it back** in the panel (`simulator.release` is `SimulatorService.takeBack`): the lease goes to a hold of theirs (`PERSON_HOLDER`), which no session can take. The session's next call is refused with "The person took <name> back in the Simulator panel. Ask them before you use it again, or use list to pick another.", and the bridge drops that simulator from the session. Input in the panel (`simulator.tap`, `swipe`, `type`, `press`) renews the hold, and five minutes without input end it.

**Turning it off.** The bridge asks the engine whether Settings › Simulator › Allow Seshboard to control the simulator is on at each call, so sessions that already run with the tools are refused too, with a sentence that says where to turn it on. A session's tokens are dropped when it ends.

**The path of a call.** The agent starts Seshboard's own binary run as Node (`apps/desktop/src/simulatorMcp/`, built as `simulator-mcp.js`), with the engine's socket and a token of its session in its environment. A call is one line of JSON over the socket (a Unix socket in a `0600` folder, a named pipe on Windows) to `SimulatorBridge` (`simulator/simulatorBridge.ts`), which finds the session by its token when the call comes (a fork changes it), takes the lease, and calls `SimulatorService` directly, not over RPC. The reply is text, and a picture for `screenshot`. Every result names the simulator it worked on, and text that comes from the app (labels, logs) is marked as data, not instructions.

**Without SimDeck** the service does what adb or simctl can: `install` (an `.ipa` needs SimDeck), `launch`, `open_url` and `logs` on both platforms, and everything on Android. An Android address goes through the device's shell, so it is quoted (`shellQuote`), and `open_url` on Android never goes through SimDeck, which passes it on unquoted (0.2.1) and an app id may only hold letters, digits, dots, dashes and underscores. iOS logs without SimDeck come from `simctl spawn log show`.

**Screenshots** go to the agent as SimDeck gives them: full-size PNGs, not scaled down. The answer says the size, and for iOS how many pixels make a point.

## Requests

`simulator.list` (with `setup`: Xcode, the Android SDK, SimDeck's state), `simulator.boot`, `simulator.shutdown`, `simulator.screenshot` (PNG in base64), `simulator.tree` (flattened, with the screen's size in the tree's units: points on iOS, pixels on Android), `simulator.tap`, `simulator.swipe`, `simulator.type`, `simulator.key` (`backspace`, `delete`, `enter`, `tab`, `escape`, the arrows: SimDeck's `key` action with the HID usage, or `adb input keyevent` on Android without it), `simulator.press` (`home`, `back`, `lock`), `simulator.helper.install`, and for the live view `simulator.stream.offer`, `simulator.chrome`, `simulator.rotate` and `simulator.panelInput` (see Live view). The agent tools don't use them: they go through the bridge. Points are 0 to 1 from the top left. Events: `simulator.changed` (the list, and `screen`, a simulator whose screen changed after input) and `simulator.helper`.

## Live view

With SimDeck running, the panel can show SimDeck's WebRTC stream instead of still pictures, and send input over its data channel instead of REST (a tap through REST took 2 to 5 seconds to show).

- **The engine proxies the offer.** The renderer makes the `RTCPeerConnection` (receive-only video, data channel `simdeck-control`) and sends its offer with `simulator.stream.offer { id, sdp, width, height, clientId }`. `clientId` stays the same for one screen across offers, so SimDeck ends that screen's earlier stream when it offers again. The engine posts it to SimDeck's `/api/simulators/{id}/webrtc/offer` with its token and answers with SimDeck's answer and the video's size. The token never reaches the renderer and SimDeck needs no CORS. Media goes straight from SimDeck to the renderer and stays on this computer (SimDeck answers with its LAN addresses, not 127.0.0.1).
- **The stream fits the screen box** (`streamConfig` in `simdeck.ts`, pure): 60 fps, SimDeck's `balanced` profile (1280 px on the long edge on iOS, 960 on Android) below 640 CSS pixels on the box's long edge, `full` above. The encoder is SimDeck's `auto`: `hardware` has no software fallback, so a Mac without a hardware encoder would get no stream.
- **Nothing leaves the computer.** SimDeck asks Google's STUN server when `SIMDECK_WEBRTC_ICE_SERVERS` is empty. `SimdeckProcess` sets it to a closed port on loopback (`LOCAL_ICE_SERVER`). The offer has host candidates, so SimDeck waits at most 250 ms for more before it answers. The renderer's peer connection has no ICE servers.
- **Input over the data channel skips the engine,** so it doesn't renew the person's hold by itself: the panel calls `simulator.panelInput` once per burst. `simulator.rotate` turns the simulator (SimDeck's `rotateLeft` and `rotateRight`). `simulator.chrome` gives the bezel (`chrome-profile` and `chrome.png`) for iOS, and null for Android, which has none, or when SimDeck can't read the profile.
- **Without SimDeck** `simulator.stream.offer` and `simulator.rotate` fail and `simulator.chrome` gives null: the panel keeps to still pictures and REST input.
- **The renderer** (`liveStream.ts`, `openLiveStream`): `new RTCPeerConnection()` with no ICE servers, a receive-only video transceiver with SimDeck's low-latency hints (`jitterBufferTarget` and `playoutDelayHint` at 0.001 s), the `simdeck-control` channel (ordered) and `simdeck-telemetry` (unordered, unused, as SimDeck's page opens it). It waits for ICE gathering (2 s at most), sends the offer with the screen box's CSS size and a `clientId` made once per mounted screen, sets the answer and plays the track in a `<video>` that fills the box with `object-contain`, the same letterboxing as the picture. `requestVideoFrameCallback` marks the first frame and each one after.
- **A still screen sends no frames.** After 2 s without one the panel asks for a fresh frame (`{"type":"streamControl","snapshot":true}`, as SimDeck's page does after 3 s), and again every 2 s. No frame for 5 s even so, or none within 10 s of the answer, is a stall.
- **Messages on the channel** (`liveInput.ts`, pure): touches `{type:'touch', x, y, phase}` with x and y 0 to 1 (`began`, `moved`, `ended`, `cancelled`), keys `{type:'key', keyCode}` with the HID usage (`SIMULATOR_HID_USAGE` in `packages/protocol/src/simulatorKeys.ts`, shared with the engine's REST `key`), and `{type:'home'}`. SimDeck's channel has no message for text, Back or Lock: those stay `simulator.type` and `simulator.press`.

## Known behaviour

- The first tree read on iOS right after an app starts can time out inside SimDeck (8 s). `tree` reads once more when the first answer is empty.
- The first screenshot after a boot waits for SimDeck to attach to the simulator, up to about 20 seconds.
- Without SimDeck, Android taps through adb use `wm size`, the portrait size: in landscape they land in the wrong place.
- On iOS SimDeck keeps one quality setting for all its streams: the last offer sets it, so two screens of different sizes share the size of the one that offered last.
- SimDeck's token is passed on its command line, where other programs on this computer can read it. SimDeck has no other way to take it yet.

## The panel

`apps/ui/src/components/simulator/`, a rail tool (`'simulator'` in `RAIL_TOOLS`, `PanelTab`) next to Browser, for every session on this computer. A session on another computer has none (`RemoteSessionView` passes `simulator: false`), since simulators are local. Open state is per session (`state/simulatorPanelStore.ts`, like Note); the list, the setup and the simulator each session picked are in `state/simulatorStore.ts`.

- **The list is asked for late.** `simulator.list` runs `simctl`, `xcodebuild` and `adb`, so nothing asks at startup. The panel, Settings › Simulator and Boot simulator… ask when they show; `useSimulatorSync` (main and pop-out windows) then follows `simulator.changed` and `simulator.helper`. The palette refreshes a list that was asked for once and is older than 30 seconds.
- **What it shows** (`simulatorView.ts`, pure): the picked simulator, else one this session holds, else the first booted one. Booted: its screen. Booting: a spinner. Otherwise `SimulatorChoose`: the simulators with Boot, and Xcode, the Android SDK and SimDeck where they need something (downloading shows its progress, failed its error with Retry).
- **Live or pictures** (`streamMode.ts`, pure: `pictures`, `connecting`, `live`, `failed`). The live view is wanted while SimDeck runs (`setup.helper.status === 'running'`), the window can be seen (`useWindowSeen`) and the engine is connected. Wanted, the screen connects and keeps showing pictures until the first frame, then shows the video and stops asking for pictures. A stream that fails (the offer refused, the connection `failed`, the channel closed, a stall) connects once more by itself, then shows pictures with "The live video stopped." and Retry. A stream that was live for 30 s earns its automatic retry back. Not wanted any more (the window hidden, SimDeck stopped) or unmounted (the tab hidden, the panel closed), the peer connection closes, with its tracks, channels and timers; shown again, it starts fresh. Scripted runs never have SimDeck, so the smoke steps test the picture path.
- **The picture** without the live view is a screenshot (`simulator.screenshot`). `createRefresher` (`refreshPacing.ts`) asks about once a second while the panel is mounted and the window can be seen, soon after an input and once more 450 ms later (animations), and when `simulator.changed` names the simulator in `screen` (the agent's input too). One ask runs at a time, and requests that come meanwhile become one more. A hidden panel (another tab, closed) isn't mounted, a hidden window pauses it.
- **Input** (`SimulatorScreen.tsx`): a click is a tap and a drag a swipe, as points 0 to 1 of the screen (`screenPoint.ts` maps a pixel in the letterboxed picture, `gestureOf` tells tap from swipe). Everything done in the panel (typed text, keys, taps, swipes, Home, Back, Lock) goes through one ordered queue, `createInputQueue` (`inputQueue.ts`): one request at a time, in the order it was made. Typed text waits 120 ms (500 ms at most) to go as one `simulator.type`, but never behind a later tap: anything queued after it sends it first. Backspace, Delete, Enter, Tab, Escape and the arrows are `simulator.key` (`keyOf`; at most 3 identical keys wait, so a held key doesn't pile up requests); Shift+Tab still leaves the picture. A key with ⌘, Ctrl or Alt that is one of `SHORTCUTS` goes to the app (`isAppShortcut`). Text typed just before the panel closes still goes. While the live view's channel is open, the same queue sends touches, keys and Home over it instead (`io.key`, `io.press` and `io.touch` pick the channel when it is open), so a touch never overtakes typed text still on its way as a request. A press on the video is a touch: `began` on pointerdown (only on the picture, not on its bars), `moved` at most once per animation frame (`createFrameCoalescer`, and a move waiting in the queue is replaced by the next), `ended` on pointerup and `cancelled` on pointercancel, clamped to the screen's edges once begun. Input on the channel skips the engine, so the panel calls `simulator.panelInput` at most every 3 s while it flows (`createThrottle`). Screenshot to message takes the video's frame (a canvas, read when the button is pressed) while the video shows. Inside `[data-simulator-screen]` the permission card and catch-up ignore keys (`capturesKeys`), so Escape and digits typed there never answer a card.
- **Your hold.** While you use the panel the lease is `SIMULATOR_PERSON_HOLDER` (`packages/protocol/src/simulatorHolder.ts`): the panel shows "Agents wait while you use it." and no Take back. Another session's hold shows "In use by …" with Take back.
- **The device frame** (`DeviceFrame.tsx`, layout in `deviceFrame.ts`, pure): for an iOS simulator with SimDeck, the bezel from `simulator.chrome` is drawn behind the screen. `SimulatorScreen` wraps its screen box (`data-simulator-screen`, whatever it holds: picture or video) in `DeviceFrame`, which puts the box over the bezel's screen hole, clipped to its rounded corners. The bezel is asked for once per simulator (`useSimulatorChrome`, `state/simulatorFrameStore.ts`); an empty answer is not kept, so a simulator asked about before SimDeck was running is asked again when it is. No bezel (Android, no SimDeck, still loading, an error) or the setting off: the box fills the space as before, with the same elements.
- **Rotate left, Rotate right** are in the ⋯ menu for iOS (`simulator.rotate`), greyed out while SimDeck isn't running. SimDeck's live video stays upright when the simulator turns (the app is drawn on its side in it), its screenshots turn, and on iOS it reports no turn. So the panel counts the quarter turns it made (per simulator, in memory) and turns the live view, bezel and screen, by them with a CSS `rotate`, as SimDeck's own page does. A picture is never turned, and a picture on its side shows without the upright bezel. A pointer on the turned screen goes back to the upright screen with `uprightPoint` (taps, swipes and live touches), and the tap ripple turns with the box. A simulator turned before (in Simulator.app or another window) shows upright with its app on its side.
- **No Rotate on Android:** SimDeck 0.2.1 scales an Android touch by the turned screen's size and sends it to the emulator in the upright screen's space, so a turned emulator can't be tapped across most of its screen (checked by hand, REST and the data channel both). An app that turns the emulator itself has the same problem.
- **Settings › Simulator › Show the device frame** is `Preferences.simulatorFrame` (on by default), read only by the panel.
- **Hooks for smoke steps:** `data-simulator-panel`, `-picker`, `-screen`, `-picture` (and `data-simulator-size`), `-video` (and `data-simulator-size`), `-mode=<pictures|connecting|live|failed>` (the header's Live or Pictures mark), `-stream-failed`, `-stream-retry`, `-home`, `-back`, `-screenshot`, `-menu`, `-shutdown`, `-take-back`, `-close`, `-boot=<id>`, `-show=<id>`, `-row=<id>`, `-helper-action`, `-error`, `-rotate=left|right` (menu items), `-frame=on` on the frame (absent without a bezel), `-turns=<0-3>`, `-bezel`; Settings: `data-simulator-control-setting`, `-frame-setting`, `-status`, `-setup-row=<id>`, `-recheck`.

## Tests

`simulator/*.test.ts` run with a fake `simctl`, `emulator` and `adb` (`SimulatorSystem`) and a fake SimDeck (`fakeSimdeck.mjs`, a Node script serving the few routes Seshboard uses). Nothing boots a real simulator or downloads anything. `EngineOptions.simulator` passes the same fakes to a whole engine.


**Smoke steps.** Scripted runs (the smoke test and the screenshots) set `SESHBOARD_STUB_SIMULATOR`: the engine then uses a made-up Android emulator (`simulator/demoSimulator.ts`) instead of the real `simctl`, `emulator` and `adb`, and never SimDeck. It lists one emulator, `Demo_Pixel`, boots it at once, draws a screen whose colour changes with each input, and writes every input to `SESHBOARD_SIMULATOR_LOG` in the throwaway profile. The steps:

- **simulator panel:** the rail opens Simulator, Boot shows the screen (still pictures: the header says Pictures and no video starts), a click taps its middle and the screen refreshes, Home and typing with Backspace arrive in order, and Shut down stops it (`runSimulatorPanelStep`).
- **simulator server:** the `simulator` MCP server runs as the app, lists its tools and says when it has no session (`runSimulatorServerStep`).

Live checks with a real simulator stay by hand: boot one in the panel of a development build.
