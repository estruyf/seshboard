import { Check, ChevronRight, CircleSlash } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { BLOCKED, blockedState, type BlockedNotice, type BlockedSetting } from '@seshboard/protocol/bridge';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { markHandled, settingOn, useBlocked } from '../../state/blockedStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { passFocusGate } from '../../state/focusGate.ts';
import { shownElsewhere } from '../../state/popoutsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { showWebPanel } from '../../state/webPreviewStore.ts';
import { Button } from '../ui/Button.tsx';
import { Toggle } from '../ui/Toggle.tsx';
import { useOpenKey } from './useOpenKey.ts';

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Seshboard stopped the agent (docs/browser.md): the card under the stopped call, with the one thing that fixes it.
 * Only you can use it; the agent has no tool that changes a setting. Fixed, it folds to a line, which opens on the
 * switch again for a setting. What each reason needs and says is in `BLOCKED`. A session on another computer can't be
 * fixed from here, so its card says where.
 */
export function BlockedCard({ notice, sessionId }: { notice: BlockedNotice; sessionId: string }) {
  const info = BLOCKED[notice.code];
  const setting = info.needs.kind === 'setting' ? info.needs.setting : null;
  const remote = parseRemoteRowId(sessionId);
  const computer = useComputers((s) => (remote ? s.status?.computers.find((c) => c.id === remote.computerId)?.name : undefined));
  const on = usePreferences((s) => setting !== null && settingOn(s.prefs, setting));
  const turnedOnAt = useBlocked((s) => (setting ? (s.turnedOn[setting] ?? null) : null));
  const handledAt = useBlocked((s) => s.handled[notice.callId] ?? null);
  const { state, at, retry } = blockedState(notice, remote ? null : { on, turnedOnAt, handledAt });
  const tell = useTellAgent(sessionId, notice);
  const [opened, toggleOpened] = useOpenKey(`blocked:${notice.code}:${notice.callId}`);
  const detailsId = useId();
  // Turning it on folds the card and takes the switch with it: the keyboard goes on to Try again.
  const retryButton = useRef<HTMLButtonElement | null>(null);
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    retryButton.current?.focus();
  }, [state]);
  const change = (next: boolean) => {
    switched.current = next;
    switchSetting(setting!, next);
  };
  const problem = tell.error && (
    <p className="mt-1.5 text-meta text-error" role="alert" data-blocked-error>
      {tell.error}
    </p>
  );
  const data = { 'data-blocked-card': notice.code, 'data-blocked-state': state };

  if (state !== 'open') {
    const line = state === 'fixed' ? info.fixed : info.past;
    const text = (
      <span className="min-w-0 truncate">
        {line}
        {at !== null && <span className="tabular-nums"> · {clock(at)}</span>}
      </span>
    );
    const icon = <span className="flex w-4 shrink-0 justify-center">{state === 'fixed' ? <Check size={13} className="text-ok" aria-hidden /> : <CircleSlash size={13} className="text-faint" aria-hidden />}</span>;
    return (
      <div className="text-ui text-muted" {...data}>
        <div className="flex min-h-6.5 min-w-0 items-center gap-2">
          {setting && !remote ? (
            <button type="button" onClick={toggleOpened} aria-expanded={opened} aria-controls={opened ? detailsId : undefined} className="group flex min-w-0 items-center gap-2 text-left hover:text-text" data-blocked-line>
              {icon}
              {text}
              <ChevronRight size={13} className={`shrink-0 text-faint transition ${opened ? 'rotate-90' : ''}`} aria-hidden />
            </button>
          ) : (
            <p className="flex min-w-0 items-center gap-2" data-blocked-line>
              {icon}
              {text}
            </p>
          )}
          {retry && (
            <Button ref={retryButton} size="sm" onClick={() => void tell.run()} disabled={tell.busy} aria-busy={tell.busy || undefined} data-tooltip="Tell the agent it can go on" data-blocked-retry>
              {tell.busy ? 'Telling the agent…' : 'Try again'}
            </Button>
          )}
        </div>
        {opened && setting && !remote && (
          <div id={detailsId} className="mt-1 ml-6 rounded-lg bg-text/6 px-3 py-2.5 text-text">
            <Toggle label={info.action} detail={info.detail} checked={on} attr="data-blocked-switch" onChange={change} />
          </div>
        )}
        {problem}
      </div>
    );
  }

  return (
    <section aria-label={info.title} className="rounded-xl border border-border bg-card px-3.5 py-3 text-ui" {...data}>
      <div className="flex items-start gap-2">
        <CircleSlash size={14} className="mt-0.5 shrink-0 text-caution" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{info.title}</p>
          <p className="truncate text-meta text-muted" data-blocked-wanted>
            Stopped: {notice.wanted}
          </p>
        </div>
      </div>
      {remote ? (
        <p className="mt-2 ml-5.5 text-muted" data-blocked-elsewhere>
          Do this on {computer ?? 'the other computer'}: {info.where}.
        </p>
      ) : setting ? (
        <div className="mt-2.5 ml-5.5">
          <Toggle label={info.action} detail={info.detail} checked={on} attr="data-blocked-switch" onChange={change} />
          <AlsoTurnsOn setting={setting} />
        </div>
      ) : (
        <div className="mt-2 ml-5.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-40 flex-1 text-meta text-muted">{info.detail}</p>
          <Button variant="primary" onClick={() => void tell.run(() => showBrowser(sessionId))} disabled={tell.busy} aria-busy={tell.busy || undefined} data-blocked-show-browser>
            {tell.busy ? 'Showing…' : info.action}
          </Button>
        </div>
      )}
      {problem}
    </section>
  );
}

/** With the browser itself off too, the switch turns on two settings: it says so. */
function AlsoTurnsOn({ setting }: { setting: BlockedSetting }) {
  const enabled = usePreferences((s) => s.prefs.browserEnabled);
  if (enabled || setting !== 'browserControl') return null;
  return <p className="mt-1 text-meta text-muted">This also turns on Allow browser in Settings › General.</p>;
}

function switchSetting(setting: BlockedSetting, on: boolean): void {
  const { prefs, update } = usePreferences.getState();
  update(setting === 'browserControl' ? { browserControl: on, ...(on && !prefs.browserEnabled ? { browserEnabled: true } : {}) } : { [setting]: on });
}

/** This session on screen with its Browser panel open. One in a pop-out opens there, where the next call opens its panel. */
function showBrowser(sessionId: string): void {
  useSessions.getState().select(sessionId);
  if (!shownElsewhere(sessionId)) showWebPanel(sessionId);
}

/** Tells the agent to go on: read at its next step while it works, else a message that resumes the session. */
function useTellAgent(sessionId: string, notice: BlockedNotice) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (first?: () => void) => {
    if (busy) return;
    setError(null);
    first?.();
    if (!client) return setError('The engine is not connected. Try again in a moment.');
    setBusy(true);
    try {
      if ((await passFocusGate({ target: sessionId })) !== 'start') return;
      await client.call('session.send', { sessionId, text: BLOCKED[notice.code].retry, attachments: [], fork: false, mode: 'steer' });
      markHandled(notice.callId);
    } catch (e) {
      setError(`Could not tell the agent: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error };
}
