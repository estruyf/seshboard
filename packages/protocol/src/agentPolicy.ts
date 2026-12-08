import type { PermissionMode } from './host.ts';

/*
 * What agents on one paired computer may do on another (#419, docs/remote-access.md): a level per direction, the
 * projects it covers and the highest mode a session they start runs with. A guardrail against your own agents doing
 * too much, not a security boundary: a paired computer can already call the whole remote contract, and the caller
 * says itself that a call comes from an agent. Plain TypeScript, so the engine, the windows and tests share it.
 */

/**
 * Each level includes the one before: no agent calls, starting sessions and reading and waiting for the ones the asking
 * session started (#419 started without that, before the fix), finding and reading any session, and messaging the
 * sessions they started and waiting for their replies.
 */
export const AGENT_LEVELS = ['off', 'start', 'read', 'message'] as const;
export type AgentLevel = (typeof AGENT_LEVELS)[number];
/**
 * What an agent's call needs: a level, `readOwn`, reading (and waiting for) a session the asking session started
 * itself, which Start allows, or `companion`, handing work to a companion's chat: the Message level and the policy's
 * `companionWork`. The computer the session runs on decides each from its own records.
 */
export type AgentNeed = Exclude<AgentLevel, 'off'> | 'readOwn' | 'companion';

/** The level a need takes: reading a session you started needs only Start, handing work to a companion Message. */
const levelOf = (need: AgentNeed): AgentLevel => (need === 'readOwn' ? 'start' : need === 'companion' ? 'message' : need);

/** The modes a policy can cap a started session at; `none`: the mode it would get there anyway (never bypass). */
export const AGENT_MODE_CAPS = ['none', 'default', 'acceptEdits', 'auto'] as const;
export type AgentModeCap = (typeof AGENT_MODE_CAPS)[number];

export interface AgentPolicy {
  level: AgentLevel;
  /** Every project both computers have, or these project ids (the computer's own ids, `RemoteProject.id`). */
  projects: 'all' | string[];
  /** The highest mode a session an agent starts runs with. Never bypass. */
  modeCap: AgentModeCap;
  /**
   * Companions here take work from that computer's agents: a message into a companion's chat, which it then does with
   * its own projects, rules and sessions. Needs the Message level too. Off (or left out, as an older Seshboard sends it)
   * until the user turns it on for that computer, on the computer that does the work.
   */
  companionWork?: boolean;
  /**
   * Sessions here take your approvals passed on by that computer's agents (`message_session` with `on_behalf_of_user`):
   * a text you allowed on a card there arrives as your own words, to a session that very agent started here. Needs the
   * Message level too. Off (or left out, as an older Seshboard sends it) until the user turns it on for that computer,
   * on the computer the session runs on: the other computer's card is a promise this one can only take on trust.
   */
  relayApprovals?: boolean;
}

/** A computer nobody set a policy for: what agents could do before #419 (start), in the mode the session would get there. */
export const DEFAULT_AGENT_POLICY: AgentPolicy = { level: 'start', projects: 'all', modeCap: 'none', companionWork: false, relayApprovals: false };

const rank = (level: AgentLevel) => AGENT_LEVELS.indexOf(level);

/**
 * Why an agent's call is refused, as a sentence the tool passes on to the agent; null when it may go. `projectId` is
 * the project it is about (null: none, such as `agents.policy`). `enabled` is the switch over all computers. `side`:
 * `in` checks a call that came from `computer`'s agents, on this computer; `out` one that agents here would make there.
 */
export function agentRefusal(policy: AgentPolicy, need: AgentNeed, projectId: string | null, enabled: boolean, computer: string, side: 'in' | 'out' = 'in'): string | null {
  if (!enabled) return side === 'in' ? `Agents across computers are off on ${computer}. The user turns them on in Settings › Remote there.` : 'Agents across computers are off on this computer. The user turns them on in Settings › Remote.';
  if (rank(policy.level) < rank(levelOf(need))) {
    const what = need === 'start' ? 'start sessions' : need === 'readOwn' ? 'read the sessions they started' : need === 'read' ? 'find or read sessions' : need === 'companion' ? 'hand work to companions' : 'message sessions';
    return side === 'in' ? `Agents may not ${what} on ${computer}. The user allows it in Settings › Remote › Paired devices there.` : `Agents here may not ${what} on ${computer}. The user allows it in Settings › Remote › Other computers.`;
  }
  // The level allows messages, but handing work to a companion is its own choice, made where the work is done.
  if (need === 'companion' && policy.companionWork !== true) return side === 'in' ? `Companions on ${computer} don’t take work from this computer’s agents. The user allows it in Settings › Remote › Paired devices there (Companions take work).` : `Companions on ${computer} don’t take work from agents here.`;
  if (projectId !== null && policy.projects !== 'all' && !policy.projects.includes(projectId)) return `Agents may not use this project on ${computer}. The user picks the projects in Settings › Remote › Paired devices there.`;
  return null;
}

/**
 * Why a relayed approval (`on_behalf_of_user`) from a paired computer's agents is refused on `computer`, by its policy
 * for that computer: the Message level and `relayApprovals`. Null when it may go. `from`: that computer's name, as
 * `computer` knows it; null when the sending computer checks ahead, by what `agents.policy` said. Whether the asking
 * agent started the session is the receiving computer's own check, from its records.
 */
export function relayRefusal(policy: AgentPolicy, projectId: string | null, enabled: boolean, computer: string, from: string | null): string | null {
  const refused = agentRefusal(policy, 'message', projectId, enabled, computer);
  if (refused) return refused;
  if (policy.relayApprovals === true) return null;
  const setting = from ? `Accept your approvals passed on from ${from}` : 'Accept your approvals passed on from …, for this computer';
  return `${computer} doesn’t take your approvals passed on from ${from ?? 'this computer'}. The user turns on ${setting} in Settings › Remote › Paired devices on ${computer}, or tells that session themselves.`;
}

/** The lower of two levels: what agents here may do there is what both computers allow. */
export const lowerLevel = (a: AgentLevel, b: AgentLevel): AgentLevel => (rank(a) <= rank(b) ? a : b);

/** How far each mode lets a session go without you: plan, default and Don't ask never act unasked. */
const MODE_RANK: Record<PermissionMode, number> = { plan: 0, default: 0, dontAsk: 0, acceptEdits: 1, auto: 2, bypassPermissions: 3 };

/** The mode a session an agent starts runs with: its own, or the cap when that goes further. */
export function capMode(mode: PermissionMode, cap: AgentModeCap): PermissionMode {
  // No cap still never bypasses for an agent on another computer: the closest that runs without you is Auto.
  const top = cap === 'none' ? 'auto' : cap;
  return MODE_RANK[mode] > MODE_RANK[top] ? top : mode;
}

/** "Started by" for a session an agent on another computer started: the asking session and that computer. */
export function agentStarter(device: string, agentTitle: string | null | undefined): string {
  if (!agentTitle) return device;
  const title = agentTitle.length > 80 ? `${agentTitle.slice(0, 79)}…` : agentTitle;
  return `“${title}” on ${device}`;
}
