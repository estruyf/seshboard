import { Check, CircleAlert, GitBranch, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SyncGitCheck, SyncLinesInfo, SyncPreview, SyncProfilesInfo, SyncProject, SyncUnlock, SyncWhatInfo } from '@seshboard/protocol/client';
import { useSync } from '../../state/syncStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { NewPassphrase, NO_EDITS, passphraseReady, ProfilesEditor, UnlockFields, WhatEditor, whatTotal, type ProfileEdits, type WhatEdits } from './syncEditors.tsx';
import { copiedText } from './SyncLines.tsx';
import { JoinProfiles, PreviewCounts } from './SyncProfiles.tsx';
import { ChooseClone, message, ProjectFixActions, RecoveryKeyBox, SyncRow, usePathText, useSyncClient } from './syncParts.tsx';
import { firstJoin, joinModes, joinOptions, lineNames, type JoinLines } from '../../state/syncLines.ts';
import { firstPicks, picksToNames, type JoinPick } from '../../state/syncProfiles.ts';
import { passphraseStrength } from '../../state/syncView.ts';
import { reportAppSettings } from '../../state/useSyncSync.ts';

const CREATE_STEPS = ['Where', 'This device', 'What', 'Projects', 'Protect', 'Review'] as const;
const JOIN_STEPS = ['Where and unlock', 'Profiles and first sync', 'Projects'] as const;

/** A line of the repository check: a tick, a cross or a spinner, and what it found. */
function CheckLine({ ok, title, detail }: { ok: boolean | null; title: string; detail?: string }) {
  return (
    <li className="flex items-start gap-2">
      {ok === null ? <Loader2 size={13} className="mt-0.5 animate-spin text-muted" aria-hidden /> : ok ? <Check size={13} className="mt-0.5 text-ok" aria-hidden /> : <CircleAlert size={13} className="mt-0.5 text-error" aria-hidden />}
      <span>
        <span className="block text-ui text-text">{title}</span>
        {detail && <span className="block text-meta text-muted">{detail}</span>}
      </span>
    </li>
  );
}

/**
 * Set up sync (docs/device-sync.md): on the first device Where, This device, What, Projects, Protect, Review; a repo
 * that already has sync data switches to joining it (Where and unlock, Profiles and first sync, Projects). Git only:
 * the Folder backend isn't offered yet.
 */
