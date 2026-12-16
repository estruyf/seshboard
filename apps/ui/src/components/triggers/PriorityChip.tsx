import { ArrowDown, ArrowUp } from 'lucide-react';
import { PRIORITY_NAME, type TriggerPriority } from '../../state/triggers.ts';
import { Pill } from '../ui/Pill.tsx';

/**
 * A trigger's priority as a small chip, in no status colour (those mean needs you, working or a level): High is an
 * up-arrow in semibold text, Low a faint down-arrow, Normal plain text.
 */
export function PriorityChip({ priority, className = '', ...rest }: { priority: TriggerPriority; className?: string; [data: `data-${string}`]: unknown }) {
  const icon = priority === 'high' ? <ArrowUp size={11} aria-hidden /> : priority === 'low' ? <ArrowDown size={11} className="text-faint" aria-hidden /> : undefined;
  return (
    <Pill tone={priority === 'high' ? 'default' : 'muted'} icon={icon} className={`${priority === 'high' ? 'font-semibold' : 'font-normal'} ${className}`} aria-label={`${PRIORITY_NAME[priority]} priority`} data-trigger-priority-chip={priority} {...rest}>
      {PRIORITY_NAME[priority]}
    </Pill>
  );
}
