import { useMemo } from 'react';
import { useTriggers } from './triggersStore.ts';
import { countTriggers, railState, railTip, type Counts, type RailState } from './triggerSwitches.ts';

/** What the Triggers item on the rail shows: the counts, whether it is off or needs you, and its tooltip. */
export interface TriggersSummary {
  counts: Counts;
  rail: RailState;
  tip: string;
}

/** The Triggers item's state, from the triggers and their switches. `now` moves "needs you" on (a rate limit ends). */
export function useTriggersSummary(now: number): TriggersSummary {
  const triggers = useTriggers((s) => s.triggers);
  const settings = useTriggers((s) => s.settings);
  const projects = useTriggers((s) => s.projectSwitches);
  return useMemo(() => {
    const counts = countTriggers(triggers, { global: settings.switch, projects }, now);
    return { counts, rail: railState(counts, settings.switch), tip: railTip(counts, settings.switch, now) };
  }, [triggers, settings.switch, projects, now]);
}
