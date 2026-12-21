import { useMemo, type ReactNode } from 'react';
import type { ThreadJob } from '@seshboard/protocol/client';
import { SessionNamesContext } from './sessionNames.ts';
import { SessionChip } from './threadParts.tsx';

const chip = (job: string, children: ReactNode) => <SessionChip job={job}>{children}</SessionChip>;

/** Text in here shows the sessions it names as chips; `jobs` null: names stay words. */
export function SessionNames({ jobs, children }: { jobs: readonly ThreadJob[] | null; children: ReactNode }) {
  const value = useMemo(() => (jobs?.length ? { jobs, chip } : null), [jobs]);
  return <SessionNamesContext.Provider value={value}>{children}</SessionNamesContext.Provider>;
}
