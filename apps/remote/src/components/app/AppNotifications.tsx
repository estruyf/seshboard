import { useState } from 'react';
import { Bell } from 'lucide-react';
import { currentSupport, loadPrefs, markOffered, offered, turnOff, turnOn, type PushComputers } from '../../lib/push.ts';
import { SwitchLook } from '../Notifications.tsx';
import { Sheet } from '../Sheet.tsx';
import { toast } from '../Toasts.tsx';
import { Button } from '../ui.tsx';

/**
 * Notifications of one app: on or off. On is every reply and question, also while you use the computer, as with any
 * chat on a phone; the computer sends none while the app is on screen.
 */
const ALL = { needsYou: true, finished: true, reminders: false, onlyWhenAway: { needsYou: false, finished: false, reminders: false } };

const failed = (error: unknown) => toast(error instanceof Error ? error.message : "Notifications didn't change.", { tone: 'error' });

/** The offer over the chat, once. */
export function NotifyCard({ name, push }: { name: string; push: PushComputers }) {
  const [gone, setGone] = useState(() => offered() || loadPrefs().on || currentSupport() !== 'ready');
  const [busy, setBusy] = useState(false);
  if (gone) return null;
  const close = () => {
    markOffered();
    setGone(true);
  };
  const on = async () => {
    setBusy(true);
    try {
      await turnOn(push, ALL);
      toast('Notifications are on');
      close();
    } catch (error) {
      failed(error);
      setBusy(false);
    }
  };
  return (
    <section aria-label="Notifications" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-sidebar px-4 py-2" data-app-notify>
      <Bell className="size-4 shrink-0 text-unread" aria-hidden />
      <p className="min-w-40 flex-1 text-ui">Get a notification when {name} replies.</p>
      <div className="ml-auto flex gap-2">
        <Button size="md" onClick={close}>
          Not now
        </Button>
        <Button variant="primary" size="md" disabled={busy} aria-busy={busy || undefined} onClick={() => void on()} data-app-notify-on>
          Turn on
        </Button>
      </div>
    </section>
  );
}

const NOTES: Record<Exclude<ReturnType<typeof currentSupport>, 'ready'>, string> = {
  'home-screen': 'Notifications work once you open the app from your Home Screen.',
  denied: "Notifications are blocked. Allow them in your phone's settings, then come back here.",
  unsupported: "This browser can't show notifications.",
};

export function AppNotifications({ name, push, onClose }: { name: string; push: PushComputers; onClose: () => void }) {
  const [on, setOn] = useState(() => loadPrefs().on);
  const [busy, setBusy] = useState(false);
  const support = currentSupport();
  const connected = push.targets.length > 0;
  const note = support !== 'ready' ? NOTES[support] : connected ? null : 'Changing this needs the connection.';
  const flip = async () => {
    setBusy(true);
    try {
      setOn((await (on ? turnOff(push) : turnOn(push, ALL))).on);
      markOffered();
    } catch (error) {
      failed(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Notifications" onClose={onClose} hook="app-notifications">
      <button type="button" role="switch" aria-checked={on} disabled={busy || note !== null} aria-busy={busy || undefined} onClick={() => void flip()} className="flex min-h-14 w-full items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left disabled:opacity-60" data-app-notify-switch>
        <span className="min-w-0 flex-1">
          <span className="block text-ui font-semibold">When {name} replies</span>
          <span className="block text-meta text-muted">Also when it asks you something.</span>
        </span>
        <SwitchLook checked={on} />
      </button>
      {note && <p className="pt-2 text-ui text-muted">{note}</p>}
    </Sheet>
  );
}
