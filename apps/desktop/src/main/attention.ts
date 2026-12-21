import { agentName, badgeCount, elicitationWords, ELICITATION_TOOL, isSameOrInside, PROVIDER_NAMES, requestAttention, sessionAttentions, type AttentionPrefs, type AttentionState, type SessionAttention, type SessionSummary, type ChecksFinished, type HostState, type LiveSession, type OptionalProvider, type PermissionRequest, type SessionHostInfo, type TerminalInfo } from '@seshboard/protocol/client';

export interface AttentionEvent {
  kind: 'sync-issue' | 'needs-you' | 'finished' | 'failed' | 'action-done' | 'resumed' | 'checks-failed' | 'checks-passed' | 'cache-expiring' | 'queue-started' | 'queue-skipped' | 'schedule-started' | 'schedule-queued' | 'schedule-skipped' | 'trigger-started' | 'trigger-paused' | 'pipeline-stopped' | 'pipeline-done' | 'reminder' | 'canvas' | 'worktrees-cleaned' | 'nudge';
  sessionId: string;
  /** A waiting prompt's state (a question, or an OK): Settings › Attention decides what it does by it (`attentionStateOf`). */
  attention?: AttentionState;
  title: string;
  body: string;
  /** Where the session ran (a finished turn): the queue's hint looks for what waits on its project. */
  cwd?: string | null;
  /** A scheduled run that didn't start (queued, skipped, failed): a click opens Upcoming with that schedule's run in view. */
  scheduleId?: string;
  /** A trigger's news without a session (an issue picked up, a pause): a click opens this project on its Triggers tab. */
  triggerRoot?: string;
  /** Device sync needs you on this device: a click opens Settings › Sync and backup. */
  sync?: true;
  /** The scheduled clean-up removed worktrees: a click opens its settings, with what went. */
  worktrees?: true;
}

/**
 * What a waiting prompt asks, as a notification's title: "Claude has a question", "Codex wants to use Bash". `agent`:
 * who asks (`agentName`).
 */
export const askWords = ({ toolName, elicitation }: Pick<PermissionRequest, 'toolName'> & { elicitation?: PermissionRequest['elicitation'] }, agent = 'Claude') =>
  elicitation || toolName === ELICITATION_TOOL ? elicitationWords(elicitation) : toolName === 'AskUserQuestion' ? `${agent} has a question` : toolName === 'ExitPlanMode' ? `${agent} has a plan for you` : `${agent} wants to use ${toolName}`;

/** A failed turn's title: "Claude Code stopped with an error", "OpenAI Codex stopped with an error". */
export function stoppedWords(provider: string | null | undefined): string {
  const name = !provider ? 'Claude Code' : provider in PROVIDER_NAMES ? PROVIDER_NAMES[provider as OptionalProvider] : agentName(provider);
  return `${name} stopped with an error`;
}

/** A folder's name, from a `/` or a Windows `\` path. */
const basename = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

/**
 * Decides when Seshboard should get your attention. Pure, so it is tested
 * without Electron; main turns events into notifications and the badge (the Dock, or the taskbar on Windows).
 *
 * - Sessions running in Seshboard: needs approval, turn finished, failed.
 * - Terminal (CLI) sessions waiting for you, when the sidebar lists sessions from
 *   other apps. Claude desktop and IDE sessions are skipped: they notify on their own.
 * - Project actions that finish.
 * - The checks of a session's pull request that finish.
 */
export class Attention {
  private readonly hostStates = new Map<string, HostState>();
  private readonly pending = new Map<string, PermissionRequest>();
  private readonly cliWaiting = new Set<string>();
  private readonly cliRunning = new Set<string>();
  private readonly terminalExit = new Map<string, number | null>();
  private readonly titles = new Map<string, string>();
  /** Read, archived and snoozed state and the last activity of each session: a finished turn not read yet waits for a review. */
  private readonly summaries = new Map<string, Pick<SessionSummary, 'unread' | 'unreadCardOnly' | 'updatedAt' | 'archivedAt' | 'remindAt' | 'remindedAt'>>();
  /** When each host started, for how long one waits that has nothing else to go by. */
  private readonly hostStarted = new Map<string, number>();
  /** Sessions a companion started (`SessionSummary.startedByCompanion`): the companion's reply tells you they finished, so their finished turns send nothing and leave the badge alone. */
  private readonly companionStarted = new Set<string>();
  /** Another provider's sessions (Codex, Copilot), from their hosts: their news names that provider. */
  private readonly providers = new Map<string, OptionalProvider>();

