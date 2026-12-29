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
/** The levels' names in Settings and in what points there. The plus says that a level comes on top of the ones before it. */
export const AGENT_LEVEL_LABEL: Record<AgentLevel, string> = { off: 'Off', start: 'Start', read: '+ Read all', message: '+ Message' };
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
   * a text you allowed there, on a card or ahead of time with a rule or Always allow, arrives as your own words, to a
   * session that very agent started here. Needs the Message level too. Off (or left out, as an older
   * Seshboard sends it) until the user turns it on for that computer, on the computer the session runs on: what the
   * other computer says you allowed is a promise this one can only take on trust.
   */
  relayApprovals?: boolean;
}

/** A computer nobody set a policy for: what agents could do before #419 (start), in the mode the session would get there. */
export const DEFAULT_AGENT_POLICY: AgentPolicy = { level: 'start', projects: 'all', modeCap: 'none', companionWork: false, relayApprovals: false };

const rank = (level: AgentLevel) => AGENT_LEVELS.indexOf(level);

/**
 * A refusal: the sentence the tool passes on to the agent, and what would change it (`blocked.ts`), on the computer
 * that `side` says: `in` the one that was asked, `out` this one.
 */
export interface AgentRefusal {
  text: string;
  side: 'in' | 'out';
  fix: 'switch' | Exclude<AgentLevel, 'off'> | 'companions' | 'projects' | 'approvals';
}

/**
 * Why an agent's call is refused; null when it may go. `projectId` is the project it is about (null: none, such as
 * `agents.policy`). `enabled` is the switch over all computers. `side`: `in` checks a call that came from `computer`'s
 * agents, on this computer; `out` one that agents here would make there.
 */
export function agentRefusalOf(policy: AgentPolicy, need: AgentNeed, projectId: string | null, enabled: boolean, computer: string, side: 'in' | 'out' = 'in'): AgentRefusal | null {
  const refuse = (fix: AgentRefusal['fix'], text: string): AgentRefusal => ({ text, side, fix });
  if (!enabled) return refuse('switch', side === 'in' ? `Agents across computers are off on ${computer}. The user turns them on in Settings › Remote there.` : 'Agents across computers are off on this computer. The user turns them on in Settings › Remote.');
  const level = levelOf(need);
  if (rank(policy.level) < rank(level)) {
    const what = need === 'start' ? 'start sessions' : need === 'readOwn' ? 'read the sessions they started' : need === 'read' ? 'find or read sessions' : need === 'companion' ? 'hand work to companions' : 'message sessions';
    // Handing work over takes Message and Companions take work: the fix names both at once.
    return refuse(need === 'companion' ? 'companions' : (level as Exclude<AgentLevel, 'off'>), side === 'in' ? `Agents may not ${what} on ${computer}. The user allows it in Settings › Remote › Paired devices there.` : `Agents here may not ${what} on ${computer}. The user allows it in Settings › Remote › Other computers.`);
  }
  // The level allows messages, but handing work to a companion is its own choice, made where the work is done.
  if (need === 'companion' && policy.companionWork !== true) return refuse('companions', side === 'in' ? `Companions on ${computer} don’t take work from this computer’s agents. The user allows it in Settings › Remote › Paired devices there (Companions take work).` : `Companions on ${computer} don’t take work from agents here.`);
  if (projectId !== null && policy.projects !== 'all' && !policy.projects.includes(projectId)) return refuse('projects', `Agents may not use this project on ${computer}. The user picks the projects in Settings › Remote › Paired devices there.`);
  return null;
}

/** `agentRefusalOf`'s sentence alone, for whoever only passes it on. */
export const agentRefusal = (...args: Parameters<typeof agentRefusalOf>): string | null => agentRefusalOf(...args)?.text ?? null;

/**
 * Why a relayed approval (`on_behalf_of_user`) from a paired computer's agents is refused on `computer`, by its policy
 * for that computer: the Message level and `relayApprovals`. Null when it may go. `from`: that computer's name, as
 * `computer` knows it; null when the sending computer checks ahead, by what `agents.policy` said. Whether the asking
 * agent started the session is the receiving computer's own check, from its records.
 */
export function relayRefusalOf(policy: AgentPolicy, projectId: string | null, enabled: boolean, computer: string, from: string | null): AgentRefusal | null {
  const refused = agentRefusalOf(policy, 'message', projectId, enabled, computer);
  // It takes the Message level too, so the fix for approvals names both.
  if (refused) return refused.fix === 'message' ? { ...refused, fix: 'approvals' } : refused;
  if (policy.relayApprovals === true) return null;
  const setting = from ? `Accept your approvals passed on from ${from}` : 'Accept your approvals passed on from …, for this computer';
  return { side: 'in', fix: 'approvals', text: `${computer} doesn’t take your approvals passed on from ${from ?? 'this computer'}. The user turns on ${setting} in Settings › Remote › Paired devices on ${computer}, or tells that session themselves.` };
}

export const relayRefusal = (...args: Parameters<typeof relayRefusalOf>): string | null => relayRefusalOf(...args)?.text ?? null;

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
