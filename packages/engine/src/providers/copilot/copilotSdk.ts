import type { AutoTier, CopilotClient, CopilotSession, CreateSessionOptions, FusionTier } from '@microsoft/copilot-sdk';
import type { CopilotEvent } from './copilotEvents.ts';
import type { CopilotSdkClient, CopilotSdkSession, CopilotSessionOptions, CreateCopilotClient } from './copilotDriver.ts';

/**
 * Seshboard's session options in the SDK's groups. Typed as the SDK's own, so an option the SDK renames or moves fails
 * the typecheck instead of being dropped (2.0 moved a session's Fusion tier to `github.capi`, past its compatibility
 * layer).
 */
export function sdkSessionOptions(o: CopilotSessionOptions): CreateSessionOptions {
  // No spreads: TypeScript checks for unknown fields only in a plain object literal. The SDK leaves out what is undefined.
  return {
    sessionId: o.sessionId,
    workingDirectory: o.workingDirectory,
    clientName: o.clientName,
    model: o.model,
    github: o.fusionTier ? { capi: { fusionTier: o.fusionTier as FusionTier } } : o.autoTier ? { capi: { autoTier: o.autoTier as AutoTier } } : undefined,
    inference: o.reasoningEffort ? { reasoningEffort: o.reasoningEffort } : undefined,
    events: { streaming: o.streaming },
    filesystem: o.enableFileChangeTracking ? { trackFileChanges: true } : undefined,
    mcp: o.mcpServers || o.enableApps ? { servers: o.mcpServers, enableApps: o.enableApps } : undefined,
    systemMessage: o.systemMessage,
    tools: o.availableTools || o.excludedTools ? { availableTools: o.availableTools, excludedTools: o.excludedTools } : undefined,
    instructions: o.skipCustomInstructions ? { skipCustomInstructions: true } : undefined,
    hooks: o.hooks ? { handlers: o.hooks } : undefined,
    // The driver reads requests by their fields, whatever their kind.
    permissions: { onRequest: (request, invocation) => o.onPermissionRequest(request as unknown as Record<string, unknown>, invocation), mode: o.permissionMode },
    interaction: { onUserInputRequest: o.onUserInputRequest, onExitPlanModeRequest: o.onExitPlanModeRequest, onElicitationRequest: o.onElicitationRequest, onShellAuthenticationRequest: o.onShellAuthenticationRequest },
  };
}

/**
 * The parts of a `CopilotSession` the driver uses. Each call is typed against the SDK, so a renamed method or parameter
 * fails the typecheck. Results keep Seshboard's narrower types: their fields are read defensively.
 */
