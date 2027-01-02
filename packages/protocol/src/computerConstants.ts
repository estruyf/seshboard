import type { MethodName } from './rpc.ts';
import type { RemoteContract } from './remote.ts';

/** Other computers' constants, without zod, for the app's windows too (see `computers.ts`). */

/**
 * The `Origin` this Seshboard sends when it connects to another computer's Remote. A browser page can't send it,
 * so it never widens what a website can reach; it is no lock either (any program can send any `Origin`): the
 * handshake with the paired device key is.
 */
export const REMOTE_DESKTOP_ORIGIN = 'switchboard-desktop://switchboard';

/**
 * The colours a paired computer can have, to tell computers apart (Settings › Remote, Other computers). `violet` is
 * the `remote` token, what every computer has until you pick another; the others use the profile colours' tokens.
 */
export const COMPUTER_COLORS = ['violet', 'blue', 'green', 'yellow', 'orange', 'red', 'gray'] as const;
export type ComputerColor = (typeof COMPUTER_COLORS)[number];

/**
 * Which of a paired computer's notifications this one shows (Settings › Remote, Other computers): `all` (needs you,
 * finished and failed, as for a session here), `started-here` ("Only mine": all of them, for the sessions that are
 * mine there, `isMine`), `needs-you` (only a session that waits for you), or `off`. Its sessions still show in the
 * sidebar either way: which of them show is the Mine / All filter on its chip there, not this.
 */
export const COMPUTER_NOTIFY = ['all', 'started-here', 'needs-you', 'off'] as const;

/** How many of the sessions that are mine on another computer this one remembers (`isMine`): the most recent. */
export const COMPUTER_STARTED_MAX = 200;
export type ComputerNotify = (typeof COMPUTER_NOTIFY)[number];

/**
 * What a paired computer may do on this one (#551), set here for each: `sessions` (the default: follow and steer its
 * sessions, what every paired device may) or `full` (also what runs or changes anything as you: a terminal, dev
 * servers, files and git). A phone or a browser is always `sessions`.
 */
export const COMPUTER_ACCESS = ['sessions', 'full'] as const;
export type ComputerAccess = (typeof COMPUTER_ACCESS)[number];

/** The longest name you can give a paired computer here. */
export const COMPUTER_NAME_MAX = 60;

/**
 * What a window may ask another computer. Not `hello` (the engine says it once per connection), and not push
 * notifications or `device.visibility`, which are a browser's: this computer stays connected and tells you itself.
 */
export const COMPUTER_METHODS = [
  'sessions.list',
  'sessions.archived',
  'session.lookup',
  'projects.list',
  'projects.branches',
  'transcript.get',
  'transcript.watch',
  'transcript.unwatch',
  'session.visual',
  'canvases.list',
  'session.send',
  'session.queue.remove',
  'session.queue.sendNow',
  'session.queue.move',
  'session.interrupt',
  'session.stopTask',
  'session.respond',
  'session.approvalText',
  'session.create',
  'later.add',
  'session.ask',
  'session.askThreads',
  'session.markRead',
  'session.markUnread',
  'session.setFlags',
  'session.setModel',
  'session.setEffort',
  'session.setPermissionMode',
  'options.get',
  'providers.ready',
  'usage.get',
  'usage.tokens',
  'usage.sessionCost',
  'usage.windowCosts',
  'activity.range',
  'limits.get',
  'limits.resume',
  'limits.arm',
  'catchup.get',
  'agents.policy',
  'agents.companions',
  'sessions.find',
  'session.brief',
  'session.message',
  'session.reply',
  'links.create',
  'links.update',
  'links.remove',
  'pair.back',
  'changes.get',
  'changes.diff',
  'changes.commit',
  'changes.stage',
  'changes.revert',
  'files.read',
  'session.commands',
  'files.image',
  'files.resolve',
  'files.list',
  'files.search',
  'files.grep',
  'git.status',
  'git.sync',
  'git.commitMessage',
  'git.commit',
  'git.prDraft',
  'git.prCreate',
  'git.prFor',
  'git.pages',
  'git.prReady',
  'git.prChecks',
  'git.prCheckLogs',
  'browser.picture',
  'projects.clonePlan',
  'projects.clone',
  'projects.cancelClone',
  'pipelines.list',
  'pipelines.run',
  'runs.continue',
  'runs.retryStep',
  'runs.anotherRound',
  'runs.skipStep',
  'runs.stop',
  'runs.archive',
  'runs.pushPreview',
  'runs.write',
  'app.update.check',
  'app.update.install',
  'app.update.cancel',
  // The desktop inbox acts on the companion's own computer, never on a local session with the same id.
  'companion.rename',
  'companion.pause',
  'companion.notes',
  'companion.activity',
  'companion.lookNow',
  'companion.queue',
  'companion.question',
  'companion.suggestion',
  'companion.relay',
  'companion.relays',
  'companion.seen',
  'companion.markSeen',
  'companion.cards',
  'companion.cardAction',
  'companion.cardParts',
  'companion.later',
  'companion.follow',
  'companion.tryDuty',
  'companion.saveDuty',
] as const satisfies ReadonlyArray<MethodName<RemoteContract>>;
export type ComputerMethod = (typeof COMPUTER_METHODS)[number];

