import { Moon } from 'lucide-react';
import { useRef, useState } from 'react';
import { isPaused, pauseLabel, pauseLeft, untilTurnedOff } from '@seshboard/protocol/client';
import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useMinute } from '../focus/useMinute.ts';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { addDoNotDisturb, setDoNotDisturb } from './doNotDisturb.ts';

/**
 * The sign in the title bar while Do not disturb is on (#416): a moon and the time left. A click opens what you can
 * do: add time, or turn it off. Nothing shows while it is off.
 */
export function DoNotDisturbSign() {
  const until = usePreferences((s) => s.prefs.notificationsPausedUntil);
  // A minute's tick while it is on, so the time left counts down and the sign goes when it ends.
  const now = useMinute(until !== null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  if (!isPaused(until, now)) return null;
  const left = pauseLeft(until, now);
  const label = pauseLabel(until, now)!;
  const entries: MenuEntry[] = [
    { title: 'Do not disturb', detail: label },
    ...(untilTurnedOff(until)
      ? []
      : [
          { label: 'Add 30 minutes', data: { 'data-dnd-add': '30' }, onSelect: () => addDoNotDisturb(30) },
          { label: 'Add 1 hour', data: { 'data-dnd-add': '60' }, onSelect: () => addDoNotDisturb(60) },
          { label: 'Until tomorrow morning', data: { 'data-dnd-tomorrow': true }, onSelect: () => setDoNotDisturb('tomorrow') },
        ]),
    'separator',
    { label: 'Turn off', hint: formatKeys(keysFor('dnd.toggle')), data: { 'data-dnd-off': true }, onSelect: () => setDoNotDisturb(null) },
  ];
  return (
    <>
      <Button
        ref={ref}
        variant="quiet"
        icon={<Moon size={13} aria-hidden />}
        aria-label={`Do not disturb, ${label.toLowerCase()}`}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        data-tooltip={`Do not disturb · ${label}`}
        onClick={() => {
          if (menu) return setMenu(null);
          const rect = ref.current!.getBoundingClientRect();
          setMenu({ x: rect.right - 260, y: rect.bottom + 4 });
        }}
        className="no-drag tabular-nums"
        data-dnd-sign={left ?? 'on'}
      >
        {left ?? 'On'}
      </Button>
      {menu && <Menu x={menu.x} y={menu.y} width={260} label="Do not disturb" anchor={ref} onClose={() => setMenu(null)} entries={entries} />}
    </>
  );
}
