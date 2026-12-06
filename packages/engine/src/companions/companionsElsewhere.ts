import { agentRefusal, REMOTE_FEATURE_AGENT_COMPANIONS, type RemoteAgentOrigin, type RemoteAgentPolicy } from '@seshboard/protocol';

/*
 * Companions on paired computers (#424, section 9): a companion lives on one computer, and agents on the others see it
 * there by name. This computer's Outgoing level and that computer's Incoming level both apply (`agents.companions` needs
 * Read there), so an agent gets no more than for any session. A computer without `REMOTE_FEATURE_AGENT_COMPANIONS`
 * (an older Seshboard) simply shows none.
 */

export interface PairedComputerLite {
  id: string;
  name: string;
  connected: boolean;
  features?: readonly string[];
}

/** What one computer said about its companions, or why it said nothing. */
export type CompanionsThere = { computer: string; companions: Array<{ name: string; projects: string[]; all: boolean }> } | { computer: string; refused: string };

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
      if (refused) return { computer: computer.name, refused };
      try {
        const answer = (await deps.call(computer.id, 'agents.companions', { agent: origin })) as { companions?: Array<{ name: string; projects: string[]; all: boolean }> } | null;
        return { computer: computer.name, companions: answer?.companions ?? [] };
      } catch (error) {
        return { computer: computer.name, refused: (error as Error).message };
      }
    }),
  );
}

/**
 * The lines list_computers and find_sessions add: each computer's companions by name, with the projects they reach
 * there. Messaging them waits for #419's messages across computers, so the lines say so. None without any.
 */
export function writeCompanionsThere(rows: readonly CompanionsThere[]): string[] {
  const found = rows.filter((r): r is Extract<CompanionsThere, { companions: unknown }> => 'companions' in r && r.companions.length > 0);
  if (!found.length) return [];
  const lines = found.flatMap((r) => r.companions.map((c) => `- ${c.name} on ${r.computer}: a companion that reaches ${c.all ? 'all its projects' : c.projects.join(', ') || 'no projects you may see'}`));
  return ['Companions on other computers:', ...lines, 'They live on their own computer: Seshboard can’t message a companion on another computer yet.'];
}
