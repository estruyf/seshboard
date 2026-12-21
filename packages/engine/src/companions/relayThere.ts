import { RpcError, type Computer, type RemoteImage, type SendMode } from '@seshboard/protocol';
import { parseRemoteKey } from '../orchestrator/remoteStart.ts';

/** What a relay needs of the paired computers (`ComputerHub`). */
export interface RelayComputers {
  status(): { computers: ReadonlyArray<Pick<Computer, 'id' | 'name' | 'state'>> };
  call(id: string, method: 'session.send', params: unknown): Promise<unknown>;
}

/**
 * Your message to a companion's session on a paired computer (`remote:<computer>:<session>`), through that computer's
 * own `session.send`, as its page here sends it, so that computer decides whether this one may. The caller checked that
 * the companion started it (`relayTarget`). What goes wrong is said in a sentence that names the computer: your words
 * are still in the box, on a phone maybe, where nothing else tells which computer it was.
 */
export async function relayThere(computers: RelayComputers, key: string, message: { text: string; mode: SendMode; images: readonly RemoteImage[] }): Promise<void> {
  const there = parseRemoteKey(key);
  const computer = there && computers.status().computers.find((c) => c.id === there.computerId);
  if (!there || !computer) throw new RpcError('NOT_PAIRED', 'The computer that session runs on is no longer paired with this one.');
  const { name } = computer;
  if (computer.state === 'unpaired') throw new RpcError('NOT_PAIRED', `${name} no longer knows this computer. Pair it again in Settings › Remote.`);
  if (computer.state !== 'connected') throw new RpcError('UNAVAILABLE', `${name} is offline. Nothing was sent.`);
  try {
    await computers.call(there.computerId, 'session.send', { sessionId: there.sessionId, text: message.text, mode: message.mode, images: message.images, files: [] });
  } catch (error) {
    throw relayRefused(name, error);
  }
}

/** Why a paired computer didn't take the message, naming it. */
function relayRefused(name: string, error: unknown): RpcError {
  const { code, message } = error instanceof RpcError ? error : new RpcError('INTERNAL', error instanceof Error ? error.message : String(error));
  switch (code) {
    case 'UNAVAILABLE':
      return new RpcError(code, `${name} is offline. Nothing was sent.`);
    // The answer never came, so the message may be there: sending it again could send it twice.
    case 'DISCONNECTED':
    case 'TIMEOUT':
      return new RpcError(code, `${name} didn’t answer, so your message may have arrived. Check the session there before you send it again.`);
    case 'NOT_FOUND':
      return new RpcError(code, `${name} doesn’t have that session in its list. If it is in Done there, update Seshboard on ${name}.`);
    case 'METHOD_NOT_FOUND':
      return new RpcError(code, `Update Seshboard on ${name} to send to its sessions.`);
    default:
      return new RpcError(code, `${name} didn’t take it: ${message}`);
  }
}
