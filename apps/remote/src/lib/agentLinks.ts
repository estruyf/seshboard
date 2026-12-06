import type { RemoteAgentLink } from '@seshboard/protocol/remote-client';

/**
 * "Linked with …" under a session's header (#419 phase 3): the other session and its computer, and a note when the
 * link is paused or works one way only. Pure, so the wording is tested without the page.
 */
export function linkLine(link: RemoteAgentLink): { text: string; note: string | null } {
  const text = `Linked with ${link.title}${link.computer ? ` on ${link.computer}` : ''}`;
  const note = link.paused ? 'Paused' : link.direction === 'out' ? 'It can’t message this one' : link.direction === 'in' ? 'This one can’t message it' : null;
  return { text, note };
}
