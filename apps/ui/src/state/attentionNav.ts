import { attentionModeNeedsNotifications, withAttentionMode, withSoundColumn, type AttentionMode, type PermissionRequest, type SessionHostInfo } from '@seshboard/protocol/client';
import { RENDER_COUNTS } from '../lib/renderCounts.ts';
import { useComputers } from './computersStore.ts';
import { nextWaiting } from './attention.ts';
import { useHosts } from './hostsStore.ts';
import { useCatchUp } from './catchUpStore.ts';
import { useLooseEnds } from './looseEndsStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { currentOrder, useHud } from './sessionNav.ts';
import { useSessions } from './sessionsStore.ts';
import { openRow, shownRowId } from './useRemoteRows.ts';
import { waitingRequestsNow } from './waitRequests.ts';

export { waitingRequestsNow };

/**
 * Settings › Attention's mode, picked from a card, the title bar's chip, the palette or the setup: its table with it,
 * and notifications turned on for a mode with banners (All with notifications off would show none).
 */
export function setAttentionMode(mode: Exclude<AttentionMode, 'custom'>): void {
  const { prefs, update } = usePreferences.getState();
  const notify = attentionModeNeedsNotifications(mode) && !prefs.notifications.enabled;
  update({ attention: withAttentionMode(prefs.attention, mode), ...(notify ? { notifications: { enabled: true } } : {}) });
}

/** Sounds on or off from the palette: the whole Sound column in Settings › Attention, and the project actions' sound. */
export function setSounds(on: boolean): void {
  const { prefs, update } = usePreferences.getState();
  update({ attention: withSoundColumn(prefs.attention, on), sounds: { projectActions: on } });
}

/** Go to the next waiting session: the one that waited longest. With nothing else waiting, the HUD says so. */
export function goToNextWaiting(): void {
  const order = currentOrder();
  const next = nextWaiting(order, waitingRequestsNow(), shownRowId(), Date.now());
  if (next) openRow(next.row.id);
  else useHud.getState().show({ kind: 'note', text: 'Nothing else waits for you' });
}

/**
 * The smoke test's handle (a smoke build only, `RENDER_COUNTS`): makes listed sessions wait in each state, in this
 * window only (a question and an OK asked some minutes ago, a failed run, a finished turn not read), and takes it back.
 * Nothing reaches the engine. A release carries none of it.
 */
