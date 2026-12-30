import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, LoaderCircle } from 'lucide-react';
import { checkRemoteSessions, REMOTE_FEATURE_COMPANION_SIMPLE, type RemoteLinkApp, type RemoteSessions } from '@seshboard/protocol/remote-client';
import { appOfflineHelp, offlineLine, type OfflineReason } from '../../lib/offline.ts';
import { Connection, type ConnectionState } from '../../lib/connection.ts';
import { computerId, type Paired } from '../../lib/link.ts';
import { forgetPush, resync, type PushComputers, type PushTarget } from '../../lib/push.ts';
import { ConnectionBanner } from '../ConnectionStatus.tsx';
import { LinkEntry } from '../LinkEntry.tsx';
import { SessionView } from '../SessionView.tsx';
import { Sheet } from '../Sheet.tsx';
import { UpdateBar } from '../UpdateBar.tsx';
import { useUpdate } from '../useUpdate.ts';
import { Button } from '../ui.tsx';
import { AddCard, useAddOffer } from './AddToHome.tsx';
import { AppNotifications, NotifyCard } from './AppNotifications.tsx';
import { AppMessage } from './parts.tsx';

/**
 * The app itself: its companion's chat in Simple chat, the same view as in the sessions app. There is nothing to go back
 * to, and the computer refuses the rest (`appAccess.ts` in the engine).
 */
