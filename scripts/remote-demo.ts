/**
 * The remote app against a made-up computer, to see it in a browser without a real Seshboard: the real Remote hub
 * (handshakes, contract, what a phone may do) on top of demo sessions, prompts, transcripts and changes. Pairing is
 * allowed by itself.
 *
 *   npm run dev:remote          # the remote app at http://localhost:5199/remote/
 *   node --experimental-transform-types scripts/remote-demo.ts   # prints a pairing link; open it in a browser
 *
 * Nothing here touches ~/.claude or a real project: the database and the key live in a folder in the temp folder (so a
 * paired browser stays paired across runs), and every answer only changes the demo world.
 *
 * The smoke test runs it as a second computer for the app (Other computers): `SESHBOARD_DEMO_DIR` puts the database
 * and key in a throwaway folder, `SESHBOARD_DEMO_NAME` names the computer, `PORT` picks the port, and the line
 * `pairing-link: …` is the link to paste. A pairing link is good for two minutes, so with `SESHBOARD_DEMO_LINK_FILE`
 * a fresh one is written there every minute. New session there adds a session with the prompt as its title.
 * `SESHBOARD_DEMO_APPROVAL=1` has "Publish the beta" also ask to save a schedule, on Seshboard's approval card.
 * `SESHBOARD_DEMO_NO_ACCOUNT=1` answers that no profile here signs in to the account the app's Usage view asks about.
 * `SESHBOARD_DEMO_SIMPLE=1` adds Coach, a companion in Simple chat (`demo-coach.ts`). With `SESHBOARD_DEMO_APP=demo-coach`
 * the link is the one that makes Coach an app of its own, called `SESHBOARD_DEMO_APP_NAME`.
 * A file `elsewhere` in its folder, with the path of another demo computer's link file in it, pairs this one with that
 * one and adds Vega, a companion with a session there (`demo-vega.ts`). With a link file, what a computer's sessions
 * are sent goes to `<link file>.sent`, one JSON line each; a message with "refuse this" in it is refused.
 * Coach and "Tidy up the release notes" have canvases (`demo-canvases.ts`); Coach's "Training log" sends what you save there to Coach (`host.send`); "show me" in a message there has the agent open one, and "go away" in Tidy up takes the computer out of reach for a moment.
 * `SESHBOARD_DEMO_THEME` names the built-in theme it shows (`catppuccin`, `nord`…; Demo Time without it).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { accountTag, answerCard, BUILT_IN_PIPELINES, costOf, REMOTE_GREP_LIMIT, RemotePermissionMode, RpcError, sharesOf, weightOf, type AskThread, type CompanionCard, type NamedCompanion, type Pipeline, type PipelineRun, type PipelineRunState, type PipelineRunStep, type ProviderMode, type RemoteAppUpdate, type CatchUp, type GitChanges, type MidTurnReply, type PrChecks, type PrDraft, type WorktreeStatus, type PermissionRequest, type QueuedMessage, type SessionHostInfo, type SessionSummary, type TokenCounts, type TranscriptMessage, type TranscriptUpdate, type UsageBreakdown, type UsageGroup, type UsagePeriod, type UsageRow } from '@seshboard/protocol';
import { blockedResult, markedText } from '@seshboard/protocol/bridge';
import type { ThemeFile, ThemeModeFile } from '@seshboard/protocol/theme-format';
import { createAppStateStore } from '../packages/engine/src/db/appState.ts';
import { NO_GLOBAL_MODEL } from '../packages/engine/src/remote/remoteView.ts';
import { demoChartPng } from './demo-chart.ts';
import { openCacheDatabase } from '../packages/engine/src/db/database.ts';
import { RemoteHub, type RemotePipelines, type SharedGit, type SharedGitMethod } from '../packages/engine/src/remote/remoteHub.ts';
import { SessionOrigins } from '../packages/engine/src/remote/sessionOrigins.ts';
import { CODEX_MODES } from '../packages/engine/src/providers/codex/codexModes.ts';
import { COACH, COACH_CHAT, COACH_PROMPT, coach, coachBrief, coachProject, coachPrompt, coachResult, coachResultParts, coachSessions, coachTranscript, COACH_RESULT } from './demo-coach.ts';
import { demoCanvases, showsCanvas } from './demo-canvases.ts';
import { NOVA_QUESTION, NOVA_ROOT, novaTranscript } from './demo-nova.ts';
import { VEGA, VEGA_CHAT, vega, vegaSession, vegaTranscript } from './demo-vega.ts';
import { demoTerminals } from './demo-terminals.ts';
import { relayThere } from '../packages/engine/src/companions/relayThere.ts';
import { parseRemoteKey } from '../packages/engine/src/orchestrator/remoteStart.ts';
import { FileIndex } from '../packages/engine/src/system/files.ts';
import { grep } from '../packages/engine/src/system/grep.ts';
import { ComputerHub } from '../packages/engine/src/remote/computerHub.ts';
import { VIBE_MODES } from '../packages/engine/src/providers/vibe/vibeModes.ts';

const APP_URL = process.env.SESHBOARD_REMOTE_APP_URL ?? 'http://localhost:5199/remote/';
const PORT = Number(process.env.PORT ?? 47699);
/** For the smoke steps: a dev server a session here runs, which a computer with Full access opens on its own localhost, as it uses the terminals (#551). */
const SITE = process.env.SESHBOARD_DEMO_SERVER === '1' ? createServer((request, response) => response.setHeader('content-type', 'text/html').end(`<title>Harbor docs</title><h1>Harbor docs</h1><p>${request.url === '/limits' ? 'Rate limits' : 'Home'}</p>`)) : null;
if (SITE) await new Promise<void>((resolve) => SITE.listen(0, '127.0.0.1', resolve));
const SITE_URL = SITE ? `http://localhost:${(SITE.address() as AddressInfo).port}/` : null;
const MINUTE = 60_000;
const now = Date.now();