/** How long this computer waits for an answer that may take longer than most: a commit's hooks get 5 minutes there (`commitAll`), thousands of files take a while, and a commit message may be asked of two models. A companion's brief and the try of a duty get 10 minutes there (`LOOK_TIMEOUT_MS`), after their sources are tested. */
export const COMPUTER_CALL_MS: { readonly [M in ComputerMethod]?: number } = { 'changes.commit': 330_000, 'changes.stage': 330_000, 'changes.revert': 330_000, 'git.commitMessage': 100_000, 'git.prReady': 75_000, 'git.prCheckLogs': 330_000, 'companion.lookNow': 720_000, 'companion.tryDuty': 720_000 };

/**
 * The only methods the engine calls for an agent or a companion here (`ComputerHub.callForAgent`). Answering a card
 * (`session.respond`), its text and what a person does in a window are left out on purpose: only a click there sends them.
 */
export const AGENT_COMPUTER_METHODS: ReadonlySet<ComputerMethod> = new Set<ComputerMethod>([
  'agents.policy',
  'agents.companions',
  'catchup.get',
  'links.create',
  'links.remove',
  'links.update',
  'options.get',
  'projects.clone',
  'projects.clonePlan',
  'projects.list',
  'session.brief',
  'session.create',
  'session.message',
  'session.reply',
  'sessions.find',
  'sessions.list',
]);

/**
 * Ports programs look for a service on: Docker, databases, queues, search, Kubernetes, Ollama. Never one a dev server
 * for pages starts on by itself.
 */
const SERVICE_PORTS: ReadonlySet<number> = new Set([1433, 1521, 2375, 2376, 3306, 5432, 5672, 6379, 6443, 9200, 11211, 11434, 27017]);

/** A server of another computer never gets this port here, also when it is free: a program here that looks for its own database would talk to that computer. */
export const keptPort = (port: number): boolean => port < 1024 || SERVICE_PORTS.has(port);

/**
 * A computer's name as two are compared: case, spacing, characters nobody sees and other forms of the same letter don't
 * count. Letters of another alphabet that only look alike (a Cyrillic "у" for a "y") do: such names stay two names.
 */
export const computerNameKey = (name: string): string => name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The computers with names that tell them apart, where a name picks one (an agent's `computer`, a companion's mention).
 * A computer picks its own name, so two can have the same one, and then each gets its id behind it: "mystic (3f2a…)".
 * So does one that has another's id in its name. Names that are apart already stay as they are.
 */
export function namedApart<C extends { id: string; name: string }>(computers: readonly C[]): C[] {
  const keys = computers.map((c) => computerNameKey(c.name));
  return computers.map((c, i) => (computers.some((o, j) => j !== i && (keys[j] === keys[i] || keys[i]!.includes(o.id.toLowerCase()))) ? { ...c, name: `${c.name} (${c.id})` } : c));
}

/** The paired computer `wanted` picks, by its id or by its name (as `namedApart` gives it); null when none does, or when more than one has the name. */
export function pickComputer<C extends { id: string; name: string }>(computers: readonly C[], wanted: string): C | null {
  const apart = namedApart(computers);
  return apart.find((c) => c.id === wanted.trim()) ?? apart.find((c) => computerNameKey(c.name) === computerNameKey(wanted)) ?? null;
}
