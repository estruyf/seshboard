/**
 * Entry point of the engine utilityProcess. Main forks this once and hands it
 * one MessagePort per window; everything the UI needs goes over those ports.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createEngine, demoAntigravity, demoCodex, demoCopilot, demoVibe, type DemoUsage, type TrashScope } from '@seshboard/engine';
import { ApiRetry, RemoteAppUpdate, sanitizeHighlightProfiles, sanitizeHighlightSettings, type BrowserToolRequest, type OptionalProvider, type BrowserToolResult } from '@seshboard/protocol';
import { appIconKey, ARCHIVE_AFTER_DAYS, CANVAS_IDLE_MINUTES, clampDays, DEFAULT_AUTO_MODEL, DELETE_AFTER_DAYS, sanitizeAutoModel, sanitizeCanvasPrefs, sanitizeHelperModel, type CanvasIdleMinutes } from '@seshboard/protocol/bridge';
import { LOGS_FOLDER, LogFile, teeConsole } from '../shared/logFile.ts';
import { mainPortTransport } from '../shared/mainPortTransport.ts';
import { startStallLog } from './stallLog.ts';

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

const dataDir = argValue('--data-dir');
if (!dataDir) {
  console.error('[engine] missing --data-dir');
  process.exit(1);
}

// The engine's console (its log lines, uncaught errors, warnings) also goes to `<data folder>/logs/engine.log`, which
// stays after a force quit. Opened from the Dock, the app's console goes nowhere.
const logFile = join(dataDir, LOGS_FOLDER, 'engine.log');
teeConsole(new LogFile(logFile));

/** Moving files to the Trash needs Electron's shell, which lives in the main process. */
let nextTrashId = 1;
const pendingTrash = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
const trash = (paths: string[], scope: TrashScope) =>
  new Promise<void>((resolve, reject) => {
    const id = nextTrashId++;
    pendingTrash.set(id, { resolve, reject });
    process.parentPort.postMessage({ type: 'trash', id, paths, ...scope });
  });

const appVersion = argValue('--app-version') ?? '0.0.0';
/** Seshboard's own folder in the home folder, which main works out (`main/seshboardHome.ts`). */
const seshboardHome = argValue('--seshboard-home');

/** The browser tools: the pages live in the app's windows, so main drives them (main/browserAgent.ts). */
let nextBrowserId = 1;
const pendingBrowser = new Map<number, (result: BrowserToolResult) => void>();
const browser = (request: BrowserToolRequest) =>
  new Promise<BrowserToolResult>((resolve) => {
    const id = nextBrowserId++;
    pendingBrowser.set(id, resolve);
    process.parentPort.postMessage({ type: 'browser-tool', id, request });
  });

/** Remote's keys, from main, which keeps them in the system's keychain (see main/remoteIdentity.ts). */
let nextIdentityId = 1;
const pendingIdentity = new Map<number, (secret: Uint8Array | null) => void>();
const remoteKey = (key: 'identity' | 'device') => () =>
  new Promise<Uint8Array | null>((resolve) => {
    const id = nextIdentityId++;
    pendingIdentity.set(id, resolve);
    process.parentPort.postMessage({ type: 'remote-identity', id, key });
  });

/** Device sync's data key and tokens, from main, which keeps them in the system's keychain (see main/syncSecrets.ts). */
let nextSyncSecretId = 1;
const pendingSyncSecret = new Map<number, (reply: { value?: unknown; ok?: unknown }) => void>();
const askSyncSecret = (message: { op: 'get' | 'set'; name: string; value?: string | null }) =>
  new Promise<{ value?: unknown; ok?: unknown }>((resolve) => {
    const id = nextSyncSecretId++;
    pendingSyncSecret.set(id, resolve);
    process.parentPort.postMessage({ type: 'sync-secret', id, ...message });
  });
const syncSecrets = {
  get: async (name: string) => {
    const reply = await askSyncSecret({ op: 'get', name });
    return typeof reply.value === 'string' ? reply.value : null;
  },
  set: async (name: string, value: string | null) => (await askSyncSecret({ op: 'set', name, value })).ok === true,
};

