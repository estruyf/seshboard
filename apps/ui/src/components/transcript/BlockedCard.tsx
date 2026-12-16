import { Check, ChevronRight, CircleSlash } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { blockedInfo, blockedState, type BlockedNotice } from '@seshboard/protocol/bridge';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { markHandled, useBlocked, useFixed } from '../../state/blockedStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { passFocusGate } from '../../state/focusGate.ts';
import { shownElsewhere } from '../../state/popoutsStore.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { showWebPanel } from '../../state/webPreviewStore.ts';
import { BlockedFix } from '../blocked/BlockedFix.tsx';
import { Button } from '../ui/Button.tsx';
import { useOpenKey } from './useOpenKey.ts';

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Seshboard stopped the agent (docs/blocked-notice.md): the card under the stopped call, with the one thing that fixes it.
 * Only you can use it; the agent has no tool that changes a setting. Fixed, it folds to a line, which opens on the
 * switch again for a setting. What each reason needs and says is in `blocked.ts`. A session on another computer can't
 * be fixed from here, so its card says where, and so does one that another computer's settings stopped.
 */
export function BlockedCard({ notice, sessionId }: { notice: BlockedNotice; sessionId: string }) {
  const info = blockedInfo(notice);
  const kind = info.needs.kind;
  const remote = parseRemoteRowId(sessionId);
  const computer = useComputers((s) => (remote ? s.status?.computers.find((c) => c.id === remote.computerId)?.name : undefined));
  const { on, turnedOnAt } = useFixed(remote ? null : info);
  const handledAt = useBlocked((s) => s.handled[notice.callId] ?? null);
  const { state, at, retry } = blockedState(notice, remote ? null : { on, turnedOnAt, handledAt });
  const tell = useTellAgent(sessionId, notice);
  const [opened, toggleOpened] = useOpenKey(`blocked:${notice.key}:${notice.callId}`);
  const detailsId = useId();
  // Turning it on folds the card and takes the switch with it: the keyboard goes on to Try again.
  const retryButton = useRef<HTMLButtonElement | null>(null);
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    retryButton.current?.focus();
  }, [state]);
  const onSwitch = (next: boolean) => void (switched.current = next);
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
          {kind === 'setting' && !remote ? (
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
        {opened && kind === 'setting' && !remote && (
          <div id={detailsId} className="mt-1 ml-6 rounded-lg bg-text/6 px-3 py-2.5 text-text">
            <BlockedFix reason={notice} onSwitch={onSwitch} />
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
      {remote && kind !== 'there' ? (
        <p className="mt-2 ml-5.5 text-muted" data-blocked-elsewhere>
          Do this on {computer ?? 'the other computer'}: {info.where}.
        </p>
      ) : kind === 'panel' ? (
        <div className="mt-2 ml-5.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-40 flex-1 text-meta text-muted">{info.detail}</p>
          <Button variant="primary" onClick={() => void tell.run(() => showBrowser(sessionId))} disabled={tell.busy} aria-busy={tell.busy || undefined} data-blocked-show-browser>
            {tell.busy ? 'Showing…' : info.action}
          </Button>
        </div>
      ) : (
        <div className="mt-2.5 ml-5.5">
          <BlockedFix reason={notice} onSwitch={onSwitch} />
          {kind === 'there' && !remote && (
            <Button size="sm" className="mt-2" onClick={() => void tell.run()} disabled={tell.busy} aria-busy={tell.busy || undefined} data-tooltip="Tell the agent to try it again" data-blocked-retry>
              {tell.busy ? 'Telling the agent…' : info.action}
            </Button>
          )}
        </div>
      )}
      {problem}
    </section>
  );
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
      await client.call('session.send', { sessionId, text: blockedInfo(notice).retry, attachments: [], fork: false, mode: 'steer' });
      markHandled(notice.callId);
    } catch (e) {
      setError(`Could not tell the agent: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error };
}
