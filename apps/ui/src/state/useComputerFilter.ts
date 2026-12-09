import { useMemo } from 'react';
import { computerFilterState, filterComputers, mineHiddenCounts, type ComputerFilterState, type FilterComputer } from '../components/computers/computerFilter.ts';
import { thisComputerName } from '../lib/platform.ts';
import { useComputers } from './computersStore.ts';
import { useRemoteRowSplit } from './useRemoteRows.ts';

/**
 * The sidebar's computer filter (which computers show, each one's Mine / All) for the Computers popover's list and
 * the mark on the rail. Empty, and never active, without a paired computer.
 */
export function useComputerFilter(): { computers: FilterComputer[]; counts: Map<string, number>; state: ComputerFilterState } {
  const paired = useComputers((s) => s.status?.computers);
  const hidden = useComputers((s) => s.hidden);
  const scopes = useComputers((s) => s.scopes);
  const others = useRemoteRowSplit().hidden;
  return useMemo(() => {
    const counts = mineHiddenCounts(others);
    const computers = paired?.length ? filterComputers(thisComputerName(), paired, scopes, counts) : [];
    return { computers, counts, state: computerFilterState(computers, hidden) };
  }, [paired, hidden, scopes, others]);
}
