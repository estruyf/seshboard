import { Check, CircleSlash, LogIn } from 'lucide-react';
import { useEffect, useState } from 'react';
import { blockedInfo, type BlockedReason, type BlockedSetting } from '@seshboard/protocol/bridge';
import type { EngineClient } from '../../engine/connection.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { askWhenTerminalEnds, markSignedOut, useFixed } from '../../state/blockedStore.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { popoutSession } from '../../state/popoutsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useRemote } from '../../state/remoteStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { switchClone } from '../clone/switchClone.ts';
import { signInProvider } from '../profiles/signInProvider.ts';
import { APP_TERMINAL } from '../terminal/appTerminal.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Toggle } from '../ui/Toggle.tsx';

/**
 * The one thing that fixes a reason (docs/blocked-notice.md), wherever it shows: the setting's switch, Sign in, or what
 * to change on the other computer. Only you can use it: no tool of an agent and no paired device changes these.
 * A panel's button is the card's own. `onSwitch`: the switch was used; `onSwitched`: and the setting has changed.
 * `onSignIn`: the login is open in its terminal.
 */
export function BlockedFix({ reason, onSwitch, onSwitched, onSignIn }: { reason: BlockedReason; onSwitch?(on: boolean): void; onSwitched?(on: boolean): void; onSignIn?(): void }) {
  const info = blockedInfo(reason);
  const { on } = useFixed(info);
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const home = useHomeFolder();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { needs } = info;

  const run = async (work: (client: EngineClient) => Promise<void>) => {
    if (busy) return;
    if (!client) return setError('The engine is not connected. Try again in a moment.');
    setBusy(true);
    setError(null);
    try {
      await work(client);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const change = (setting: BlockedSetting, next: boolean) =>
    run(async (engine) => {
      onSwitch?.(next);
      if (await switchSetting(engine, setting, next, home)) onSwitched?.(next);
    });

  return (
    <div>
      {needs.kind === 'setting' ? (
        <>
          <Toggle label={info.action} detail={info.detail} checked={on} disabled={busy} attr="data-blocked-switch" onChange={(next) => void change(needs.setting, next)} />
          <AlsoTurnsOn setting={needs.setting} />
        </>
      ) : needs.kind === 'sign-in' ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-40 flex-1 text-meta text-muted">{info.detail}</p>
          <Button variant="primary" icon={<LogIn size={13} aria-hidden />} disabled={busy} aria-busy={busy || undefined} onClick={() => void run((engine) => signIn(engine, needs.profileId).then(onSignIn))} data-blocked-sign-in={needs.profileId}>
            {busy ? 'Opening…' : info.action}
          </Button>
        </div>
      ) : (
        <p className="text-muted" data-blocked-there>
          {info.detail}
        </p>
      )}
      {error && (
        <p className="mt-1.5 text-meta text-error" role="alert" data-blocked-error>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The same fix on the error of something you did yourself (a message, a link, a start), in place of its sentence. Once
 * it is fixed it says so, with a button that does what you asked for then. `onFixed` runs when the switch here turned
 * it on, for what can go on at once. `onSignIn`: the login is open in its terminal, for what covers it.
 */
export function BlockedError({ reason, again, onAgain, onFixed, onSignIn, onDismiss, className }: { reason: BlockedReason; again?: string; onAgain?(): void; onFixed?(): void; onSignIn?(): void; onDismiss?(): void; className?: string }) {
  const info = blockedInfo(reason);
  const { on } = useFixed(info);
  const profileId = info.needs.kind === 'sign-in' ? info.needs.profileId : null;
  // It was refused just now, whatever was asked about the login before.
  useEffect(() => {
    if (profileId) markSignedOut(profileId);
  }, [profileId, reason]);
  const button = again && onAgain && (
    <Button size="sm" onClick={onAgain} data-blocked-again>
      {again}
    </Button>
  );
  if (on) {
    return (
      <Notice icon={<Check size={13} className="text-ok" aria-hidden />} actions={button} onDismiss={onDismiss} className={className} data-blocked-notice={reason.code} data-blocked-state="fixed">
        {info.fixed}
      </Notice>
    );
  }
  return (
    <Notice tone="caution" role="alert" icon={<CircleSlash size={14} aria-hidden />} onDismiss={onDismiss} className={className} data-blocked-notice={reason.code} data-blocked-state="open">
      <p className="font-medium">{info.title}</p>
      <div className="mt-1.5 text-ui">
        <BlockedFix reason={reason} onSwitched={(next) => next && onFixed?.()} onSignIn={onSignIn} />
      </div>
      {info.needs.kind === 'there' && button && <div className="mt-2">{button}</div>}
    </Notice>
  );
}

/** With the browser itself off too, the switch turns on two settings: it says so. */
function AlsoTurnsOn({ setting }: { setting: BlockedSetting }) {
  const enabled = usePreferences((s) => s.prefs.browserEnabled);
  if (enabled || setting !== 'browserControl') return null;
  return <p className="mt-1 text-meta text-muted">This also turns on Allow browser in Settings › General.</p>;
}

/** Changes one setting, as its own switch in Settings does. False when you cancelled what it asks first. */
async function switchSetting(client: EngineClient, setting: BlockedSetting, on: boolean, home: string | null): Promise<boolean> {
  if (setting === 'clone') return switchClone(client, on, home);
  if (setting === 'agentsAcross') {
    useRemote.getState().setStatus(await client.call('remote.configure', { agents: on }));
    return true;
  }
  const { prefs, update } = usePreferences.getState();
  if (setting === 'browserControl') update({ browserControl: on, ...(on && !prefs.browserEnabled ? { browserEnabled: true } : {}) });
  else if (setting === 'browser') update({ browserEnabled: on });
  else update({ browserScripts: on });
  return true;
}

/** The profile's own Sign in, in the terminal panel that is on screen: the session's, else the window's. */
async function signIn(client: EngineClient, profileId: string): Promise<void> {
  const { view, selectedId } = useSessions.getState();
  const owner = popoutSession ?? (view === 'session' ? selectedId : null) ?? APP_TERMINAL;
  askWhenTerminalEnds(client, profileId, await signInProvider(client, profileId, owner));
}