/** tideline's own picture, which a paired computer shows (harbor-api has none: its letters). */
const TIDELINE_ICON = { kind: 'image' as const, dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0b7285"/><path d="M8 38q12-14 24 0t24 0" fill="none" stroke="#fff" stroke-width="6"/></svg>').toString('base64')}` };

const PROJECTS = [
  { root: '/demo/tideline', name: 'tideline', profileId: null },
  { root: '/demo/harbor-api', name: 'harbor-api', profileId: 'work' },
  { root: '/demo/lighthouse', name: 'lighthouse', profileId: null },
];
const NO_DEFAULTS = { model: null, effort: null, permissionMode: null, workspace: null, baseRef: null };
/** The same accounts on every demo computer, so two of them show each profile once. */
const PROFILES = [
  { id: 'default', name: 'Personal', color: 'yellow' as const, defaults: NO_DEFAULTS, account: accountTag({ email: 'demo@example.com', organization: null }) },
  { id: 'work', name: 'Work', color: 'blue' as const, defaults: { ...NO_DEFAULTS, workspace: 'worktree' as const }, account: accountTag({ email: 'demo@example.com', organization: 'Acme' }) },
  // A GitHub Copilot profile: its sessions run with Copilot (`providerOfProfile` below).
  { id: 'copilot', name: 'Copilot', color: 'purple' as const, defaults: NO_DEFAULTS },
  // An OpenAI Codex profile, the same way.
  { id: 'codex', name: 'Codex', color: 'green' as const, defaults: NO_DEFAULTS },
  // Mistral Vibe, the same way.
  { id: 'vibe', name: 'Vibe', color: 'orange' as const, defaults: NO_DEFAULTS },
];
/** The provider's modes a phone may pick, as the engine passes them on: the contract refuses a profile with any other. */
const isRemoteMode = (mode: ProviderMode): mode is ProviderMode & { value: RemotePermissionMode } => (RemotePermissionMode.options as readonly string[]).includes(mode.value);
/** The profile a demo session runs with: its project's. */
const profileOf = (root: string) => PROJECTS.find((p) => p.root === root)?.profileId ?? 'default';

interface DemoSession {
  id: string;
  title: string;
  root: string;
  branch: string;
  minutesAgo: number;
  state: 'needs-you' | 'running' | 'idle' | null;
  unread?: boolean;
  /** Another provider's session (Mistral Vibe), whose transcript opens and whose message box continues it. */
  provider?: 'vibe';
  /** A pipeline step's sub-session: the session (or run row) it sits under. */
  parentId?: string;
}

/** The demo's pipeline runs (#179): a session whose run waits at Push, and a run started from New session that works. */
const TOGGLE = 'a0000000-0000-4000-8000-000000000009';
const ROW_RUN = 'run-demo-webhook-retries';

/** The demo companion's own session (its chat). */
const COMPANION_CHAT = 'a0000000-0000-4000-8000-00000000000f';
const companionBase = { profileId: null, model: null, effort: null, instructions: '', paused: false, createdAt: Date.now() - 86_400_000 };
let demoCompanions: NamedCompanion[] = [
  { ...companionBase, id: 'demo-nova', name: 'Nova', projects: null, sessionId: COMPANION_CHAT, folder: '/demo/.seshboard/companions/nova', started: [
    { sessionId: 'a0000000-0000-4000-8000-000000000004', title: 'Move the login form to the new API', projectRoot: '/demo/tideline', startedAt: Date.now() - 600_000, kind: 'worker', summary: { lines: ['The login form is ready on its branch.'], at: Date.now() - 420_000 } },
    { sessionId: 'a0000000-0000-4000-8000-000000000003', title: 'Pick a cache for the tiles', projectRoot: '/demo/lighthouse', startedAt: Date.now() - 900_000, kind: 'worker' },
  ], rules: [], agent: 'Claude Code', lookAvailable: true, look: { kind: 'every', hours: 4 }, lastLookAt: Date.now() - 3_600_000, nextLookAt: Date.now() + 3 * 3_600_000, looking: false, looks: [{ at: Date.now() - 3_600_000, tokens: 41_000, suggestions: 1, error: null }], appearance: 'face', body: 'blob', color: 'violet', voice: 'calm', persona: '', suggestions: [{ id: 'demo-suggestion-1', companionId: 'demo-nova', projectRoot: '/demo/harbor-api', text: 'The upload retry test failed three times this week. Make it wait for the upload instead of a fixed delay.', state: 'new', createdAt: Date.now() - 3_500_000 }],
    questions: [{ id: 'demo-question-1', companionId: 'demo-nova', job: 'a0000000-0000-4000-8000-000000000004', ...NOVA_QUESTION, askedAt: Date.now() - 420_000, state: 'open' }] },
  { ...companionBase, id: 'demo-atlas', name: 'Atlas', projects: ['/demo/harbor-api'], sessionId: null, folder: '/demo/.seshboard/companions/atlas', started: [], rules: [], agent: 'Mistral Vibe', lookAvailable: true, look: { kind: 'off' }, lastLookAt: null, nextLookAt: null, looking: false, looks: [], suggestions: [], appearance: 'face', body: 'screen', color: 'teal', voice: 'calm', persona: '' },
];
const SESSIONS: DemoSession[] = [
  { id: 'a0000000-0000-4000-8000-000000000001', title: 'Publish the beta', root: '/demo/tideline', branch: 'release/0.9', minutesAgo: 2, state: 'needs-you' },
  { id: 'a0000000-0000-4000-8000-000000000002', title: 'Fix the flaky upload test', root: '/demo/harbor-api', branch: 'fix/upload-retry', minutesAgo: 6, state: 'needs-you' },
  { id: 'a0000000-0000-4000-8000-000000000003', title: 'Pick a cache for the tiles', root: '/demo/lighthouse', branch: 'main', minutesAgo: 9, state: 'needs-you' },
  { id: 'a0000000-0000-4000-8000-000000000004', title: 'Move the login form to the new API', root: '/demo/tideline', branch: 'feat/login-api', minutesAgo: 1, state: 'running' },
  { id: 'a0000000-0000-4000-8000-000000000005', title: 'Add rate limits to the webhooks', root: '/demo/harbor-api', branch: 'feat/rate-limits', minutesAgo: 34, state: 'idle', unread: true },
  { id: 'a0000000-0000-4000-8000-000000000006', title: 'Tidy up the release notes', root: '/demo/tideline', branch: 'main', minutesAgo: 95, state: null },
  { id: 'a0000000-0000-4000-8000-000000000007', title: 'Explain the tile renderer', root: '/demo/lighthouse', branch: 'main', minutesAgo: 60 * 26, state: null },
  { id: 'a0000000-0000-4000-8000-000000000008', title: 'Upgrade to Node 24', root: '/demo/harbor-api', branch: 'chore/node-24', minutesAgo: 60 * 24 * 4, state: null },
  { id: TOGGLE, title: 'Add a usage cost toggle', root: '/demo/tideline', branch: 'main', minutesAgo: 52, state: null },
  { id: 'a0000000-0000-4000-8000-00000000000a', title: 'Plan', root: '/demo/tideline', branch: 'feat/usage-cost', minutesAgo: 40, state: null, parentId: TOGGLE },
  { id: 'a0000000-0000-4000-8000-00000000000b', title: 'Execute', root: '/demo/tideline', branch: 'feat/usage-cost', minutesAgo: 18, state: null, parentId: TOGGLE },
  { id: 'a0000000-0000-4000-8000-00000000000c', title: 'Validate', root: '/demo/tideline', branch: 'feat/usage-cost', minutesAgo: 4, state: null, parentId: TOGGLE },
  { id: 'a0000000-0000-4000-8000-00000000000d', title: 'Plan', root: '/demo/harbor-api', branch: 'feat/webhook-retries', minutesAgo: 14, state: null, parentId: ROW_RUN },
  { id: 'a0000000-0000-4000-8000-00000000000e', title: 'Execute', root: '/demo/harbor-api', branch: 'feat/webhook-retries', minutesAgo: 0, state: 'running', parentId: ROW_RUN },
  // A companion's chat (#424): its own session, in its folder; it sits in the Companions strip, not the list.
  { id: COMPANION_CHAT, title: 'Nova', root: '/demo/.seshboard/companions/nova', branch: 'main', minutesAgo: 3, state: 'idle', unread: true },
];

const HOUR = 60 * MINUTE;
/** Made-up tokens for each demo session (the last ones it worked on used the most), and the model it ran on; not for pipeline steps. */
const TOKENS: Record<string, { tokens: TokenCounts; turns: number; model: string }> = Object.fromEntries(
  SESSIONS.filter((s) => !s.parentId).map((s, i) => [
    s.id,
    {
      tokens: { input: 14_000 + i * 3_000, output: 60_000 - i * 5_000, cacheRead: 3_200_000 - i * 300_000, cacheWrite: 210_000 - i * 18_000 },
      turns: 24 - i * 2,
      model: i % 3 === 2 ? 'claude-sonnet-5-5' : 'claude-opus-5-5',
    },
  ]),
);

/** Where the demo sessions' tokens went, as `usage.breakdown` on a real computer: one hour's bucket per session. */
function demoTokens(params: { period: UsagePeriod; groupBy: UsageGroup; model: string | null; timeZone: string }): UsageBreakdown {
  const hours = { window: 5, day: 24, week: 24 * 7, month: 24 * 30 }[params.period];
  const from = now - hours * HOUR;
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: params.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const used = SESSIONS.filter((s) => TOKENS[s.id] && now - s.minutesAgo * MINUTE >= from && (!params.model || TOKENS[s.id]!.model === params.model));
  const add = (into: TokenCounts, t: TokenCounts) => {
    into.input += t.input;
    into.output += t.output;
    into.cacheRead += t.cacheRead;
    into.cacheWrite += t.cacheWrite;
  };
  const empty = (): TokenCounts => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  const keyOf = (s: DemoSession) =>
    params.groupBy === 'session' ? s.id : params.groupBy === 'project' ? s.root : params.groupBy === 'model' ? TOKENS[s.id]!.model : dayOf.format(now - s.minutesAgo * MINUTE);
  const groups = new Map<string, { sessions: DemoSession[]; tokens: TokenCounts; turns: number }>();
  const totals = empty();
  for (const s of used) {
    const key = keyOf(s);
    const group = groups.get(key) ?? { sessions: [], tokens: empty(), turns: 0 };
    group.sessions.push(s);
    add(group.tokens, TOKENS[s.id]!.tokens);
    group.turns += TOKENS[s.id]!.turns;
    groups.set(key, group);
    add(totals, TOKENS[s.id]!.tokens);
  }
  const shares = sharesOf([...groups].map(([key, g]) => ({ key, weight: weightOf(g.tokens) })));
  const rows: UsageRow[] = [...groups].map(([key, g]) => {
    const first = g.sessions[0]!;
    const project = PROJECTS.find((p) => p.root === first.root)!;
    const label = params.groupBy === 'session' ? first.title : params.groupBy === 'project' ? project.name : key;
    const largest = Math.max(...g.sessions.map((s) => TOKENS[s.id]!.tokens.cacheRead / TOKENS[s.id]!.turns));
    return {
      key,
      label,
      sessionId: params.groupBy === 'session' ? first.id : null,
      projectRoot: params.groupBy === 'session' || params.groupBy === 'project' ? first.root : null,
      model: TOKENS[first.id]!.model,
      sessions: g.sessions.length,
      turns: g.turns,
      fastTurns: 0,
      tokens: g.tokens,
      cost: g.sessions.reduce((sum, s) => sum + (costOf(TOKENS[s.id]!.tokens, TOKENS[s.id]!.model) ?? 0), 0),
      largestContext: Math.round(largest),
      share: shares.get(key)!.share,
      measured: false,
    };
  });
  rows.sort((a, b) => (params.groupBy === 'day' ? b.label.localeCompare(a.label) : b.share - a.share));
  return {
    period: params.period,
    from,
    to: now,
    bucket: hours > 24 ? 'day' : 'hour',
    totals: { tokens: totals, cost: used.reduce((sum, s) => sum + (costOf(TOKENS[s.id]!.tokens, TOKENS[s.id]!.model) ?? 0), 0), sessions: used.length, turns: used.reduce((n, s) => n + TOKENS[s.id]!.turns, 0), fastTurns: 0, largestContext: Math.max(0, ...rows.map((r) => r.largestContext)) },
    rows,
    // The app adds each of these to its own hour or day.
    buckets: used.map((s) => ({ start: Math.floor((now - s.minutesAgo * MINUTE) / HOUR) * HOUR, tokens: TOKENS[s.id]!.tokens, turns: TOKENS[s.id]!.turns, cost: costOf(TOKENS[s.id]!.tokens, TOKENS[s.id]!.model) ?? 0 })),
    scan: null,
  };
}

const summaries = (): SessionSummary[] =>
  SESSIONS.map(
    (s) =>
      ({
        id: s.id,
        title: s.title,
        firstPrompt: s.title,
        customTitle: null,
        cwd: s.root,
        projectRoot: s.root,
        gitBranch: s.branch,
        worktree: null,
        origin: 'app',
        createdAt: now - s.minutesAgo * MINUTE - 10 * MINUTE,
        updatedAt: now - s.minutesAgo * MINUTE,
        fileSize: 1000,
        tag: null,
        pinned: false,
        archivedAt: archived.get(s.id) ?? null,
        restoredAt: restored.get(s.id) ?? null,
        viewedAt: null,
        unread: !read.has(s.id) && (s.unread ?? false),
        inApp: true,
        profileId: profileOf(s.root),
        ...(s.provider ? { provider: s.provider } : {}),
        parentId: s.parentId ?? null,
      }) as SessionSummary,
  );

/** Claude Code's guess at the next message after a finished turn: the message box offers it. Sending anything takes it away. */
const suggestions = new Map<string, string>([['a0000000-0000-4000-8000-000000000005', 'commit it']]);

const hosts = (): SessionHostInfo[] =>
  SESSIONS.filter((s) => s.state).map(
    (s) =>
      ({
        sessionId: s.id,
        cwd: s.root,
        state: s.state === 'needs-you' && !permissions.some((p) => p.sessionId === s.id) ? 'idle' : s.state,
        model: models.has(s.id) ? models.get(s.id) : s.state === 'running' ? 'sonnet' : 'opus',
        permissionMode: modes.get(s.id) ?? 'default',
        effort: efforts.has(s.id) ? efforts.get(s.id) : 'medium',
        // The working session started on Auto, which picked Sonnet, until you pick a model yourself.
        autoPick: s.state === 'running' && !models.has(s.id) ? { model: 'sonnet' as const, reason: 'A focused change to one form', at: now, tokens: 420, allowed: ['haiku' as const, 'sonnet' as const, 'opus' as const] } : null,
        costUsd: 0,
        contextPercent: 20,
        contextTokens: null,
        contextMax: null,
        error: null,
        startedAt: now - 30 * MINUTE,
        promptedAt: null,
        queue: [],
        queueHold: null,
        profileId: profileOf(s.root),
        backgroundTasks: s.state === 'running' ? background : [],
        ...(s.provider ? { provider: s.provider } : {}),
        ...(suggestions.has(s.id) ? { suggestion: suggestions.get(s.id) } : {}),
      }) as unknown as SessionHostInfo,
  );

const request = (requestId: string, sessionIndex: number, toolName: string, input: Record<string, unknown>, extra: Partial<PermissionRequest> = {}): PermissionRequest => ({
  requestId,
  sessionId: SESSIONS[sessionIndex]!.id,
  toolName,
  toolUseId: null,
  input: input as PermissionRequest['input'],
  title: null,
  description: null,
  decisionReason: null,
  blockedPath: null,
  alwaysLabel: null,
  agentId: null,
  createdAt: now - SESSIONS[sessionIndex]!.minutesAgo * MINUTE,
  ...extra,
});

let permissions: PermissionRequest[] = [
  request('r-publish', 0, 'Bash', { command: 'npm publish --tag beta', description: 'Publish the beta to npm' }, { alwaysLabel: 'Always in tideline' }),
  request('r-upload', 1, 'Edit', { file_path: 'src/upload/retry.ts', old_string: 'const RETRIES = 3;', new_string: 'const RETRIES = 5;\nconst BACKOFF_MS = 250;' }),
  request('r-cache', 2, 'AskUserQuestion', {
    questions: [
      {
        question: 'Which cache should the tile server use?',
        header: 'Cache',
        multiSelect: false,
        options: [
          { label: 'Redis', description: 'Shared between instances, needs a server' },
          { label: 'In memory (LRU)', description: 'Simple, lost on restart' },
        ],
      },
    ],
  }),
  ...(process.env.SESHBOARD_DEMO_APPROVAL
    ? [
        request('r-schedule', 0, 'mcp__seshboard__save_schedule', {}, {
          title: 'Claude Code wants to save a schedule: "Upstream watch"',
          description: 'Seshboard starts a session with this prompt each time, without asking again.',
          // After the publish, so that stays the first thing the session asks.
          createdAt: now - MINUTE,
          approval: {
            kind: 'schedule',
            allowLabel: 'Save',
            lines: [{ text: 'Runs', detail: 'Every weekday at 9:00', depth: 0 }, { text: 'Project', detail: 'tideline', depth: 0 }],
            // Longer than goes with the list, so it loads when the card opens.
            blocks: [{ label: 'Prompt', text: `Look at what changed upstream.\n${'Read each release note and say what it means for us.\n'.repeat(400)}Then stop.` }],
            options: [{ key: 'now', label: 'Also run it now', detail: null, checked: false }],
            editor: 'schedule',
            draft: { name: 'Upstream watch' },
          },
        }),
      ]
    : []),
];

/** Archived sessions and when; reopened ones and when, so they stay listed however old (as the engine's flags). */
const archived = new Map<string, number>();
const restored = new Map<string, number>();
const setArchived = (id: string, on: boolean) => {
  if (on) archived.set(id, Date.now());
  else if (archived.delete(id)) restored.set(id, Date.now());
};
const models = new Map<string, string | null>();
const modes = new Map<string, string>();
const efforts = new Map<string, SessionHostInfo['effort']>();
let committed = false;
/** Reverted from another computer: gone from the list. */
const reverted = new Set<string>();
/** What the working session keeps running in the background; Stop takes a task away. */
let background: SessionHostInfo['backgroundTasks'] = [{ taskId: 'demo-dev-server', type: 'local_bash', description: 'npm run dev', startedAt: now - 12 * MINUTE }];

const CHANGES: GitChanges = {
  root: '/demo/harbor-api',
  branch: 'feat/rate-limits',
  baseBranch: 'main',
  base: 'uncommitted',
  error: null,
  files: [
    { path: 'src/webhooks/limit.ts', status: 'untracked', additions: 48, deletions: 0, staged: false },
    { path: 'src/webhooks/router.ts', status: 'modified', additions: 3, deletions: 1, staged: false },
    { path: 'src/webhooks/limit.test.ts', status: 'untracked', additions: 61, deletions: 0, staged: false },
    { path: 'src/config/defaults.ts', status: 'modified', additions: 6, deletions: 2, staged: false },
    { path: 'docs/webhooks.md', status: 'modified', additions: 2, deletions: 37, staged: false },
    { path: 'src/legacy/throttle.ts', status: 'deleted', additions: 0, deletions: 0, staged: false },
  ],
};

const DIFF = [
  'diff --git a/src/webhooks/router.ts b/src/webhooks/router.ts',
  'index 3f2a1c0..9b8e7d2 100644',
  '--- a/src/webhooks/router.ts',
  '+++ b/src/webhooks/router.ts',
  '@@ -1,6 +1,8 @@',
  " import { Router } from 'express';",
  " import { handle } from './handle.ts';",
  "+import { limit } from './limit.ts';",
  '+',
  ' export const router = Router();',
  ' ',
  "-router.post('/hooks/:id', handle);",
  "+router.post('/hooks/:id', limit({ perMinute: 100, key: (request) => request.params.customerId ?? request.ip }), handle);",
  " router.get('/hooks', list);",
].join('\n');

const CATCH_UP: CatchUp = {
  sessionId: 'a0000000-0000-4000-8000-000000000005',
  turnId: 'a5-17',
  generatedAt: now - 34 * MINUTE,
  source: 'model',
  state: 'finished',
  // The start of the prompt as it was written, in Markdown: the card's title is its heading.
  ask: '# Rate limits for the webhooks\n\nAdd rate limits to the webhook endpoints: 100 requests a minute per customer.',
  did: ['Added a per-customer token bucket in limit.ts', 'Put the limit in front of the webhook handler', 'Wrote 3 tests for the limit and the 429 answer'],
  skipped: [],
  need: { kind: 'commit', title: 'Commit the changes', text: 'The tests pass. Look over the diff, then commit.' },
  signals: { tests: { state: 'passed', passed: 14, command: 'npm test -- webhooks' }, diff: { files: 6, add: 120, del: 40 }, outOfScope: [], scope: null, plan: null },
  reviewMinutes: 2,
};
const read = new Set<string>();

const text = (uuid: string, role: 'user' | 'assistant', body: string, minutesAgo: number): TranscriptMessage => ({ uuid, role, timestamp: now - minutesAgo * MINUTE, parentToolUseId: null, model: null, blocks: [{ type: 'text', text: body }] });
const tool = (uuid: string, id: string, name: string, input: Record<string, unknown>, minutesAgo: number): TranscriptMessage => ({
  uuid,
  role: 'assistant',
  timestamp: now - minutesAgo * MINUTE,
  parentToolUseId: null,
  model: null,
  blocks: [{ type: 'tool_use', id, name, input: input as never, truncated: false }],
});
const result = (uuid: string, id: string, output: string, minutesAgo: number): TranscriptMessage => ({
  uuid,
  role: 'user',
  timestamp: now - minutesAgo * MINUTE,
  parentToolUseId: null,
  model: null,
  blocks: [{ type: 'tool_result', toolUseId: id, isError: false, text: output, truncated: false }],
});

/** The finished session's prompt, written as a Markdown brief (its catch-up shows the heading as the title). */
const BRIEF = '# Rate limits for the webhooks\n\nAdd rate limits to the webhook endpoints: **100 requests a minute** per customer.\n\n- Answer `429` with `Retry-After` past the limit\n- Tell me what you changed\n\nThe issue: https://github.com/acme/webhooks/issues/42.';

/** "Explain the tile renderer": its last call was stopped, with scripts in pages off. */
const SCRIPTS_OFF = 'a0000000-0000-4000-8000-000000000007';

/**
 * A small chart Claude drew (made-up numbers), wider than a phone, with a button that asks about it. For the smoke
 * steps (`SESHBOARD_DEMO_VISUAL`): the website's screenshots keep the conversation as it was.
 */
const LOAD_CHART = `<style>.wide { width: 640px; }</style>
<div class="wide"><svg viewBox="0 0 640 160" width="640" height="160" role="img" aria-label="Requests per day">
${[62, 88, 71, 104, 96, 120, 83].map((n, i) => `<rect x="${20 + i * 88}" y="${150 - n}" width="60" height="${n}" fill="var(--fill-accent)"></rect>`).join('')}
</svg></div>
<button id="ask" onclick="sendPrompt('Why was Saturday the busiest day?')">Ask about Saturday</button>
<script>document.body.dataset.scripted = 'yes';</script>`;
const DRAWN = process.env.SESHBOARD_DEMO_VISUAL === '1';

/** A chart Claude saved in the session's scratchpad, where the hub lets a device read it (`sessionFiles.ts`), and shows in its reply. */
function savedChart(sessionId: string): string {
  const folder = join(dir, 'claude-501', 'demo', sessionId, 'scratchpad');
  const path = join(folder, 'requests.png');
  if (!existsSync(path)) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path, demoChartPng());
  }
  return path;
}

