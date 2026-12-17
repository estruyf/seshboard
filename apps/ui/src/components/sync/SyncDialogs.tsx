import { useEffect, useState } from 'react';
import type { SyncComingBack, SyncUnlock, SyncWhatInfo } from '@seshboard/protocol/client';
import { useSync } from '../../state/syncStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { SyncSetup } from './SyncSetup.tsx';
import { filled, NewPassphrase, passphraseReady, schedulesAgain, ProfilesEditor, UnlockFields, WhatEditor, whatTotal, type ProfileEdits, type WhatEdits } from './syncEditors.tsx';
import { message, RecoveryKeyBox, useSyncClient, type SyncClient } from './syncParts.tsx';
import { comingBackLines } from '../../state/syncView.ts';
import { reportAppSettings } from '../../state/useSyncSync.ts';

/** The dialog Settings › Sync and backup has open, if any. */
export function SyncDialogs() {
  const dialog = useSync((s) => s.dialog);
  const open = useSync((s) => s.open);
  const client = useSyncClient();
  const close = () => open(null);
  switch (dialog) {
    case 'setup':
      return <SyncSetup onClose={close} />;
    case 'what':
    case 'profiles':
      return <WhatDialog which={dialog} client={client} onClose={close} />;
    case 'passphrase':
      return <PassphraseDialog client={client} onClose={close} />;
    case 'recovery':
      return <RecoveryDialog client={client} onClose={close} />;
    case 'unlock':
      return <UnlockDialog client={client} onClose={close} />;
    case 'turnOff':
      return (
        <ConfirmDialog
          title="Turn off sync on this device?"
          body="This device stops syncing. The sync data and your other devices stay as they are, and your files here stay too. You can join again later."
          confirmLabel="Turn off sync"
          danger
          data={{ 'data-sync-turn-off-dialog': true }}
          onConfirm={async () => {
            if (client) useSync.getState().setStatus(await client.call('sync.turnOff', {}));
          }}
          onClose={close}
        />
      );
    default:
      return null;
  }
}

