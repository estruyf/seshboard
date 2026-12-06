import { useEffect } from 'react';
import { create } from 'zustand';
import type { AgentLinkInfo, OrchestratorInfo, StartedChild } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';

// The orchestrators (docs/orchestrator.md). The engine keeps which sessions are orchestrators and what each started;
// every window shows the same. The rules the views share are in `orchestrator.ts`.

interface OrchestratorState {
  orchestrators: OrchestratorInfo[];
  /** Sessions other sessions started (start_session): they nest under those the same way. */
  started: StartedChild[];
  /** Sessions you or an agent linked so they may message each other (#419): the chip in their headers. */
  links: AgentLinkInfo[];
  set(orchestrators: OrchestratorInfo[], started?: StartedChild[], links?: AgentLinkInfo[]): void;
}

const NONE: StartedChild[] = [];
const NO_LINKS: AgentLinkInfo[] = [];

export const useOrchestrators = create<OrchestratorState>()((set) => ({
  orchestrators: [],
  started: NONE,
  links: NO_LINKS,
  set: (orchestrators, started, links) => set({ orchestrators, started: started ?? NONE, links: links ?? NO_LINKS }),
}));

/** Loads the orchestrators once per connection and follows changes from every window. */
export function useOrchestratorSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    const off = client.on('orchestrator.changed', ({ orchestrators, started, links }) => useOrchestrators.getState().set(orchestrators, started, links));
    void client.call('orchestrator.list', {}).then(({ orchestrators, started, links }) => useOrchestrators.getState().set(orchestrators, started, links), () => {});
    return off;
  }, [client]);
}