/** The website's screenshots give the demo logins plan numbers (SESHBOARD_DEMO_USAGE, a JSON file). */
function demoUsage(): DemoUsage | undefined {
  const file = process.env.SESHBOARD_DEMO_USAGE;
  if (!file) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as DemoUsage;
  } catch (error) {
    console.error(`[engine] SESHBOARD_DEMO_USAGE unreadable: ${(error as Error).message}`);
    return undefined;
  }
}

// Before the engine, so a slow start shows too.
const stallLog = startStallLog({
  watcher: join(import.meta.dirname, 'stall-watcher.js'),
  logFile,
  log: (level, message) => engine.log(level, message),
});

const engine = createEngine({
  dataDir,
  trash,
  browser,
  sync: { secrets: syncSecrets, appVersion },
  ...(seshboardHome ? { seshboardHome } : {}),
  // The VS Code companion connects over a socket; SESHBOARD_NO_COMPANION=1 leaves it closed.
  ...(process.env.SESHBOARD_NO_COMPANION === '1' ? {} : { companion: { appVersion } }),
  // Remote, for a paired phone. SESHBOARD_REMOTE_APP_URL points it at a development build of the remote app
  // (`npm run dev:remote`); SESHBOARD_NO_REMOTE=1 leaves it out. Whether the website preview's remote app is let
  // in too comes from main (`remotePreview`), as it follows the update channel.
  ...(process.env.SESHBOARD_NO_REMOTE === '1'
    ? {}
    : {
        remote: {
          appVersion,
          identity: remoteKey('identity'),
          deviceKey: remoteKey('device'),
          // Updating from another paired computer: Seshboard's updater lives in main, which says who started it.
          runAppUpdate: (command: 'check' | 'install', by: string) => process.parentPort.postMessage({ type: 'app-update', command, by }),
          ...(process.env.SESHBOARD_REMOTE_APP_URL ? { appUrl: process.env.SESHBOARD_REMOTE_APP_URL } : {}),
        },
      }),
  // The smoke test points the Claude Code check at a mock registry and must never run an update.
  claudeUpdates: { allowUpdate: process.env.SESHBOARD_NO_CLAUDE_UPDATE !== '1' },
  onLog: (entry) => console.error(`[engine] ${entry.level}: ${entry.message}`),
  // Keep awake until done: main holds sleep off while a session does.
  onKeepAwake: (on) => process.parentPort.postMessage({ type: 'keep-awake', on }),
  demoUsage: demoUsage(),
  // The smoke test and the screenshots: Auto model picks without calling a model.
  stubRouter: process.env.SESHBOARD_STUB_ROUTER === '1',
  stubSideQuestions: process.env.SESHBOARD_STUB_BTW === '1',
  stubCatchUp: process.env.SESHBOARD_STUB_CATCHUP === '1',
  stubFit: process.env.SESHBOARD_STUB_FIT === '1',
  // The smoke test: queued items that start by themselves leave the queue without starting Claude Code.
  stubQueueStarts: process.env.SESHBOARD_STUB_QUEUE === '1',
  // The smoke test and the screenshots: a made-up Copilot CLI, signed in, that never starts a session.
  ...(process.env.SESHBOARD_STUB_COPILOT === '1' ? { copilot: demoCopilot() } : {}),
  // The smoke test and the screenshots: a made-up Codex CLI, signed in, whose app-server answers in the process from the
  // demo home's rollout files. Nothing reaches a real Codex.
  ...(process.env.SESHBOARD_STUB_CODEX === '1' ? { codex: demoCodex() } : {}),
  // The smoke test and the screenshots: a made-up Antigravity CLI, signed in, whose `agy acp` answers in the process from
  // the demo home's step logs. Nothing reaches a real Antigravity.
  ...(process.env.SESHBOARD_STUB_AGY === '1' ? { antigravity: demoAntigravity(homedir()) } : {}),
  // The smoke test and the screenshots: a made-up Vibe, signed in, whose app-server answers in the process from the
  // demo home's journal files. Vibe is read-only here: nothing is started, and nothing reaches a real Vibe.
  ...(process.env.SESHBOARD_STUB_VIBE === '1' ? { vibe: demoVibe() } : {}),
  // The smoke test and the screenshots: Clone from GitHub clones from a folder of local repositories, never the network.
  ...(process.env.SESHBOARD_CLONE_SOURCE ? { cloneSource: process.env.SESHBOARD_CLONE_SOURCE } : {}),
});

