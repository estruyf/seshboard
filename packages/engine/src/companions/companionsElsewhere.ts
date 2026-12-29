import { AGENT_LEVEL_LABEL, AGENT_LEVELS, agentRefusal, agentRefusalOf, policyReason, reasonThere, REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_AGENT_MESSAGES, REMOTE_FEATURE_COMPANION_WORK, type AgentLevel, type AgentPolicy, type BlockedReason, type RemoteAgentOrigin, type RemoteAgentPolicy } from '@seshboard/protocol';

/*
 * Companions on paired computers (#424, section 9): a companion lives on one computer, and agents on the others see it
 * there by name. This computer's Outgoing level and that computer's Incoming level both apply (`agents.companions` needs
 * Read there, a message the Message level), so an agent gets no more than for any session. A computer without
 * `REMOTE_FEATURE_AGENT_COMPANIONS` (an older Seshboard) simply shows none. A message to one goes the way any message
 * to a session there goes (#419's `session.message`, or the outbox while that computer is away), and hands it work:
 * that computer must say `REMOTE_FEATURE_COMPANION_WORK`, so its own Companions take work setting applies there
 * (`handOffRefusal`).
 */

export interface PairedComputerLite {
  id: string;
  name: string;
  connected: boolean;
  features?: readonly string[];
}

/** What a companion there is doing; null from a computer too old to say. */
export type CompanionThereState = 'idle' | 'working' | 'needs-you' | 'paused';

/** A companion on another computer: its name, its chat there (null without one), the projects it reaches and its state. */
export interface CompanionThere {
  name: string;
  sessionId: string | null;
  projects: string[];
  all: boolean;
  state: CompanionThereState | null;
  /** It takes work from agents here, by that computer's setting; null from a computer too old to say (it can't). */
  takesWork: boolean | null;
}

/**
 * What one computer said about its companions, or why it said nothing. `work`: it says `REMOTE_FEATURE_COMPANION_WORK`,
 * so its companions can take work from here at all. `blocked`: what would change the refusal, when a setting does.
 */
export type CompanionsThere = { computerId: string; computer: string; work: boolean; companions: CompanionThere[] } | { computerId: string; computer: string; refused: string; blocked?: BlockedReason };

const STATES: readonly CompanionThereState[] = ['idle', 'working', 'needs-you', 'paused'];

/**
 * Why a companion here may not hand work to one on `computer`, or null when it may try (that computer checks its own
 * side when the message arrives): too old to take work for its companions, or this computer's Outgoing level is below
 * Message. Kept while it is away, so a message for the outbox is refused the same way.
 */
export function handOffRefusal(computer: Pick<PairedComputerLite, 'name' | 'features'>, outgoing: RemoteAgentPolicy, here = ''): { text: string; blocked?: BlockedReason } | null {
  if (!computer.features?.includes(REMOTE_FEATURE_COMPANION_WORK)) return { text: `${computer.name} runs an older Seshboard, whose companions can’t take work from other computers. The user updates Seshboard there first.` };
  const refused = agentRefusalOf(outgoing, 'message', null, outgoing.enabled, computer.name, 'out');
  return refused && withReason(refused.text, policyReason(refused, computer.name, here));
}

const withReason = (text: string, blocked: BlockedReason | undefined) => ({ text, ...(blocked ? { blocked } : {}) });

