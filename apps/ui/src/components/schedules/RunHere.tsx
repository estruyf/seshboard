import type { Schedule } from '@seshboard/protocol/client';
import { setRunsOn, thisComputer } from '../../state/schedulesStore.ts';

/**
 * Under a schedule whose computer hasn't been seen for a while and missed runs: "Runs on mystic, which was last seen 3
 * days ago · Run it here". Seshboard never takes it over by itself.
 */
export function RunHere({ schedule, text }: { schedule: Schedule; text: string }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1 text-meta text-caution" data-schedule-gone={schedule.id}>
      <span className="min-w-0">{text}</span>
      <span aria-hidden>·</span>
      <button type="button" className="shrink-0 text-link hover:underline" onClick={() => void setRunsOn([schedule], thisComputer())} data-schedule-run-here={schedule.id}>
        Run it here
      </button>
    </span>
  );
}
