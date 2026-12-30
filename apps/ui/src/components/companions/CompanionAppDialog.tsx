import { Smartphone } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { appIconSvg, REMOTE_APP_NAME_MAX, type NamedCompanion, type RemoteStatus } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useRemote } from '../../state/remoteStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { CopyLink, QrImage, useCountdown } from '../remote/PairDialog.tsx';
import { addressCanChange } from '../remote/remoteStatusView.ts';
import { remoteAge } from '../remote/remoteText.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';

type Device = RemoteStatus['devices'][number];
const NO_DEVICES: Device[] = [];

/** The phones that have this companion as an app. */
const useApps = (companionId: string): Device[] => {
  const devices = useRemote((s) => s.status?.devices ?? NO_DEVICES);
  return devices.filter((d) => d.app?.companionId === companionId);
};

/** The apps of one companion, each with Turn off, which ends its access at once. */
function AppList({ companion }: { companion: NamedCompanion }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const connected = useRemote((s) => s.status?.connections);
  const apps = useApps(companion.id);
  const [ending, setEnding] = useState<Device | null>(null);
  if (!apps.length) return null;
  return (
    <>
      <ul className="grid gap-1" aria-label={`${companion.name} on your phones`} data-companion-apps={apps.length}>
        {apps.map((device) => (
          <li key={device.id} className="flex items-center gap-2 rounded-lg bg-text/6 py-1.5 pr-1.5 pl-3" data-companion-app={device.id}>
            <Smartphone size={14} className="shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ui">
                {device.app!.name} on {device.name}
              </span>
              <span className="block text-meta text-muted">{connected?.some((c) => c.deviceId === device.id) ? 'Connected now' : device.lastSeenAt ? `Last used ${remoteAge(device.lastSeenAt)}` : 'Not used yet'}</span>
            </span>
            <Button size="sm" variant="danger" disabled={!client} onClick={() => setEnding(device)} data-companion-app-off>
              Turn off
            </Button>
          </li>
        ))}
      </ul>
      {ending && (
        <ConfirmDialog
          title={`Turn off ${ending.app!.name} on ${ending.name}?`}
          body={`The app stops working on that phone now. ${companion.name} and its chat stay here.`}
          confirmLabel="Turn off"
          danger
          data={{ 'data-companion-app-confirm': true }}
          onConfirm={async () => {
            try {
              await client?.call('remote.revoke', { deviceId: ending.id });
              toast(`${ending.app!.name} is off on ${ending.name}`);
            } catch (e) {
              toast(`Could not turn it off: ${(e as Error).message}`);
            }
          }}
          onClose={() => setEnding(null)}
        />
      )}
    </>
  );
}

/** Settings › Companions: the apps there are, and the way to make one. */
export function CompanionAppsField({ companion }: { companion: NamedCompanion }) {
  return (
    <div className="grid justify-items-start gap-2 [&>ul]:w-full">
      <AppList companion={companion} />
      <Button size="sm" icon={<Smartphone size={13} aria-hidden />} onClick={() => useCompanions.getState().setPhoneApp(companion.id)} data-companion-app-new>
        Use as an app on your phone…
      </Button>
    </div>
  );
}

/** Use as an app on your phone, for the companion a menu, the palette or Settings asked it for. */
export function CompanionAppHost() {
  const id = useCompanions((s) => s.phoneApp);
  const companion = useCompanions((s) => s.companions.find((c) => c.id === s.phoneApp));
  if (!id || !companion) return null;
  return <CompanionAppDialog key={id} companion={companion} onClose={() => useCompanions.getState().setPhoneApp(null)} />;
}

/**
 * Makes a companion's chat an app on a phone (docs/remote-access.md, A companion as its own app): its name, a code to
 * scan, and Allow once the phone asks. The phone gets this chat and nothing else. Closing the dialog ends the link, as
 * with Pair a device.
 */