export function wrapSession(s: CopilotSession): CopilotSdkSession {
  return {
    sessionId: s.sessionId,
    permissionMode: () => s.permissionModeResult,
    on: (handler) => s.on((event) => handler(event as unknown as CopilotEvent)),
    send: (options) => s.send(options),
    abort: () => s.abort(),
    setModel: (model, options) => s.setModel(model, options ? { ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}), ...(options.autoTier !== undefined ? { autoTier: options.autoTier as AutoTier | null } : {}), ...(options.fusionTier ? { fusionTier: options.fusionTier as FusionTier } : {}) } : undefined),
    disconnect: () => s.disconnect(),
    rpc: {
      mode: { set: (params) => s.rpc.mode.set(params) },
      commands: {
        list: (params) => s.rpc.commands.list(params) as Promise<Awaited<ReturnType<CopilotSdkSession['rpc']['commands']['list']>>>,
        invoke: (params) => s.rpc.commands.invoke(params) as unknown as Promise<Record<string, unknown>>,
      },
      mcp: {
        list: () => s.rpc.mcp.list() as Promise<Awaited<ReturnType<CopilotSdkSession['rpc']['mcp']['list']>>>,
        enable: (params) => s.rpc.mcp.enable(params),
        disable: (params) => s.rpc.mcp.disable(params),
        restartServer: (params) => s.rpc.mcp.restartServer(params),
        listTools: (params) => s.rpc.mcp.listTools(params),
        apps: {
          readResource: (params) => s.rpc.mcp.apps.readResource(params),
          listTools: (params) => s.rpc.mcp.apps.listTools(params),
          callTool: (params) => s.rpc.mcp.apps.callTool(params as Parameters<CopilotSession['rpc']['mcp']['apps']['callTool']>[0]),
        },
      },
      skills: { list: () => s.rpc.skills.list(), reload: () => s.rpc.skills.reload() },
      agent: { list: () => s.rpc.agent.list() },
      name: { set: (params) => s.rpc.name.set(params) },
      history: {
        listRewindPoints: () => s.rpc.history.listRewindPoints(),
        previewRewind: (params) => s.rpc.history.previewRewind(params),
        rewind: (params) => s.rpc.history.rewind(params),
      },
      plugins: { list: () => s.rpc.plugins.list() },
      options: { update: (params) => s.rpc.options.update(params) },
      queue: { withdrawMessage: (params) => s.rpc.queue.withdrawMessage(params) },
      tasks: {
        list: () => s.rpc.tasks.list() as Promise<Awaited<ReturnType<CopilotSdkSession['rpc']['tasks']['list']>>>,
        cancel: (params) => s.rpc.tasks.cancel(params),
      },
    },
  };
}

/** The parts of a `CopilotClient` the driver uses, typed against the SDK as `wrapSession` is. */
function wrapClient(c: CopilotClient): CopilotSdkClient {
  return {
    start: () => c.start(),
    stop: () => c.stop(),
    getAuthStatus: () => c.getAuthStatus(),
    listModels: () => c.listModels(),
    createSession: async (options) => wrapSession(await c.createSession(sdkSessionOptions(options))),
    resumeSession: async (sessionId, options) => {
      const { sessionId: _, ...resume } = sdkSessionOptions(options);
      return wrapSession(await c.resumeSession(sessionId, resume));
    },
    // Private in the SDK's types, but there at runtime: the headless `copilot` it started, whose locks are Seshboard's.
    get cliProcess() {
      return (c as unknown as { cliProcess?: { pid?: number } | null }).cliProcess ?? null;
    },
    deleteSession: (sessionId) => c.deleteSession(sessionId),
    rpc: {
      commands: { list: () => c.rpc.commands.list() as Promise<Awaited<ReturnType<NonNullable<NonNullable<CopilotSdkClient['rpc']>['commands']>['list']>>> },
      models: { list: (params) => c.rpc.models.list(params) },
      account: { getQuota: (params) => c.rpc.account.getQuota(params) },
      sessions: {
        fork: (params) => c.rpc.sessions.fork(params),
        readPersistedEvents: (params) => c.rpc.sessions.readPersistedEvents(params) as unknown as Promise<Awaited<ReturnType<NonNullable<NonNullable<CopilotSdkClient['rpc']>['sessions']>['readPersistedEvents']>>>,
        checkInUse: (params) => c.rpc.sessions.checkInUse(params),
      },
    },
  };
}

/**
 * The real client: the Copilot SDK (loaded on first use), running the user's own `copilot` in headless mode. No token
 * is passed: `copilot` uses its own login (`copilot` then `/login`, or the GitHub CLI's), which Seshboard never sees.
 */
export const sdkCopilotClient: CreateCopilotClient = async ({ cliPath, cliArgs, env }) => {
  const { CopilotClient, RuntimeConnection } = await import('@microsoft/copilot-sdk');
  const clean = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string'));
  // `coding-agent`: the CLI's own defaults (tools, instructions), as `copilot` has them in a terminal.
  return wrapClient(new CopilotClient({ mode: 'coding-agent', runtime: RuntimeConnection.forSpawnedStdio({ path: cliPath, ...(cliArgs?.length ? { args: cliArgs } : {}), env: clean }), observability: { logLevel: 'error' } }));
};