function transcript(sessionId: string): TranscriptMessage[] {
  if (sessionId === COACH_CHAT) return [...coachMessages];
  if (sessionId === COMPANION_CHAT) return novaTranscript(now);
  if (sessionId === VEGA_CHAT) return vegaTranscript(now, elsewhereId ?? '');
  const p = sessionId.slice(-2);
  // A file Claude wrote, by its absolute path: the reply names it, and the app previews it through `files.read`.
  const review = join(dir, 'review.md');
  // Seshboard stopped its agent: the phone and a paired Mac show the card for it (docs/browser.md).
  const stopped = sessionId === SCRIPTS_OFF ? [tool(`${p}-18`, `${p}-t9`, 'mcp__browser__evaluate', { script: 'document.title' }, 33), result(`${p}-19`, `${p}-t9`, markedText(blockedResult('scripts-off')), 33)] : [];
  return [
    // For the smoke steps: this conversation goes on from a compacted one.
    ...(DRAWN
      ? [{
          ...text(`${p}-0`, 'user', '', 41),
          role: 'system' as const,
          blocks: [{ type: 'unknown' as const, kind: 'compact_boundary' }],
          compactSummary: 'This session is being continued from a previous conversation that ran out of context.\n\n1. **Primary request and intent:** rate limits for the webhook endpoints.\n2. **Next step:** the limiter itself.',
        }]
      : []),
    text(`${p}-1`, 'user', sessionId === CATCH_UP.sessionId ? BRIEF : 'Add rate limits to the webhook endpoints. 100 requests a minute per customer, and tell me what you changed. The issue: https://github.com/acme/webhooks/issues/42.', 40),
    text(`${p}-2`, 'assistant', "I'll look at how the webhooks are routed first.", 39),
    tool(`${p}-3`, `${p}-t1`, 'Grep', { pattern: 'router.post\\(.*webhook', path: 'src' }, 39),
    result(`${p}-4`, `${p}-t1`, 'src/webhooks/router.ts:14', 39),
    tool(`${p}-5`, `${p}-t2`, 'Read', { file_path: 'src/webhooks/router.ts' }, 38),
    result(`${p}-6`, `${p}-t2`, '...', 38),
    tool(`${p}-7`, `${p}-t3`, 'Edit', { file_path: 'src/webhooks/router.ts', old_string: "router.post('/hooks/:id', handle);", new_string: "router.post('/hooks/:id', limit({ perMinute: 100 }), handle);" }, 37),
    result(`${p}-8`, `${p}-t3`, 'ok', 37),
    tool(`${p}-9`, `${p}-t4`, 'Write', { file_path: 'src/webhooks/limit.ts', content: 'export function limit() {}' }, 36),
    result(`${p}-10`, `${p}-t4`, 'ok', 36),
    tool(`${p}-11`, `${p}-t5`, 'Edit', { file_path: 'src/webhooks/limit.test.ts', old_string: '', new_string: "it('limits', () => {});" }, 36),
    result(`${p}-12`, `${p}-t5`, 'ok', 36),
    tool(`${p}-13`, `${p}-t6`, 'Bash', { command: 'npm test -- webhooks' }, 35),
    result(`${p}-14`, `${p}-t6`, 'Tests  14 passed (14)', 35),
    tool(`${p}-15`, `${p}-t7`, 'Bash', { command: 'npm run typecheck' }, 35),
    result(`${p}-16`, `${p}-t7`, '', 35),
    tool(`${p}-16a`, `${p}-t8`, 'Write', { file_path: review, content: '' }, 35),
    result(`${p}-16b`, `${p}-t8`, 'ok', 35),
    ...(DRAWN
      ? [tool(`${p}-16c`, `${p}-t10`, 'mcp__visualize__show_widget', { title: 'requests_per_day', loading_messages: ['Adding up the days'], widget_code: LOAD_CHART }, 35), result(`${p}-16d`, `${p}-t10`, 'Visual shown.', 35)]
      : []),
    text(
      `${p}-17`,
      'assistant',
      [
        '## Rate limits are in',
        '',
        'Each customer can now call a webhook **100 times a minute**. Past that they get a `429` with a `Retry-After` header.',
        '',
        '### What changed',
        '',
        '- `src/webhooks/limit.ts`: a small *token bucket* per customer, kept in memory',
        '- `src/webhooks/router.ts`: the limit runs before `handle`',
        '- 3 new tests in `limit.test.ts`',
        // For the smoke steps: a relative path of an unknown type with a line, which opens, and an .env, which doesn't.
        ...(DRAWN ? ['- `load/peak.scn:2`: the load test, with its key in `.env`'] : []),
        '',
        '| Endpoint | Limit |',
        '| --- | --- |',
        '| `POST /hooks/:id` | 100/min |',
        '| `GET /hooks` | none |',
        '',
        'To try it:',
        '',
        '```sh',
        'for i in $(seq 1 120); do curl -s -o /dev/null -w "%{http_code}\\n" -X POST localhost:3000/hooks/demo; done | sort | uniq -c',
        '```',
        '',
        'See [the RFC](https://www.rfc-editor.org/rfc/rfc6585#section-4) for `429`. <script>alert(1)</script> stays text.',
        '',
        ...(DRAWN ? [`![Requests per day](${savedChart(sessionId)})`, '', '![The load test](load/peak.png)', ''] : []),
        // For the smoke steps: Highlights in replies (#535), with an open Decision; Perf is a block nobody defined.
        ...(DRAWN
          ? [
              '> [!CHANGED]',
              '> `src/webhooks/router.ts`: the limit runs first (+1 -1)',
              '',
              '> [!DELETED]',
              '> `src/webhooks/oldThrottle.ts`. To restore it: `git checkout HEAD~1 -- src/webhooks/oldThrottle.ts`.',
              '',
              '> [!PERF]',
              '> The limiter adds under a millisecond per request.',
              '',
              '> [!DECISION]',
              '> Where should the counts live?',
              '> 1. In memory',
              '> 2. In Redis',
              '',
              // Its text wraps on a phone, and holds code that fits on a line and a path that doesn't.
              '> [!NEXT]',
              '> When Check ends, I publish the pre-release if all three platforms pass, then follow `release.yml` and report once. The run uses its own `SESHBOARD_DATA_DIR` on `dev`.',
              '>',
              '> - The log is in `/Users/demo/Developer/acme/webhooks/load/results/2026-10-21/peak-hour-with-a-burst-of-retries.log`',
              '',
            ]
          : []),
        ...(SITE_URL ? [`The docs run on ${SITE_URL}limits`, ''] : []),
        `My review notes are in ${review}.`,
      ].join('\n'),
      34,
    ),
    ...stopped,
  ];
}

