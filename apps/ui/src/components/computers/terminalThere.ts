import { REMOTE_FEATURE_TERMINALS, type Computer } from '@seshboard/protocol/client';

type Access = Pick<Computer, 'name' | 'state' | 'access' | 'features'>;

/** A computer whose sessions' terminals can be used from here now (#551). */
export const givesTerminals = (computer: Access): boolean => computer.state === 'connected' && computer.access === 'full' && computer.features.includes(REMOTE_FEATURE_TERMINALS);

/**
 * That computer said this one may not use its terminals, or no longer: its panels close. One that is away, or that is
 * back and has not said yet, keeps them.
 */
export const refusesTerminals = (computer: Access): boolean => computer.state === 'unpaired' || (computer.state === 'connected' && computer.access === 'sessions');

/** Why the terminal of a session there can't open here, in a sentence with what to do. */
export function whyNoTerminal(computer: Access): string {
  const { name } = computer;
  if (computer.state !== 'connected') return `Its terminal opens here once ${name} is connected.`;
  if (!computer.features.includes(REMOTE_FEATURE_TERMINALS)) return `Update Seshboard on ${name} to use its terminal here.`;
  if (computer.access !== 'full') return `To use its terminal, and to stage or revert its changes here, give this computer Full access on ${name}, in Settings › Remote.`;
  return `The terminals of ${name} did not load. Try again in a moment.`;
}
