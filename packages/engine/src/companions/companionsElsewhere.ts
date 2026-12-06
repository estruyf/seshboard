import { agentRefusal, REMOTE_FEATURE_AGENT_COMPANIONS, type RemoteAgentOrigin, type RemoteAgentPolicy } from '@seshboard/protocol';

/*
 * Companions on paired computers (#424, section 9): a companion lives on one computer, and agents on the others see it
 * there by name. This computer's Outgoing level and that computer's Incoming level both apply (`agents.companions` needs
 * Read there, a message the Message level), so an agent gets no more than for any session. A computer without
 * `REMOTE_FEATURE_AGENT_COMPANIONS` (an older Seshboard) simply shows none. A message to one goes the way any message
 * to a session there goes (#419's `session.message`, or the outbox while that computer is away).
 */

export interface PairedComputerLite {
  id: string;
  name: string;
  connected: boolean;
  features?: readonly string[];
}

/** A companion on another computer: its name, its chat there (null without one) and the projects it reaches. */
export interface CompanionThere {
  name: string;
  sessionId: string | null;
  projects: string[];
  all: boolean;
}

/** What one computer said about its companions, or why it said nothing. */
export type CompanionsThere = { computerId: string; computer: string; companions: CompanionThere[] } | { computerId: string; computer: string; refused: string };

/** Asks each connected, new enough computer for its companions, as `origin` (an agent here). */
export async function companionsOn(
  computers: readonly PairedComputerLite[],
  deps: { call(computerId: string, method: 'agents.companions', params: { agent: RemoteAgentOrigin }): Promise<unknown>; outgoing(computerId: string): RemoteAgentPolicy },
  origin: RemoteAgentOrigin,
): Promise<CompanionsThere[]> {
  const asked = computers.filter((c) => c.connected && c.features?.includes(REMOTE_FEATURE_AGENT_COMPANIONS));
  return Promise.all(
    asked.map(async (computer): Promise<CompanionsThere> => {
      const here = deps.outgoing(computer.id);
      const refused = agentRefusal(here, 'read', null, here.enabled, computer.name, 'out');
      if (refused) return { computerId: computer.id, computer: computer.name, refused };
      try {
        const answer = (await deps.call(computer.id, 'agents.companions', { agent: origin })) as { companions?: Array<Partial<CompanionThere> & { name: string }> } | null;
        const companions = (answer?.companions ?? []).map((c) => ({ name: c.name, sessionId: c.sessionId ?? null, projects: c.projects ?? [], all: c.all === true }));
        return { computerId: computer.id, computer: computer.name, companions };
      } catch (error) {
        return { computerId: computer.id, computer: computer.name, refused: (error as Error).message };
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

/**
 * The lines list_computers and find_sessions add: each computer's companions by name, with the projects they reach
 * there and the id message_session takes. None without any.
 */
export function writeCompanionsThere(rows: readonly CompanionsThere[]): string[] {
  const found = rows.filter((r): r is Extract<CompanionsThere, { companions: unknown }> => 'companions' in r && r.companions.length > 0);
  if (!found.length) return [];
  const lines = found.flatMap((r) => r.companions.map((c) => `- ${companionThereTarget(c.name, r.computer)} "${c.name}" on ${r.computer}: a companion that reaches ${c.all ? 'all its projects' : c.projects.join(', ') || 'no projects you may see'}`));
  return ['Companions on other computers (message_session and wait_for_session take these ids; the user allows the first message on a card):', ...lines];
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
