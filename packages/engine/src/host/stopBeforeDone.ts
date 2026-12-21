import type { HostManager } from './hostManager.ts';

/**
 * Done from a phone or another computer: a turn that still goes on is stopped first, with its background tasks, as Stop
 * and mark done does on this computer. Resolves once the session no longer works (or after `timeoutMs`), so Done comes
 * after its last activity and the session doesn't come back to the list when its turn ends. `onStop` runs before the
 * stop (the catch-up's interrupt). False when it wasn't busy.
 */
export async function stopBeforeDone(sessionId: string, hosts: Pick<HostManager, 'inTurn' | 'interrupt' | 'list'>, onStop: () => void, timeoutMs = 5_000): Promise<boolean> {
  const busy = () => ['running', 'starting', 'needs-you'].includes(hosts.list().hosts.find((h) => h.sessionId === sessionId)?.state ?? '');
  const inTurn = hosts.inTurn(sessionId);
  // Busy outside a turn (its turn ended, its background tasks run on): stopped too, as Stop does, but with no turn the
  // catch-up has nothing to end.
  if (!inTurn && !busy()) return false;
  if (inTurn) onStop();
  await hosts.interrupt(sessionId, 'hold', 'stop');
  for (const end = Date.now() + timeoutMs; busy() && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 50));
  return true;
}
