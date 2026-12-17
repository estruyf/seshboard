import type { Options } from '@anthropic-ai/claude-agent-sdk';

/**
 * How every `query()` hands its MCP servers and inline settings to the user's own Claude Code (`claudePath`).
 * - MCP servers go over stdin (`initialize`), so the tokens in their `env` stay off the command line. That needs Claude
 *   Code 2.1.326 or newer (`MIN_AGENT_VERSIONS.claude` in `agentVersions.ts`); the SDK made it its default in 0.3.333.
 * - Inline `settings` (a worktree's `baseRef`, `disableAllHooks`) stay on the command line (`argv`): they hold nothing
 *   secret and work with any version. The SDK deprecated leaving it unset in 0.3.345.
 * Set on every call so an SDK default that changes never changes what a session needs.
 */
export const SDK_DELIVERY = { mcpServersDelivery: 'initialize', settingsDelivery: 'argv' } as const satisfies Pick<Options, 'mcpServersDelivery' | 'settingsDelivery'>;