export function SyncSetup({ onClose }: { onClose(): void }) {
  const client = useSyncClient();
  const status = useSync((s) => s.status);
  const pathText = usePathText();
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState('');
  const [check, setCheck] = useState<SyncGitCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [deviceName, setDeviceName] = useState(status?.deviceName ?? '');
  const [info, setInfo] = useState<SyncWhatInfo | null>(null);
  const [what, setWhat] = useState<WhatEdits>(NO_EDITS);
  const [profiles, setProfiles] = useState<ProfileEdits>({});
  const [projects, setProjects] = useState<SyncProject[] | null>(null);
  const [noRemote, setNoRemote] = useState<Record<string, 'local' | 'sync'>>({});
  const [clones, setClones] = useState<Record<string, string>>({});
  const [encrypt, setEncrypt] = useState(false);
  const [passphrase, setPassphrase] = useState({ first: '', second: '' });
  const [recoveryKey, setRecoveryKey] = useState<{ key: string; for: string } | null>(null);
  const [savedKey, setSavedKey] = useState(false);
  const [unlock, setUnlock] = useState<SyncUnlock>({ passphrase: '' });
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  // Joining: the shared profiles of that sync, and what each profile here stands for.
  const [matches, setMatches] = useState<SyncProfilesInfo | null>(null);
  const [picks, setPicks] = useState<Record<string, JoinPick>>({});
  // Joining: how Seshboard's own lines sync here, and what another device keeps as its own.
  const [lines, setLines] = useState<SyncLinesInfo | null>(null);
  const [linesFrom, setLinesFrom] = useState<JoinLines>('shared');
  const [copied, setCopied] = useState<{ ok: boolean; text: string } | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const checked = useRef('');

  const join = !!check?.hasSync;
  // Projects is a step only when a project needs a choice (two clones, or no remote): the rest match by their remote.
  const [projectsStep, setProjectsStep] = useState(false);
  const projectsNeedYou = projects === null || projectsStep || projects.some((p) => p.state === 'choose' || p.state === 'noRemote');
  const steps: readonly string[] = join ? JOIN_STEPS : CREATE_STEPS.filter((name) => name !== 'Projects' || projectsNeedYou);
  const current = steps[step];
  const mustEncrypt = check?.visibility === 'public';
  const backend = { kind: 'git' as const, url: url.trim() };

  useEffect(() => {
    void reportAppSettings(client ?? null).then(() => client?.call('sync.what', {})).then((info) => info && setInfo(info), () => {});
    // Early, so the steps know whether Projects needs you before you get there.
    void client?.call('sync.projects', { scan: true }).then((r) => setProjects((now) => now ?? r.projects), () => {});
  }, [client]);

  const runCheck = async () => {
    const target = url.trim();
    if (!client || !target || checked.current === target) return;
    checked.current = target;
    setChecking(true);
    setCheck(null);
    setError(null);
    try {
      const result = await client.call('sync.checkGit', { url: target });
      if (checked.current === target) setCheck(result);
    } catch (e) {
      setError(message(e));
    } finally {
      setChecking(false);
    }
  };
  // A moment after typing stops.
  useEffect(() => {
    if (!url.trim()) return;
    const timer = setTimeout(() => void runCheck(), 700);
    return () => clearTimeout(timer);
  }, [url, client]);
  // A public repo only with encryption on.
  useEffect(() => {
    if (mustEncrypt) setEncrypt(true);
  }, [mustEncrypt]);

  const work = async (label: string, fn: () => Promise<void>) => {
    if (!client || busy) return;
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const loadProjects = (scan: boolean) => work('projects', async () => setProjects((await client!.call('sync.projects', { scan })).projects));
  const goTo = (next: number) => {
    setError(null);
    setStep(next);
    if (!join && steps[next] === 'Projects') {
      // Once shown, it stays a step, so Back and the step numbers don't shift under you.
      setProjectsStep(true);
      if (projects === null) void loadProjects(true);
    }
  };

  /** Saves the choices of the steps before Start syncing (or Join): what, profiles and the projects' links. */
  const saveChoices = async () => {
    await client!.call('sync.setWhat', { ...what, profiles });
    for (const [projectId, path] of Object.entries(clones)) await client!.call('sync.linkProject', { projectId, path });
    for (const [path, choice] of Object.entries(noRemote)) if (choice === 'sync') await client!.call('sync.syncWithoutRemote', { path });
  };

  const start = () =>
    work('start', async () => {
      await saveChoices();
      const result = await client!.call('sync.setUp', { backend, deviceName: deviceName.trim() || undefined, mode: 'merge', encryption: encrypt ? { passphrase: passphrase.first } : null, unlock: null });
      useSync.getState().setStatus(result.status);
      onClose();
    });
  const previewJoin = () =>
    work('preview', async () => {
      const at = { join: { backend, unlock: check?.encrypted ? unlock : null } };
      const found = await client!.call('sync.profiles', at);
      const own = await client!.call('sync.lines', at);
      setLines(own);
      setLinesFrom(firstJoin(own));
      setMatches(found);
      setPicks(firstPicks(found));
      setPreview(null);
      goTo(1);
    });
  const picked = matches ? picksToNames(matches, picks) : null;
  const pickedKey = picked && !picked.problem ? JSON.stringify(picked.names) : null;
  const chosen = lines ? joinModes(lines, linesFrom) : null;
  // What the first sync would do, again with each change of a match or of where Seshboard's settings come from.
  useEffect(() => {
    setPreview(null);
    if (!client || !pickedKey) return;
    let stale = false;
    const timer = setTimeout(() => {
      void client.call('sync.preview', { backend, unlock: check?.encrypted ? unlock : null, profiles: JSON.parse(pickedKey) as Record<string, string | null>, modes: chosen?.modes }).then((p) => stale || (setPreview(p), setError(null)), (e: Error) => stale || setError(e.message));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [client, pickedKey, lines, linesFrom]);
  const joinNow = () =>
    work('join', async () => {
      await client!.call('sync.setWhat', { profiles: picked!.names, modes: chosen?.modes });
      const result = await client!.call('sync.setUp', { backend, deviceName: deviceName.trim() || undefined, mode, encryption: null, unlock: check?.encrypted ? unlock : null });
      useSync.getState().setStatus(result.status);
      if (chosen?.copy) {
        // The device has joined by now: a copy that fails doesn't undo that, and can be done again later.
        await client!.call('sync.copyOwn', chosen.copy).then(
          (r) => setCopied({ ok: true, text: copiedText(r.copied, r.waiting) }),
          (e) => setCopied({ ok: false, text: `The settings were not copied: ${message(e)} Copy them later under Shared or own.` }),
        );
      }
      setProjects((await client!.call('sync.projects', { scan: false })).projects);
      goTo(2);
    });
  const makeKey = () =>
    work('key', async () => {
      const { recoveryKey: key } = await client!.call('sync.prepareEncryption', { passphrase: passphrase.first });
      setRecoveryKey({ key, for: passphrase.first });
      setSavedKey(false);
    });

  const keyReady = !encrypt || (passphraseReady(passphrase) && recoveryKey?.for === passphrase.first && savedKey);
  const whereReady = !!check?.reachable && (join ? !check.problem || check.encrypted : check.empty || check.hasSync) && !(check.problem && !mustEncrypt && !join);
  const unlockReady = !check?.encrypted || ('passphrase' in unlock ? unlock.passphrase : unlock.recoveryKey).trim().length > 0;

  // The primary action of each step.
  const primary: { label: string; busyLabel: string; run(): void; ready: boolean; attr: `data-${string}` } = join
    ? step === 0
      ? { label: 'Continue', busyLabel: 'Opening…', run: () => void previewJoin(), ready: whereReady && unlockReady, attr: 'data-sync-setup-continue' }
      : step === 1
        ? { label: 'Join', busyLabel: 'Joining…', run: () => void joinNow(), ready: !!preview && !!picked && !picked.problem, attr: 'data-sync-join' }
        : { label: 'Done', busyLabel: 'Done', run: onClose, ready: true, attr: 'data-sync-setup-done' }
    : step < steps.length - 1
      ? { label: 'Continue', busyLabel: 'Continue', run: () => goTo(step + 1), ready: current === 'Where' ? whereReady : current === 'Protect' ? keyReady && (!mustEncrypt || encrypt) : true, attr: 'data-sync-setup-continue' }
      : { label: 'Start syncing', busyLabel: 'Starting…', run: () => void start(), ready: true, attr: 'data-sync-start' };

  const where = (
    <div className="grid gap-4" data-sync-step="where">
      <label className="grid gap-1">
        <span className="text-ui font-semibold text-text">Private Git repo</span>
        <input
          autoFocus
          className={`${FIELD} h-8 px-2.5 font-mono text-ui`}
          value={url}
          placeholder="git@github.com:you/agent-sync.git"
          spellCheck={false}
          onChange={(e) => {
            setUrl(e.target.value);
            setCheck(null);
          }}
          onBlur={() => void runCheck()}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void runCheck())}
          data-sync-url
        />
      </label>
      {(checking || check) && (
        <ul className="grid gap-2 rounded-lg bg-text/6 p-3" data-sync-check={checking ? 'checking' : check?.reachable ? 'ok' : 'failed'}>
          {checking || !check ? (
            <CheckLine ok={null} title="Checking the repo with your Git login…" />
          ) : !check.reachable ? (
            <CheckLine ok={false} title="Can't reach it" detail={check.problem ?? undefined} />
          ) : (
            <>
              <CheckLine ok title="Reachable" detail="With your own Git login" />
              {check.visibility === 'public' ? (
                <CheckLine ok={join ? check.encrypted : false} title="Public" detail={join ? (check.encrypted ? 'Its sync data is encrypted' : 'Its sync data is not encrypted: use a private repo') : 'Anyone can read it. Sync goes on only with encryption on.'} />
              ) : (
                <CheckLine ok title={check.visibility === 'private' ? 'Private' : check.visibility === 'local' ? 'On this computer' : 'Not readable without your login'} detail={check.visibility === 'private' ? 'Only people you let in can read it' : undefined} />
              )}
              {check.hasSync ? (
                <CheckLine ok title="This repo already has sync data" detail="Join it, and this device gets the same setup as your other devices." />
              ) : check.empty ? (
                <CheckLine ok title="Empty repo" detail="This device sends its setup first." />
              ) : (
                <CheckLine ok={false} title="It has other files in it" detail="Use an empty repo for sync." />
              )}
            </>
          )}
        </ul>
      )}
      {join && check?.encrypted && (
        <div className="grid gap-1">
          <UnlockFields value={unlock} onChange={setUnlock} />
          <p className="text-meta text-muted">Each device asks for it once, and keeps the key in its keychain.</p>
        </div>
      )}
      {join && (
        <label className="grid gap-1">
          <span className="text-ui text-text">Name this device</span>
          <input className={`${FIELD} h-7 px-2.5 text-ui`} value={deviceName} maxLength={60} onChange={(e) => setDeviceName(e.target.value)} data-sync-device-name />
        </label>
      )}
      <p className="text-meta text-muted">Seshboard uses your own Git login: your SSH key, gh, or Git's credential helper. It never stores a token. A public repo is refused unless you turn on encryption.</p>
    </div>
  );

  const thisDevice = (
    <div className="grid gap-4" data-sync-step="device">
      <label className="grid gap-1">
        <span className="text-ui font-semibold text-text">Name this device</span>
        <input autoFocus className={`${FIELD} h-7 px-2.5 text-ui`} value={deviceName} maxLength={60} onChange={(e) => setDeviceName(e.target.value)} data-sync-device-name />
        <span className="text-meta text-muted">Other devices show this name in their activity: "Kept {deviceName.trim() || 'this device'}'s newer settings.json."</span>
      </label>
      <div className="grid gap-1.5">
        <span className="text-ui font-semibold text-text">Profiles to sync</span>
        <span className="text-meta text-muted">Each profile has its own folder and login. Another device picks which of its profiles stands for each name under Sync as. A Codex profile only ever matches a Codex profile.</span>
        {info ? <ProfilesEditor info={info} edits={profiles} onChange={setProfiles} /> : <p className="text-ui text-muted">Reading your profiles…</p>}
      </div>
    </div>
  );

  const projectsList = (firstDevice: boolean) => {
    if (!projects) return <p className="text-ui text-muted">Looking at your projects…</p>;
    const matched = projects.filter((p) => p.state === 'linked');
    const choose = projects.filter((p) => p.state === 'choose');
    // An ignored project is `notHere` with a link (`how` set): it leaves the list, as in Settings › Sync and backup.
    const missing = projects.filter((p) => (p.state === 'notHere' && p.how === null) || p.state === 'moved');
    const loose = projects.filter((p) => p.state === 'noRemote');
    return (
      <div className="grid gap-4" data-sync-step="projects">
        <p className="text-ui text-muted" data-sync-setup-matched={matched.length}>
          {matched.length === 1 ? '1 project matches by its Git remote' : `${matched.length} projects match by their Git remote`}, with nothing to do. Each device keeps its own paths, and paths never sync.
        </p>
        {choose.length > 0 && (
          <Group title="Two clones of one repo">
            {choose.map((p) =>
              firstDevice ? (
                <li key={p.projectId} className="grid gap-1.5 rounded-lg px-2 py-1.5">
                  <span className="text-ui text-text">
                    {p.label} is in {p.candidates.length} folders. Which one is the project?
                  </span>
                  <RadioGroup label={`The folder of ${p.label}`} className="grid gap-1.5 pl-1">
                    {p.candidates.map((path) => (
                      <Radio key={path} checked={clones[p.projectId] === path} onSelect={() => setClones({ ...clones, [p.projectId]: path })} dataAttrs={{ 'data-sync-clone-choice': path }}>
                        <span className="font-mono text-ui">{pathText(path)}</span>
                      </Radio>
                    ))}
                  </RadioGroup>
                </li>
              ) : (
                <SyncRow key={p.projectId} title={p.label} detail={`${p.projectId} is in ${p.candidates.length} folders here`} actions={<ChooseClone project={p} client={client} onChanged={() => void loadProjects(false)} />} />
              ),
            )}
          </Group>
        )}
        {!firstDevice && missing.length > 0 && (
          <Group title="Not on this device">
            {missing.map((p) => (
              <SyncRow key={p.projectId} attr={{ 'data-sync-setup-missing': p.projectId }} title={p.label} detail={p.projectId.startsWith('local:') ? 'No remote, synced from another device. Pick its folder, or leave it.' : p.projectId} actions={<ProjectFixActions project={p} client={client} onChanged={() => void loadProjects(false)} />} />
            ))}
          </Group>
        )}
        {loose.length > 0 && (
          <Group title="No remote">
            {loose.map((p) => (
              <SyncRow
                key={p.path!}
                title={p.path ? pathText(p.path) : p.label}
                detail="Without a remote, you link it by hand on every other device."
                actions={
                  <Select<'local' | 'sync'>
                    label={`What to do with ${p.label}`}
                    value={noRemote[p.path!] ?? 'local'}
                    onChange={(choice) => setNoRemote({ ...noRemote, [p.path!]: choice })}
                    options={[
                      { value: 'local', label: 'Keep on this device' },
                      { value: 'sync', label: 'Sync, link by hand' },
                    ]}
                    dataAttrs={{ 'data-sync-no-remote': p.path! }}
                  />
                }
              />
            ))}
          </Group>
        )}
        {!firstDevice && <p className="text-meta text-muted">You can match the rest later in Settings › Sync and backup. Their memory waits in the sync.</p>}
      </div>
    );
  };

  const strength = passphraseStrength(passphrase.first);
  const protect = (
    <div className="grid gap-4" data-sync-step="protect">
      <label className="flex cursor-pointer items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-ui font-semibold text-text">Encrypt sync data</span>
          <span className="block text-meta text-muted">
            {mustEncrypt ? 'Your repo is public, so encryption must be on.' : 'Your repo is private, so this is optional.'} With encryption on, the repo only sees random file names and encrypted files.
          </span>
        </span>
        <Switch checked={encrypt || mustEncrypt} disabled={mustEncrypt} label="Encrypt sync data" onChange={setEncrypt} dataAttrs={{ 'data-sync-encrypt': true }} />
      </label>
      {(encrypt || mustEncrypt) && (
        <>
          <NewPassphrase
            value={passphrase}
            onChange={(next) => {
              setPassphrase(next);
              if (!encrypt) setEncrypt(true);
            }}
          />
          {passphrase.first.length > 0 && <p className={`text-meta ${strength.ok ? 'text-muted' : 'text-error'}`}>{strength.label}</p>}
          <div className="grid gap-2">
            <span className="text-ui font-semibold text-text">Recovery key</span>
            <span className="text-meta text-muted">If you forget the passphrase, this key opens the sync data instead. You only see it now.</span>
            {recoveryKey && recoveryKey.for === passphrase.first ? (
              <>
                <RecoveryKeyBox recoveryKey={recoveryKey.key} />
                <Checkbox checked={savedKey} onChange={setSavedKey} dataAttrs={{ 'data-sync-key-saved': true }}>
                  <span className="text-ui text-text">I saved the recovery key somewhere safe</span>
                </Checkbox>
              </>
            ) : (
              <Button className="justify-self-start" disabled={!passphraseReady(passphrase) || busy !== null} aria-busy={busy === 'key'} onClick={() => void makeKey()} data-sync-make-key>
                {busy === 'key' ? 'Making the key…' : 'Make the recovery key'}
              </Button>
            )}
          </div>
          <p className="text-meta text-muted">Seshboard keeps the key in the keychain on each device. If you lose the passphrase and the recovery key, nobody can open the sync data, not even Seshboard.</p>
        </>
      )}
    </div>
  );

  const review = (
    <div className="grid gap-4" data-sync-step="review">
      <ul className="grid gap-0.5">
        {[
          { label: 'Where', value: url.trim(), detail: `${check?.visibility === 'public' ? 'Public Git repo, encrypted' : 'Private Git repo, your own Git login'}. Seshboard's clone goes in ${status ? pathText(status.cloneDir) : '~/.seshboard/sync'}.` },
          { label: 'This device', value: deviceName.trim() || status?.deviceName || 'This device', detail: info ? `${info.profiles.filter((p) => p.provider !== 'antigravity' && p.provider !== 'vibe' && (p.profileId in profiles ? profiles[p.profileId] : p.syncAs) !== null).length} profiles` : '' },
          { label: 'What', value: info ? whatTotal(info, what) : '', detail: info && info.held.length ? `${info.held.length} held back for a token` : 'Nothing held back' },
          {
            label: 'Projects',
            value: projects ? `${projects.filter((p) => p.state === 'linked').length + Object.keys(clones).length} matched by their Git remote` : '',
            detail: Object.values(noRemote).filter((c) => c === 'sync').length ? 'Some without a remote, linked by hand elsewhere' : 'Each device keeps its own paths.',
          },
          { label: 'Protect', value: encrypt ? 'Encrypted' : 'Not encrypted', detail: encrypt ? 'Recovery key saved' : 'The repo can read your setup' },
        ].map((row) => (
          <SyncRow
            key={row.label}
            title={
              <span>
                <span className="text-muted">{row.label}: </span>
                {row.value}
              </span>
            }
            detail={row.detail}
            actions={
              steps.includes(row.label) ? (
                <Button size="sm" variant="quiet" aria-label={`Change ${row.label.toLowerCase()}`} onClick={() => goTo(steps.indexOf(row.label))}>
                  Change
                </Button>
              ) : undefined
            }
          />
        ))}
      </ul>
      <div className="grid gap-1 rounded-lg bg-text/6 p-3 text-ui text-muted">
        <span className="font-semibold text-text">What happens next</span>
        <span>Seshboard writes your setup to its own clone, outside ~/.claude, and pushes it.</span>
        <span>After that, it syncs a few seconds after each change, at launch, after sleep and before a session starts.</span>
        <span>Git conflicts never reach you. The newest version of an item wins, and the other stays in history.</span>
      </div>
    </div>
  );

  const firstSync = matches && (
    <div className="grid gap-4" data-sync-step="first-sync">
      <div className="grid gap-1.5">
        <span className="text-ui font-semibold text-text">Match the profiles</span>
        <span className="text-meta text-muted">Which shared profile each profile of this device stands for. The same folder can hold another account here than on your other devices.</span>
        <JoinProfiles info={matches} picks={picks} onChange={setPicks} />
        {picked?.problem && <span className="text-meta text-caution" data-sync-join-problem>{picked.problem}</span>}
      </div>
      {lines && chosen && (
        <div className="grid gap-1.5" data-sync-join-lines={linesFrom}>
          <span className="text-ui font-semibold text-text">Seshboard’s own settings</span>
          <span className="text-meta text-muted">Preferences, schedules, triggers, your canvases, memory and the rest. You can change each one later under Shared or own.</span>
          <Select<JoinLines> label="Where Seshboard’s own settings come from" value={linesFrom} options={joinOptions(lines)} onChange={setLinesFrom} className={`${FIELD} h-7 w-full max-w-80 px-2.5 text-ui`} menuWidth={320} dataAttrs={{ 'data-sync-join-from': true }} />
          {chosen.copy && <span className="text-meta text-muted">Copies {lineNames(lines, chosen.copy.lines)}.{chosen.copy.lines.includes('seshboard:schedule') ? ' Schedules come in paused.' : ''} The other settings are Shared.</span>}
        </div>
      )}
      {matches.devices.length > 1 && <p className="text-meta text-muted">In this sync: {matches.devices.filter((d) => !d.thisDevice).map((d) => d.name).join(', ')}.</p>}
      {!preview && !picked?.problem && <p className="text-ui text-muted">Comparing this device with the sync…</p>}
      {preview && <div className="grid gap-2">
        <span className="text-ui font-semibold text-text">{preview.different.length + preview.onlyHere.length > 0 ? 'This device has its own setup' : 'Nothing here clashes with the sync'}</span>
        <PreviewCounts
          counts={[
            { n: preview.different.length, label: 'Different', detail: 'on both sides' },
            { n: preview.incoming.length, label: 'New', detail: 'from the sync' },
            { n: preview.onlyHere.length, label: 'Only here', detail: 'on this device' },
            { n: preview.same.length, label: 'Same', detail: 'nothing to do' },
          ]}
        />
        {preview.different.length > 0 && (
          <ul className="grid gap-0.5">
            {preview.different.slice(0, 8).map((d) => (
              <SyncRow key={d.id} title={d.label} detail={mode === 'replace' ? 'The synced version replaces yours' : d.newer === 'merged' ? 'Merged: both sides kept, key by key; where both changed a setting, the newer file’s value' : d.newer === 'here' ? 'Yours is newer: it is kept and synced' : 'The synced version replaces yours, which stays in history'} />
            ))}
          </ul>
        )}
      </div>}
      <RadioGroup label="How to start" className="grid gap-2">
        <Radio checked={mode === 'merge'} onSelect={() => setMode('merge')} dataAttrs={{ 'data-sync-mode': 'merge' }}>
          <span className="text-ui text-text">Merge</span>
          <span className="block text-meta text-muted">The newest version of each item wins, and Seshboard's preferences and themes come from the sync. Things only on this device are kept and synced.</span>
        </Radio>
        <Radio checked={mode === 'replace'} onSelect={() => setMode('replace')} dataAttrs={{ 'data-sync-mode': 'replace' }}>
          <span className="text-ui text-text">Replace with synced</span>
          <span className="block text-meta text-muted">This device's setup goes to a backup first, then it matches the sync.</span>
        </Radio>
      </RadioGroup>
    </div>
  );

  const createBody: Record<string, () => ReactNode> = {
    Where: () => where,
    'This device': () => thisDevice,
    What: () => (info ? <WhatEditor info={info} edits={what} onChange={setWhat} /> : <p className="text-ui text-muted">Counting what is here…</p>),
    Projects: () => projectsList(true),
    Protect: () => protect,
    Review: () => review,
  };
  const body: ReactNode = join ? [where, firstSync, projectsList(false)][step] : createBody[current ?? '']?.();

  return (
    <Dialog
      title={join ? 'Join sync' : 'Set up sync'}
      subtitle={`Step ${step + 1} of ${steps.length}`}
      icon={<GitBranch size={15} className="text-accent-ink" aria-hidden />}
      width="lg"
      placement="top"
      dismissable={false}
      onClose={onClose}
      onSubmit={() => primary.ready && !busy && primary.run()}
      data-sync-setup-dialog={join ? 'join' : 'create'}
      data-sync-setup-step={steps[step]}
      data-sync-projects-ready={projects !== null}
      footerStart={
        error ? (
          <span role="alert" className="min-w-0 text-ui text-error" data-sync-setup-error>
            {error}
          </span>
        ) : !join && current === 'What' && info ? (
          <span className="text-ui text-muted">{whatTotal(info, what)}</span>
        ) : !join && current === 'Protect' && encrypt && !keyReady ? (
          <span className="text-ui text-muted">Tick the box to go on.</span>
        ) : undefined
      }
      footer={
        <>
          {!(join && step === 2) && <Button onClick={onClose}>Cancel</Button>}
          {step > 0 && !(join && step === 2) && (
            <Button onClick={() => goTo(step - 1)} disabled={busy !== null} data-sync-setup-back>
              Back
            </Button>
          )}
          <Button variant="primary" kbd="mod+enter" disabled={!primary.ready || busy !== null || !client} aria-busy={busy !== null && busy !== 'projects'} onClick={primary.run} {...{ [primary.attr]: true }}>
            {busy && busy !== 'projects' && busy !== 'key' ? primary.busyLabel : primary.label}
          </Button>
        </>
      }
    >
      <ol className="mb-4 flex flex-wrap gap-x-4 gap-y-1" aria-label="Steps">
        {steps.map((name, index) => (
          <li key={name} aria-current={index === step ? 'step' : undefined} className={`flex items-center gap-1.5 text-ui ${index === step ? 'font-semibold text-text' : index < step ? 'text-muted' : 'text-faint'}`}>
            <span className={`flex size-4.5 items-center justify-center rounded-full text-meta ${index === step ? 'bg-accent text-on-accent' : 'bg-text/10'}`}>{index < step ? <Check size={10} aria-hidden /> : index + 1}</span>
            {name}
          </li>
        ))}
      </ol>
      {mustEncrypt && step === 0 && !join && <Notice tone="caution" className="mb-3">This repo is public. You can use it only with encryption on: the next steps ask for a passphrase.</Notice>}
      {join && step === 2 && copied && <Notice tone={copied.ok ? 'info' : 'error'} className="mb-3" data-sync-join-copied>{copied.text}</Notice>}
      {body}
    </Dialog>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-meta font-semibold tracking-wide text-faint uppercase">{title}</span>
      <ul className="grid gap-0.5">{children}</ul>
    </div>
  );
}