const dir = process.env.SESHBOARD_DEMO_DIR ?? join(tmpdir(), 'seshboard-remote-demo');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'review.md'), '# Review\n\nThe limit holds under load. **No changes needed.**\n');
// The project the sessions work in: the paths the reply names open from here (`sessionFolder`).
const projectDir = join(dir, 'project');
for (const [path, content] of Object.entries({
  'src/webhooks/limit.ts': "/** A token bucket per customer, kept in memory. */\nexport function limit({ perMinute }: { perMinute: number }) {\n  return { perMinute };\n}\n",
  'src/webhooks/router.ts': "router.post('/hooks/:id', limit({ perMinute: 100 }), handle);\n",
  'load/peak.scn': 'scenario peak\nrate 120 per minute\nexpect 429 after 100\n',
  '.env': 'MADE_UP_KEY=not-a-secret\n',
})) {
  mkdirSync(dirname(join(projectDir, path)), { recursive: true });
  writeFileSync(join(projectDir, path), content);
}
writeFileSync(join(projectDir, 'load/peak.png'), demoChartPng());
const keyFile = join(dir, 'identity.key');
if (!existsSync(keyFile)) writeFileSync(keyFile, crypto.getRandomValues(new Uint8Array(32)));
const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
const appState = createAppStateStore(cache.db);
// Other people share this computer: two of its sessions were started from their devices, so a computer set to All
// says whose they are (`startedBy`); the rest were started here.
const origins = new SessionOrigins(cache.db);
origins.add('a0000000-0000-4000-8000-000000000006', { id: 'demo-dmitriy', name: 'Dmitriy' });
origins.add('a0000000-0000-4000-8000-000000000005', { id: 'demo-sarah', name: 'Sarah’s MacBook' });
const watchers = new Map<string, Set<(update: TranscriptUpdate) => void>>();

/** The answer to a message from the phone, written a few words at a time as Claude would, then put in the transcript. */
const REPLY = [
  '## Done',
  '',
  'I changed **two files** and ran the tests:',
  '',
  '- `src/limit.ts`: the bucket refills every *second*',
  '- `src/limit.test.ts`: a test for the `429` answer',
  '',
  '| File | Lines |',
  '| --- | --- |',
  '| limit.ts | +12 −3 |',
  '| limit.test.ts | +28 |',
  '',
  '```ts',
  'export const REFILL_MS = 1_000;',
  '```',
  '',
  'See [the docs](https://seshboard.app/) for more.',
].join('\n');
function streamReply(sessionId: string) {
  const words = REPLY.split(/(?<=\s)/);
  let at = 0;
  const timer = setInterval(() => {
    if (at < words.length) {
      hub.stream({ sessionId, kind: 'text', text: words.slice(at, at + 2).join('') });
      at += 2;
      return;
    }
    clearInterval(timer);
    for (const listener of watchers.get(sessionId) ?? []) listener({ sessionId, mode: 'append', messages: [text(`reply-${Date.now()}`, 'assistant', REPLY, 0)], error: null } as TranscriptUpdate);
    hub.stream({ sessionId, kind: 'clear', text: '' });
  }, 120);
}

/** Ask about this session: the demo's threads per session, and a made-up answer that streams in. */
const askThreads = new Map<string, AskThread[]>();
const ASK_ANSWER = 'It changed **2 files**:\n\n- `src/webhooks/limit.ts`: a token bucket per endpoint, 60 requests a minute.\n- `src/webhooks/limit.test.ts`: tests for the limit and its reset.\n\nThe tests pass. Nothing else was touched.';

function demoAsk(sessionId: string, question: string, threadId?: string): { threadId: string; id: string; at: number } {
  const threads = askThreads.get(sessionId) ?? [];
  askThreads.set(sessionId, threads);
  const at = Date.now();
  const id = `ask-${at}`;
  let thread = threads.find((t) => t.id === threadId);
  if (!thread) {
    thread = { id: `thread-${at}`, title: question.slice(0, 80), createdAt: at, items: [] };
    threads.unshift(thread);
  }
  const words = ASK_ANSWER.split(/(?<= )/);
  let sent = 0;
  const timer = setInterval(() => {
    if (sent < words.length) {
      hub.askEvent({ sessionId, threadId: thread.id, id, delta: words.slice(sent, sent + 3).join('') });
      sent += 3;
      return;
    }
    clearInterval(timer);
    thread.items.push({ id, question, answer: ASK_ANSWER, at });
    hub.askEvent({ sessionId, threadId: thread.id, id, done: true, answer: ASK_ANSWER });
  }, 80);
  return { threadId: thread.id, id, at };
}

/** Each demo profile's plan: the 5-hour window and the week, as Claude Code's /usage reports them. */
const limit = (kind: string, percent: number, resetsInMinutes: number) => ({ kind, group: kind === 'session' ? 'session' : 'weekly', percent, resetsAt: now + resetsInMinutes * MINUTE, scope: null, severity: percent >= 85 ? 'critical' : percent >= 60 ? 'warning' : 'normal', isActive: true });
const USAGE = {
  default: { fetchedAt: now, limits: [limit('session', 44, 182), limit('weekly_all', 58, 122)], extraUsage: null },
  work: { fetchedAt: now, limits: [limit('session', 91, 212), limit('weekly_all', 5, 60 * 24 * 5 + 4 * 60)], extraUsage: null },
};

// --- Pipelines (#179): two runs, and what their buttons do in the demo world -----------------------------------------