/** Asks each connected, new enough computer for its companions, as `origin` (an agent here). */
export async function companionsOn(
  computers: readonly PairedComputerLite[],
  deps: { call(computerId: string, method: 'agents.companions' | 'agents.policy', params: { agent?: RemoteAgentOrigin }): Promise<unknown>; outgoing(computerId: string): RemoteAgentPolicy; here?: string },
  origin: RemoteAgentOrigin,
): Promise<CompanionsThere[]> {
  const asked = computers.filter((c) => c.connected && c.features?.includes(REMOTE_FEATURE_AGENT_COMPANIONS));
  return Promise.all(
    asked.map(async (computer): Promise<CompanionsThere> => {
      const here = deps.outgoing(computer.id);
      const refused = agentRefusalOf(here, 'read', null, here.enabled, computer.name, 'out');
      if (refused) {
        const blocked = policyReason(refused, computer.name, deps.here ?? '');
        return { computerId: computer.id, computer: computer.name, refused: refused.text, ...(blocked ? { blocked } : {}) };
      }
      try {
        const answer = (await deps.call(computer.id, 'agents.companions', { agent: origin })) as { companions?: Array<Partial<CompanionThere> & { name: string }> } | null;
        const work = computer.features?.includes(REMOTE_FEATURE_COMPANION_WORK) === true;
        const companions = (answer?.companions ?? []).map((c) => ({
          name: c.name,
          sessionId: c.sessionId ?? null,
          projects: c.projects ?? [],
          all: c.all === true,
          state: c.state && STATES.includes(c.state) ? c.state : null,
          takesWork: work ? c.takesWork === true : null,
        }));
        return { computerId: computer.id, computer: computer.name, work, companions };
      } catch (error) {
        // Whoever lists them wants to hand one work, so what that computer has to change for that is the reason.
        const policy = (error as { code?: string }).code === 'FORBIDDEN' ? ((await deps.call(computer.id, 'agents.policy', {}).catch(() => null)) as RemoteAgentPolicy | null) : null;
        const blocked = policy ? reasonThere(policy, 'companion', null, computer.name, deps.here ?? '') : undefined;
        return { computerId: computer.id, computer: computer.name, refused: (error as Error).message, ...(blocked ? { blocked } : {}) };
      }
    }),
  );
}

/** The id message_session and wait_for_session take for a companion on another computer: `companion:Nova@mystic`. */
export const companionThereTarget = (name: string, computer: string): string => `companion:${name}@${computer}`;

/** Reads `companion:Nova@mystic`; null for any other id. */
export function parseCompanionThere(value: unknown): { name: string; computer: string } | null {
  const match = typeof value === 'string' ? /^companion:([^@\s]+)@(.+)$/i.exec(value.trim()) : null;
  return match ? { name: match[1]!, computer: match[2]!.trim() } : null;
}

const STATE_TEXT: Record<CompanionThereState, string> = { idle: 'idle', working: 'working', 'needs-you': 'waiting for the user', paused: 'paused by the user' };

/** Whether it takes work from here, as the listing says it. */
function workText(c: CompanionThere, computer: string): string {
  if (c.takesWork === null) return `${computer} runs an older Seshboard: it takes no work from here until the user updates it`;
  return c.takesWork ? 'takes work from here' : `takes no work from here (the user allows it in Settings › Remote on ${computer})`;
}

/**
 * The lines list_computers and find_sessions add: each computer's companions by name, with the projects they reach
 * there, their state, whether they take work from here and the id message_session takes. None without any.
 */
export function writeCompanionsThere(rows: readonly CompanionsThere[]): string[] {
  const found = rows.filter((r): r is Extract<CompanionsThere, { companions: unknown }> => 'companions' in r && r.companions.length > 0);
  if (!found.length) return [];
  const lines = found.flatMap((r) =>
    r.companions.map((c) => {
      const state = c.state ? `, ${STATE_TEXT[c.state]}` : '';
      return `- ${companionThereTarget(c.name, r.computer)} "${c.name}" on ${r.computer}: a companion that reaches ${c.all ? 'all its projects' : c.projects.join(', ') || 'no projects you may see'}${state}; ${workText(c, r.computer)}`;
    }),
  );
  return ['Companions on other computers (message_companion hands one work, with computer and companion; message_session and wait_for_session take these ids too; the user allows the first message on a card):', ...lines];
}

/**
 * The companions other computers listed last, by computer: so a message to one still finds its chat while its
 * computer is away (it waits in the outbox then). In memory, refreshed by each listing and lookup.
 */
export class CompanionsSeen {
  private readonly byComputer = new Map<string, { computer: string; companions: CompanionThere[] }>();

  remember(rows: readonly CompanionsThere[]): void {
    for (const row of rows) if ('companions' in row) this.byComputer.set(row.computerId, { computer: row.computer, companions: row.companions });
  }

  /** The companion `name` on the computer called `computer` (by name or id), as last seen. */
  find(computer: string, name: string): { computerId: string; computer: string; companion: CompanionThere } | null {
    const lower = computer.toLowerCase();
    for (const [computerId, entry] of this.byComputer) {
      if (computerId !== computer && entry.computer.toLowerCase() !== lower) continue;
      const companion = entry.companions.find((c) => c.name.toLowerCase() === name.toLowerCase());
      return companion ? { computerId, computer: entry.computer, companion } : null;
    }
    return null;
  }
}

// --- You, addressing a companion there (`@Innie@involv-elio …` in a session's box) -----------------------------------

