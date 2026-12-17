import { Copy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SyncLineBack, SyncLineDevice, SyncLineMode, SyncLinesInfo, SyncLinesShared, SyncStatus } from '@seshboard/protocol/client';
import { useMinute } from '../focus/useMinute.ts';
import { syncedAgo } from '../../state/syncView.ts';
import { asksBack, backRows, copyable, firstBack, lineNames, MODE_OPTIONS, modeText, usesOwn } from '../../state/syncLines.ts';
import { reportAppSettings } from '../../state/useSyncSync.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { useWidth } from '../ui/useWidth.ts';
import { message, SyncBlock, type SyncClient } from './syncParts.tsx';

/** The width a device's column needs; with less room for all of them, each line lists its devices under it. */
const COLUMN = 122;

/** Seshboard's lines and how each device syncs them, read again after each sync. */
export function useSyncLines(client: SyncClient | null, status: SyncStatus) {
  const [info, setInfo] = useState<SyncLinesInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (client) void client.call('sync.lines', {}).then((next) => (setInfo(next), setError(null)), (e: Error) => setError(e.message));
  }, [client]);
  useEffect(reload, [reload, status.lastSyncAt, status.state]);
  return { info, error, reload };
}

/** Shared, Own or Off for one line on this device, or for a group of lines (null: they differ). */
export function ModeSelect({ line, label, value, onChange, disabled }: { line: string; label: string; value: SyncLineMode | null; onChange(mode: SyncLineMode): void; disabled?: boolean }) {
  return (
    <Select<SyncLineMode | ''>
      label={`How ${label} syncs on this device`}
      value={value ?? ''}
      placeholder="Mixed"
      options={MODE_OPTIONS}
      onChange={(mode) => mode && onChange(mode)}
      disabled={disabled}
      menuWidth={250}
      className={`${FIELD} h-7 w-24 shrink-0 px-2.5 text-ui`}
      dataAttrs={{ 'data-sync-line-mode': line }}
    />
  );
}

