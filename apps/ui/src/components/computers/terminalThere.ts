import { REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_TERMINALS, type Computer, type TerminalInfo } from '@seshboard/protocol/client';
import { isRemoteRowId } from '../../state/remoteSelection.ts';

type Access = Pick<Computer, 'name' | 'state' | 'access' | 'features'>;

/** A computer whose sessions' terminals can be used from here now (#551). */
export const givesTerminals = (computer: Access): boolean => computer.state === 'connected' && computer.access === 'full' && computer.features.includes(REMOTE_FEATURE_TERMINALS);

/**
 * That computer said this one may not use its terminals, or no longer, or runs a Seshboard without them: its panels
 * close. One that is away, or that is back and has not said yet, keeps them.
 */
export const refusesTerminals = (computer: Access): boolean =>
  computer.state === 'unpaired' || (computer.state === 'connected' && (computer.access === 'sessions' || !computer.features.includes(REMOTE_FEATURE_TERMINALS)));

/**
 * Whether a terminal can start again from here. Another computer starts only a shell or its own project actions again,
 * not Claude Code, a CLI or a sign in (`terminals.restart`).
 */
export const startsAgain = (terminal: Pick<TerminalInfo, 'id' | 'kind' | 'actionId'>): boolean => !isRemoteRowId(terminal.id) || terminal.kind === 'shell' || !!terminal.actionId;

/** Why the terminal or the files of a session there can't open here, in a sentence with what to do. */
export function whyNotThere(computer: Access): string {
  const { name } = computer;
  if (computer.state === 'unpaired') return `${name} no longer knows this computer. Pair it again.`;
  if (computer.state !== 'connected') return `Its terminal and files open here once ${name} is connected.`;
  if (![REMOTE_FEATURE_TERMINALS, REMOTE_FEATURE_FILES_BROWSE].every((f) => computer.features.includes(f))) return `Update Seshboard on ${name} to use its terminal and files here.`;
  if (computer.access === null) return `${name} has not said yet what this computer may do there. Try again in a moment.`;
  if (computer.access !== 'full') return `To use its terminal and files, and to stage or revert its changes here, give this computer Full access on ${name}, in Settings › Remote.`;
  return `The terminals of ${name} did not load. Try again in a moment.`;
}
