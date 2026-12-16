import type { Capabilities, McpServerInfo, SlashCommand } from '@seshboard/protocol';
import type { VibeMcpSource, VibeSkill } from './vibeProtocol.ts';

const STATUS: Record<string, McpServerInfo['status']> = {
  enabled: 'connected',
  connected: 'connected',
  disabled: 'disabled',
  needs_auth: 'needs-auth',
  needs_setup: 'needs-auth',
  needs_connect: 'needs-auth',
  unavailable: 'failed',
};

/**
 * Vibe's MCP servers for Tools: the ones in its config and the session's own (`kind: 'server'`). Its connectors
 * (Mistral's hosted ones: Gmail, Notion, …) are left out, as they are signed in to in Vibe, not here.
 */
export function vibeMcpServers(sources: readonly VibeMcpSource[], own: readonly string[] = []): McpServerInfo[] {
  return sources
    .filter((source) => source.kind === 'server')
    .map((source) => ({
      name: source.name,
      status: STATUS[source.status ?? ''] ?? 'pending',
      scope: source.pluginName ? 'plugin' : null,
      // Only the tools that are on: the ones switched off can't be called.
      tools: (source.tools ?? []).filter((tool) => tool.enabled !== false).map((tool) => tool.name),
      toolInfo: (source.tools ?? []).filter((tool) => tool.enabled !== false).map((tool) => ({ name: tool.name, description: tool.description ?? null })),
      error: source.error ?? null,
      version: null,
      ...(own.includes(source.name) ? { switchable: false } : {}),
    }));
}

/** The skills a person can run with `/name`: Vibe sends the skill's text with the message, so its name is the whole command. */
export function vibeSkills(skills: readonly VibeSkill[]): SlashCommand[] {
  return skills.filter((skill) => skill.userInvocable !== false && skill.enabled !== false).map((skill) => ({ name: skill.name, description: skill.description ?? '', argumentHint: '' }));
}

/** Compact, from the context meter or typed: `session/compact` takes the words after it as instructions. */
export const COMPACT_COMMAND: SlashCommand = { name: 'compact', description: 'Summarise the conversation so far, so each message carries less', argumentHint: '[what to keep]' };

/** The words after `/compact` (empty for none), or null when the message is not the command. */
export function compactInstructions(text: string): string | null {
  const match = /^\/compact(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return match ? (match[1] ?? '').trim() : null;
}

/** `home`: the profile's Vibe folder, where its switch is saved. `own`: the names of Seshboard's own servers in the session. */
export function vibeCapabilities(lists: { live: boolean; mcp: readonly VibeMcpSource[]; skills: readonly VibeSkill[]; home?: string; own?: readonly string[] }): Capabilities {
  return {
    live: lists.live,
    mcp: vibeMcpServers(lists.mcp, lists.own),
    agents: [],
    commands: vibeSkills(lists.skills),
    plugins: [],
    // The switch writes `disabled` into Vibe's config.toml, so it holds for every session, which the note says.
    reconnectNote: `A switch is saved in config.toml in ${lists.home ?? "Vibe's folder"}, which Vibe in a terminal uses too. Vibe rewrites config.toml, so its comments are lost. Reconnect restarts every server of this session.`,
  };
}

export const MCP_OWN_SERVER = "This server is Seshboard's own, for this session only: Vibe's config has nothing to switch.";
export const COMPACTING = 'Vibe is compacting the conversation. Send your message when it is done.';
export const COMPACT_BUSY = 'Wait until the turn ends, then compact.';