// Main stops the engine with SIGTERM (utilityProcess.kill() when the app quits, restarts or installs an update). Left to
// Node's default, the process ends on the spot: the hosts never close, and neither does the SDK's own `exit` hook that
// stops its Claude Code processes. A session with a background task then kept running with nothing to talk to, holding
// the session open "elsewhere". Closing the engine ends the hosts' turns as `quit`, and the exit stops the processes.
let shuttingDown = false;
const shutDown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    engine.close();
  } catch (error) {
    console.error(`[engine] closing on shutdown failed: ${(error as Error).message}`);
  }
  process.exit(0);
};
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, shutDown);

// One misbehaving session must never take the whole engine (and every other session) down.
process.on('uncaughtException', (error) => engine.log('error', `Uncaught: ${error.stack ?? error.message}`));
process.on('unhandledRejection', (reason) =>
  engine.log('error', `Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`),
);

process.parentPort.on('message', (event) => {
  const data = event.data as { type?: unknown; id?: number; error?: string; archiveAfterDays?: unknown; deleteArchived?: { enabled?: unknown; afterDays?: unknown }; prefs?: unknown } | null;
  // Settings › New sessions › Auto model, from main's preferences.
  if (data?.type === 'autoModel') {
    engine.setAutoModel(sanitizeAutoModel(data.prefs) ?? DEFAULT_AUTO_MODEL);
    return;
  }
  // Settings › Conversation › Catch-up's "Write catch-up summaries with Haiku".
  if (data?.type === 'catchUp') {
    engine.setCatchUpSummaries((data as { summaries?: unknown }).summaries === true);
    return;
  }
  // Settings › Conversation › Activity's "Write the day in short with Haiku".
  if (data?.type === 'activity') {
    engine.setActivitySummaries((data as { summaries?: unknown }).summaries !== false);
    return;
  }
  // The smoke run's menu bar step: New work starts a stand-in session instead of Claude Code.
  if (data?.type === 'smokeStubCreate') {
    engine.smokeStubCreate((data as { on?: unknown }).on === true);
    return;
  }
  // The smoke run's agents across computers step: Always allow on a project, as an agent's start card gives it.
  if (data?.type === 'smokeAllowStart') {
    const { root, name } = data as { root?: unknown; name?: unknown };
    if (typeof root === 'string' && typeof name === 'string') engine.smokeAllowStart(root, name);
    return;
  }
  // The smoke run's quick start steps: a throwaway folder as a project, added and removed again.
  if (data?.type === 'smokeVibeProfile') {
    const { home, add } = data as { home?: unknown; add?: unknown };
    if (typeof home === 'string') engine.smokeVibeProfile(home, add === true);
    return;
  }
  if (data?.type === 'smokeProject') {
    const { path, add, tell } = data as { path?: unknown; add?: unknown; tell?: unknown };
    if (typeof path === 'string') engine.smokeProject(path, add === true, tell === true);
    return;
  }
  // The smoke run's queue step: a stand-in session for queued items to start after.
  if (data?.type === 'smokeQueueHost') {
    const { sessionId, cwd, state, outcome, compacting, apiRetry, fast, suggestion, question } = data as { sessionId?: unknown; cwd?: unknown; state?: unknown; outcome?: unknown; compacting?: unknown; apiRetry?: unknown; fast?: { blocked: string | null; on?: boolean }; suggestion?: unknown; question?: unknown };
    if (typeof sessionId === 'string' && typeof cwd === 'string' && (state === 'running' || state === 'needs-you' || state === 'idle' || state === 'closed')) {
      engine.smokeQueueHost({ sessionId, cwd, state, ...(outcome === 'clean' || outcome === 'error' || outcome === 'stopped' ? { outcome } : {}), ...(typeof compacting === 'boolean' ? { compacting } : {}), ...(apiRetry === null ? { apiRetry: null } : ApiRetry.safeParse(apiRetry).success ? { apiRetry: apiRetry as ApiRetry } : {}), ...(fast ? { fast } : {}), ...(typeof suggestion === 'string' || suggestion === null ? { suggestion } : {}), ...(typeof question === 'string' ? { question } : {}) });
    }
    return;
  }
  // The smoke run's Activity › Waiting step: made-up waits and check-ins, or null to take them away.
  if (data?.type === 'smokeAttentionWaits') {
    const { seed } = data as { seed?: unknown };
    const valid = (w: unknown): w is { sessionId: string; state: 'question' | 'permission' | 'review' | 'error'; startedAt: number; endedAt: number } => {
      const r = w as Record<string, unknown> | null;
      return !!r && typeof r.sessionId === 'string' && ['question', 'permission', 'review', 'error'].includes(r.state as string) && typeof r.startedAt === 'number' && typeof r.endedAt === 'number';
    };
    const s = seed as { waits?: unknown; checkIns?: unknown } | null | undefined;
    if (s === null) engine.smokeAttentionWaits(null);
    else if (s && Array.isArray(s.waits) && Array.isArray(s.checkIns)) engine.smokeAttentionWaits({ waits: s.waits.filter(valid), checkIns: s.checkIns.filter((at): at is number => typeof at === 'number') });
    return;
  }
  // The smoke run's orchestrator step: a stand-in session becomes an orchestrator and calls one of its tools.
  if (data?.type === 'smokeOrchestrator') {
    const { sessionId, projectRoot, tool, args } = data as { sessionId?: unknown; projectRoot?: unknown; tool?: unknown; args?: unknown };
    if (typeof sessionId === 'string' && typeof projectRoot === 'string') {
      void engine.smokeOrchestrator({ sessionId, projectRoot, ...(typeof tool === 'string' ? { tool } : {}), ...(args && typeof args === 'object' ? { args: args as Record<string, unknown> } : {}) });
    }
    return;
  }
  // The smoke run's seshboard tools step: a stand-in session calls one of its tools; the answer goes to a file.
  if (data?.type === 'smokeSessionTool') {
    const { sessionId, tool, args } = data as { sessionId?: unknown; tool?: unknown; args?: unknown };
    if (typeof sessionId === 'string' && typeof tool === 'string') void engine.smokeSessionTool({ sessionId, tool, args: args && typeof args === 'object' ? (args as Record<string, unknown>) : {} });
    return;
  }
  // The smoke run's seshboard tools step: a profile of another provider is there for a card to offer, or gone.
  if (data?.type === 'smokeProviderProfile') {
    const { on, provider, dir } = data as { on?: unknown; provider?: unknown; dir?: unknown };
    if (typeof on === 'boolean' && typeof provider === 'string' && typeof dir === 'string') void engine.smokeProviderProfile({ on, provider: provider as OptionalProvider, dir });
    return;
  }
  // The smoke run's Highlights in replies step: a demo session's turn starts or ends.
  if (data?.type === 'smokeHighlightTurn') {
    const { sessionId, ended } = data as { sessionId?: unknown; ended?: unknown };
    if (typeof sessionId === 'string') void engine.smokeHighlightTurn({ sessionId, ended: ended === true });
    return;
  }
  // The smoke run's MCP elicitation step: an MCP server asks a stand-in session something; the answer goes to a file.
  if (data?.type === 'smokeElicitation') {
    const { sessionId, request } = data as { sessionId?: unknown; request?: unknown };
    if (typeof sessionId === 'string' && request && typeof request === 'object') void engine.smokeElicitation({ sessionId, request: request as Record<string, unknown> });
    return;
  }
  // The smoke run's companions step: one event a companion wakes on happens now (Wakes on).
  if (data?.type === 'smokeCompanionEvent') {
    const { companionId, event } = data as { companionId?: unknown; event?: unknown };
    if (typeof companionId === 'string' && typeof event === 'string') void engine.smokeCompanionEvent({ companionId, event });
    return;
  }
  // The smoke run's step of the agent's page: Remote's status as if this computer watched it.
  if (data?.type === 'smokeWatching') {
    const { sessionId, control } = data as { sessionId?: unknown; control?: unknown };
    engine.smokeWatching(typeof sessionId === 'string' ? sessionId : null, control === true);
    return;
  }
  // The smoke run's companions step: messages in a stand-in's conversation, as its agent would have written them.
  if (data?.type === 'smokeLive') {
    const { sessionId, messages } = data as { sessionId?: unknown; messages?: unknown };
    if (typeof sessionId === 'string' && Array.isArray(messages)) engine.smokeLive({ sessionId, messages: messages as Parameters<typeof engine.smokeLive>[0]['messages'] });
    return;
  }
  // The smoke run's canvas step: a session beside a canvas goes on under another id, as after /clear.
  if (data?.type === 'smokeCleared') {
    const { from, to, cwd, closed } = data as { from?: unknown; to?: unknown; cwd?: unknown; closed?: unknown };
    if (typeof from === 'string' && typeof to === 'string' && typeof cwd === 'string') engine.smokeCleared({ from, to, cwd, closed: closed === true });
    return;
  }
  // The smoke run's other computers step: a companion with jobs on a paired computer, or that companion removed.
  if (data?.type === 'smokeCompanionJobs') {
    const { name, remove, jobs } = data as { name?: unknown; remove?: unknown; jobs?: unknown };
    const valid = (j: unknown): j is { sessionId: string; title: string } => !!j && typeof (j as { sessionId?: unknown }).sessionId === 'string' && typeof (j as { title?: unknown }).title === 'string';
    if (typeof name === 'string') void engine.smokeCompanionJobs({ name, remove: remove === true, jobs: Array.isArray(jobs) ? jobs.filter(valid) : [] });
    return;
  }
  // The smoke run's pipeline step: a step's turn ends, with the reply its verdict is read from.
  if (data?.type === 'smokePipelineTurn') {
    const { sessionId, outcome, reply } = data as { sessionId?: unknown; outcome?: unknown; reply?: unknown };
    if (typeof sessionId === 'string' && (outcome === 'clean' || outcome === 'error' || outcome === 'stopped') && typeof reply === 'string') void engine.smokePipelineTurn({ sessionId, outcome, reply });
    return;
  }
  if (data?.type === 'sleep') {
    stallLog.sleep((data as { at: number }).at);
    return;
  }
  // The computer woke (powerMonitor's resume): scheduled runs due while it slept are dealt with now.
  if (data?.type === 'wake') {
    stallLog.wake((data as { at: number }).at);
    engine.wake();
    return;
  }
  // The smoke run's schedules step: moves the schedules' clock on (with SESHBOARD_STUB_QUEUE only).
  if (data?.type === 'smokeScheduleClock') {
    const { ms } = data as { ms?: unknown };
    if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) engine.advanceScheduleClock(ms);
    return;
  }
  // The smoke run's mods step.
  if (data?.type === 'smokeMods') {
    void engine.startModsSmoke();
    return;
  }
  // Whether a window has focus: running pull request checks are read less often without one.
  if (data?.type === 'foreground') {
    engine.setForeground((data as { foreground?: unknown }).foreground !== false);
    return;
  }
  // Whether someone uses this computer (keyboard or mouse in the last 5 minutes, not locked): pushes wait for away.
  if (data?.type === 'presence') {
    engine.setPresent((data as { present?: unknown }).present === true);
    return;
  }
  // Do not disturb: phone pushes wait until then (null: off).
  if (data?.type === 'doNotDisturb') {
    const until = (data as { until?: unknown }).until;
    engine.setDoNotDisturb(typeof until === 'number' && Number.isFinite(until) ? until : null);
    return;
  }
  // Settings › Mods › Show mods.
  if (data?.type === 'mods') {
    engine.setShowMods((data as { show?: unknown }).show !== false);
    return;
  }
  // Settings › Appearance › App icon, for paired phones.
  if (data?.type === 'appIcon') {
    engine.setAppIcon(appIconKey((data as { key?: unknown }).key));
    return;
  }
  // Seshboard's updater, on each change: paired phones show it.
  if (data?.type === 'appUpdate') {
    const update = RemoteAppUpdate.safeParse((data as { state?: unknown }).state);
    if (update.success) engine.setAppUpdate(update.data);
    return;
  }
  // The preview's remote app: development and beta builds, or the Beta update channel (Settings › About).
  if (data?.type === 'remotePreview') {
    engine.setRemotePreview((data as { enabled?: unknown }).enabled === true);
    return;
  }
  // Settings › New sessions › Visuals in replies: the `visualize` server to start, or null.
  if (data?.type === 'visuals') {
    const server = (data as { server?: { command?: unknown; args?: unknown; env?: unknown } | null }).server;
    const valid = server && typeof server.command === 'string' && Array.isArray(server.args) && server.args.every((a) => typeof a === 'string') && server.env && typeof server.env === 'object';
    engine.setVisuals(valid ? { command: server.command as string, args: server.args as string[], env: server.env as Record<string, string> } : null);
    return;
  }
  // Settings › Conversation › Let the agent mark its key sentences.
  if (data?.type === 'skimMarks') {
    engine.setSkimMarks((data as { enabled?: unknown }).enabled === true);
    return;
  }
  // Settings › Conversation › Highlights in replies.
  if (data?.type === 'highlights') {
    const { settings, profiles } = data as { settings?: unknown; profiles?: unknown };
    engine.setHighlights(sanitizeHighlightSettings(settings), sanitizeHighlightProfiles(profiles));
    return;
  }
  // Settings › Conversation › Show thinking.
  if (data?.type === 'showThinking') {
    engine.setShowThinking((data as { enabled?: unknown }).enabled === true);
    return;
  }
  // Settings › Conversation › Answer while working.
  if (data?.type === 'midTurnReplies') {
    engine.setMidTurnReplies((data as { enabled?: unknown }).enabled === true);
    return;
  }
  // Only the smoke test sends it: a message Claude is answering, its answer (`text`), or no answer after all (`text: null`).
  if (data?.type === 'smokeMidTurn') {
    const { sessionId, messageUuid, text } = data as { sessionId?: unknown; messageUuid?: unknown; text?: unknown };
    if (typeof sessionId === 'string' && typeof messageUuid === 'string') engine.smokeMidTurn(sessionId, typeof text === 'string' ? { kind: 'answered', messageUuid, text } : { kind: text === null ? 'dropped' : 'asked', messageUuid });
    return;
  }
  // Settings › Conversation › Helper model.
  if (data?.type === 'helperModel') {
    engine.setHelperModel(sanitizeHelperModel((data as { choice?: unknown }).choice));
    return;
  }
  // Settings › Browser › Allow Seshboard to control the browser: the `browser` server to start, or null; and Allow scripts in pages.
  if (data?.type === 'browserControl') {
    const server = (data as { server?: { command?: unknown; args?: unknown; env?: unknown } | null }).server;
    const valid = server && typeof server.command === 'string' && Array.isArray(server.args) && server.args.every((a) => typeof a === 'string') && server.env && typeof server.env === 'object';
    engine.setBrowserControl(valid ? { command: server.command as string, args: server.args as string[], env: server.env as Record<string, string> } : null, (data as { scripts?: unknown }).scripts === true);
    return;
  }
  // The orchestrator's `orchestrator` server (docs/orchestrator.md), for sessions started or resumed as one.
  if (data?.type === 'orchestratorServer') {
    const server = (data as { server?: { command?: unknown; args?: unknown; env?: unknown } | null }).server;
    const valid = server && typeof server.command === 'string' && Array.isArray(server.args) && server.args.every((a) => typeof a === 'string') && server.env && typeof server.env === 'object';
    engine.setOrchestratorServer(valid ? { command: server.command as string, args: server.args as string[], env: server.env as Record<string, string> } : null);
    return;
  }
  // How a canvas's process starts: this app's binary as Node, with the runner and the SDK (docs/canvases.md).
  if (data?.type === 'canvasRunner') {
    const runner = (data as { runner?: { command?: unknown; args?: unknown; env?: unknown } | null }).runner;
    const valid = runner && typeof runner.command === 'string' && Array.isArray(runner.args) && runner.args.every((a) => typeof a === 'string') && runner.env && typeof runner.env === 'object';
    engine.setCanvasRunner(valid ? { command: runner.command as string, args: runner.args as string[], env: runner.env as Record<string, string> } : null);
    return;
  }
  // You clicked or typed in a canvas's page (`host.send`).
  if (data?.type === 'canvasTouched') {
    const { origin } = data as { origin?: unknown };
    if (typeof origin === 'string') engine.canvasTouched(origin);
    return;
  }
  // Settings › Canvases (docs/canvases.md): checked again here, as everything from main is.
  if (data?.type === 'canvasPrefs') {
    const message = data as { folder?: unknown; idleMinutes?: unknown; prefs?: unknown };
    engine.setCanvasPrefs({
      folder: typeof message.folder === 'string' ? message.folder : '',
      idleMinutes: (CANVAS_IDLE_MINUTES as readonly unknown[]).includes(message.idleMinutes) ? (message.idleMinutes as CanvasIdleMinutes) : 5,
      prefs: sanitizeCanvasPrefs(message.prefs),
    });
    return;
  }
  if (data?.type === 'browser-tool-result' && typeof data.id === 'number') {
    const result = (data as { result?: BrowserToolResult }).result;
    pendingBrowser.get(data.id)?.(result && typeof result.text === 'string' ? result : { text: 'The browser did not answer.', error: true });
    pendingBrowser.delete(data.id);
    return;
  }
  // Settings › New sessions › Use Claude in Chrome.
  if (data?.type === 'chrome') {
    engine.setChrome((data as { enabled?: unknown }).enabled === true);
    return;
  }
  // Settings › New sessions › Global model and Global effort, for sessions started from a phone.
  if (data?.type === 'globalModel') {
    const { model, effort } = data as { model?: unknown; effort?: unknown };
    engine.setGlobalModel({
      model: typeof model === 'string' && model ? model : null,
      effort: effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'xhigh' || effort === 'max' ? effort : null,
    });
    return;
  }
  // Settings › New sessions › Global fallback model: Claude Code sessions use it where their project and profile set none.
  if (data?.type === 'fallbackModel') {
    const model = (data as { model?: unknown }).model;
    engine.setGlobalFallbackModel(typeof model === 'string' && model ? model : null);
    return;
  }
  // Settings › New sessions › Global permission mode, for sessions started from a phone.
  if (data?.type === 'permissionMode') {
    const mode = (data as { mode?: unknown }).mode;
    engine.setGlobalPermissionMode(mode === 'acceptEdits' || mode === 'plan' || mode === 'auto' ? mode : 'default');
    return;
  }
  // Settings › Conversation › Resume after a usage limit resets.
  if (data?.type === 'limits') {
    engine.setResumeAtLimit((data as { resume?: unknown }).resume === 'always' ? 'always' : 'ask');
    return;
  }
  // Settings › Attention: a queued item that starts by itself waits for a free slot at the limit.
  if (data?.type === 'focus') {
    const { limit, countExternal } = data as { limit?: unknown; countExternal?: unknown };
    engine.setQueueFocus({ limit: typeof limit === 'number' && Number.isFinite(limit) && limit >= 1 ? Math.round(limit) : null, countExternal: countExternal === true });
    return;
  }
  // Settings › Projects and sessions, from main's preferences (sent at start and after each change).
  if (data?.type === 'retention') {
    const archiveAfterDays = clampDays(data.archiveAfterDays, ARCHIVE_AFTER_DAYS) ?? ARCHIVE_AFTER_DAYS.default;
    const afterDays = clampDays(data.deleteArchived?.afterDays, DELETE_AFTER_DAYS) ?? DELETE_AFTER_DAYS.default;
    engine.setRetention({ archiveAfterDays, deleteArchived: { enabled: data.deleteArchived?.enabled === true, afterDays }, doneOnMerge: (data as { doneOnMerge?: unknown }).doneOnMerge !== false });
    return;
  }
  if (data?.type === 'remote-identity-result' && typeof data.id === 'number') {
    const secret = (data as { secret?: unknown }).secret;
    const bytes = typeof secret === 'string' ? new Uint8Array(Buffer.from(secret, 'base64')) : null;
    pendingIdentity.get(data.id)?.(bytes?.length === 32 ? bytes : null);
    pendingIdentity.delete(data.id);
    return;
  }
  if (data?.type === 'sync-secret-result' && typeof data.id === 'number') {
    pendingSyncSecret.get(data.id)?.(data as { value?: unknown; ok?: unknown });
    pendingSyncSecret.delete(data.id);
    return;
  }
  if (data?.type === 'trash-result' && typeof data.id === 'number') {
    const pending = pendingTrash.get(data.id);
    pendingTrash.delete(data.id);
    if (data.error) pending?.reject(new Error(data.error));
    else pending?.resolve();
    return;
  }
  const port = event.ports[0];
  if ((event.data as { type?: unknown } | null)?.type !== 'connect' || !port) return;
  const detach = engine.attach(mainPortTransport(port));
  port.on('close', detach);
});

engine.log('info', `Engine started (pid ${process.pid}, version ${appVersion})`);