const BUILT_IN: Pipeline = { ...BUILT_IN_PIPELINES[0]!, builtIn: true, createdAt: now, updatedAt: now };
const EXECUTE_VALIDATE: Pipeline = { ...BUILT_IN, id: 'demo-execute-validate', name: 'Execute and validate', builtIn: false, steps: BUILT_IN.steps.filter((s) => s.name !== 'Plan').map((s) => (s.kind === 'claude' && s.name === 'Execute' ? { ...s, start: 'fresh' as const } : s)) };
const PIPELINES = [BUILT_IN, EXECUTE_VALIDATE];
const ago = (minutes: number) => now - minutes * MINUTE;
const stepRow = (runId: string, index: number, sessionId: string | null, status: PipelineRunStep['status'], from: number, to: number | null, extra: Partial<PipelineRunStep> = {}): PipelineRunStep => ({
  runId,
  step: BUILT_IN.steps[index]!.name,
  index,
  round: 1,
  sessionId,
  status,
  outcome: status === 'done' ? 'clean' : null,
  verdict: null,
  reason: null,
  plan: null,
  actions: [],
  startedAt: ago(from),
  endedAt: to === null ? null : ago(to),
  ...extra,
});
const demoRun = (id: string, parent: string | null, root: string, over: Partial<PipelineRun>): PipelineRun => ({
  id,
  pipelineId: BUILT_IN.id,
  pipeline: BUILT_IN,
  parentSessionId: parent,
  task: null,
  title: '',
  projectRoot: root,
  cwd: `${root}-worktree`,
  profileId: null,
  status: 'running',
  reason: null,
  waitingFor: null,
  hold: null,
  step: 0,
  round: 1,
  sentBackTo: null,
  pr: null,
  createdAt: ago(52),
  updatedAt: now,
  endedAt: null,
  archivedAt: null,
  restoredAt: null,
  ...over,
});
const runs: PipelineRunState[] = [
  {
    run: demoRun('run-demo-usage-cost', TOGGLE, '/demo/tideline', { title: 'Add a usage cost toggle', status: 'waiting', waitingFor: 'push', reason: 'Push waits for you.', step: 3, updatedAt: ago(3) }),
    steps: [
      stepRow('run-demo-usage-cost', 0, 'a0000000-0000-4000-8000-00000000000a', 'done', 50, 40, { reason: 'plan approved' }),
      stepRow('run-demo-usage-cost', 1, 'a0000000-0000-4000-8000-00000000000b', 'done', 40, 18),
      stepRow('run-demo-usage-cost', 2, 'a0000000-0000-4000-8000-00000000000c', 'done', 18, 4, { verdict: { kind: 'pass', items: [] } }),
    ],
  },
  {
    run: demoRun(ROW_RUN, null, '/demo/harbor-api', { title: 'Retry failed webhook deliveries', task: 'Retry failed webhook deliveries with a backoff, and stop after five tries.', step: 1, createdAt: ago(16), unattended: true }),
    steps: [stepRow(ROW_RUN, 0, 'a0000000-0000-4000-8000-00000000000d', 'done', 16, 14, { reason: 'plan approved' }), stepRow(ROW_RUN, 1, 'a0000000-0000-4000-8000-00000000000e', 'working', 14, null)],
  },
];
/** Changes a run, and tells phones. */
const runChanged = (state: PipelineRunState) => {
  state.run.updatedAt = Date.now();
  setTimeout(() => hub.sessionsChanged(), 0);
  return state;
};
const runById = (runId: string) => {
  const state = runs.find((r) => r.run.id === runId);
  if (!state) throw new Error('That run is gone.');
  return state;
};
/** The step after `index`: a waiting Push, or the next step working in a sub-session of its own. */
const moveOn = (state: PipelineRunState, index: number) => {
  const next = state.run.pipeline.steps[index];
  state.run.step = index;
  state.run.reason = null;
  state.run.waitingFor = null;
  if (!next) {
    Object.assign(state.run, { status: 'done', endedAt: Date.now() });
    return;
  }
  if (next.kind === 'push') {
    Object.assign(state.run, { status: 'waiting', waitingFor: 'push', reason: `${next.name} waits for you.` });
    return;
  }
  state.run.status = 'running';
  const sessionId = crypto.randomUUID();
  SESSIONS.unshift({ id: sessionId, title: next.name, root: state.run.projectRoot, branch: 'main', minutesAgo: 0, state: 'running', parentId: state.run.parentSessionId ?? state.run.id });
  state.steps.push(stepRow(state.run.id, index, sessionId, 'working', 0, null, { step: next.name }));
};
const demoPipelines: RemotePipelines = {
  runs: () => runs,
  list: () => PIPELINES,
  run: async (input) => {
    const pipeline = PIPELINES.find((p) => p.id === input.pipelineId)!;
    const parent = input.parentSessionId ? SESSIONS.find((s) => s.id === input.parentSessionId) : null;
    const id = `run-demo-${Date.now()}`;
    const title = parent?.title ?? input.task!.split('\n')[0]!.slice(0, 80);
    const state: PipelineRunState = { run: demoRun(id, input.parentSessionId, parent?.root ?? input.projectRoot!, { pipeline, pipelineId: pipeline.id, title, task: input.task, createdAt: Date.now() }), steps: [] };
    runs.unshift(state);
    moveOn(state, 0);
    return runChanged(state);
  },
  act: async (action, runId) => {
    const state = runById(runId);
    const { run } = state;
    if (run.status === 'done' || run.status === 'stopped') throw new Error('This run has ended.');
    const current = state.steps.findLast((s) => s.index === run.step);
    if (action === 'stop') {
      if (current?.status === 'working') current.status = 'stopped';
      Object.assign(run, { status: 'stopped', endedAt: Date.now(), waitingFor: null });
    } else if (action === 'continue' && run.waitingFor === 'push') {
      // Push: committed with the message, pushed, and the pull request opened.
      state.steps.push(stepRow(runId, run.step, null, 'done', 0, 0, { step: 'Push', reason: 'Pull request #152 opened' }));
      run.pr = { number: 152, url: 'https://github.com/acme/tideline/pull/152' };
      moveOn(state, run.step + 1);
    } else if (action === 'skipStep') {
      if (current) current.status = 'skipped';
      moveOn(state, run.step + 1);
    } else if (action === 'continue') {
      moveOn(state, run.step + 1);
    } else {
      // Run this step again, or Another round: a new round in a new sub-session.
      if (current?.status === 'working') current.status = 'stopped';
      const round = (current?.round ?? 0) + 1;
      run.round = round;
      moveOn(state, run.step);
      state.steps.at(-1)!.round = round;
    }
    return runChanged(state);
  },
  archive: async (runId, on) => {
    const state = runById(runId);
    if (on && (state.run.status === 'running' || state.run.status === 'waiting')) throw new Error('The run is still going. Stop it first.');
    const tree = [state.run.parentSessionId, ...state.steps.map((s) => s.sessionId)].filter((id): id is string => Boolean(id));
    for (const id of tree) setArchived(id, on);
    if (on) state.run.archivedAt = Date.now();
    else state.run.restoredAt = Date.now();
    runChanged(state);
  },
  pushPreview: async () => ({ message: 'Add a usage cost toggle\n\nShow the estimated API cost under the message box, behind a switch in Settings › Usage.', files: 6, branch: 'feat/usage-cost', base: 'main', problem: null }),
  write: async (runId) => {
    const state = runById(runId);
    const id = crypto.randomUUID();
    SESSIONS.unshift({ id, title: state.run.title, root: state.run.projectRoot, branch: 'main', minutesAgo: 0, state: 'running' });
    for (const s of SESSIONS) if (s.parentId === runId) s.parentId = id;
    state.run.parentSessionId = id;
    runChanged(state);
    return { sessionId: id };
  },
};

/** Each session's Up next: a message queued while Claude works waits here until Send now or Remove. */
const upNextOf = new Map<string, QueuedMessage[]>();
/** What Claude answered while it worked (smoke runs only, as the chart): to the first prompt, and to what waits in Up next. */
const midTurnReplies = (sessionId: string): MidTurnReply[] =>
  DRAWN
    ? [
        { messageUuid: `${sessionId.slice(-2)}-1`, text: 'Two files so far: limit.ts and <b>router.ts</b>. The tests run next.', at: now },
        ...(upNextOf.get(sessionId) ?? []).map((m) => ({ messageUuid: m.id, text: 'Halfway. The tests still run.', at: m.createdAt })),
      ]
    : [];
const setUpNext = (sessionId: string, queue: QueuedMessage[]) => {
  upNextOf.set(sessionId, queue);
  hub.upNextChanged(sessionId, queue);
  hub.midTurnRepliesChanged(sessionId, midTurnReplies(sessionId));
};
/** A message reaches the conversation, and Claude answers it. */
const deliver = (sessionId: string, message: string): string => {
  const uuid = `sent-${Date.now()}`;
  suggestions.delete(sessionId);
  // Coach's chat keeps what you send, so a reply shows with its quote.
  if (sessionId === COACH_CHAT) {
    coachSays({ ...text(uuid, 'user', message, 0), timestamp: Date.now() }, ...(/show me/i.test(message) ? showsCanvas(Date.now()) : [{ ...text(`${uuid}-reply`, 'assistant', 'Noted.', 0), timestamp: Date.now() }]));
    return uuid;
  }
  for (const listener of watchers.get(sessionId) ?? []) listener({ sessionId, mode: 'append', messages: [text(uuid, 'user', message, 0)], error: null } as TranscriptUpdate);
  if (sessionId === CANVAS_SESSION && /go away/i.test(message)) setTimeout(goAway, 200);
  if (sessionId === CANVAS_SESSION && /show me/i.test(message)) for (const listener of watchers.get(sessionId) ?? []) listener({ sessionId, mode: 'append', messages: showsCanvas(Date.now()), error: null } as TranscriptUpdate);
  else streamReply(sessionId);
  // A companion asks for a permission of its own while it works on what you sent, in a thread or in its chat.
  if (sessionId === COMPANION_CHAT && /ask me first/i.test(message)) {
    permissions = [...permissions, { ...request('r-nova', 0, 'Bash', { command: 'git push origin login-form' }), sessionId, createdAt: Date.now() }];
    hub.sessionsChanged();
  }
  return uuid;
};

/** The version this made-up computer runs (`SESHBOARD_DEMO_VERSION`): the smoke run's is older than the app. */
const DEMO_VERSION = process.env.SESHBOARD_DEMO_VERSION ?? 'demo';

/**
 * A stand-in for Seshboard's updater, for updating it from another computer (Settings › Remote there): it hasn't
 * seen a newer version, Check for updates finds none, and an update downloads what the other computer offered, then
 * fails, since the demo computer can't restart. Update when it's idle waits in the real hub: its sessions keep working.
 */
let demoUpdate: RemoteAppUpdate = { status: 'up-to-date', currentVersion: DEMO_VERSION, availableVersion: null, downloadedVersion: null, downloadPercent: null, channel: 'stable', error: null, disabledReason: null, checkedAt: Date.now(), whenIdle: false };
const setDemoUpdate = (change: Partial<RemoteAppUpdate>) => {
  demoUpdate = { ...demoUpdate, ...change };
  hub.setAppUpdate(demoUpdate);
};
const runDemoUpdate = (command: 'check' | 'install', by: string) => {
  console.log(`[info] ${by} asked to ${command}`);
  setDemoUpdate({ status: 'checking', error: null });
  if (command === 'check') return void setTimeout(() => setDemoUpdate({ status: 'up-to-date', checkedAt: Date.now() }), 1_200);
  const steps: Array<Partial<RemoteAppUpdate>> = [{ status: 'available', availableVersion: '9.9.9', checkedAt: Date.now() }, { status: 'downloading', downloadPercent: 30 }, { downloadPercent: 80 }, { status: 'downloaded', downloadPercent: 100, downloadedVersion: '9.9.9' }, { status: 'error', error: 'The demo computer can’t restart' }];
  steps.forEach((step, i) => setTimeout(() => setDemoUpdate(step), 400 * (i + 1)));
};