  /**
   * `external`: whether sessions from other apps are shown (Settings); off, Terminal sessions are left alone.
   * `companionsFolder`: where companions keep their folders; a session there is a companion's chat, named by its title
   * (the companion's name) alone, never by its folder's id.
   */
  constructor(private readonly options: { external?: () => boolean; companionsFolder?: () => string | null } = {}) {}

  setTitle(sessionId: string, title: string): void {
    this.titles.set(sessionId, title);
  }

  /**
   * A session's summary, as the engine lists it: whether its finished turn is read decides whether it waits for a review.
   * One a companion started is its companion's to tell you about: its finished turns send nothing of their own.
   */
  setSummary(summary: Pick<SessionSummary, 'id' | 'title' | 'unread' | 'unreadCardOnly' | 'updatedAt' | 'archivedAt' | 'remindAt' | 'remindedAt' | 'startedByCompanion'>): void {
    this.titles.set(summary.id, summary.title);
    if (summary.startedByCompanion) this.companionStarted.add(summary.id);
    else this.companionStarted.delete(summary.id);
    this.summaries.set(summary.id, { unread: summary.unread, unreadCardOnly: summary.unreadCardOnly, updatedAt: summary.updatedAt, archivedAt: summary.archivedAt, remindAt: summary.remindAt ?? null, remindedAt: summary.remindedAt ?? null });
  }

  removeSummary(sessionId: string): void {
    this.summaries.delete(sessionId);
    this.companionStarted.delete(sessionId);
  }

  title(sessionId: string): string {
    return this.titles.get(sessionId) ?? 'New session';
  }

  label(sessionId: string, cwd: string | null): string {
    const title = this.titles.get(sessionId) ?? 'New session';
    if (this.companionChat(cwd)) return title;
    return cwd ? `${title} · ${basename(cwd)}` : title;
  }

  /** Whether a session is a companion's own chat, by its folder. */
  companionChat(cwd: string | null): boolean {
    const companions = this.options.companionsFolder?.() ?? null;
    return !!cwd && !!companions && isSameOrInside(cwd, companions);
  }

  onHost(info: SessionHostInfo): AttentionEvent[] {
    if (info.provider) this.providers.set(info.sessionId, info.provider);
    const provider = this.providers.get(info.sessionId);
    const previous = this.hostStates.get(info.sessionId);
    this.hostStates.set(info.sessionId, info.state);
    this.hostStarted.set(info.sessionId, info.startedAt);
    const busy = previous === 'running' || previous === 'needs-you';
    // A usage limit stopped the turn: it didn't finish, and it can't go on until the limit resets.
    if (busy && info.state === 'idle' && info.usageLimit?.sessionIds.includes(info.sessionId)) {
      return [{ kind: 'failed', sessionId: info.sessionId, title: 'Usage limit reached', body: this.label(info.sessionId, info.cwd) }];
    }
    if (busy && info.state === 'idle') {
      if (this.companionStarted.has(info.sessionId)) return [];
      return [{ kind: 'finished', sessionId: info.sessionId, title: `${agentName(provider)} finished`, body: this.label(info.sessionId, info.cwd), cwd: info.cwd }];
    }
    if (info.state === 'error' && previous !== 'error') {
      return [{ kind: 'failed', sessionId: info.sessionId, title: stoppedWords(provider), body: info.error ?? this.label(info.sessionId, info.cwd) }];
    }
    return [];
  }

  onPermission(request: PermissionRequest): AttentionEvent[] {
    this.pending.set(request.requestId, request);
    const what = askWords(request, agentName(this.providers.get(request.sessionId)));
    return [{ kind: 'needs-you', sessionId: request.sessionId, attention: requestAttention(request.toolName), title: what, body: this.titles.get(request.sessionId) ?? 'Waiting for your approval' }];
  }

  /** A session armed with Resume when it resets was sent its message after the reset. */
  onResumed(sessionId: string): AttentionEvent[] {
    return [{ kind: 'resumed', sessionId, title: 'Resumed after the usage limit reset', body: this.titles.get(sessionId) ?? 'New session' }];
  }

