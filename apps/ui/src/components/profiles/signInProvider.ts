import type { EngineClient } from '../../engine/connection.ts';
import { useTerminals } from '../../state/terminalsStore.ts';
import { APP_TERMINAL, ownerSession } from '../terminal/appTerminal.ts';

/**
 * Signs a provider profile in with its own CLI (`copilot login`), in the window's own terminal (or `owner`'s, a
 * session's), with the profile's folder: Seshboard never sees the credential. The terminal's id.
 */
export async function signInProvider(client: EngineClient, profileId: string, owner: string = APP_TERMINAL): Promise<string> {
  const sessionId = ownerSession(owner);
  const info = await client.call('providers.signIn', { profileId, ...(sessionId ? { sessionId } : {}) });
  const terminals = useTerminals.getState();
  terminals.togglePanel(owner, true);
  terminals.setActive(owner, info.id);
  return info.id;
}