// Coach (`demo-coach.ts`): there while its file is, so one smoke step can have it without another one counting it.
let coachMessages: TranscriptMessage[] = [];
const coachFile = join(dir, 'simple-chat');
if (process.env.SESHBOARD_DEMO_SIMPLE === '1') writeFileSync(coachFile, '');
else rmSync(coachFile, { force: true });
// Its chat is Detailed while the file `coach-detailed` is there when it comes.
const coachDetailed = join(dir, 'coach-detailed');
rmSync(coachDetailed, { force: true });
const coachThere = () => demoCompanions.some((c) => c.id === COACH);
const setCoach = (on: boolean) => {
  // Its recent chat goes back 31 minutes: just after midnight that would put a day line between its two requests, so
  // it ends a minute before midnight then, and the chat reads the same at any hour.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const at = Date.now() - 32 * MINUTE < today.getTime() ? today.getTime() - MINUTE : Date.now();
  const ids = new Set(coachSessions.map((s) => s.id));
  demoCompanions = demoCompanions.filter((c) => c.id !== COACH);
  permissions = permissions.filter((p) => p.requestId !== COACH_PROMPT);
  for (const s of SESSIONS.filter((s) => ids.has(s.id))) SESSIONS.splice(SESSIONS.indexOf(s), 1);
  if (PROJECTS.includes(coachProject)) PROJECTS.splice(PROJECTS.indexOf(coachProject), 1);
  if (on) {
    coachMessages = coachTranscript(at);
    demoCompanions = [...demoCompanions, { ...coach(companionBase, at), ...(existsSync(coachDetailed) ? { chatStyle: 'detailed' as const } : {}) }];
    permissions = [...permissions, coachPrompt(at)];
    // Minutes ago count from this script's start.
    SESSIONS.push(...coachSessions.map((s) => ({ ...s, minutesAgo: s.minutesAgo - Math.round((at - now) / MINUTE) })));
    PROJECTS.push(coachProject);
  }
};
/** Adds to its chat, for everyone who has it open. */
const coachSays = (...added: TranscriptMessage[]) => {
  coachMessages.push(...added);
  for (const listener of watchers.get(COACH_CHAT) ?? []) listener({ sessionId: COACH_CHAT, mode: 'append', messages: added, error: null } as TranscriptUpdate);
};
/** Your answer to its question is a message in its chat, and it says something back. */
const coachAnswered = (choice: string) => {
  const at = Date.now();
  const line = (uuid: string, role: 'user' | 'assistant', body: string): TranscriptMessage => ({ ...text(uuid, role, body, 0), timestamp: at });
  const added = [line(`c0-answer-${at}`, 'user', `Answer to “How long do you want to ride on Sunday?”: ${choice}`), line(`c0-reply-${at}`, 'assistant', `${choice} it is. I’ll keep it flat.`)];
  suggestions.set(COACH_CHAT, 'Thanks, put it in the week');
  coachSays(...added);
};
// Its brief: there while the file `simple-brief` is. With `card-fails` too, a button on it can't be carried out.
const briefFile = join(dir, 'simple-brief');
const cardFails = join(dir, 'card-fails');
if (process.env.SESHBOARD_DEMO_SIMPLE === '1') writeFileSync(briefFile, '');
else rmSync(briefFile, { force: true });
// What its morning duty found: there while the file `simple-result` is.
const resultFile = join(dir, 'simple-result');
if (process.env.SESHBOARD_DEMO_SIMPLE === '1') writeFileSync(resultFile, '');
else rmSync(resultFile, { force: true });
let coachCards: CompanionCard[] = [];
const cardsOf = (id: string): CompanionCard[] => {
  if (id !== COACH) return [];
  const there = (card: CompanionCard) => existsSync(card.id === COACH_RESULT ? resultFile : briefFile);
  coachCards = coachCards.filter(there);
  for (const card of [coachBrief(Date.now()), coachResult(Date.now())]) if (there(card) && !coachCards.some((c) => c.id === card.id)) coachCards.push(card);
  return coachCards;
};
const pressCard = async (id: string, cardId: string, action: string, item?: number, label?: string) => {
  const card = cardsOf(id).find((c) => c.id === cardId);
  const part = item === undefined ? card : card?.items[item];
  const button = part?.actions.find((a) => a.kind === action && (label === undefined || a.label === label));
  if (!card || !button) throw new Error('That card has no such button.');
  if (existsSync(cardFails)) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    throw new Error('Claude Code is not signed in.');
  }
  coachCards = coachCards.map((c) => (c === card ? answerCard(c, button, item) : c));
  hub.companionCardsChanged(id, coachCards);
  const at = Date.now();
  if (button.kind === 'message') coachSays({ ...text(`c0-card-${at}`, 'user', button.arg ?? button.label, 0), timestamp: at }, { ...text(`c0-card-reply-${at}`, 'assistant', 'Good to hear. Enjoy the ride.', 0), timestamp: at });
};
/** The paired computer Vega's session is on, by its id here; null while Vega isn't there. */
let elsewhereId: string | null = null;
const demoSeen: Record<string, number> = {};
const demoRelays: import('@seshboard/protocol').CompanionRelay[] = [];
/** Out of reach for a moment, then back. */
function goAway(): void {
  void hub.configure({ enabled: false }).then(() => setTimeout(() => void hub.configure({ enabled: true }), 2_500));
}
const terminals = demoTerminals({ cwd: projectDir, site: SITE_URL, sessions: () => SESSIONS.map((s) => s.id), log: process.env.SESHBOARD_DEMO_LINK_FILE ? `${process.env.SESHBOARD_DEMO_LINK_FILE}.typed` : null, onChange: () => hub.terminalsChanged(), onDrop: goAway, onSessionsOnly: () => hub.status().devices.forEach((device) => device.kind === 'computer' && hub.setAccess(device.id, 'sessions')) });
/** The git button of every session there: one commit to pull, two to push, and a pull request with a failing check once it is made. */
const demoGit = { behind: 1, ahead: 2, pr: false };
const DEMO_PR = { number: 214, url: 'https://github.com/acme/harbor-api/pull/214' };
const demoGitCall = async (method: SharedGitMethod, sessionId: string, params: Record<string, unknown>): Promise<unknown> => {
  switch (method) {
    case 'worktree.status':
      return { path: CHANGES.root, root: CHANGES.root, isWorktree: false, branch: CHANGES.branch, baseBranch: 'main', ahead: 2, behind: 0, uncommitted: committed ? 0 : CHANGES.files.length - reverted.size, upstream: `origin/${CHANGES.branch}`, unpushed: demoGit.ahead, behindUpstream: demoGit.behind, hasRemote: true, pushRemote: 'origin', mainCheckout: { branch: CHANGES.branch, dirty: true } } satisfies WorktreeStatus;
    case 'github.origin':
      return { origin: null };
    case 'git.sync':
      if (params.action === 'pull') demoGit.behind = 0;
      if (params.action === 'push') demoGit.ahead = 0;
      return { terminalId: terminals.ran(sessionId, params.action === 'pull' ? 'Pull' : params.action === 'push' ? 'Push' : 'Fetch') };
    case 'git.commitMessage':
      return { message: 'Limit webhook calls per customer' };
    case 'git.commit':
      committed = true;
      return { terminalId: terminals.ran(sessionId, 'Commit') };
    case 'git.prDraft':
      return { path: CHANGES.root, branch: CHANGES.branch!, remote: 'origin', hasUpstream: true, ahead: demoGit.ahead, commits: ['Limit webhook calls per customer', 'Test the token bucket'], files: 5, additions: 120, deletions: 40, base: (params.base as string | undefined) ?? 'main', remoteDefault: 'main', branches: ['main', 'release/2.4'], repo: 'acme/harbor-api', templates: [], existingPr: null, gh: { installed: true, signedIn: true, host: 'github.com' } } satisfies PrDraft;
    case 'git.prCreate': {
      const progress = { jobId: params.jobId as string, cwd: CHANGES.root, pr: null, compareUrl: null, error: null };
      setTimeout(() => hub.prProgress({ ...progress, step: 'create' }), 300);
      setTimeout(() => {
        Object.assign(demoGit, { ahead: 0, pr: true });
        hub.prProgress({ ...progress, step: 'done', pr: { ...DEMO_PR, draft: false } });
      }, 600);
      return {};
    }
    case 'git.prFor':
      return { pr: demoGit.pr ? { ...DEMO_PR, state: 'open', draft: false } : null };
    case 'git.pages':
      return { repo: { name: 'acme/harbor-api', url: 'https://github.com/acme/harbor-api', github: true }, branch: { name: CHANGES.branch!, url: `https://github.com/acme/harbor-api/tree/${CHANGES.branch}` } };
    case 'git.prChecks': {
      const check = (name: string, bucket: 'pass' | 'fail', job: number) => ({ name, bucket, workflow: 'CI', description: '', link: `https://github.com/acme/harbor-api/actions/runs/4520/job/${job}`, startedAt: new Date(now - 4 * MINUTE).toISOString(), completedAt: new Date(now - MINUTE).toISOString() });
      return { checks: demoGit.pr ? ({ path: CHANGES.root, branch: CHANGES.branch!, pr: DEMO_PR, checks: [check('test', 'fail', 1), check('lint', 'pass', 2)], summary: 'fail', error: null, at: Date.now() } satisfies PrChecks) : null };
    }
    case 'git.prCheckLogs':
      return { logs: (params.checks as Array<{ name: string; workflow: string; link: string }>).map((c) => ({ ...c, log: 'FAIL src/webhooks/limit.test.ts\nexpected 429, got 200', note: null })) };
    case 'git.prReady':
      return {};
  }
};
const demoAgentPage = (sessionId: string) =>
  sessionId === 'a0000000-0000-4000-8000-000000000005' ? { data: readFileSync(new URL('../apps/browser-extension/store/screenshot-2-console.jpg', import.meta.url)).toString('base64'), mimeType: 'image/jpeg' as const, url: 'https://portal.example/webhooks' } : null;
/** What someone who took the page over did in it. */
const agentPageActs: string[] = [];
let agentPageDone = () => {};

