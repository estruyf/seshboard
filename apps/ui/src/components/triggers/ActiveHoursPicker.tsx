import type { ActiveHours } from '@seshboard/protocol/client';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';

/** Monday first, as the week is read here; the stored days are 0 (Sunday) to 6. */
export const WEEK_DAYS: Array<{ value: string; label: string; short: string }> = [
  { value: '1', label: 'Monday', short: 'Mon' },
  { value: '2', label: 'Tuesday', short: 'Tue' },
  { value: '3', label: 'Wednesday', short: 'Wed' },
  { value: '4', label: 'Thursday', short: 'Thu' },
  { value: '5', label: 'Friday', short: 'Fri' },
  { value: '6', label: 'Saturday', short: 'Sat' },
  { value: '0', label: 'Sunday', short: 'Sun' },
];

/** Monday to Friday, 09:00 to 18:00: where a trigger's own hours start. */
export const WORK_HOURS: ActiveHours = { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };

/**
 * The days of the week and a window: what a trigger's own active hours are. The last day can't be unpicked (a window
 * needs one), and All day is 00:00 to 00:00, which the engine reads as the whole day. Another from equal to to is
 * a problem the editor names (`formProblem`), so typing a To that matches From doesn't lock the fields.
 */
export function ActiveHoursPicker({ hours, onChange, hook }: { hours: ActiveHours; onChange(hours: ActiveHours): void; hook: string }) {
  const allDay = hours.from === '00:00' && hours.to === '00:00';
  return (
    <div className="grid gap-2">
      <SegmentedControl<string>
        mode="toggle"
        label="Days"
        size="sm"
        pressed={hours.days.map(String)}
        onToggle={(day) => {
          const days = hours.days.includes(Number(day)) ? hours.days.filter((d) => d !== Number(day)) : [...hours.days, Number(day)];
          if (days.length > 0) onChange({ ...hours, days: days.sort((a, b) => a - b) });
        }}
        segments={WEEK_DAYS.map((d) => ({ value: d.value, label: d.short, ariaLabel: d.label, data: { [`data-${hook}-day`]: d.value } }))}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ui text-muted">From</span>
        <input type="time" aria-label="From" value={hours.from} disabled={allDay} onChange={(e) => e.target.value && onChange({ ...hours, from: e.target.value })} className={`${FIELD} h-7 px-2 text-ui disabled:opacity-50`} data-hours-from={hook} />
        <span className="text-ui text-muted">to</span>
        <input type="time" aria-label="To" value={hours.to} disabled={allDay} onChange={(e) => e.target.value && onChange({ ...hours, to: e.target.value })} className={`${FIELD} h-7 px-2 text-ui disabled:opacity-50`} data-hours-to={hook} />
        <Checkbox checked={allDay} onChange={(on) => onChange({ ...hours, ...(on ? { from: '00:00', to: '00:00' } : { from: WORK_HOURS.from, to: WORK_HOURS.to }) })} dataAttrs={{ [`data-${hook}-all-day`]: true }}>
          <span className="text-ui text-text">All day</span>
        </Checkbox>
      </div>
    </div>
  );
}
