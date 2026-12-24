import type { PermissionMode, ProviderMode } from '@seshboard/protocol';

/**
 * Seshboard's modes for a Vibe session, named as Claude Code's. Vibe has no plan policy (3.2.0 removed it, mapping it
 * to ask), so Plan mode is not offered. The mode goes with `session/start`'s `agentConfig.approvalPolicy` and a change
 * mid-session with `session/approvalPolicy/update`, so it applies at once, to a session already running too.
 */
export const VIBE_MODES: ProviderMode[] = [
  { value: 'default', label: 'Ask before edits', description: 'Approve every edit and command' },
  { value: 'acceptEdits', label: 'Accept edits', description: 'Edits in the folder apply, commands still ask' },
  { value: 'auto', label: 'Auto mode', description: "Vibe's Smart Approve runs what it finds safe and asks for the rest" },
  { value: 'dontAsk', label: "Don't ask", description: 'Allowed tools run, the rest is refused' },
  { value: 'bypassPermissions', label: 'Bypass permissions', description: 'Vibe keeps going, without asking' },
];

/** One of Vibe's approval policies, as `agentConfig.approvalPolicy` takes it. */
export type VibePolicy = 'ask' | 'accept-edits' | 'smart-approve' | 'auto-approve';

const POLICIES: Partial<Record<PermissionMode, VibePolicy>> = { default: 'ask', acceptEdits: 'accept-edits', auto: 'smart-approve', bypassPermissions: 'auto-approve' };

/** The mode a policy Vibe reports stands for; null for one Seshboard has no mode for (a custom policy of the user's). */
export function vibeModeOf(policy: string | null | undefined): PermissionMode | null {
  return (Object.entries(POLICIES).find(([, name]) => name === policy)?.[0] as PermissionMode | undefined) ?? null;
}

/**
 * Vibe's policy for one of Seshboard's modes. A read-only session (a pipeline's read-only step) asks before every
 * tool call, and the host answers what only reads itself. A mode Vibe has no policy for is Ask before edits: Don't ask
 * too, where the host refuses each request itself (`ProviderHosts`).
 * Smart Approve ships behind an experiment on Vibe's side, so a start that Vibe refuses for it falls back to Ask
 * (`vibeDriver.ts`).
 */
export function vibePolicy(mode: PermissionMode, readOnly = false): VibePolicy {
  if (readOnly) return 'ask';
  return POLICIES[mode] ?? 'ask';
}