/** A choice of lines for this device, saved: the question about which version wins comes first when a line goes Shared. */
export function useLineModes(client: SyncClient | null, onSaved: () => void) {
  const [ask, setAsk] = useState<{ modes: Record<string, SyncLineMode>; change: SyncLinesShared } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const apply = async (modes: Record<string, SyncLineMode>, back?: SyncLineBack) => {
    await client!.call('sync.setWhat', { modes, ...(back ? { back } : {}) });
    onSaved();
  };
  const save = async (modes: Record<string, SyncLineMode>, shared: string[]) => {
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    try {
      // The window's preferences as they are now: what Own starts from, and what a switch to Shared replaces.
      await reportAppSettings(client);
      if (shared.length) {
        const change = await client.call('sync.linesShared', { lines: shared });
        if (asksBack(change)) return setAsk({ modes, change });
      }
      await apply(modes);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return { save, busy, error, clearError: () => setError(null), ask, apply, closeAsk: () => setAsk(null) };
}

/**
 * Settings › Sync and backup › Shared or own: a row per line of Seshboard's own settings and a column per device. Only
 * this device's are changed here. What a device keeps as its own can be copied to this one.
 */
export function SyncLines({ info, error, client, onChanged }: { info: SyncLinesInfo | null; error: string | null; client: SyncClient | null; onChanged(): void }) {
  if (!info) return error ? <Notice tone="error">{error}</Notice> : <p className="py-5 text-ui text-muted">Reading your settings…</p>;
  return <LinesTable info={info} client={client} onChanged={onChanged} />;
}

function LinesTable({ info, client, onChanged }: { info: SyncLinesInfo; client: SyncClient | null; onChanged(): void }) {
  const now = useMinute();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const modes = useLineModes(client, onChanged);
  const errorBox = useRef<HTMLDivElement>(null);
  // The choice that failed can be far down the table, with the message above it.
  useEffect(() => {
    if (modes.error) errorBox.current?.scrollIntoView({ block: 'nearest' });
  }, [modes.error]);
  const [copy, setCopy] = useState<SyncLineDevice | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // A device that left the list has no choices to show; what it kept can still be copied.
  const devices = info.devices.filter((d) => d.listed);
  const sources = info.devices.filter((d) => copyable(info, d).length > 0);
  const wide = width === null || width >= (devices.length + 1.4) * COLUMN;
  const columns = wide ? { gridTemplateColumns: `minmax(0, 1.4fr) repeat(${devices.length}, minmax(0, 1fr))` } : undefined;
  const cell = (d: SyncLineDevice, key: string, label: string, mode: SyncLineMode) =>
    d.thisDevice ? (
      <ModeSelect line={key} label={label} value={mode} disabled={modes.busy || !client} onChange={(next) => void modes.save({ [key]: next }, next === 'shared' ? [key] : [])} />
    ) : (
      <span className="block min-w-0">
        <span className={`block truncate text-ui ${modeText(d, key) === 'Own' ? 'text-text' : 'text-muted'}`}>{modeText(d, key) ?? 'Not known'}</span>
        {usesOwn(d, key) && <span className="block truncate text-meta text-muted">Changed {syncedAgo(d.own[key]!.at, now)}</span>}
      </span>
    );
  return (
    <SyncBlock
      title="Shared or own"
      attr="data-sync-lines-panel"
      description="Seshboard’s own settings, your canvases and memory. Shared is the same on every device that shares it. Own is this device’s version, kept in the sync where your other devices can copy it. Off stays on this device only."
    >
      {modes.error && (
        <div ref={errorBox}>
          <Notice tone="error" onDismiss={modes.clearError}>{modes.error}</Notice>
        </div>
      )}
      {done && <Notice tone="info" onDismiss={() => setDone(null)} data-sync-copied>{done}</Notice>}
      {sources.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {sources.map((d) => (
            <Button key={d.id} size="sm" icon={<Copy size={12} aria-hidden />} onClick={() => setCopy(d)} data-sync-copy-from={d.id}>
              {d.thisDevice ? 'Use this device’s own from before…' : `Copy from ${d.name}…`}
            </Button>
          ))}
        </div>
      )}
      <div ref={box} role="table" aria-label="How each device syncs Seshboard’s settings" className="grid" data-sync-lines={wide ? 'wide' : 'narrow'} aria-busy={modes.busy}>
        {wide && (
          <div role="row" className="grid items-end gap-4 px-2 pb-1.5 text-meta text-muted" style={columns}>
            <span role="columnheader">Settings</span>
            {devices.map((d) => (
              <span key={d.id} role="columnheader" className="min-w-0">
                <span className="block truncate text-ui font-semibold text-text">{d.name}</span>
                <span className="block truncate">{d.thisDevice ? 'This device' : d.modes ? '\u00a0' : 'Update Seshboard there'}</span>
              </span>
            ))}
          </div>
        )}
        {info.lines.map((line) => (
          <div key={line.key} role="row" className="grid items-center gap-x-4 gap-y-1.5 border-t border-border px-2 py-1.5" style={columns} data-sync-line={line.key}>
            <span role="rowheader" className="min-w-0">
              <span className="block truncate text-ui text-text">{line.label}</span>
              {line.suggest && line.mode === 'shared' && devices.length > 1 && <span className="block text-meta text-muted" data-sync-line-suggest={line.key}>{line.suggest} Own may fit better.</span>}
            </span>
            {devices.map((d) => (
              <div key={d.id} role="cell" className={wide ? 'min-w-0' : 'grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-3'} data-sync-line-device={d.id}>
                {!wide && <span className="min-w-0 truncate text-meta text-muted">{d.thisDevice ? 'This device' : d.name}</span>}
                {cell(d, line.key, line.label, line.mode)}
              </div>
            ))}
          </div>
        ))}
      </div>
      {modes.ask && <BackDialog info={info} change={modes.ask.change} onConfirm={(back) => modes.apply(modes.ask!.modes, back)} onClose={modes.closeAsk} />}
      {copy && (
        <CopyDialog
          info={info}
          from={copy}
          client={client}
          onDone={(text) => {
            setDone(text);
            onChanged();
          }}
          onClose={() => setCopy(null)}
        />
      )}
    </SyncBlock>
  );
}

/**
 * Lines that go Shared again: what differs, and which version wins. Nothing is picked for you when something is only on
 * this device, as that either leaves it or reaches every other one.
 */
export function BackDialog({ info, change, onConfirm, onClose }: { info: Pick<SyncLinesInfo, 'lines'>; change: SyncLinesShared; onConfirm(back: SyncLineBack): Promise<void>; onClose(): void }) {
  const [back, setBack] = useState<SyncLineBack | null>(() => firstBack(change));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keys = change.lines.map((l) => l.key);
  const wasOwn = info.lines.some((l) => keys.includes(l.key) && l.mode === 'own');
  const onlyHere = change.lines.some((l) => l.sent.length > 0);
  const schedules = keys.includes('seshboard:schedule');
  const confirm = async () => {
    if (!back || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(back);
      onClose();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  const choice = (value: SyncLineBack, title: string, detail: string) => (
    <Radio checked={back === value} tabbable={back === null && value === 'replace'} onSelect={() => setBack(value)} dataAttrs={{ 'data-sync-back': value }}>
      <span className="text-ui text-text">{title}</span>
      <span className="block text-meta text-muted">{detail}</span>
    </Radio>
  );
  return (
    <Dialog
      title={`Share ${lineNames(info, keys)} on this device?`}
      subtitle={`What is here now goes to a backup first.${wasOwn ? ' It also stays in the sync as this device’s own version, to use again.' : ''}`}
      width="md"
      placement="top"
      onClose={onClose}
      onSubmit={() => void confirm()}
      data-sync-back-dialog={back ?? 'none'}
      footerStart={
        error ? (
          <span role="alert" className="min-w-0 text-ui text-error">
            {error}
          </span>
        ) : back === null ? (
          <span className="text-ui text-muted">Pick which version to use.</span>
        ) : undefined
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="mod+enter" disabled={!back || busy} aria-busy={busy} onClick={() => void confirm()} data-sync-back-confirm>
            {busy ? 'Sharing…' : 'Share'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {!change.reached && <Notice tone="caution">Seshboard can’t reach the sync now. This list is from the last sync. The settings change once it answers.</Notice>}
        <RadioGroup label="Which version to use" className="grid gap-2">
          {choice('replace', 'The shared version', onlyHere ? 'It replaces yours. What only this device has leaves it.' : 'It replaces yours where they differ.')}
          {onlyHere && choice('merge', 'The shared version, and add what only this device has', 'Your other devices get what is only here too.')}
          {choice('mine', 'This device’s version', `It becomes the shared one on every device that shares it. Nothing is deleted there.${schedules ? ' A schedule’s pause stays as it is in the sync.' : ''}`)}
        </RadioGroup>
        <ul className="grid max-h-60 gap-2 overflow-y-auto text-ui">
          {backRows(change, back).map((row) => (
            <li key={row.kind} data-sync-again={row.kind}>
              <span className="font-semibold">{row.title}</span>
              <span className="block text-muted">{row.names}</span>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

/** Copies lines another device keeps as its own (or this one kept from before) to this device. */
function CopyDialog({ info, from, client, onDone, onClose }: { info: SyncLinesInfo; from: SyncLineDevice; client: SyncClient | null; onDone(text: string): void; onClose(): void }) {
  const now = useMinute();
  const lines = copyable(info, from);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(lines.map((l) => l.key)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whose = from.thisDevice ? 'this device’s own version from before' : `${from.name}’s own version`;
  const copy = async () => {
    if (!client || busy || picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      await reportAppSettings(client);
      const { copied, waiting } = await client.call('sync.copyOwn', { deviceId: from.id, lines: [...picked] });
      onDone(copiedText(copied, waiting));
      onClose();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={from.thisDevice ? 'Use this device’s own from before?' : `Copy from ${from.name}`}
      subtitle={`Takes ${whose} of what you tick. It replaces yours where both have an item, and what only this device has stays. Yours goes to a backup first.`}
      width="md"
      placement="top"
      onClose={onClose}
      onSubmit={() => void copy()}
      data-sync-copy-dialog={from.id}
      footerStart={
        error ? (
          <span role="alert" className="min-w-0 text-ui text-error">
            {error}
          </span>
        ) : undefined
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="mod+enter" disabled={!client || busy || picked.size === 0} aria-busy={busy} onClick={() => void copy()} data-sync-copy>
            {busy ? 'Copying…' : 'Copy'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <ul className="grid gap-1">
          {lines.map((line) => (
            <li key={line.key}>
              <Checkbox
                checked={picked.has(line.key)}
                onChange={(on) => setPicked(new Set(on ? [...picked, line.key] : [...picked].filter((k) => k !== line.key)))}
                className="w-full"
                dataAttrs={{ 'data-sync-copy-line': line.key }}
              >
                <span className="block text-ui text-text">{line.label}</span>
                <span className="block text-meta text-muted">
                  {line.items} {line.items === 1 ? 'item' : 'items'}, changed {syncedAgo(line.at, now)}
                </span>
              </Checkbox>
            </li>
          ))}
        </ul>
        <p className="text-meta text-muted">What you copy is Own on this device from then on.{picked.has('seshboard:schedule') ? ' Schedules that aren’t here yet come in paused, so nothing runs twice.' : ''}</p>
      </div>
    </Dialog>
  );
}

/** What a copy did, with what couldn't come. */
export const copiedText = (copied: number, waiting: readonly string[]) =>
  `Copied ${copied} ${copied === 1 ? 'item' : 'items'}.${waiting.length ? ` Not copied, as the project isn’t on this device: ${waiting.join(', ')}. Link it under Projects, then copy again.` : ''}`;

/** Asks once whether what was unticked goes on as this device's own version. Nothing changes until you answer. */
export function OwnOffer({ info, client, onChanged }: { info: SyncLinesInfo | null; client: SyncClient | null; onChanged(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!info?.offer.length) return null;
  const answer = async (keep: boolean) => {
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (keep) {
        await reportAppSettings(client);
        await client.call('sync.setWhat', { modes: Object.fromEntries(info.offer.map((key) => [key, 'own' as const])) });
      } else await client.call('sync.declineOwn', {});
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Notice
      tone={error ? 'error' : 'info'}
      actions={
        <>
          <Button size="sm" variant="primary" disabled={busy} aria-busy={busy} onClick={() => void answer(true)} data-sync-own-offer-keep>
            Keep my own in sync
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void answer(false)} data-sync-own-offer-no>
            No thanks
          </Button>
        </>
      }
      data-sync-own-offer
    >
      {error ?? `Keep your own ${lineNames(info, info.offer)} in sync too? ${info.offer.length === 1 ? 'It is' : 'They are'} off on this device. As this device’s own, ${info.offer.length === 1 ? 'it is' : 'they are'} backed up and your other devices can copy ${info.offer.length === 1 ? 'it' : 'them'}. Nothing changes on your other devices.`}
    </Notice>
  );
}
