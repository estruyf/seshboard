import type { AgentLevel, AgentModeCap } from '@seshboard/protocol/client';

/*
 * The words for agents across computers (#419) in Settings › Remote: the same level names on both sides, Other
 * computers (what agents here may do there) and Paired devices (what that computer's agents may do here).
 */

export const AGENT_LEVEL_LABEL: Record<AgentLevel, string> = { off: 'Off', start: 'Start', read: 'Read', message: 'Message' };

/** What a level lets agents do on `where` ("on mystic", "here"). */
export const agentLevelHint = (level: AgentLevel, where: string): string =>
  ({ off: `No agent calls ${where}`, start: `Start sessions ${where}, and read the ones they started`, read: `Start, find and read any session ${where}`, message: `Start, read and message sessions ${where}` })[level];

export const AGENT_MODE_LABEL: Record<AgentModeCap, string> = { none: 'Its own default', default: 'Ask before edits', acceptEdits: 'Accept edits', auto: 'Auto' };
