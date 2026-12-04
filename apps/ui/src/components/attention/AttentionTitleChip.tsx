import { Bell, BellOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ATTENTION_MODE_LABEL, ATTENTION_MODES, isPaused, type AttentionMode } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { agoText } from '../../lib/format.ts';
import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import { setAttentionMode } from '../../state/attentionNav.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useMinute } from '../focus/useMinute.ts';
import { Menu } from '../Menu.tsx';
import { setDoNotDisturb } from '../notifications/doNotDisturb.ts';
import { Button } from '../ui/Button.tsx';

/** When you last checked in (answered or opened a waiting session), from the engine and kept up to date. */
export function useLastCheckIn(): number | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!client) return;
    let alive = true;
    client.call('attention.lastCheckIn', {}).then(
      (result) => alive && setAt(result.at),
      () => {},
    );
    const off = client.on('attention.checkedIn', ({ at: next }) => setAt(next));
    return () => {
      alive = false;
      off();
    };
  }, [client]);
  return at;
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** "looked 18m ago" after a check-in today; nothing before the first one today. */
export function lookedText(lastCheckIn: number | null, now: number): string | null {
  if (lastCheckIn === null || !sameDay(lastCheckIn, now)) return null;
  const ago = agoText(lastCheckIn, now);
  return ago === 'now' ? 'looked just now' : `looked ${ago}`;
}

/**
 * The title bar's attention chip (Settings › Attention): the mode, and when you last looked. A click opens its menu:
 * the four modes, the switches over notifications and sounds, Do not disturb, and Attention settings…. It takes the
 * notifications bell's place, so it keeps its hooks.
 */
export function AttentionTitleChip() {
  const mode = usePreferences((s) => s.prefs.attention.mode);
  const notifications = usePreferences((s) => s.prefs.notifications.enabled);
  const sounds = usePreferences((s) => s.prefs.sounds.enabled);
  const dnd = usePreferences((s) => isPaused(s.prefs.notificationsPausedUntil, Date.now()));
  const now = useMinute();
  const looked = lookedText(useLastCheckIn(), now);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  // Pull (or notifications off) lets nothing reach you: the bell is struck through.
  const quiet = mode === 'pull' || !notifications;
  const label = `Attention: ${ATTENTION_MODE_LABEL[mode]}${looked ? `, ${looked}` : ''}. Change mode`;
  const pick = (next: Exclude<AttentionMode, 'custom'>) => setAttentionMode(next);
  return (
    <>
      <Button
        ref={ref}
        variant="secondary"
        size="sm"
        round
        icon={quiet ? <BellOff size={13} aria-hidden /> : <Bell size={13} aria-hidden />}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(event) => {
          if (menu) return setMenu(null);
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.right - 240, y: rect.bottom + 4 });
        }}
        className="no-drag mr-1 h-6.5! max-w-64 min-w-0"
        data-title-notifications={notifications ? 'on' : 'off'}
        data-title-attention={mode}
      >
        <span className="font-semibold">{ATTENTION_MODE_LABEL[mode]}</span>
        {looked && <span className="truncate text-muted" data-title-looked>· {looked}</span>}
      </Button>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          label="Attention"
          anchor={ref}
          onClose={() => setMenu(null)}
          entries={[
            ...ATTENTION_MODES.map((m) => ({ label: ATTENTION_MODE_LABEL[m], checked: mode === m, data: { 'data-title-attention-mode': m }, onSelect: () => pick(m) })),
            'separator' as const,
            { label: 'Notifications', checkbox: true, checked: notifications, keepOpen: true, data: { 'data-title-notifications-toggle': true }, onSelect: () => usePreferences.getState().update({ notifications: { enabled: !notifications } }) },
            { label: 'Sounds', checkbox: true, checked: sounds, keepOpen: true, data: { 'data-title-sounds-toggle': true }, onSelect: () => usePreferences.getState().update({ sounds: { enabled: !sounds } }) },
            'separator' as const,
            dnd
              ? { label: 'Turn off Do not disturb', hint: formatKeys(keysFor('dnd.toggle')), data: { 'data-title-dnd': 'off' }, onSelect: () => setDoNotDisturb(null) }
              : { label: 'Do not disturb for 1 hour', hint: formatKeys(keysFor('dnd.toggle')), data: { 'data-title-dnd': '1h' }, onSelect: () => setDoNotDisturb('1h') },
            ...(dnd ? [] : [{ label: 'Do not disturb until tomorrow', data: { 'data-title-dnd': 'tomorrow' }, onSelect: () => setDoNotDisturb('tomorrow') }]),
            'separator' as const,
            { label: 'Attention settings…', data: { 'data-title-notification-settings': true, 'data-title-attention-settings': true }, onSelect: () => useSessions.getState().openSettings('notifications') },
          ]}
        />
      )}
    </>
  );
}
