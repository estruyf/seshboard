import { create } from 'zustand';
import { HOST_TO_LIVE } from '@seshboard/protocol/client';
import type {
  EditorInfo,
  LiveSession,
  ModelOption,
  PermissionRequest,
  SessionHostInfo,
} from '@seshboard/protocol/client';
import type { Wait } from '../components/transcript/turns.ts';
import { RENDER_COUNTS } from '../lib/renderCounts.ts';

interface HostsState {
  hosts: Map<string, SessionHostInfo>;
  /** The engine has listed its hosts (once per connection). */
  loaded: boolean;
  /** Open permission prompts, oldest first. */
  permissions: Map<string, PermissionRequest>;
  /**
   * Permission prompts answered while this window was open, per session: when each asked and when it was answered,
   * for the time a turn waited on you. Kept in memory only; a turn without a record shows no waiting.
   */
  waits: Map<string, readonly Wait[]>;
  models: ModelOption[];
  editors: EditorInfo[];
  defaultEditorId: string | null;
  /** Goes up when skills were reloaded, so views that show slash commands ask for them again. */
  commandsVersion: number;

  reset(hosts: SessionHostInfo[], permissions: PermissionRequest[]): void;
  upsertHost(info: SessionHostInfo): void;
  /** A session went on under another id (/clear): the old id is no running session any more. */
  removeHost(sessionId: string): void;
  addPermission(request: PermissionRequest): void;
  removePermission(requestId: string): void;
  setModels(models: ModelOption[]): void;
  setEditors(editors: EditorInfo[], defaultId: string | null): void;
  bumpCommands(): void;
}

/** The most answered prompts kept per session: enough for its recent turns. */
const MAX_WAITS = 200;

export const useHosts = create<HostsState>()((set) => ({
  hosts: new Map(),
  loaded: false,
  permissions: new Map(),
  waits: new Map(),
  models: [],
  editors: [],
  defaultEditorId: null,
  commandsVersion: 0,

  reset: (hosts, permissions) =>
    set({
      hosts: new Map(hosts.map((h) => [h.sessionId, h])),
      loaded: true,
      permissions: new Map(permissions.map((p) => [p.requestId, p])),
    }),
  upsertHost: (info) => set((state) => ({ hosts: new Map(state.hosts).set(info.sessionId, info) })),
  removeHost: (sessionId) =>
    set((state) => {
      if (!state.hosts.has(sessionId)) return state;
      const hosts = new Map(state.hosts);
      hosts.delete(sessionId);
      return { hosts };
    }),
  addPermission: (request) => set((state) => ({ permissions: new Map(state.permissions).set(request.requestId, request) })),
  removePermission: (requestId) =>
    set((state) => {
      const request = state.permissions.get(requestId);
      const permissions = new Map(state.permissions);
      permissions.delete(requestId);
      if (!request) return { permissions };
      const wait: Wait = { toolUseId: request.toolUseId, from: request.createdAt, to: Date.now() };
      const waits = new Map(state.waits).set(request.sessionId, [...(state.waits.get(request.sessionId) ?? []), wait].slice(-MAX_WAITS));
      return { permissions, waits };
    }),
  setModels: (models) => set({ models }),
  setEditors: (editors, defaultEditorId) => set({ editors, defaultEditorId }),
  bumpCommands: () => set((state) => ({ commandsVersion: state.commandsVersion + 1 })),
}));

// How a host's state reads as a status dot, and whether it is still going: shared with the engine's focus count.
export { HOST_TO_LIVE, isActiveHost } from '@seshboard/protocol/client';

/** Shapes a running host like a registry entry, so the sidebar and dots treat both the same. */
export function hostAsLive(host: SessionHostInfo): LiveSession | null {
  const status = HOST_TO_LIVE[host.state];
  if (!status) return null;
  return {
    sessionId: host.sessionId,
    pid: 0,
    cwd: host.cwd,
    projectRoot: host.cwd.replace(/\/\.claude\/worktrees\/[^/]+.*$/, ''),
    status,
    rawStatus: host.state,
    name: null,
    origin: 'app',
    startedAt: host.startedAt,
    // When you last sent it a message, not `Date.now()`: the Working list orders by this, and a time
    // that moved with every update would make sessions trade places. Later activity comes from the transcript.
    updatedAt: host.promptedAt ?? host.startedAt,
    profileId: host.profileId,
    background: host.backgroundTasks.map((t) => t.description),
  };
}

/**
 * The smoke test's handles on the running sessions (a smoke build only, `RENDER_COUNTS`): stand in for a session the
 * engine runs, to show what only a real run of Claude Code would (a workflow's phases and agents), and take it away
 * again. A release carries none of it.
 */
if (RENDER_COUNTS && typeof window !== 'undefined') {
  const smoke = ((window as unknown as { __smoke?: Record<string, unknown> }).__smoke ??= {});
  smoke.hosts = {
    upsert: (info: SessionHostInfo) => useHosts.getState().upsertHost(info),
    has: (sessionId: string) => useHosts.getState().hosts.has(sessionId),
    remove: (sessionId: string) =>
      useHosts.setState((state) => {
        const hosts = new Map(state.hosts);
        hosts.delete(sessionId);
        return { hosts };
      }),
  };
}
