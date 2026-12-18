import type { ReactNode } from 'react';
import { hidesWhenEmpty, TRAY_LABEL, TRAY_STATES, type TrayState } from '@seshboard/protocol/client';
import { SectionHeader, type SectionTone } from '../ui/SectionHeader.tsx';
import type { CompanionThreads } from './companionThreads.ts';

const columns: Record<TrayState, { tone: SectionTone; empty: string }> = {
  'needs-you': { tone: 'needs-you', empty: 'Nothing needs you.' },
  running: { tone: 'working', empty: 'Nothing is working.' },
  review: { tone: 'unread', empty: 'Nothing to review.' },
  'follow-up': { tone: 'unread', empty: '' },
  done: { tone: 'ok', empty: 'Nothing done today.' },
};

/** The inbox's decisions and job cards grouped by their current state. */
export function CompanionBoard({ threads, waiting, waitingCount, flash, jobCard }: {
  threads: CompanionThreads;
  waiting: ReactNode;
  waitingCount: number;
  flash: TrayState | null;
  jobCard(id: string): ReactNode;
}) {
  const { counts, groups } = threads;
  const states = TRAY_STATES.filter((state) => counts[state] || !hidesWhenEmpty(state));
  return (
    <div className={`grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto px-3 pb-3 @min-[560px]:grid-cols-2 @min-[900px]:grid-rows-1 ${states.length === 5 ? '@min-[900px]:grid-cols-5' : '@min-[900px]:grid-cols-4'}`} data-companion-board>
      {states.map((state) => {
        const { tone, empty } = columns[state];
        const needs = state === 'needs-you';
        const count = needs ? waitingCount : counts[state];
        return (
          <section key={state} className={`flex min-h-0 min-w-0 flex-col rounded-xl bg-sidebar p-2 @max-[900px]:h-80 ${flash === state ? 'job-glow' : ''}`} data-board-column={state}>
            <SectionHeader as="h3" tone={tone} count={count} className="mb-2">
              <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden />
              {needs ? 'Waiting on you' : state === 'done' ? 'Done today' : TRAY_LABEL[state]}
            </SectionHeader>
            <div className="min-h-0 flex-1 overflow-y-auto" data-board-list>
              {needs ? waiting : <ul className="flex flex-col gap-2">{groups.cards[state].map((c) => c.kind === 'job' && jobCard(c.job.id))}</ul>}
              {!count && !(needs && groups.later.length) && <p className="p-2 text-ui text-muted">{empty}</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