/** What `userHandOffRefusal` weighs: the computer, both computers' settings as known here, and the companion there. */
export interface UserHandOff {
  computer: Pick<PairedComputerLite, 'name' | 'connected' | 'features'>;
  /** This computer's name, as the other one knows it. */
  here: string;
  /** The companion's name, as you wrote it. */
  name: string;
  /** Settings › Remote › Let agents work across computers, on this computer. */
  agentsOn: boolean;
  /** What agents here may do on that computer (Settings › Remote › Other computers). */
  outgoing: Pick<AgentPolicy, 'level'>;
  /**
   * What that computer said when asked for its companions: why it would not list them (its own sentence), or the
   * companion of that name (null: none). Left out before it was asked: only this computer's side is checked then.
   */
  listed?: { refused: string; blocked?: BlockedReason } | { companion: Pick<CompanionThere, 'name' | 'sessionId' | 'takesWork'> | null };
}

/** A sentence that computer wrote for an agent ("The user allows it in …"), as one for you ("Allow it in …"). */
export function forYou(sentence: string): string {
  return sentence
    .replace(/The user (allows|turns|picks|updates|opens)\b/g, (_, verb: string) => ({ allows: 'Allow', turns: 'Turn', picks: 'Pick', updates: 'Update', opens: 'Open' })[verb]!)
    .replace(/\bthe user\b/g, 'you');
}

/**
 * Why your message to a companion on another computer can't go now: one sentence that names the setting to turn on,
 * and on which computer. Null when it may go (that computer checks its own side again when the message arrives).
 * `blocked`: what fixes it, for the same error in the app to offer.
 */
export function userHandOffBlock(input: UserHandOff): { text: string; blocked?: BlockedReason } | null {
  const { computer, here, name } = input;
  const there = computer.name;
  if (!computer.connected) return { text: `${there} is offline, so ${name} can’t get this now. Send it when ${there} is back.` };
  const features = computer.features ?? [];
  const tooOld = { text: `${there} runs an older Seshboard whose companions can’t take messages from this computer. Update Seshboard on ${there} first.` };
  if (![REMOTE_FEATURE_AGENT_COMPANIONS, REMOTE_FEATURE_AGENT_MESSAGES, REMOTE_FEATURE_COMPANION_WORK].every((f) => features.includes(f))) return tooOld;
  if (!input.agentsOn) return { text: 'Agents across computers are off on this computer. Turn on Let agents work across computers in Settings › Remote.', blocked: { code: 'agents-off' } };
  if (rank(input.outgoing.level) < rank('message')) return { text: `This computer doesn’t send messages to ${there}. In Settings › Remote › Other computers, set ${there} to ${AGENT_LEVEL_LABEL.message}.` };
  const listed = input.listed;
  if (!listed) return null;
  if ('refused' in listed) return withReason(forYou(listed.refused), listed.blocked && { ...listed.blocked, about: { ...listed.blocked.about, companion: name } });
  const { companion } = listed;
  if (!companion) return { text: `${there} has no companion called ${name} now.` };
  if (companion.takesWork === null) return tooOld;
  if (!companion.takesWork) {
    return {
      text: `${companion.name} on ${there} doesn’t take work from ${here}. On ${there}, in Settings › Remote › Paired devices, set ${here} to ${AGENT_LEVEL_LABEL.message} and turn on Companions here take work from ${here}.`,
      blocked: { code: 'refused-there', about: { computer: there, here, fix: 'companions', companion: companion.name } },
    };
  }
  if (!companion.sessionId) return { text: `${companion.name} on ${there} has no chat yet. Open it on ${there} first.` };
  return null;
}

/** `userHandOffBlock`'s sentence. */
export const userHandOffRefusal = (input: UserHandOff): string | null => userHandOffBlock(input)?.text ?? null;

const rank = (level: AgentLevel) => AGENT_LEVELS.indexOf(level);

/**
 * Whether that computer's agents may read a session here (`read_session` with `computer`), so the note to its
 * companion says how: its level for this computer (`out`, from its `agents.policy`) and this computer's for it
 * (`incoming`) both at Read, in the session's project, with agents across computers on here.
 */
export function readsHere(out: AgentLevel | null | undefined, incoming: AgentPolicy | null, agentsOnHere: boolean, projectId: string | null): boolean {
  if (!out || !incoming || !agentsOnHere) return false;
  return rank(out) >= rank('read') && agentRefusal(incoming, 'read', projectId, true, '') === null;
}
