import { REMOTE_FEATURE_AGENT_BROWSER, REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT, REMOTE_FEATURE_TERMINALS, type Computer, type TerminalInfo } from '@seshboard/protocol/client';
import { isRemoteRowId } from '../../state/remoteSelection.ts';

type Access = Pick<Computer, 'name' | 'state' | 'access' | 'features'>;

/** A computer whose sessions' terminals can be used from here now (#551). */
export const givesTerminals = (computer: Access): boolean => computer.state === 'connected' && computer.access === 'full' && computer.features.includes(REMOTE_FEATURE_TERMINALS);

/** A computer that shows this one the pages its agents open, by a switch of its own under Full access. */
export const givesAgentPages = (computer: Pick<Computer, 'state' | 'browser' | 'features'>): boolean => computer.state === 'connected' && computer.browser === true && computer.features.includes(REMOTE_FEATURE_AGENT_BROWSER);

/** That computer does not show its agents' pages, or no longer: the panel closes, and its picture goes. One that is away, or back and yet to say, keeps it. */
export const refusesAgentPages = (computer: Pick<Computer, 'state' | 'access' | 'browser' | 'features'>): boolean =>
  computer.state === 'unpaired' || (computer.state === 'connected' && (!computer.features.includes(REMOTE_FEATURE_AGENT_BROWSER) || (!!computer.access && computer.browser !== true)));

/** A computer where the git button of a session works from here now: its steps run in a terminal there, so it needs those too. */
export const givesGit = (computer: Access): boolean => givesTerminals(computer) && computer.features.includes(REMOTE_FEATURE_GIT);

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

/** Why the terminal, the files or git of a session there can't be used here, in a sentence with what to do. */
export function whyNotThere(computer: Access): string {
  const { name } = computer;
  if (computer.state === 'unpaired') return `${name} no longer knows this computer. Pair it again.`;
  if (computer.state !== 'connected') return `Its terminal, files and git work here once ${name} is connected.`;
  if (![REMOTE_FEATURE_TERMINALS, REMOTE_FEATURE_FILES_BROWSE, REMOTE_FEATURE_GIT].every((f) => computer.features.includes(f))) return `Update Seshboard on ${name} to use its terminal, files and git here.`;
  if (computer.access === null) return `${name} has not said yet what this computer may do there. Try again in a moment.`;
  if (computer.access !== 'full') return `To use its terminal, files and git here, give this computer Full access on ${name}, in Settings › Remote.`;
  return `The terminals of ${name} did not load. Try again in a moment.`;
}