export function AppChat({ paired, onPaired, onLink, problem }: { paired: Paired; onPaired: (paired: Paired) => void; onLink: (fragment: string) => void; problem: string | null }) {
  const app: RemoteLinkApp = paired.app ?? { id: '', name: 'App', body: '', color: '' };
  const id = computerId(paired);
  const [state, setState] = useState<ConnectionState>({ kind: 'connecting', attempt: 0 });
  const [sessions, setSessions] = useState<RemoteSessions | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [help, setHelp] = useState(false);
  const [notifications, setNotifications] = useState(false);
  const connection = useRef<Connection | null>(null);
  const latest = useRef(paired);
  const update = useUpdate();
  const add = useAddOffer();

  useEffect(() => {
    const made = new Connection(paired);
    connection.current = made;
    const off = made.subscribe(setState);
    made.start();
    return () => {
      off();
      made.stop();
    };
  }, []);

  const client = state.kind === 'connected' ? state.client : null;
  const features = state.kind === 'connected' ? state.features : NONE;
  const lastFeatures = useRef<readonly string[]>(NONE);
  if (features.length) lastFeatures.current = features;
  const computer = (state.kind === 'connected' && state.computerName) || latest.current.computerName || 'your computer';

  const take = useCallback((value: unknown) => {
    const checked = checkRemoteSessions(value);
    setUnreadable(!checked || !checked.list.companions?.length);
    if (checked?.list.companions?.length) setSessions(checked.list);
  }, []);
  const refresh = useCallback(() => void client?.call('sessions.list', {}).then(take, () => {}), [client, take]);

  const target = useMemo<PushTarget | null>(() => (client ? { client, features, name: computer } : null), [client]);
  const push = useMemo<PushComputers>(() => ({ targets: target ? [target] : [], paired: 1 }), [target]);
  useEffect(() => {
    if (!client || !target) return;
    if (state.kind === 'connected' && state.computerName && state.computerName !== latest.current.computerName) {
      latest.current = { ...latest.current, computerName: state.computerName };
      onPaired(latest.current);
    }
    const off = client.on('sessions.changed', take);
    refresh();
    void resync(target, push);
    // No push for what you are looking at.
    const seen = (visible: boolean) => void client.call('device.visibility', { visible }).catch(() => {});
    const changed = () => seen(document.visibilityState === 'visible');
    changed();
    document.addEventListener('visibilitychange', changed);
    return () => {
      off();
      document.removeEventListener('visibilitychange', changed);
      seen(false);
    };
  }, [client]);

  // Turned off on the computer: nothing more may come under this app's name.
  const ended = state.kind === 'unpaired';
  useEffect(() => {
    if (ended) void forgetPush(null, { targets: [], paired: 0 }).catch(() => {});
  }, [ended]);

  // Trying again is still offline, or the screen would change with every try.
  const lastReason = useRef<OfflineReason>('unknown');
  if (state.kind === 'offline') lastReason.current = state.reason;
  const reason = lastReason.current;
  const offline = state.kind === 'offline' || (state.kind === 'connecting' && state.attempt > 0);

  if (ended)
    return (
      <AppMessage app={app} title={`${app.name} is turned off`} hook="ended" actions={<LinkEntry onLink={onLink} />}>
        {problem && <p className="text-error" role="alert">{problem}</p>}
        <p>Your computer no longer lets this app in. It was turned off there, or it was not used for a month.</p>
        <p>To use it again, choose Use as an app on your phone in Seshboard and paste the new link here. Or remove it from your Home Screen.</p>
      </AppMessage>
    );

  const companion = sessions?.companions?.[0] ?? null;
  const banner = (
    <>
      <ConnectionBanner state={state} computer={computer} onHelp={() => setHelp(true)} onRetry={() => connection.current?.retryNow()} onConnect={() => connection.current?.reconnect()} />
      {update.state === 'ready' && <UpdateBar onReload={() => location.reload()} onLater={update.later} />}
      {/* One offer at a time. */}
      {add.open && <AddCard app={app} onClose={add.close} />}
      {!add.open && client && companion?.sessionId && <NotifyCard name={app.name} push={push} />}
    </>
  );

  return (
    <>
      {companion?.sessionId ? (
        <SessionView
          key={companion.sessionId}
          client={client}
          computerId={id}
          features={lastFeatures.current}
          sessionId={companion.sessionId}
          sessions={sessions!}
          banner={banner}
          lead={null}
          onLeave={() => {}}
          onRefresh={refresh}
          app={{ name: app.name, menu: [{ label: 'Notifications…', icon: <Bell aria-hidden />, onSelect: () => setNotifications(true), hook: 'notifications' }] }}
        />
      ) : companion ? (
        <AppMessage app={app} title={app.name} hook="start" actions={<StartChat client={client} id={companion.id} onStarted={refresh} />}>
          <p>{app.name} has no chat yet.</p>
        </AppMessage>
      ) : offline ? (
        <AppMessage
          app={app}
          title={offlineLine(reason, computer)}
          hook="offline"
          actions={
            <div className="flex flex-col gap-2">
              <Button variant="primary" onClick={() => connection.current?.retryNow()}>
                Try again
              </Button>
              <Button onClick={() => setHelp(true)}>Help</Button>
            </div>
          }
        >
          <p>{app.name} runs on {computer}. Its messages show here once it answers.</p>
        </AppMessage>
      ) : unreadable && client ? (
        <AppMessage app={app} title="Update Seshboard" hook="unreadable">
          <p>{computer} sent something this app can’t read. Update Seshboard there, then open this app again.</p>
        </AppMessage>
      ) : (
        <AppMessage app={app} title={app.name} hook="connecting">
          <p className="flex items-center gap-2" role="status">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            Connecting to {computer}…
          </p>
        </AppMessage>
      )}
      {client && features.length > 0 && !features.includes(REMOTE_FEATURE_COMPANION_SIMPLE) && <p role="alert" className="fixed inset-x-0 bottom-0 bg-card p-4 text-ui text-error">Update Seshboard on {computer} to use this app.</p>}
      {help && offline && (
        <Sheet title={offlineLine(reason, computer)} onClose={() => setHelp(false)} hook="app-offline">
          <div className="flex flex-col gap-3 text-body text-muted">
            {appOfflineHelp(reason, computer, app.name).map((line) => (
              <p key={line}>{line}</p>
            ))}
            {problem && <p className="text-error" role="alert">{problem}</p>}
            {reason === 'address' && <LinkEntry onLink={onLink} />}
          </div>
        </Sheet>
      )}
      {notifications && <AppNotifications name={app.name} push={push} onClose={() => setNotifications(false)} />}
    </>
  );
}

const NONE: readonly string[] = [];

function StartChat({ client, id, onStarted }: { client: PushTarget['client'] | null; id: string; onStarted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('companion.start', { id });
      onStarted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      {error && <p role="alert" className="text-body text-error">{error}</p>}
      <Button variant="primary" disabled={!client || busy} aria-busy={busy || undefined} onClick={() => void start()}>
        {busy ? 'Starting…' : 'Start the chat'}
      </Button>
    </>
  );
}
