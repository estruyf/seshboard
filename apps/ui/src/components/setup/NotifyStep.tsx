import { Check } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FOCUS_LIMIT_MAX, FOCUS_LIMIT_MIN } from '@seshboard/protocol/bridge';
import { currentPlatform } from '../../lib/platform.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { lastLimit, rememberLimit } from '../focus/focusLimit.ts';
import { useNotificationPermission } from '../notifications/NotificationsSettings.tsx';
import { Button } from '../ui/Button.tsx';
import { Stepper } from '../ui/Stepper.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { StepHeader } from './SetupWizard.tsx';

function SettingRow({ title, detail, children, data }: { title: string; detail: string; children: ReactNode; data: Record<`data-${string}`, boolean> }) {
  return (
    <div className="flex items-center gap-4 border-t border-border px-[18px] py-4 first:border-t-0" {...data}>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold">{title}</div>
        <div className="mt-0.5 text-[13px] leading-normal text-muted">{detail}</div>
      </div>
      {children}
    </div>
  );
}

/**
 * Notifications' button: Allow sends one (the first notification is what makes the system ask), then reads the
 * permission again. Allowed shows a tick; blocked opens the system's settings.
 */
function AllowNotifications() {
  const permission = useNotificationPermission();
  const [asked, setAsked] = useState(false);
  const [asking, setAsking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const windows = currentPlatform() === 'win32';
  const settingsLabel = windows ? 'Open Windows settings' : 'Open System Settings';
  if (permission === 'allowed')
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[13.5px] text-ok" data-setup-notifications-allowed>
        <Check size={15} aria-hidden /> Allowed
      </span>
    );
  if (permission === 'blocked')
    return (
      <Button size="lg" onClick={() => window.seshboard?.openNotificationSettings()} data-setup-notifications-settings>
        {settingsLabel}
      </Button>
    );
  // Newer macOS doesn't say whether it was allowed: after asking, the system's own setting is a click away.
  if (asked && !asking)
    return (
      <Button size="lg" onClick={() => window.seshboard?.openNotificationSettings()} data-setup-notifications-settings>
        {settingsLabel}
      </Button>
    );
  return (
    <Button
      variant="primary"
      size="lg"
      aria-busy={asking}
      disabled={asking}
      onClick={() => {
        usePreferences.getState().update({ notifications: { enabled: true } });
        window.seshboard?.testNotification();
        setAsking(true);
        // The focus check in useNotificationPermission reads it again once the system's prompt is answered.
        timer.current = setTimeout(() => {
          setAsking(false);
          setAsked(true);
          window.dispatchEvent(new Event('focus'));
        }, 1500);
      }}
      data-setup-notifications-allow
    >
      {asking ? 'Asking…' : 'Allow notifications'}
    </Button>
  );
}

/** Step 4: notifications, a sound and the Dock's light, then focus mode (optional, off). */
export function NotifyStep() {
  const prefs = usePreferences((s) => s.prefs);
  const update = usePreferences((s) => s.update);
  const mac = currentPlatform() === 'darwin';
  const focusOn = prefs.focusLimit !== null;
  const limit = prefs.focusLimit ?? lastLimit();
  const setLimit = (next: number) => {
    const clamped = Math.min(FOCUS_LIMIT_MAX, Math.max(FOCUS_LIMIT_MIN, next));
    rememberLimit(clamped);
    update({ focusLimit: clamped });
  };
  return (
    <div className="grid max-w-[680px] gap-7" data-setup-notify>
      <StepHeader step={4} title="Hear when a session needs you">
        A session waits when it asks a question or needs your OK. Seshboard tells you, so you can work on something else meanwhile.
      </StepHeader>
      <section aria-label="Notifications" className="overflow-hidden rounded-xl border border-border">
        <SettingRow title="Notifications" detail="A banner when a session needs you, with Allow and Deny right in it." data={{ 'data-setup-notifications-row': true }}>
          <AllowNotifications />
        </SettingRow>
        <SettingRow title="A sound" detail="A short sound, only when Seshboard is not in front." data={{ 'data-setup-sound-row': true }}>
          <Switch checked={prefs.sounds.enabled} label="A sound" onChange={(enabled) => update({ sounds: { enabled } })} dataAttrs={{ 'data-setup-sound': true }} />
        </SettingRow>
        {mac && (
          <SettingRow title="Show work on the Dock icon" detail="The icon lights up while an agent works. The count of sessions waiting for you is always there." data={{ 'data-setup-dock-row': true }}>
            <Switch
              checked={prefs.dockActivity !== 'off'}
              label="Show work on the Dock icon"
              // On keeps Smooth for whoever picked it in Settings; otherwise Light, the default.
              onChange={(on) => update({ dockActivity: on ? (prefs.dockActivity === 'off' ? 'light' : prefs.dockActivity) : 'off' })}
              dataAttrs={{ 'data-setup-dock': true }}
            />
          </SettingRow>
        )}
        <div className="flex items-center gap-4 border-t border-border bg-sidebar px-[18px] py-3">
          <span className="flex-1 text-[13.5px] text-muted">Check it works</span>
          <Button size="lg" onClick={() => window.seshboard?.testNotification()} data-setup-notifications-test>
            Send a test
          </Button>
        </div>
      </section>
      <section aria-labelledby="setup-focus" className="overflow-hidden rounded-xl bg-sidebar" data-setup-focus>
        <label className="flex cursor-pointer items-start gap-5 px-[18px] py-4">
          <span className="flex-1">
            <span className="mb-1 block text-ui font-semibold tracking-[.06em] text-muted uppercase">Optional</span>
            <span id="setup-focus" className="mb-1 block text-[15px] font-semibold">
              Want to keep your focus?
            </span>
            <span className="block text-[13px] leading-normal text-muted">
              Turn on focus mode and limit how many sessions run at the same time. New ones wait in the queue and start when one finishes, so there's never more to follow than you can.
            </span>
          </span>
          <span className="mt-5">
            <Switch checked={focusOn} label="Focus mode" onChange={(on) => update({ focusLimit: on ? limit : null })} dataAttrs={{ 'data-setup-focus-switch': true }} />
          </span>
        </label>
        {focusOn && (
          <div className="flex items-center gap-3 border-t border-border px-[18px] py-3.5 text-[14px]" data-setup-focus-limit>
            <span>At most</span>
            <Stepper value={limit} min={FOCUS_LIMIT_MIN} max={FOCUS_LIMIT_MAX} onChange={setLimit} label="Sessions at the same time" less="Fewer sessions" more="More sessions" hook="setup-focus-stepper" />
            <span>sessions at the same time</span>
          </div>
        )}
      </section>
    </div>
  );
}