  /** The checks of a session's pull request all finished, after some were running. */
  onChecksFinished(event: ChecksFinished): AttentionEvent[] {
    const failed = event.outcome === 'fail';
    const counts = failed ? `${event.failed} of ${event.total} ${event.total === 1 ? 'check' : 'checks'} failed` : `${event.total === 1 ? 'The check' : `All ${event.total} checks`} passed`;
    return [
      {
        kind: failed ? 'checks-failed' : 'checks-passed',
        sessionId: event.sessionId,
        title: `Checks ${failed ? 'failed' : 'passed'} on PR #${event.pr.number}`,
        body: `${counts} · ${this.titles.get(event.sessionId) ?? event.branch}`,
      },
    ];
  }

  onPermissionResolved(requestId: string): void {
    this.pending.delete(requestId);
  }

  onLive(live: LiveSession[]): AttentionEvent[] {
    const events: AttentionEvent[] = [];
    const now = new Set<string>();
    const external = this.options.external?.() ?? true;
    this.cliRunning.clear();
    for (const session of live) {
      if (!external) break;
      if (session.origin === 'cli' && session.status === 'running') this.cliRunning.add(session.sessionId);
      if (session.origin !== 'cli' || session.status !== 'needs-you') continue;
      now.add(session.sessionId);
      if (!this.cliWaiting.has(session.sessionId)) {
        events.push({ kind: 'needs-you', sessionId: session.sessionId, attention: 'permission', title: 'Claude is waiting for you in Terminal', body: this.label(session.sessionId, session.cwd) });
      }
    }
    this.cliWaiting.clear();
    for (const id of now) this.cliWaiting.add(id);
    return events;
  }

  onTerminals(terminals: TerminalInfo[]): AttentionEvent[] {
    const events: AttentionEvent[] = [];
    const seen = new Set<string>();
    for (const t of terminals) {
      seen.add(t.id);
      const before = this.terminalExit.get(t.id);
      this.terminalExit.set(t.id, t.exitCode);
      if (t.kind === 'action' && before === null && t.exitCode !== null && t.sessionId) {
        events.push({
          kind: 'action-done',
          sessionId: t.sessionId,
          title: t.exitCode === 0 ? `${t.title} finished` : `${t.title} failed (exit ${t.exitCode})`,
          body: basename(t.cwd),
        });
      }
    }
    for (const id of [...this.terminalExit.keys()]) if (!seen.has(id)) this.terminalExit.delete(id);
    return events;
  }

  /** Sessions waiting on you: open prompts in Seshboard plus terminal sessions waiting. */
  badge(): number {
    const sessions = new Set<string>([...this.pending.values()].map((p) => p.sessionId));
    for (const id of this.cliWaiting) sessions.add(id);
    return sessions.size;
  }

  /**
   * Every session that waits on you, why and since when (Settings › Attention): sessions in Seshboard with a question or
   * an OK open, a failed run or a finished turn not read yet, and Terminal sessions waiting.
   */
  attentions(): Map<string, SessionAttention> {
    const hosts = [...this.hostStates].map(([sessionId, state]) => ({ sessionId, state, startedAt: this.hostStarted.get(sessionId) ?? 0 }));
    const live = [...this.cliWaiting].map((sessionId) => ({ sessionId, status: 'needs-you' as const, origin: 'cli' as const, updatedAt: null, startedAt: null }));
    const out = sessionAttentions({ hosts, permissions: this.pending.values(), sessions: this.summaries, live, external: true });
    // A finished turn of a session a companion started waits in To review, but its companion reports it: no Dock badge
    // and no nudge of its own. Its questions, approvals and errors still count.
    for (const id of this.companionStarted) if (out.get(id)?.state === 'review') out.delete(id);
    return out;
  }

  /** The Dock's count with Settings › Attention: the waiting sessions whose state counts in it. */
  badgeFor(prefs: Pick<AttentionPrefs, 'byState'>): number {
    return badgeCount(this.attentions(), prefs);
  }

  /**
   * Whether Claude is working somewhere: a session in Seshboard starting or running, or a Terminal session running when
   * the sidebar lists sessions from other apps. One that waits on you isn't working: the badge says that.
   */
  working(): boolean {
    return this.workingCount() > 0;
  }

  /** How many sessions work: in Seshboard (starting or running) and, as `working()`, in Terminal. For the menu bar. */
  workingCount(): number {
    let count = this.cliRunning.size;
    for (const state of this.hostStates.values()) if (state === 'running' || state === 'starting') count++;
    return count;
  }

  /** After an engine restart, state is rebuilt from the fresh snapshot. */
  reset(): void {
    this.hostStates.clear();
    this.pending.clear();
    this.cliWaiting.clear();
    this.cliRunning.clear();
    this.terminalExit.clear();
  }
}
