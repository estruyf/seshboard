import { UserRound } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SyncMatchPreview, SyncProfilesInfo, SyncStatus } from '@seshboard/protocol/client';
import { useMinute } from '../focus/useMinute.ts';
import { syncedAgo } from '../../state/syncView.ts';
import { matchOptions, otherAccount, pickOf, profileTable, targetOf, TOOL_NAME, usesLines, type DeviceProfileInfo, type JoinPick, type MatchPick } from '../../state/syncProfiles.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { useWidth } from '../ui/useWidth.ts';
import { message, SyncBlock, SyncRow, useSyncClient, type SyncClient } from './syncParts.tsx';

/** The width a device's column needs; with less room for all of them, each shared profile lists its devices under it. */
const COLUMN = 122;

/** The shared profiles and who stands for which, read again after each sync. */
export function useSyncProfiles(client: SyncClient | null, status: SyncStatus) {
  const [info, setInfo] = useState<SyncProfilesInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (client) void client.call('sync.profiles', {}).then((next) => (setInfo(next), setError(null)), (e: Error) => setError(e.message));
  }, [client]);
  useEffect(reload, [reload, status.lastSyncAt, status.state, status.issues.length]);
  return { info, setInfo, error };
}

/**
 * Settings › Sync and backup › Profiles: a row per shared profile and a column per device, with the profile that stands
 * for it there, its folder and whose account it is. Only this device's are picked here; the others pick their own. A
 * pick opens `MatchDialog` first, so nothing changes before you saw what it does.
 */
export function SyncProfiles({ info, error, onChange }: { info: SyncProfilesInfo | null; error: string | null; onChange(info: SyncProfilesInfo): void }) {
  if (!info) return error ? <Notice tone="error">{error}</Notice> : <p className="py-5 text-ui text-muted">Reading your profiles…</p>;
  return <ProfilesTable info={info} onChange={onChange} />;
}

