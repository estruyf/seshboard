import { ChevronDown, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { OFF_CHOICES, type OffChoice } from '../../state/triggerSwitches.ts';
import { Menu } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { Switch } from '../ui/Toggle.tsx';

/**
 * An on/off switch that can be off for a while: the switch (on: off until you turn it on again), and a menu beside it
 * with Off for 1 hour, Off until tomorrow morning and Off until I turn it on. Turning it on is the caller's to ask about
 * (`onTurnOn`). Used for all triggers, a project's triggers and all schedules. `hook` is its data- name for the smoke test.
 */
export function OffSwitch({
  label,
  on,
  onTurnOn,
  onTurnOff,
  hook,
  framed = false,
  busy = false,
  offTip,
}: {
  /** What it switches, as it reads inside a sentence ("Turn off all triggers"): "all triggers", "acme-store's triggers". A framed switch shows it with a capital. */
  label: string;
  on: boolean;
  onTurnOn(): void;
  onTurnOff(choice: OffChoice): void;
  hook: string;
  /** A bordered pill with its label (a header's switch), rather than the bare switch (a group header). */
  framed?: boolean;
  /** Turning it on is under way (asking, then switching): a spinner and "Turning on…", and clicks wait for it. */
  busy?: boolean;
  /** While off, the switch's tooltip: "Back on at 14:00" (the header hides it in a narrow pane). */
  offTip?: string;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const control = (
    <>
      {busy && <Loader2 size={13} className="shrink-0 animate-spin text-muted motion-reduce:animate-none" aria-hidden />}
      <Switch checked={on} label={busy ? `Turning on ${label}…` : on ? `Turn off ${label}` : `Turn on ${label}`} disabled={busy} onChange={(next) => (next ? onTurnOn() : onTurnOff('manual'))} dataAttrs={{ [`data-${hook}-switch`]: true, 'data-switch-on': on, 'data-tooltip': !on ? offTip : undefined }} />
      <Button
        variant="quiet"
        size="sm"
        iconOnly
        icon={<ChevronDown size={13} aria-hidden />}
        aria-label={`Turn off ${label} for a while`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        disabled={!on}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.right - 220, y: rect.bottom + 4 });
        }}
        data-tooltip={on ? 'Turn off for a while' : undefined}
        {...{ [`data-${hook}-while`]: true }}
      />
    </>
  );
  return (
    <div className={framed ? 'no-drag flex h-8 items-center gap-2 rounded-md border border-edge pr-1 pl-3' : 'flex items-center gap-1'} aria-busy={busy || undefined} data-off-switch={hook}>
      {framed && <span className="text-ui text-text">{busy ? 'Turning on…' : `${label.charAt(0).toUpperCase()}${label.slice(1)}`}</span>}
      {control}
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          width={220}
          label={`Turn off ${label}`}
          entries={OFF_CHOICES.map((choice) => ({ label: choice.label, data: { [`data-${hook}-off`]: choice.value }, onSelect: () => onTurnOff(choice.value) }))}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
