import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ATTENTION_MODE_LABEL, FOCUS_LIMIT_MAX, FOCUS_LIMIT_MIN, type AttentionMode, type AttentionState } from '@seshboard/protocol/bridge';
import { setAttentionMode } from '../../state/attentionNav.ts';
import { STATE_TEXT, STATE_TINT } from '../attention/AttentionLook.tsx';
import { RadioGroup, RadioMark } from '../ui/Radio.tsx';
import { currentPlatform } from '../../lib/platform.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { lastLimit, rememberLimit } from '../focus/focusLimit.ts';
import { useNotificationPermission } from '../notifications/NotificationsSettings.tsx';
import { Button } from '../ui/Button.tsx';
import { Stepper } from '../ui/Stepper.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { StepHeader } from './SetupWizard.tsx';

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

/** The modes as the setup says them, with Pull's preview of the colours in the list. */
const WIZARD_MODES: ReadonlyArray<{ mode: Exclude<AttentionMode, 'custom'>; line: string }> = [
  { mode: 'push', line: 'A banner and a sound the moment a session waits.' },
  { mode: 'quiet', line: 'No banners or sounds. The Dock count and colours in the list.' },
  { mode: 'pull', line: 'Nothing moves or makes a sound. The list shows who waits and for how long, in their own colour. You look when you choose.' },
  { mode: 'mix', line: 'Pull, but tell me when a session stops with an error or needs my OK. Fine-tune it later in Settings.' },
];

/** Pull's preview: a chip per state, in its colours, with a made-up wait. */
const SAMPLES: ReadonlyArray<{ state: AttentionState; text: string }> = [
  { state: 'question', text: 'Question · 31m' },
  { state: 'permission', text: 'Needs OK · 22m' },
  { state: 'review', text: 'To review · 7m' },
  { state: 'error', text: 'Error · 12m' },
];

/** Step 4: how Seshboard tells you a session waits (Settings › Attention's mode), notifications, then focus mode (optional, off). */
export function NotifyStep() {
  const prefs = usePreferences((s) => s.prefs);
  const update = usePreferences((s) => s.update);
  const mode = prefs.attention.mode;
  const focusOn = prefs.focusLimit !== null;
  const limit = prefs.focusLimit ?? lastLimit();
  const setLimit = (next: number) => {
    const clamped = Math.min(FOCUS_LIMIT_MAX, Math.max(FOCUS_LIMIT_MIN, next));
    rememberLimit(clamped);
    update({ focusLimit: clamped });
  };
  return (
    <div className="grid max-w-[680px] gap-7" data-setup-notify>
      <StepHeader step={4} title="When a session waits, how should we tell you?">
        Agents can wait. Pick how much they&apos;re allowed to pull at you. You can change it any time in Settings › Attention.
      </StepHeader>
      <RadioGroup label="Attention mode" className="grid gap-2.5">
        {WIZARD_MODES.map(({ mode: m, line }) => {
          const on = mode === m;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on || (mode === 'custom' && m === 'push') ? 0 : -1}
              onClick={() => setAttentionMode(m)}
              className={`flex w-full items-start gap-4 rounded-xl border bg-card px-[18px] py-4 text-left ${on ? 'border-text ring-1 ring-text ring-inset' : 'border-border hover:border-faint'}`}
              data-setup-attention={m}
            >
              <RadioMark checked={on} className="mt-0.5" />
              <span className="min-w-0 flex-1">
                <span className="mb-0.5 block text-[15px] font-semibold">
                  {ATTENTION_MODE_LABEL[m]}
                  {m === 'pull' && <span className="ml-2 text-ui font-semibold text-muted">Recommended for deep work</span>}
                </span>
                <span className="block text-[13px] leading-normal text-muted">{line}</span>
                {m === 'pull' && (
                  <span className="mt-2.5 flex flex-wrap gap-1.5" aria-hidden>
                    {SAMPLES.map(({ state, text }) => (
                      <span key={state} className={`inline-flex h-[22px] items-center rounded-md px-2 text-meta font-semibold ${STATE_TINT[state]} ${STATE_TEXT[state]}`}>
                        {text}
                      </span>
                    ))}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </RadioGroup>
      <section aria-label="Notifications" className="flex items-center gap-4 rounded-xl bg-sidebar px-[18px] py-3.5" data-setup-notifications-row>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">Allow notifications anyway</div>
          <div className="mt-0.5 text-[13px] leading-normal text-muted">Needed if you switch to Push later, or want a nudge after a long wait.</div>
        </div>
        <AllowNotifications />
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
