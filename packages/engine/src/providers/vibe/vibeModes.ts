import type { PermissionMode, ProviderMode } from '@seshboard/protocol';

/**
 * Seshboard's modes for a Vibe session, named as Claude Code's. Vibe has no plan policy (3.2.0 removed it, mapping it
 * to ask), so Plan mode is not offered. The mode goes with `session/start`'s `agentConfig.approvalPolicy` and a change
 * mid-session with `session/approvalPolicy/update`, so it applies at once, to a session already running too.
 */
export const VIBE_MODES: ProviderMode[] = [
  { value: 'default', label: 'Ask before edits', description: 'Approve every edit and command' },
  { value: 'acceptEdits', label: 'Accept edits', description: 'Edits in the folder apply, commands still ask' },
  { value: 'bypassPermissions', label: 'Bypass permissions', description: 'Vibe keeps going, without asking' },
];

/** One of Vibe's approval policies, as `agentConfig.approvalPolicy` takes it. */
export type VibePolicy = 'ask' | 'accept-edits' | 'auto-approve';

const POLICIES: Partial<Record<PermissionMode, VibePolicy>> = { default: 'ask', acceptEdits: 'accept-edits', bypassPermissions: 'auto-approve' };

/**
 * Vibe's policy for one of Seshboard's modes. A read-only session (a pipeline's read-only step) asks before every
 * tool call, and the host answers what only reads itself. A mode Vibe has no policy for is Ask before edits.
 */
export function vibePolicy(mode: PermissionMode, readOnly = false): VibePolicy {
  if (readOnly) return 'ask';
  return POLICIES[mode] ?? 'ask';
}
