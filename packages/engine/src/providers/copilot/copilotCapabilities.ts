import type { Capabilities, McpServerInfo } from '@seshboard/protocol';

/** One of Copilot's MCP servers, as `session.mcp.list` gives it. */
export interface CopilotMcpServer {
  name: string;
  status: string;
  source?: string;
  displayName?: string;
  error?: string;
  serverMetadata?: { version?: string };
}

/** One of Copilot's skills, as `session.skills.list` gives it. */
export interface CopilotSkill {
  name: string;
  commandName?: string;
  description?: string;
  /** `builtin` skills are Copilot's own, like Claude Code's built-in commands: left out of Tools. */
  source?: string;
  enabled?: boolean;
}

/** One of Copilot's installed plugins, as `session.plugins.list` gives it. */
export interface CopilotPlugin {
  name: string;
  marketplace?: string;
  version?: string;
  enabled?: boolean;
  /** `builtin`: Copilot's own, like Claude Code's built-ins: left out of Tools. */
  source?: string;
  rootPath?: string;
}

const STATUS: Record<string, McpServerInfo['status']> = { connected: 'connected', failed: 'failed', 'needs-auth': 'needs-auth', pending: 'pending', disabled: 'disabled', stopped: 'disabled' };

/**
 * A server's tools as `session.mcp.listTools` lists them: the ones the model can call (a tool only its page may call has
 * `_meta.ui.visibility` without `model`), with the MCP annotations Tools and a companion's sources show.
 */
export function mcpToolInfo(tools: readonly unknown[]): NonNullable<McpServerInfo['toolInfo']> {
  return tools.flatMap((raw) => {
    const t = (raw && typeof raw === 'object' ? raw : {}) as { name?: unknown; description?: unknown; annotations?: { readOnlyHint?: unknown; destructiveHint?: unknown } | null; _meta?: { ui?: { visibility?: unknown } | null } | null; ui?: { visibility?: unknown } | null };
    const visibility = t._meta?.ui?.visibility ?? t.ui?.visibility;
    if (typeof t.name !== 'string' || !t.name || (Array.isArray(visibility) && !visibility.includes('model'))) return [];
    return [{ name: t.name, description: typeof t.description === 'string' && t.description ? t.description : null, ...(typeof t.annotations?.readOnlyHint === 'boolean' ? { readOnly: t.annotations.readOnlyHint } : {}), ...(typeof t.annotations?.destructiveHint === 'boolean' ? { destructive: t.annotations.destructiveHint } : {}) }];
  });
}

/**
 * Copilot's MCP servers (with the tools of the ones that run), agents, skills and plugins as Tools shows Claude Code's.
 * Its built-in skills and plugins are left out, as Claude Code's built-in commands are. A plugin can't be switched from
 * here: Copilot's session has no switch for one (its enable is the user-wide setting), so they are shown only.
 */
export function copilotCapabilities(lists: {
  mcp: readonly CopilotMcpServer[];
  skills: readonly CopilotSkill[];
  agents: ReadonlyArray<{ name: string; description?: string; model?: string }>;
  /** Each running server's tools, by its name. */
  tools?: ReadonlyMap<string, readonly unknown[]>;
  /** Servers whose tools didn't come in time: shown without them, with a note. */
  slow?: ReadonlySet<string>;
  plugins?: readonly CopilotPlugin[];
}): Capabilities {
  return {
    live: true,
    // A server named like another's display name is the ghost an older Seshboard made by switching a server under its
    // display name (Copilot started an empty one of that name): the real one is the other row.
    mcp: lists.mcp
      .filter((s) => !lists.mcp.some((o) => o !== s && o.displayName === s.name))
      .map((s) => {
        const toolInfo = mcpToolInfo(lists.tools?.get(s.name) ?? []);
        return { name: s.displayName ?? s.name, status: STATUS[s.status] ?? 'pending', scope: s.source ?? null, tools: toolInfo.map((t) => t.name), ...(toolInfo.length ? { toolInfo } : {}), error: s.error ?? (lists.slow?.has(s.name) ? 'Its tools did not load in time' : null), version: s.serverMetadata?.version ?? null };
      }),
    agents: lists.agents.map((a) => ({ name: a.name, description: a.description ?? '', model: a.model ?? null })),
    commands: lists.skills.filter((s) => s.source !== 'builtin' && s.enabled !== false).map((s) => ({ name: s.commandName ?? s.name, description: s.description ?? '', argumentHint: '' })),
    plugins: (lists.plugins ?? []).filter((p) => p.source !== 'builtin' && p.enabled !== false).map((p) => ({ name: p.name, version: p.version ?? null, scope: p.marketplace ?? null, path: p.rootPath ?? null })),
  };
}
