import { peerLine } from './peerLine.ts';

/**
 * The address of the agent's page as another computer gets it with the picture (`browser.picture`): without the user,
 * password, query and hash, which can hold a sign-in. A file on this computer comes as its path and stays whole.
 */
export function shownAddress(address: string): string {
  const url = /^https?:/i.test(address) && URL.canParse(address) ? new URL(address) : null;
  return peerLine(url ? url.origin + url.pathname : address, 2_000);
}