/** What to sync… and Profiles…: the same editors as setup, saved together. */
function WhatDialog({ which, client, onClose }: { which: 'what' | 'profiles'; client: SyncClient | null; onClose(): void }) {
  const [info, setInfo] = useState<SyncWhatInfo | null>(null);
  const [what, setWhat] = useState<WhatEdits>({ groups: {}, parts: {} });
  const [profiles, setProfiles] = useState<ProfileEdits>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void reportAppSettings(client ?? null).then(() => client?.call('sync.what', {})).then((info) => info && setInfo(info), (e: Error) => setError(e.message));
  }, [client]);
  /** What ticking Schedules again changes here, shown before it happens. */
  const [again, setAgain] = useState<SyncComingBack | null>(null);
  const apply = () => client!.call('sync.setWhat', { groups: what.groups, parts: what.parts, profiles });
  const save = async () => {
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (info && schedulesAgain(info, what)) {
        const change = await client.call('sync.schedulesAgain', {});
        if (comingBackLines(change).length) return setAgain(change);
      }
      await apply();
      onClose();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  if (again) return <SchedulesAgainDialog change={again} onConfirm={async () => void (await apply())} onDone={onClose} onCancel={() => setAgain(null)} />;
  return (
    <Dialog
      title={which === 'what' ? 'What to sync' : 'Profiles to sync'}
      subtitle={which === 'what' ? 'Seshboard checks every file for tokens and keys before anything leaves this device.' : 'Another device matches its profiles by the name under Sync as. A Codex profile only ever matches a Codex profile.'}
      width="md"
      placement="top"
      onClose={onClose}
      onSubmit={() => void save()}
      data-sync-what-dialog={which}
      footer={
        <>
          {error ? (
            <span role="alert" className="min-w-0 flex-1 text-ui text-error">
              {error}
            </span>
          ) : (
            info && which === 'what' && <span className="min-w-0 flex-1 text-ui text-muted">{whatTotal(info, what)}</span>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="mod+enter" disabled={!info || busy} aria-busy={busy} onClick={() => void save()} data-sync-what-save>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      {!info ? <p className="text-ui text-muted">Counting what is here…</p> : which === 'what' ? <WhatEditor info={info} edits={what} onChange={setWhat} /> : <ProfilesEditor info={info} edits={profiles} onChange={setProfiles} />}
    </Dialog>
  );
}

/** Schedules ticked again: the synced schedules win over what changed here meanwhile, so those are listed first. */
function SchedulesAgainDialog({ change, onConfirm, onDone, onCancel }: { change: SyncComingBack; onConfirm(): Promise<void>; onDone(): void; onCancel(): void }) {
  return (
    <ConfirmDialog
      title="Sync schedules on this device again?"
      body="The synced schedules replace the ones here that differ. What you changed here while Schedules was off doesn’t go to your other devices. The versions from this device stay in the history, with Restore mine."
      confirmLabel="Sync schedules"
      data={{ 'data-sync-schedules-again': true }}
      details={
        <ul className="grid max-h-60 gap-2 overflow-y-auto text-ui">
          {comingBackLines(change).map((line) => (
            <li key={line.kind} data-sync-again={line.kind}>
              <span className="font-semibold">{line.title}</span>
              {line.names && <span className="block text-muted">{line.names}</span>}
            </li>
          ))}
        </ul>
      }
      onConfirm={async () => {
        await onConfirm();
        onDone();
      }}
      onClose={onCancel}
    />
  );
}

function PassphraseDialog({ client, onClose }: { client: SyncClient | null; onClose(): void }) {
  const [current, setCurrent] = useState<SyncUnlock>({ passphrase: '' });
  const [next, setNext] = useState({ first: '', second: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const save = async () => {
    if (!client || busy || !filled(current) || !passphraseReady(next)) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('sync.changePassphrase', { current, next: next.first });
      setDone(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Change passphrase"
      subtitle="Every device keeps its key, so none of them asks again. A device that joins later uses the new passphrase. The recovery key stays the same."
      width="sm"
      onClose={onClose}
      onSubmit={() => void save()}
      data-sync-passphrase-dialog
      footer={
        done ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            {error && (
              <span role="alert" className="min-w-0 flex-1 text-ui text-error">
                {error}
              </span>
            )}
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" kbd="mod+enter" disabled={busy || !filled(current) || !passphraseReady(next)} aria-busy={busy} onClick={() => void save()} data-sync-passphrase-save>
              {busy ? 'Changing…' : 'Change passphrase'}
            </Button>
          </>
        )
      }
    >
      {done ? (
        <p role="status" className="text-ui text-ok">
          The passphrase is changed.
        </p>
      ) : (
        <div className="grid gap-4">
          <UnlockFields value={current} onChange={setCurrent} autoFocus />
          <NewPassphrase value={next} onChange={setNext} />
        </div>
      )}
    </Dialog>
  );
}

/** Recovery key…: it is shown only once, so this makes a new one (the old one stops working). */
function RecoveryDialog({ client, onClose }: { client: SyncClient | null; onClose(): void }) {
  const [current, setCurrent] = useState<SyncUnlock>({ passphrase: '' });
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    if (!client || busy || !filled(current)) return;
    setBusy(true);
    setError(null);
    try {
      setKey((await client.call('sync.newRecoveryKey', { current })).recoveryKey);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Recovery key"
      subtitle="Seshboard shows a recovery key only once. If you lost it, make a new one: the old one stops working."
      width="sm"
      onClose={onClose}
      onSubmit={() => void make()}
      data-sync-recovery-dialog
      footer={
        key ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            {error && (
              <span role="alert" className="min-w-0 flex-1 text-ui text-error">
                {error}
              </span>
            )}
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" kbd="mod+enter" disabled={busy || !filled(current)} aria-busy={busy} onClick={() => void make()} data-sync-recovery-make>
              {busy ? 'Making…' : 'Make a new recovery key'}
            </Button>
          </>
        )
      }
    >
      {key ? (
        <div className="grid gap-2">
          <p className="text-ui text-muted">Keep it somewhere safe. You only see it now.</p>
          <RecoveryKeyBox recoveryKey={key} />
        </div>
      ) : (
        <UnlockFields value={current} onChange={setCurrent} autoFocus />
      )}
    </Dialog>
  );
}

/** A sync this device has no key for any more (a keychain reset): the passphrase or the recovery key. */
function UnlockDialog({ client, onClose }: { client: SyncClient | null; onClose(): void }) {
  const [value, setValue] = useState<SyncUnlock>({ passphrase: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unlock = async () => {
    if (!client || busy || !filled(value)) return;
    setBusy(true);
    setError(null);
    try {
      useSync.getState().setStatus(await client.call('sync.unlock', { unlock: value }));
      onClose();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Unlock sync"
      width="sm"
      onClose={onClose}
      onSubmit={() => void unlock()}
      data-sync-unlock-dialog
      footer={
        <>
          {error && (
            <span role="alert" className="min-w-0 flex-1 text-ui text-error">
              {error}
            </span>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="mod+enter" disabled={busy || !filled(value)} aria-busy={busy} onClick={() => void unlock()} data-sync-unlock>
            {busy ? 'Unlocking…' : 'Unlock'}
          </Button>
        </>
      }
    >
      <UnlockFields value={value} onChange={setValue} autoFocus />
    </Dialog>
  );
}