/** The session with canvases, next to Coach's chat. */
const CANVAS_SESSION = 'a0000000-0000-4000-8000-000000000006';
const canvases = demoCanvases(dir, COACH_CHAT, [COACH_CHAT, CANVAS_SESSION], () => hub.canvasesChanged(), { id: COACH, name: 'Coach', db: cache.db, deliver: (message) => void deliver(COACH_CHAT, message) });
const hub: RemoteHub = new RemoteHub({
  db: cache.db,
  appState,
  appVersion: DEMO_VERSION,
  appUrl: APP_URL,
  filesDir: join(dir, 'remote-files'),
  computerName: () => process.env.SESHBOARD_DEMO_NAME ?? "Elio's iMac",
  identity: async () => new Uint8Array(readFileSync(keyFile)),
  sources: () => ({ summaries: summaries(), live: [], hosts: hosts(), permissions }),
  archiveAfterDays: () => 30,
  scope: () => 'switchboard',
  projects: () => PROJECTS.map((p, order) => ({ ...p, icon: p.name === 'tideline' ? TIDELINE_ICON : null, exists: true, added: true, order, defaults: { ...NO_DEFAULTS, branch: null } })),
  profiles: () => ({ profiles: PROFILES, defaultId: 'default' }),
  readTranscript: async (sessionId) => transcript(sessionId),
  // `native`, as the engine resolves paths: on Windows the other one keeps a short name (`RUNNER~1`) in the temp folder.
  scratchpadRoots: async () => [realpathSync.native(dir)],
  terminals,
  canvases: canvases.shared,
  sessionFolder: () => projectDir,
  watchTranscript: (sessionId, listener) => {
    const set = watchers.get(sessionId) ?? new Set();
    watchers.set(sessionId, set.add(listener));
    // The whole conversation first, as the engine's watch sends it. Not Coach's: it stands for one too long to send whole,
    // so the steps have earlier messages to ask for.
    if (sessionId !== COACH_CHAT) queueMicrotask(() => set.has(listener) && listener({ sessionId, mode: 'replace', messages: transcript(sessionId), error: null }));
    return () => set.delete(listener);
  },
  send: async (sessionId, message, mode, images) => {
    if (/refuse this/i.test(message)) throw new RpcError('FORBIDDEN', 'That session is open in a terminal.');
    if (linkFile) appendFileSync(`${linkFile}.sent`, `${JSON.stringify({ sessionId, text: message, mode, images: images?.length ?? 0 })}\n`);
    if (mode === 'queue' && SESSIONS.find((s) => s.id === sessionId)?.state === 'running') {
      const id = `queued-${Date.now()}`;
      setUpNext(sessionId, [...(upNextOf.get(sessionId) ?? []), { id, text: message, attachments: [], createdAt: Date.now() }]);
      return { messageUuid: id, queued: true };
    }
    return { messageUuid: deliver(sessionId, message), queued: false };
  },
  dequeue: (sessionId, id) => setUpNext(sessionId, (upNextOf.get(sessionId) ?? []).filter((m) => m.id !== id)),
  upNext: (sessionId) => upNextOf.get(sessionId) ?? [],
  midTurnReplies,
  sendQueuedNow: async (sessionId, id) => {
    const message = upNextOf.get(sessionId)?.find((m) => m.id === id);
    if (!message) return;
    setUpNext(sessionId, upNextOf.get(sessionId)!.filter((m) => m.id !== id));
    deliver(sessionId, message.text);
  },
  interrupt: async () => {},
  stopTask: async (_sessionId, taskId) => {
    background = background.filter((task) => task.taskId !== taskId);
    hub.sessionsChanged();
  },
  // A few of what a session lists on a real computer, so the / menu has skills and commands.
  commands: async () => [
    { name: 'review', description: 'Review a pull request', argumentHint: '[pr]' },
    { name: 'release-notes', description: 'Write the release notes for the next version', argumentHint: '' },
    { name: 'compact', description: 'Clear the conversation but keep a summary in context', argumentHint: '<optional instructions>' },
  ],
  respond: (requestId) => {
    permissions = permissions.filter((p) => p.requestId !== requestId);
    hub.sessionsChanged();
  },
  // A new session in the demo world, working, titled with its prompt.
  create: async (root, prompt, choice) => {
    const id = crypto.randomUUID();
    SESSIONS.unshift({ id, title: prompt.split('\n')[0]!.slice(0, 80), root, branch: choice.checkoutBranch ?? 'main', minutesAgo: 0, state: 'running' });
    setTimeout(() => hub.sessionsChanged(), 0);
    return { sessionId: id };
  },
  // The Copilot profile is GitHub Copilot's, the Codex one OpenAI Codex's and the Vibe one Mistral Vibe's, each with
  // its own modes and models; their sessions start like the others.
  providerOfProfile: (profileId) =>
    profileId === 'codex'
      ? {
          id: 'codex',
          name: 'OpenAI Codex',
          // The phone's modes are Claude Code's four: Don't ask (beyond them) isn't offered there, as the engine does.
          modes: CODEX_MODES.filter(isRemoteMode),
          supports: ['delete', 'effort', 'worktree', 'branch', 'later', 'schedule', 'trigger'],
        }
      : profileId === 'vibe'
      ? {
          id: 'vibe',
          name: 'Mistral Vibe',
          // The phone's modes are Claude Code's four: Bypass permissions (beyond them) isn't offered there, as the engine does.
          modes: VIBE_MODES.filter(isRemoteMode),
          supports: ['delete', 'effort', 'ask', 'worktree', 'branch', 'later', 'schedule', 'trigger'],
        }
      : profileId === 'copilot'
      ? {
          id: 'copilot',
          name: 'GitHub Copilot',
          modes: [
            { value: 'default', label: 'Ask before edits', description: 'Approve every edit and command' },
            { value: 'acceptEdits', label: 'Accept edits', description: 'File edits apply, commands still ask' },
            { value: 'plan', label: 'Plan mode', description: 'Copilot plans before it changes anything' },
            { value: 'auto', label: 'Auto mode', description: 'Copilot keeps going until the task is done, without asking' },
          ],
          supports: [],
        }
      : null,
  providerReady: async (profileId) => ({
    problem: null,
    models: profileId === 'codex' ? [
      { value: 'gpt-5.3-codex', displayName: 'GPT-5.3 Codex', description: '', supportsEffort: true },
      { value: 'gpt-5.3-codex-mini', displayName: 'GPT-5.3 Codex Mini', description: '', supportsEffort: true },
    ] : profileId === 'vibe' ? [
      { value: 'mistral-large-latest', displayName: 'Mistral Large', description: '', supportsEffort: true },
      { value: 'mistral-small-latest', displayName: 'Mistral Small', description: '', supportsEffort: true },
    ] : [
      { value: 'gpt-5-mini', displayName: 'GPT-5 mini', description: '', supportsEffort: false },
      { value: 'claude-sonnet-5', displayName: 'Claude Sonnet 5', description: '', supportsEffort: true },
    ],
  }),
  branches: async () => ({ current: 'main', branches: ['main', 'feat/onboarding', 'fix/login-redirect'], checkedOutElsewhere: [] }),
  queue: () => ({ id: `later-${Date.now()}` }),
  markRead: (sessionId) => void read.add(sessionId),
  markUnread: (sessionId) => void read.delete(sessionId),
  // The list is read afresh each time: nothing to send again.
  assigned: () => {},
  setFlags: (sessionId, flags) => {
    if (flags.archived !== undefined) setArchived(sessionId, flags.archived);
  },
  setModel: async (sessionId, model) => void models.set(sessionId, model),
  setEffort: async (sessionId, effort) => void efforts.set(sessionId, effort),
  setPermissionMode: async (sessionId, mode) => void modes.set(sessionId, mode),
  autoModel: () => ({ enabled: true, allowed: ['haiku', 'sonnet', 'opus'] }),
  globalPermissionMode: () => 'default',
  // No global model or effort set on this made-up computer: sessions start on Claude Code's defaults.
  globalModel: () => NO_GLOBAL_MODEL,
  // No demo session is at a usage limit.
  limit: () => null,
  models: () => [
    { value: 'default', displayName: 'Default', description: 'Opus for planning, Sonnet for the rest', supportsEffort: true },
    { value: 'opus', displayName: 'Opus', description: 'Most capable for complex work', supportsEffort: true },
    { value: 'sonnet', displayName: 'Sonnet', description: 'Best for everyday tasks', supportsEffort: true },
    { value: 'haiku', displayName: 'Haiku', description: 'Fastest for quick answers', supportsEffort: false },
  ],
  ask: (sessionId, question, threadId) => demoAsk(sessionId, question, threadId),
  askThreads: (sessionId) => ({ threads: askThreads.get(sessionId) ?? [] }),
  usage: async (profileId) => ({ usage: USAGE[profileId as keyof typeof USAGE] ?? null, error: null }),
  // A demo answers for whichever account asks, so the app's Usage view has another computer to count; with
  // `SESHBOARD_DEMO_NO_ACCOUNT=1` no profile here signs in to it.
  tokens: (_account, params) => (process.env.SESHBOARD_DEMO_NO_ACCOUNT === '1' ? null : demoTokens(params)),
  // Each demo session's tokens at list prices; a window counts the sessions that last worked in it.
  sessionCost: (sessionId) => (TOKENS[sessionId] ? { usd: costOf(TOKENS[sessionId]!.tokens, TOKENS[sessionId]!.model) ?? 0, partial: false } : null),
  windowCosts: (_account, windows) =>
    windows.map((w) => {
      const family = w.scope?.split(/ /)[0]?.toLowerCase() ?? null;
      const usd = SESSIONS.filter((s) => TOKENS[s.id] && now - s.minutesAgo * MINUTE >= w.from && (!family || TOKENS[s.id]!.model.includes(family))).reduce(
        (sum, s) => sum + (costOf(TOKENS[s.id]!.tokens, TOKENS[s.id]!.model) ?? 0),
        0,
      );
      return { ...w, usd, partial: false };
    }),
  catchUp: (sessionId) => (sessionId === CATCH_UP.sessionId && !committed ? CATCH_UP : null),
  changes: async () => ({ ...CHANGES, files: committed ? [] : CHANGES.files.filter((f) => !reverted.has(f.path)) }),
  changesNow: async () => ({ ...CHANGES, files: committed ? [] : CHANGES.files.filter((f) => !reverted.has(f.path)) }),
  stage: async (_sessionId, paths, staged) => {
    CHANGES.files = CHANGES.files.map((f) => (paths.includes(f.path) ? { ...f, staged } : f));
  },
  revert: async (_sessionId, paths) => paths.forEach((path) => reverted.add(path)),
  diff: async () => ({ diff: DIFF, truncated: false }),
  git: demoGitCall as SharedGit,
  // The finished session's agent has a page open; the others have none.
  agentPage: async (sessionId) => demoAgentPage(sessionId),
  // Live after three seconds in which it can't be, so both show. It changes only at what someone does in it: its address says what.
  nextAgentPage: async (sessionId, after) => {
    if (after) await Promise.race([new Promise((resolve) => setTimeout(resolve, 3_000)), ...(after > 1 ? [new Promise<void>((resolve) => (agentPageDone = resolve))] : [])]);
    if (!after) return { at: 1, line: { stopped: 'The page did not draw a picture. Its window can be minimized, or that computer locked.' } };
    const page = demoAgentPage(sessionId);
    return { at: 2 + agentPageActs.length, line: { page: page && { ...page, url: page.url + (agentPageActs.length ? `/${agentPageActs.join('/')}` : '') } } };
  },
  // Typing `lost` is someone there who takes it back.
  actInAgentPage: async (sessionId, act) => {
    // What comes names the site in the picture.
    if (act?.site !== 'https://portal.example') return;
    if ('text' in act && act.text === 'lost') return hub.giveBack(sessionId);
    if ('mouse' in act ? act.mouse !== 'down' : 'scroll' in act) return;
    agentPageActs.push('mouse' in act ? `click-${Math.round(act.x * 100)}-${Math.round(act.y * 100)}` : 'key' in act ? act.key : 'text' in act ? act.text : '');
    agentPageDone();
  },
  // Not a git checkout: the engine's own scan.
  files: { list: (folder) => new FileIndex().listAll(folder), grep: (cwd, query, _searchId, skip) => grep({ cwd, ...query, limit: REMOTE_GREP_LIMIT, git: false, files: () => new FileIndex().list(cwd), skip }) },
  commit: async (_sessionId, message, staged) => {
    // Says what it was asked for, for the smoke step.
    if (/fail/i.test(message)) return { ok: false, output: `git commit (${staged ? 'only what is staged' : 'every change'})\n` + 'husky - pre-commit hook\n> eslint src\n\nsrc/webhooks/limit.ts\n  12:5  error  Unexpected console statement  no-console\n\n1 problem (1 error, 0 warnings)\nhusky - pre-commit script failed (code 1)' };
    committed = true;
    return { ok: true, sha: '9b8e7d2c4f1a6b3e5d7c9a0b1c2d3e4f5a6b7c8d' };
  },
  pipelines: demoPipelines,
  // Triggers (#180, #185): failing CI started the flaky test's fix, and a new issue started the webhook run.
  triggerSessions: () => [
    { sessionId: 'a0000000-0000-4000-8000-000000000002', triggerId: 'demo-ci', eventId: 'demo-ci-4512', triggerName: 'CI fails on main', kind: 'ci', ref: 'CI #4512', url: 'https://github.com/acme/harbor-api/actions/runs/4512', at: ago(7) },
    { sessionId: ROW_RUN, triggerId: 'demo-issues', eventId: 'demo-issue-212', triggerName: 'New bug issues', kind: 'issue', ref: '#212', url: 'https://github.com/acme/harbor-api/issues/212', at: ago(16) },
  ],
  // An orchestrator (docs/orchestrator.md): Tidy up the release notes started Publish the beta, which waits on you, and
  // one start waits in the queue. Its workers are sessions the list has already, so no list gains a row.
  // Companions (#424): Nova started Move the login form (working) and Pick a cache (which asks you); Atlas has no chat yet.
  companions: {
    list: () => demoCompanions,
    remoteStarted: (key) => {
      const there = parseRemoteKey(key);
      return there && computers.lastSessionOf(there.computerId, there.sessionId);
    },
    cards: cardsOf,
    cardParts: (_id, cardId) => (cardId === COACH_RESULT ? coachResultParts : []),
    cardAction: pressCard,
    seen: () => demoSeen,
    markSeen: (id, seen) => {
      for (const [job, at] of Object.entries(seen)) demoSeen[job] = Math.max(demoSeen[job] ?? 0, at);
      hub.companionSeenChanged(id, demoSeen);
    },
    relays: (chat) => demoRelays.filter((r) => r.chatSessionId === chat),
    relay: async (companionId, sessionId, text, quote, mode, images) => {
      const c = demoCompanions.find((c) => c.id === companionId);
      const job = c?.started.find((s) => s.sessionId === sessionId);
      if (!job || !c?.sessionId) throw new Error('No such job.');
      const kept = () => {
        const at = Date.now();
        demoRelays.push({ id: `relay-${at}`, companionId, chatSessionId: c.sessionId!, sessionId, text, title: job.title, quoteKey: quote?.key ?? '', excerpt: quote?.excerpt ?? '', at });
        hub.companionRelaysChanged(c.sessionId!, demoRelays.filter((r) => r.chatSessionId === c.sessionId));
      };
      if (parseRemoteKey(sessionId)) {
        await relayThere(computers, sessionId, { text, mode: mode ?? 'queue', images: images ?? [] });
        return kept();
      }
      if (linkFile) writeFileSync(`${linkFile}.relay`, mode ?? 'queue');
      const at = Date.now();
      if (mode === 'queue' && SESSIONS.find((s) => s.id === sessionId)?.state === 'running') {
        setUpNext(sessionId, [...(upNextOf.get(sessionId) ?? []), { id: `queued-${at}`, text, attachments: images ?? [], createdAt: at }]);
      } else deliver(sessionId, text);
      kept();
    },
    start: async (id) => {
      const companion = demoCompanions.find((c) => c.id === id);
      if (!companion) throw new Error('No such companion.');
      return companion.sessionId ?? COMPANION_CHAT;
    },
    rename: (id, name) => {
      demoCompanions = demoCompanions.map((c) => (c.id === id ? { ...c, name } : c));
      hub.sessionsChanged();
    },
    setPaused: (id, paused) => {
      demoCompanions = demoCompanions.map((c) => (c.id === id ? { ...c, paused } : c));
      hub.sessionsChanged();
    },
    answer: async (id, suggestionId) => {
      demoCompanions = demoCompanions.map((c) => (c.id === id ? { ...c, suggestions: c.suggestions.filter((s) => s.id !== suggestionId) } : c));
      hub.sessionsChanged();
    },
    answerQuestion: async (id, questionId, action, { choice, text, until }) => {
      console.log(`Nova's question: ${action} ${choice ?? text ?? ''}`);
      demoCompanions = demoCompanions.map((c) => {
        const asked = c.id === id ? [...c.questions, ...(c.handled ?? [])].find((q) => q.id === questionId) : undefined;
        if (!asked) return c;
        const questions = c.questions.filter((q) => q.id !== questionId);
        if (action === 'not-now' || action === 'later') return { ...c, questions: [...questions, { ...asked, state: 'later' as const, laterUntil: until ?? null }] };
        if (action === 'open') return { ...c, questions: [...questions, { ...asked, state: 'open' as const, laterUntil: null }] };
        const answer = action === 'dismiss' ? null : [choice, text].filter(Boolean).join('. ');
        return { ...c, questions, handled: [{ ...asked, state: 'answered' as const, answer, handledAt: Date.now() }, ...(c.handled ?? []).filter((q) => q.id !== questionId)] };
      });
      if (id === COACH && choice) coachAnswered(choice);
      hub.sessionsChanged();
    },
    setLater: (id, item, until) => {
      demoCompanions = demoCompanions.map((c) => (c.id === id ? { ...c, later: [...(c.later ?? []).filter((l) => l.item !== item), ...(until === undefined ? [] : [{ item, until }])] } : c));
      hub.sessionsChanged();
    },
    setFollow: (id, root, follow) => {
      demoCompanions = demoCompanions.map((c) => (c.id === id ? { ...c, follows: { ...c.follows, [root]: follow } } : c));
      hub.sessionsChanged();
    },
    activity: (id) => (id === 'demo-nova' ? { today: 182_000, week: 2_400_000 } : { today: 0, week: 0 }),
    // An index (notes.md) and its topic files, as a companion keeps them.
    notes: (id, path) => {
      if (id !== 'demo-nova') return '';
      if (path === 'people/elio.md') return '# Elio\n\n- Likes small pull requests.\n- Reviews in the morning.\n';
      if (path === 'projects/tideline.md') return '# Tideline\n\n- Releases go out on Fridays.\n';
      if (path) throw new Error('That notes file is gone.');
      return '# Nova’s notes\n- [Elio](people/elio.md): how Elio likes to work\n- [Tideline](projects/tideline.md): releases on Fridays\n';
    },
  },
  orchestrators: () => [
    {
      sessionId: 'a0000000-0000-4000-8000-000000000006',
      projectRoot: '/demo/tideline',
      createdAt: ago(100),
      workers: [
        { sessionId: 'a0000000-0000-4000-8000-000000000001', itemId: null, title: 'Publish the beta', startedAt: ago(90), pr: { number: 318, url: 'https://github.com/acme/tideline/pull/318', state: 'open' } },
        { sessionId: null, itemId: 'demo-queued-changelog', title: 'Update the changelog', startedAt: ago(80) },
      ],
    },
  ],
  runAppUpdate: runDemoUpdate,
  onStatus: () => {},
  log: (level, message) => console.log(`[${level}] ${message}`),
});
// The hub learns who sent a message as it comes in; this one was there before.
hub['sentFrom'].set(COMPANION_CHAT, new Map([[NOVA_ROOT, 'iPhone']]));
hub.setAppUpdate(demoUpdate);

