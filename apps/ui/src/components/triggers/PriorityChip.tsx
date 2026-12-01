import { PRIORITY_NAME, type TriggerPriority } from '../../state/triggers.ts';
import { Pill } from '../ui/Pill.tsx';

/** A trigger's priority as a small chip: High stands out in the caution colour, Normal and Low are plain. */
export function PriorityChip({ priority, className = '', ...rest }: { priority: TriggerPriority; className?: string; [data: `data-${string}`]: unknown }) {
  return (
    <Pill tone={priority === 'high' ? 'caution' : 'muted'} className={`font-normal ${className}`} aria-label={`${PRIORITY_NAME[priority]} priority`} data-trigger-priority-chip={priority} {...rest}>
      {PRIORITY_NAME[priority]}
    </Pill>
  );
}