if (RENDER_COUNTS && typeof window !== 'undefined') {
  const smoke = ((window as unknown as { __smoke?: Record<string, unknown> }).__smoke ??= {});
  smoke.computerOffline = (id: string, offline: boolean) => {
    const { status, setStatus } = useComputers.getState();
    if (status) setStatus({ ...status, computers: status.computers.map((c) => c.id === id ? { ...c, state: offline ? 'offline' : 'connected' } : c) });
  };
  const seeded: { hosts: string[]; requests: string[]; unread: string[] } = { hosts: [], requests: [], unread: [] };
  const host = (sessionId: string, state: SessionHostInfo['state'], error: string | null = null): SessionHostInfo => ({
    sessionId,
    cwd: '/',
    state,
    model: null,
    permissionMode: 'default',
    effort: null,
    costUsd: 0,
    contextPercent: null,
    contextTokens: null,
    contextMax: null,
    error,
    startedAt: Date.now() - 60 * 60_000,
    promptedAt: null,
    queue: [],
    queueHold: null,
    profileId: 'default',
    backgroundTasks: [],
  });
  const request = (sessionId: string, toolName: string, minutesAgo: number, input: PermissionRequest['input']): PermissionRequest => ({
    requestId: `smoke-attention-${sessionId}`,
    sessionId,
    toolName,
    toolUseId: null,
    input,
    title: `Claude wants to use ${toolName}`,
    description: null,
    decisionReason: null,
    blockedPath: null,
    alwaysLabel: null,
    agentId: null,
    createdAt: Date.now() - minutesAgo * 60_000,
  });
  // Summaries of stand-in sessions: the engine indexes only real transcripts, so a stand-in a companion started, or its
  // chat, gets one here, copied from a listed session, as the engine would send it (`startedByCompanion`, `unread`).
  // `ask` puts a question in one, as its agent would; `leftBehind` what git would find it left (uncommitted changes), and
  // `tidied` takes that away again.
  let summaries: string[] = [];
  let ends: string[] = [];
  let asked: string[] = [];
  let waitingHosts: string[] = [];
  let briefed: string[] = [];
  smoke.summaries = {
    // `updatedAt`: when it last moved (now when left out), so a companion's inbox can list it under Earlier.
    seed: (list: Array<{ id: string; title: string; cwd: string; unread: boolean; startedByCompanion: string | null; updatedAt?: number }>) => {
      const model = [...useSessions.getState().sessions.values()][0];
      if (!model) return false;
      const now = Date.now();
      const upserted = list.map((s) => ({ ...model, id: s.id, title: s.title, cwd: s.cwd, projectRoot: s.cwd, unread: s.unread, startedByCompanion: s.startedByCompanion, updatedAt: s.updatedAt ?? now, archivedAt: null, restoredAt: null, pinned: false, parentId: null, origin: 'app' as const, inApp: true }));
      useSessions.getState().applyChanged([{ upserted, removed: [], complete: true }]);
      summaries = [...new Set([...summaries, ...list.map((s) => s.id)])];
      return true;
    },
    ask: (sessionId: string, question: string, waiting = false) => {
      // `waiting`: a stand-in with no host of its own waits as a real session would, so the rail's Sessions counts it.
      if (waiting && !useHosts.getState().hosts.has(sessionId)) {
        useHosts.getState().upsertHost(host(sessionId, 'needs-you'));
        waitingHosts.push(sessionId);
      }
      useHosts.getState().addPermission(request(sessionId, 'AskUserQuestion', 1, { questions: [{ question, header: 'Question', multiSelect: false, options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }] }] }));
      asked.push(`smoke-attention-${sessionId}`);
    },
    /** The end-of-turn summary a stand-in's turn would have (its catch-up card), as the engine sends it: what it did. */
    briefing: (sessionId: string, did: string[]) => {
      useCatchUp.getState().set(sessionId, {
        sessionId,
        turnId: `smoke-${sessionId}`,
        generatedAt: Date.now(),
        source: 'fallback',
        state: 'finished',
        ask: '',
        did,
        skipped: [],
        need: { kind: 'none', title: '', text: '' },
        signals: { tests: { state: 'notRun' }, diff: null, outOfScope: [], scope: null, plan: null },
        reviewMinutes: 1,
      });
      briefed.push(sessionId);
    },
    leftBehind: (sessionId: string, files: number) => {
      const byOwner = Object.fromEntries(useLooseEnds.getState().byOwner);
      useLooseEnds.getState().reset({ ...byOwner, [sessionId]: [{ kind: 'uncommitted', files }] });
      ends.push(sessionId);
    },
    // Marked Done or reopened: what the engine sends back for an indexed session (it indexes no stand-in, so the step
    // says it once Done's or Undo's toast shows).
    flag: (sessionId: string, archived: boolean) => {
      const model = useSessions.getState().sessions.get(sessionId);
      if (!model) return false;
      const now = Date.now();
      useSessions.getState().applyChanged([{ upserted: [{ ...model, archivedAt: archived ? now : null, restoredAt: archived ? model.restoredAt : now, pinned: false }], removed: [], complete: true }]);
      return true;
    },
    // What it left is committed and pushed now: git finds nothing left behind.
    tidied: (sessionId: string) => {
      const byOwner = Object.fromEntries(useLooseEnds.getState().byOwner);
      delete byOwner[sessionId];
      useLooseEnds.getState().reset(byOwner);
    },
    clear: () => {
      for (const id of asked) useHosts.getState().removePermission(id);
      for (const id of briefed) useCatchUp.getState().set(id, null);
      briefed = [];
      if (ends.length) {
        const byOwner = Object.fromEntries(useLooseEnds.getState().byOwner);
        for (const id of ends) delete byOwner[id];
        useLooseEnds.getState().reset(byOwner);
        ends = [];
      }
      if (waitingHosts.length) {
        const gone = waitingHosts;
        useHosts.setState((state) => {
          const map = new Map(state.hosts);
          for (const id of gone) map.delete(id);
          return { hosts: map };
        });
      }
      waitingHosts = [];
      if (summaries.length) useSessions.getState().applyChanged([{ upserted: [], removed: summaries, complete: true }]);
      summaries = [];
      asked = [];
    },
  };
  smoke.attention = {
    /** A question (31 minutes ago), an OK (22), an error and a review, on these sessions. */
    seed: (ids: { question: string; permission: string; review: string; error: string }) => {
      const hosts = useHosts.getState();
      hosts.upsertHost(host(ids.question, 'needs-you'));
      hosts.addPermission(request(ids.question, 'AskUserQuestion', 31, { questions: [{ question: 'Push to #2502, or open a new PR?' }] }));
      hosts.upsertHost(host(ids.permission, 'needs-you'));
      hosts.addPermission(request(ids.permission, 'Bash', 22, { command: 'git push origin release/beta' }));
      hosts.upsertHost(host(ids.error, 'error', 'Tests failed, 3 of 48\nat worklog.test.ts:12'));
      hosts.upsertHost(host(ids.review, 'idle'));
      useSessions.getState().patchSummary(ids.review, { unread: true });
      seeded.hosts.push(ids.question, ids.permission, ids.error, ids.review);
      seeded.requests.push(`smoke-attention-${ids.question}`, `smoke-attention-${ids.permission}`);
      seeded.unread.push(ids.review);
    },
    clear: () => {
      const hosts = useHosts.getState();
      for (const id of seeded.requests) hosts.removePermission(id);
      useHosts.setState((state) => {
        const map = new Map(state.hosts);
        for (const id of seeded.hosts) map.delete(id);
        return { hosts: map };
      });
      for (const id of seeded.unread) useSessions.getState().patchSummary(id, { unread: false });
      seeded.hosts = [];
      seeded.requests = [];
      seeded.unread = [];
    },
  };
}