// Vega (`demo-vega.ts`): there while the file `elsewhere` is, once the computer it names is paired and connected.
const elsewhereFile = join(dir, 'elsewhere');
rmSync(elsewhereFile, { force: true });
const deviceSecret = crypto.getRandomValues(new Uint8Array(32));
const computers = new ComputerHub({
  db: cache.db,
  deviceKey: async () => deviceSecret,
  computerName: () => process.env.SESHBOARD_DEMO_NAME ?? 'Demo Mac',
  onStatus: () => hub.sessionsChanged(),
  onEvent: (event) => event.name === 'sessions.changed' && hub.sessionsChanged(),
  log: (level, message) => console.log(`[${level}] ${message}`),
});
let asking = false;
const followElsewhere = async () => {
  const there = computers.status().computers[0];
  if (!existsSync(elsewhereFile)) {
    if (!elsewhereId) return;
    demoCompanions = demoCompanions.filter((c) => c.id !== VEGA);
    SESSIONS.splice(SESSIONS.indexOf(vegaSession), 1);
    computers.forget(elsewhereId);
    elsewhereId = null;
    return hub.sessionsChanged();
  }
  if (elsewhereId || asking) return;
  if (there?.state === 'connected') {
    asking = true;
    // Its list, so what its session does there is known.
    await computers.call(there.id, 'sessions.list', {}).catch(() => {});
    asking = false;
    elsewhereId = there.id;
    demoCompanions = [...demoCompanions, vega(companionBase, Date.now(), there.id)];
    SESSIONS.push(vegaSession);
    return hub.sessionsChanged();
  }
  const { pairing } = computers.status();
  if (there || (pairing && pairing.state !== 'failed')) return;
  const link = readFileSync(elsewhereFile, 'utf8').trim();
  if (existsSync(link)) await computers.add(readFileSync(link, 'utf8').trim()).catch(() => {});
};

// The theme the demo computer shows (Theme on the phone): `SESHBOARD_DEMO_THEME=catppuccin` takes a built-in theme's
// own colours (without the app's generator, which needs the renderer), else Demo Time's.
const themeName = process.env.SESHBOARD_DEMO_THEME ?? 'demo-time';
const themeFile = JSON.parse(readFileSync(new URL(`../apps/ui/src/themes/${themeName}.json`, import.meta.url), 'utf8')) as ThemeFile;
const modeOf = (mode: ThemeModeFile | undefined) => (mode ? { ...(mode.canvas ? { bg: mode.canvas } : {}), ...(mode.accent ? { accent: mode.accent } : {}), ...mode.colors } : {});
hub.setTheme({ name: themeFile.name, light: modeOf(themeFile.light), dark: modeOf(themeFile.dark) });

await hub.configure({ enabled: true, port: PORT });
// `SESHBOARD_DEMO_APP=demo-coach` (with SESHBOARD_DEMO_SIMPLE=1): links to that companion as its own app, in place of the
// whole remote app.
const appOf = process.env.SESHBOARD_DEMO_APP;
if (appOf && existsSync(coachFile) && !coachThere()) setCoach(true);
// While the file `app-link` is there, the links are to Coach as its own app.
const appLinkFile = join(dir, 'app-link');
rmSync(appLinkFile, { force: true });
let appLinks = false;
const newLink = () => (appLinks ? hub.startAppPairing(COACH, 'Coach') : appOf ? hub.startAppPairing(appOf, process.env.SESHBOARD_DEMO_APP_NAME ?? 'Coach') : hub.startPairing()).url;
const url = newLink();
console.log(`\nA browser paired before connects by itself at ${APP_URL}. To pair one, open this link (good for two minutes):\n\n  ${url}\n`);
// For scripts (the smoke test pairs the app with it).
console.log(`pairing-link: ${url}`);
const linkFile = process.env.SESHBOARD_DEMO_LINK_FILE;
// A new link makes the one before it useless, so each lasts a full minute (a reader goes by the file's time).
let renew: ReturnType<typeof setTimeout> | undefined;
const writeLink = (link: string) => {
  clearTimeout(renew);
  writeFileSync(linkFile!, link);
  renew = setTimeout(tryRenew, 60_000);
};
const tryRenew = () => {
  // Not while a pairing waits for Allow, nor while the connection is dropped (the terminal's `drop`).
  if (hub.status().pairing.request || !hub.status().address) renew = setTimeout(tryRenew, 1_000);
  else writeLink(newLink());
};
if (linkFile) writeLink(url);

// Allow every phone that asks, as you would click Allow on the computer.
const allow = setInterval(() => {
  if (existsSync(coachFile) !== coachThere()) {
    setCoach(existsSync(coachFile));
    hub.sessionsChanged();
  }
  // Coach has to be there for a link to it; back to the usual links needs nothing.
  if (linkFile && existsSync(appLinkFile) !== appLinks && (appLinks || coachThere()) && !hub.status().pairing.request) {
    appLinks = !appLinks;
    writeLink(newLink());
  }
  void followElsewhere();
  // Every Seshboard that paired may open the dev server, use the terminals and see the agents' pages.
  if (SITE)
    for (const device of hub.status().devices)
      if (device.kind === 'computer' && device.access !== 'full') {
        hub.setAccess(device.id, 'full');
        hub.setBrowser(device.id, true);
      }
  const asked = hub.status().pairing.request;
  if (asked) {
    hub.decidePairing(asked.id, true);
    console.log(`Paired ${asked.name}. Press Ctrl+C to stop.`);
    // A link is good for one pairing: the next device (a later smoke step) gets a fresh one, once this one is done.
    if (linkFile) setTimeout(() => writeLink(newLink()), 500);
  }
}, 200);

const stop = () => {
  clearInterval(allow);
  clearTimeout(renew);
  computers.stop();
  hub.stop();
  cache.close();
  void canvases.stop().finally(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