function CompanionAppDialog({ companion, onClose }: { companion: NamedCompanion; onClose(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const status = useRemote((s) => s.status);
  const id = useId();
  const [name, setName] = useState([...companion.name].slice(0, REMOTE_APP_NAME_MAX).join(''));
  const [offer, setOffer] = useState<{ url: string; expiresAt: number } | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const apps = useApps(companion.id);
  /** The apps there were when the link was made: another one, or one paired again, is the phone that used it. */
  const [asked, setAsked] = useState<{ name: string; device: string } | null>(null);
  const [allowed, setAllowed] = useState<{ name: string; device: string } | null>(null);
  const pending = status?.pairing.request;
  const request = pending?.app?.companionId === companion.id ? pending : null;
  const left = useCountdown(offer && !request ? offer.expiresAt : null);
  const ready = !!status?.settings.enabled && !!status.address;
  const wanted = name.trim();

  // The link ends with the dialog, and a phone that waits is refused.
  const made = useRef(false);
  useEffect(() => () => void (client && made.current && client.call('remote.pair.cancel', {}).catch(() => {})), [client]);

  // Allowed, and the engine has let it in: done.
  useEffect(() => {
    if (allowed && !request && apps.some((d) => d.app!.name === allowed.name)) {
      made.current = false;
      setAsked(allowed);
    }
  }, [allowed, request, apps]);

  const start = async () => {
    if (!client || !wanted || starting) return;
    setStarting(true);
    setError(null);
    setAllowed(null);
    try {
      made.current = true;
      setOffer(await client.call('remote.app.start', { companionId: companion.id, name: wanted }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const decide = (allow: boolean) => {
    if (!request || !client) return;
    if (allow) setAllowed({ name: request.app!.name, device: request.name });
    void client.call('remote.pair.decide', { requestId: request.id, allow }).catch((e: Error) => setError(e.message));
    if (!allow) setOffer(null);
  };
  const expired = offer !== null && !request && !asked && !allowed && (left === 0 || !!status?.pairing.locked);
  const icon = <img src={`data:image/svg+xml;utf8,${encodeURIComponent(appIconSvg({ name: wanted || companion.name, body: companion.body, color: companion.color, initial: companion.appearance === 'initial' }))}`} alt="" className="size-14 shrink-0 rounded-[22%]" data-companion-app-icon />;

  const footer = request ? (
    <>
      <Button onClick={() => decide(false)} data-companion-app-deny>
        Deny
      </Button>
      <Button variant="primary" onClick={() => decide(true)} data-companion-app-allow>
        Allow
      </Button>
    </>
  ) : asked || offer ? (
    <Button variant={asked ? 'primary' : 'secondary'} onClick={onClose}>
      {asked ? 'Done' : 'Cancel'}
    </Button>
  ) : (
    <>
      <Button onClick={onClose}>Cancel</Button>
      {ready && (
        <Button variant="primary" disabled={!client || !wanted || starting} aria-busy={starting || undefined} onClick={() => void start()} data-companion-app-start>
          {starting ? 'Making the link…' : 'Show the code'}
        </Button>
      )}
    </>
  );

  return (
    <Dialog
      title={request ? `Allow ${request.app!.name} on ${request.name}?` : `${companion.name} as an app on your phone`}
      width="sm"
      role={request ? 'alertdialog' : 'dialog'}
      dismissable={!offer || !!asked}
      onClose={onClose}
      onSubmit={!offer && ready ? () => void start() : undefined}
      footer={footer}
      data-companion-app-dialog={request ? 'request' : asked ? 'done' : offer ? 'code' : 'name'}
    >
      {asked ? (
        <Notice tone="success">
          {asked.name} is on {asked.device}. Turn it off in Settings › Companions.
        </Notice>
      ) : request ? (
        <div className="grid gap-3">
          <p className="text-ui text-muted">It gets {companion.name}’s chat and nothing else. Allow it only if your phone shows the same code.</p>
          <p className="text-center font-mono text-hero font-semibold tracking-[0.25em] tabular-nums" data-companion-app-code>
            {request.code}
          </p>
        </div>
      ) : expired ? (
        <div className="grid justify-items-start gap-3">
          <p className="text-ui text-muted">{status?.pairing.locked ? 'Too many failed attempts. The link is closed.' : 'This code has expired.'}</p>
          <Button variant="primary" onClick={() => void start()} aria-busy={starting || undefined}>
            New code
          </Button>
        </div>
      ) : offer ? (
        <div className="grid gap-3">
          <p className="text-ui text-muted">Scan it with your phone’s camera, and follow the steps there. Keep this open until your phone asks to connect.</p>
          <QrImage url={offer.url} label={`QR code to add ${wanted} to your phone`} />
          <CopyLink url={offer.url} />
          <p className="text-center text-meta text-muted">
            Works once, for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}.
          </p>
        </div>
      ) : (
        <div className="grid gap-4">
          <div className="flex items-end gap-3">
            {icon}
            <label htmlFor={`${id}-name`} className="grid min-w-0 flex-1 gap-1">
              <span className="text-ui font-medium">Name on your phone</span>
              <input id={`${id}-name`} value={name} maxLength={REMOTE_APP_NAME_MAX} autoFocus spellCheck={false} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ready && void start()} className={`${FIELD} h-8 w-full px-2.5 text-ui`} data-companion-app-name />
            </label>
          </div>
          <p className="text-ui text-muted">Its own icon on your Home Screen opens this chat, and nothing else of Seshboard. This computer has to be on for {companion.name} to answer.</p>
          {!ready ? (
            <Notice
              tone="caution"
              actions={
                <Button
                  size="sm"
                  onClick={() => {
                    onClose();
                    useSessions.getState().openSettings('remote');
                  }}
                  data-companion-app-remote
                >
                  Open Settings › Remote
                </Button>
              }
            >
              {status?.available === false ? 'This version of Seshboard has no Remote.' : status?.settings.enabled ? 'Remote has no address yet. Check it in Settings.' : 'Turn on Remote first, so your phone can reach this computer.'}
            </Notice>
          ) : (
            status && addressCanChange(status.settings) && <Notice tone="caution">Your tunnel gets a new address each time it starts, and the app then needs a new link. A tunnel with a fixed address avoids that.</Notice>
          )}
          <AppList companion={companion} />
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Dialog>
  );
}
