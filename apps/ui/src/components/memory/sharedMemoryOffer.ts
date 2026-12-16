import type { SharedMemoryStatus } from '@seshboard/protocol/client';

/**
 * Settings › Memory's one-time card per tool ("Use your personal memory in Codex too"): offered for Codex, Copilot, Antigravity and Vibe
 * when the tool has a profile here, isn't using the personal memory yet, and Not now wasn't chosen on this device.
 * Claude Code is never offered (it is on, or its own switch is). Pure, for its tests.
 */
export function sharedMemoryOffers(status: SharedMemoryStatus | null): Array<Exclude<SharedMemoryStatus['tools'][number]['tool'], 'claude'>> {
  if (!status) return [];
  return status.tools.flatMap((t) => (t.tool !== 'claude' && t.available && !t.enabled && !t.offerDismissed ? [t.tool] : []));
}