function ProfilesTable({ info, onChange }: { info: SyncProfilesInfo; onChange(info: SyncProfilesInfo): void }) {
  const client = useSyncClient();
  const now = useMinute();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [match, setMatch] = useState<{ profile: DeviceProfileInfo; pick: MatchPick } | null>(null);
  const [keepError, setKeepError] = useState<string | null>(null);
  const keep = (key: string) => void client?.call('sync.keepAccounts', { key }).then(onChange, (e: Error) => setKeepError(e.message));
  const table = useMemo(() => profileTable(info), [info]);
  const alone = info.devices.length === 1;
  const wide = width === null || width >= (info.devices.length + 1) * COLUMN;
  const columns = wide ? { gridTemplateColumns: `minmax(0, 0.8fr) repeat(${info.devices.length}, minmax(0, 1fr))` } : undefined;
  const suggestion = (p: DeviceProfileInfo) => info.suggestions.find((s) => s.profileId === p.profileId);

  const mine = (p: DeviceProfileInfo): ReactNode => {
    const suggested = suggestion(p);
    return (
      <div key={p.profileId} className="grid justify-items-start gap-1" data-sync-match={p.profileId}>
        <ProfileCell profile={p} />
        <Select<MatchPick>
          label={`The shared profile ${p.name} stands for`}
          value={pickOf(p)}
          placeholder="Pick one…"
          options={matchOptions(info, p)}
          onChange={(pick) => pick !== pickOf(p) && setMatch({ profile: p, pick })}
          menuWidth={210}
          className={`${FIELD} h-7 max-w-full px-2.5 text-ui`}
          dataAttrs={{ 'data-sync-match-select': p.profileId }}
        />
        {suggested && (
          <span className="text-meta text-muted" data-sync-match-suggestion={suggested.sharedId}>
            {suggested.why === 'account' ? `Same account as ${suggested.name}${suggested.device ? ` on ${suggested.device}` : ''}. ` : `The sync has a ${suggested.name} too. `}
            <button type="button" className="text-link hover:underline" onClick={() => setMatch({ profile: p, pick: `shared:${suggested.sharedId}` })} data-sync-match-suggested={p.profileId}>
              Match to {suggested.name}…
            </button>
          </span>
        )}
      </div>
    );
  };

  return (
    <SyncBlock
      title="Profiles"
      attr="data-sync-profiles-panel"
      description={
        alone
          ? 'Each profile syncs under a shared profile. When another device joins, it picks which of its own profiles stands for each.'
          : 'The same folder can hold another account on another device, so each device says which of its profiles stands for each shared one. Change another device’s there.'
      }
    >
      {info.accounts.map((a) => (
        <Notice key={a.key} tone="caution" icon={<UserRound size={14} aria-hidden />} actions={<Button size="sm" onClick={() => keep(a.key)} data-sync-accounts-keep>Keep it</Button>} data-sync-accounts={a.sharedId}>
          {a.text}. Their settings and instructions sync as one profile. Match one of them to another shared profile, or keep it.
        </Notice>
      ))}
      {keepError && <Notice tone="error" onDismiss={() => setKeepError(null)}>{keepError}</Notice>}
      <div ref={box} role="table" aria-label="Profiles on each device" className="grid" data-sync-profile-table={wide ? 'wide' : 'narrow'}>
        {wide && (
          <div role="row" className="grid items-end gap-4 px-2 pb-1.5 text-meta text-muted" style={columns}>
            <span role="columnheader">Shared profile</span>
            {info.devices.map((d) => (
              <span key={d.id} role="columnheader" className="min-w-0" data-sync-profile-device={d.id}>
                <span className="block truncate text-ui font-semibold text-text">{d.name}</span>
                <span className="block truncate">{d.thisDevice ? 'This device' : `Synced ${syncedAgo(d.lastSyncedAt, now)}`}</span>
              </span>
            ))}
          </div>
        )}
        {table.rows.map((row) => (
          <div key={row.key} role="row" className={`grid gap-4 border-t border-border px-2 py-2.5 ${wide ? '' : '@container'}`} style={columns} data-sync-shared={row.shared.id}>
            <span role="rowheader" className="min-w-0">
              <span className="block truncate text-ui font-semibold text-text">{row.shared.name}</span>
              <span className="block truncate text-meta text-muted">{TOOL_NAME[row.shared.tool]}</span>
            </span>
            {info.devices.map((d, i) => {
              const cell = row.cells[i]!;
              return (
                <div key={d.id} role="cell" className={wide ? 'min-w-0' : 'grid grid-cols-[8rem_minmax(0,1fr)] gap-3'} data-sync-shared-device={d.id}>
                  {!wide && (
                    <span className="min-w-0 text-meta text-muted">
                      <span className="block truncate">{d.name}</span>
                      {!d.thisDevice && <span className="block truncate text-faint">Synced {syncedAgo(d.lastSyncedAt, now)}</span>}
                    </span>
                  )}
                  <div className="grid min-w-0 gap-2">
                    {cell.length ? cell.map((p) => (d.thisDevice ? mine(p) : <ProfileCell key={`${p.name}${p.folder}`} profile={p} />)) : <span className="text-meta text-faint">{d.reports ? 'None' : 'Not known: update Seshboard there'}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {table.loose.length > 0 && (
        <div className="grid gap-3 border-t border-border px-2 pt-3" data-sync-profiles-loose>
          <span className="text-meta text-muted">On this device, without a shared profile</span>
          <div className="grid gap-4 @min-[520px]:grid-cols-2">{table.loose.map(mine)}</div>
        </div>
      )}
      {match && <MatchDialog info={info} profile={match.profile} pick={match.pick} client={client} onDone={onChange} onClose={() => setMatch(null)} />}
    </SyncBlock>
  );
}

/** A profile on a device: its name there, its folder and who is signed in. */
function ProfileCell({ profile }: { profile: DeviceProfileInfo }) {
  return (
    <span className="block w-full min-w-0">
      <span className="block truncate text-ui text-text">{profile.name}</span>
      <span className="block truncate font-mono text-meta text-muted" data-tooltip={profile.folder}>
        {profile.folder}
      </span>
      {profile.account && (
        <span className="block truncate text-meta text-muted" data-tooltip={profile.account}>
          {profile.account}
        </span>
      )}
    </span>
  );
}

/** The counts of a first sync, as joining shows them. */
export function PreviewCounts({ counts }: { counts: Array<{ n: number; label: string; detail: string }> }) {
  return (
    <ul className="grid grid-cols-2 gap-2 @min-[520px]:grid-cols-4" data-sync-preview>
      {counts.map((c) => (
        <li key={c.label} className="rounded-lg bg-text/6 px-3 py-2" data-sync-preview-count={c.label}>
          <span className="block text-title font-semibold tabular-nums text-text">{c.n}</span>
          <span className="block text-ui text-text">{c.label}</span>
          <span className="block text-meta text-muted">{c.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A new match, before it is made: what is different, new and only here in the profile's folder against the shared one,
 * which schedules and triggers it changes, and how to start (Merge or Replace). The engine backs the folder's synced
 * files up first, and never reads the change as a delete.
 */
function MatchDialog({ info, profile, pick, client, onDone, onClose }: { info: SyncProfilesInfo; profile: DeviceProfileInfo; pick: MatchPick; client: SyncClient | null; onDone(info: SyncProfilesInfo): void; onClose(): void }) {
  const [name, setName] = useState(() => (info.shared.some((s) => s.tool === profile.tool && s.id === profile.name.trim().toLowerCase()) ? '' : profile.name));
  const [preview, setPreview] = useState<SyncMatchPreview | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const to = useMemo(() => targetOf(info, profile.tool, pick, name), [info, profile.tool, pick, name]);
  const key = JSON.stringify(to);
  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!client || !to) return;
    let stale = false;
    const timer = setTimeout(
      () => void client.call('sync.previewMatch', { profileId: profile.profileId, to }).then((p) => stale || setPreview(p), (e: Error) => stale || setError(e.message)),
      to.kind === 'new' ? 300 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [client, profile.profileId, key]);
  const save = async () => {
    if (!client || !to || !preview || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await client.call('sync.setMatch', { profileId: profile.profileId, to, mode }));
      onClose();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  const target = to && to.kind !== 'none' ? to.name : null;
  const from = info.shared.find((s) => s.tool === profile.tool && s.id === profile.sharedId)?.name ?? null;
  const lines = preview ? usesLines(preview.uses, profile.name, from, target) : [];
  const account = pick.startsWith('shared:') ? otherAccount(info, profile, pick.slice(7)) : null;
  // A first sync to settle only where the shared profile has something: a new one starts with this folder.
  const settles = to?.kind === 'shared' && preview !== null;
  const files = preview ? [...preview.different.map((d) => ({ ...d, text: mode === 'replace' || d.newer === 'synced' ? `${target}’s replaces yours` : d.newer === 'merged' ? 'Merged key by key' : 'Yours is newer, and goes to every device' })), ...preview.leaving.map((d) => ({ ...d, text: `Came with ${from}, and stays with ${from}` })), ...preview.onlyHere.map((d) => ({ ...d, text: mode === 'replace' ? 'Goes to the backup' : `Added to ${target}` }))] : [];
  return (
    <Dialog
      title={pick === 'none' ? `Stop syncing ${profile.name}?` : pick === 'new' ? `A new shared profile for ${profile.name}` : `Match ${profile.name} to ${target}`}
      subtitle={<span className="font-mono text-meta">{profile.folder}</span>}
      width="md"
      placement="top"
      onClose={onClose}
      onSubmit={() => void save()}
      data-sync-match-dialog={pick}
      footerStart={
        error ? (
          <span role="alert" className="min-w-0 text-ui text-error" data-sync-match-error>
            {error}
          </span>
        ) : undefined
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="mod+enter" disabled={!preview || busy} aria-busy={busy} onClick={() => void save()} data-sync-match-save>
            {busy ? 'Saving…' : pick === 'none' ? 'Stop syncing' : pick === 'new' ? 'Create and match' : 'Match'}
          </Button>
        </>
      }
    >
      <div className="@container grid gap-4">
        {pick === 'new' && (
          <label className="grid gap-1">
            <span className="text-ui font-semibold text-text">Name</span>
            <input autoFocus className={`${FIELD} h-7 px-2.5 text-ui`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} data-sync-match-name />
            <span className="text-meta text-muted">Your other devices can match a profile of their own to it.</span>
          </label>
        )}
        {account && <Notice tone="caution" icon={<UserRound size={14} aria-hidden />} data-sync-match-account>{account}.</Notice>}
        {pick === 'none' && <p className="text-ui text-muted">Its files stay as they are here, and on your other devices. Nothing is deleted.</p>}
        {!preview && !error && to && <p className="text-ui text-muted">Comparing the folder with the sync…</p>}
        {settles && (
          <>
            <PreviewCounts
              counts={[
                { n: preview.different.length, label: 'Different', detail: 'on both sides' },
                { n: preview.incoming.length, label: 'New', detail: `from ${target}` },
                preview.leaving.length ? { n: preview.leaving.length, label: 'Leaving', detail: `stay with ${from}` } : { n: preview.same.length, label: 'Same', detail: 'nothing to do' },
                { n: preview.onlyHere.length, label: 'Only here', detail: 'on this device' },
              ]}
            />
            {files.length > 0 && (
              <ul className="grid gap-0.5" data-sync-match-files>
                {files.slice(0, 8).map((f) => (
                  <SyncRow key={f.id} title={f.label} detail={f.text} />
                ))}
                {files.length > 8 && <li className="px-2 text-meta text-muted">and {files.length - 8} more</li>}
              </ul>
            )}
            <RadioGroup label="How to start" className="grid gap-2">
              <Radio checked={mode === 'merge'} onSelect={() => setMode('merge')} dataAttrs={{ 'data-sync-match-mode': 'merge' }}>
                <span className="text-ui text-text">Merge</span>
                <span className="block text-meta text-muted">What you changed on this device is kept and added to {target}. The newest version of each item wins{from ? `, and what only came here with ${from} stays with ${from}` : ''}.</span>
              </Radio>
              <Radio checked={mode === 'replace'} onSelect={() => setMode('replace')} dataAttrs={{ 'data-sync-match-mode': 'replace' }}>
                <span className="text-ui text-text">Replace with synced</span>
                <span className="block text-meta text-muted">The folder gets exactly what {target} has in the sync. Nothing of this device is added to it.</span>
              </Radio>
            </RadioGroup>
          </>
        )}
        {lines.length > 0 && (
          <div className="grid gap-1" data-sync-match-uses>
            <span className="text-ui font-semibold text-text">Schedules, triggers and queued prompts</span>
            {lines.map((line) => (
              <span key={line} className="text-ui text-muted">
                {line}
              </span>
            ))}
          </div>
        )}
        {preview && pick !== 'none' && <p className="text-meta text-muted">Seshboard backs up this folder’s synced files first.</p>}
      </div>
    </Dialog>
  );
}

/** Joining: what each profile of this device stands for, picked before the first sync. */
export function JoinProfiles({ info, picks, onChange }: { info: SyncProfilesInfo; picks: Record<string, JoinPick>; onChange(picks: Record<string, JoinPick>): void }) {
  const here = info.devices.find((d) => d.thisDevice);
  return (
    <ul className="grid gap-2" data-sync-join-profiles>
      {(here?.profiles ?? []).map((p) => {
        const choice = picks[p.profileId] ?? { pick: '' as const, name: p.name };
        const sharedId = choice.pick.startsWith('shared:') ? choice.pick.slice(7) : null;
        const warning = sharedId ? otherAccount(info, p, sharedId) : null;
        const same = sharedId ? info.suggestions.find((s) => s.profileId === p.profileId && s.sharedId === sharedId && s.why === 'account') : undefined;
        const set = (next: Partial<JoinPick>) => onChange({ ...picks, [p.profileId]: { ...choice, ...next } });
        return (
          <li key={p.profileId} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 rounded-lg bg-text/6 px-3 py-2" data-sync-join-profile={p.profileId}>
            <span className="min-w-40 flex-1">
              <span className="block truncate text-ui text-text">
                {p.name} <span className="text-muted">· {TOOL_NAME[p.tool]}</span>
              </span>
              <span className="block truncate font-mono text-meta text-muted">{p.folder}</span>
              {p.account && <span className="block truncate text-meta text-muted">{p.account}</span>}
            </span>
            <span className="grid w-60 max-w-full justify-items-start gap-1">
              <Select<MatchPick> label={`The shared profile ${p.name} stands for`} value={choice.pick} placeholder="Pick one…" options={matchOptions(info, p, new Map())} onChange={(pick) => set({ pick })} menuWidth={210} className={`${FIELD} h-7 w-full px-2.5 text-ui`} dataAttrs={{ 'data-sync-join-select': p.profileId }} />
              {choice.pick === 'new' && <input className={`${FIELD} h-7 w-full px-2.5 text-ui`} value={choice.name} maxLength={60} aria-label={`Name of the new shared profile for ${p.name}`} onChange={(e) => set({ name: e.target.value })} data-sync-join-name={p.profileId} />}
              {warning ? <span className="text-meta text-caution">{warning}</span> : same ? <span className="text-meta text-muted">Same account{same.device ? ` as on ${same.device}` : ''}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
