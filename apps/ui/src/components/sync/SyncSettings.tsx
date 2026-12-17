import { fileManagerName } from '../../lib/platform.ts';
import { Brain, FolderGit2, FolderSearch, KeyRound, Laptop, MoreHorizontal, Pencil, RefreshCw, RotateCcw, Settings2, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Menu } from '../Menu.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SyncActivityEntry, SyncDevice, SyncIssue, SyncLinesInfo, SyncProject, SyncStatus } from '@seshboard/protocol/client';
import { useMinute } from '../focus/useMinute.ts';
import { restartIdleForSync, useSync, type SyncTab } from '../../state/syncStore.ts';
import { deviceDetail, isProjectIgnored, isProjectToFix, NO_SETTLING, projectStateText, settleHide, settlePrune, settleRestore, statusLine, syncedAgo, visibleIssues, type IssueSettling } from '../../state/syncView.ts';
import { Button } from '../ui/Button.tsx';
import { openUpcoming } from '../../state/upcomingStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Notice } from '../ui/Notice.tsx';
import { SyncDialogs } from './SyncDialogs.tsx';
import { OwnOffer, SyncLines, useSyncLines } from './SyncLines.tsx';
import { SyncProfiles, useSyncProfiles } from './SyncProfiles.tsx';
import { ChooseClone, message, ProjectFixActions, SyncBlock, SyncRow, useSyncClient, usePathText, type IssueSettle, type SyncClient } from './syncParts.tsx';

/** What sync covers, for the page while it is off (the design's four points). */
const POINTS = [
  { icon: Settings2, title: 'Settings and instructions', detail: "settings.json, CLAUDE.md, AGENTS.md, rules, skills, agents, commands, and Seshboard's own settings." },
  { icon: Brain, title: 'Memory, for every project', detail: "Your personal memory and each project's memory, for Claude Code and Codex." },
  { icon: FolderGit2, title: 'Projects follow their Git remote', detail: 'The same repo can live in another folder on each device. Paths never sync.' },
  { icon: KeyRound, title: 'Logins and tokens stay here', detail: 'Never synced: your logins, ~/.claude.json, transcripts, tokens in MCP settings.' },
];

/**
 * Settings › Sync and backup (docs/device-sync.md): while off, what sync does and Set up sync…; while on, the status with Sync
 * now on top, and a list on the left of its parts: Overview (what needs you and the sync's settings), Profiles, Projects,
 * Devices and Activity, one at a time, so a long list never hides the rest.
 */
export function SyncSettings() {
  const status = useSync((s) => s.status);
  const error = useSync((s) => s.error);
  if (!status) return error ? <Notice tone="error">{error}</Notice> : <p className="py-6 text-ui text-muted">Checking…</p>;
  return (
    <>
      {status.state === 'off' ? <SyncOff /> : <SyncOn status={status} />}
      <SyncDialogs />
    </>
  );
}

function SyncOff() {
  const open = useSync((s) => s.open);
  return (
    <SyncBlock title="Sync" description="Keep your setup the same on every device: settings, instructions, skills and memory, for Claude Code, Codex and Copilot. Seshboard has no server. Your data goes to a private Git repo you pick." attr="data-sync-off">
      <ul className="grid gap-3 py-1 @min-[640px]:grid-cols-2">
        {POINTS.map(({ icon: Icon, title, detail }) => (
          <li key={title} className="flex gap-2.5 rounded-lg bg-text/6 px-3 py-2.5">
            <Icon size={15} className="mt-0.5 shrink-0 text-accent-ink" aria-hidden />
            <span>
              <span className="block text-ui font-semibold text-text">{title}</span>
              <span className="block text-meta text-muted">{detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => open('setup')} data-sync-setup>
          Set up sync…
        </Button>
        <span className="text-ui text-muted">Off. Nothing leaves this device.</span>
      </div>
    </SyncBlock>
  );
}

/** Devices, projects and activity, read again after each sync. */
function useSyncLists(client: SyncClient | null, status: SyncStatus) {
  const [devices, setDevices] = useState<SyncDevice[]>([]);
  const [projects, setProjects] = useState<SyncProject[]>([]);
  const [activity, setActivity] = useState<SyncActivityEntry[]>([]);
  const reload = useCallback(() => {
    if (!client) return;
    void client.call('sync.devices', {}).then((r) => setDevices(r.devices), () => {});
    void client.call('sync.projects', {}).then((r) => setProjects(r.projects), () => {});
    void client.call('sync.activity', { limit: 30 }).then((r) => setActivity(r.entries), () => {});
  }, [client]);
  useEffect(reload, [reload, status.lastSyncAt, status.state, status.issues.length]);
  return { devices, projects, activity, reload };
}

/**
 * The engine's issues without the projects a fix just went out for, so each Ignore takes effect at once: the engine's
 * status follows a moment later, and a failed fix brings its row back with the error.
 */
function useSettledIssues(issues: SyncIssue[]): { issues: SyncIssue[]; settle: IssueSettle } {
  const [settling, setSettling] = useState<IssueSettling>(NO_SETTLING);
  useEffect(() => setSettling((s) => settlePrune(s, issues)), [issues]);
  const settle = useMemo<IssueSettle>(
    () => ({
      hide: (projectId) => setSettling((s) => settleHide(s, projectId)),
      restore: (projectId, error) => setSettling((s) => settleRestore(s, projectId, error)),
      error: (projectId) => settling.errors.get(projectId) ?? null,
    }),
    [settling.errors],
  );
  return { issues: useMemo(() => visibleIssues(issues, settling), [issues, settling]), settle };
}

/** Project issues shown on the overview; the rest are one row that opens Projects. */
const PROJECT_ISSUES_SHOWN = 3;

/** What the Profiles part settles. */
const PROFILE_ISSUE_KINDS: ReadonlySet<SyncIssue['kind']> = new Set(['profileMatch', 'accountsDiffer', 'profileFolder', 'profileNotHere']);

const PROJECT_ISSUE_KINDS: ReadonlySet<SyncIssue['kind']> = new Set(['projectNotHere', 'projectMoved', 'chooseClone']);

function SyncOn({ status }: { status: SyncStatus }) {
  const client = useSyncClient();
  const now = useMinute();
  const { devices, projects, activity, reload } = useSyncLists(client, status);
  const { issues, settle } = useSettledIssues(status.issues);
  const profiles = useSyncProfiles(client, status);
  const lines = useSyncLines(client, status);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tab = useSync((s) => s.tab);
  const setTab = useSync((s) => s.setTab);
  // It opens on the overview the next time, unless a link asks for another part.
  useEffect(() => () => setTab('overview'), [setTab]);
  const pathText = usePathText();

  const syncNow = async () => {
    if (!client || syncing) return;
    setSyncing(true);
    setError(null);
    try {
      await client.call('sync.now', {});
    } catch (e) {
      setError(message(e));
    } finally {
      setSyncing(false);
      reload();
    }
  };
  const busy = syncing || status.state === 'syncing';
  const toFix = projects.filter(isProjectToFix);
  const profileIssues = issues.filter((i) => PROFILE_ISSUE_KINDS.has(i.kind)).length;
  const shared = profiles.info?.shared.length ?? 0;
  const tabs: Array<{ id: SyncTab; label: string; detail: string; tone?: string }> = [
    { id: 'overview', label: 'Overview', detail: issues.length ? `${issues.length} to fix` : 'Nothing to fix', tone: issues.length ? 'text-caution' : undefined },
    { id: 'lines', label: 'Shared or own', detail: lines.info ? `${lines.info.lines.filter((l) => l.mode === 'own').length || 'None'} on Own here` : '' },
    { id: 'profiles', label: 'Profiles', detail: profileIssues ? `${profileIssues} to fix` : profiles.info ? `${shared} shared` : '', tone: profileIssues ? 'text-caution' : undefined },
    { id: 'projects', label: 'Projects', detail: toFix.length ? `${toFix.length} not linked here` : `${projects.filter((p) => p.state === 'linked').length} matched`, tone: toFix.length ? 'text-caution' : undefined },
    { id: 'devices', label: 'Devices', detail: `${devices.length} ${devices.length === 1 ? 'device' : 'devices'}` },
    { id: 'activity', label: 'Activity', detail: activity[0] ? `Last ${syncedAgo(activity[0].at, now)}` : 'Nothing yet' },
  ];

  return (
    <>
      <SyncBlock
        title="Sync"
        attr="data-sync-on"
        description={
          <>
            <span data-sync-status={status.state} className={status.state === 'paused' ? 'text-error' : ''}>
              {statusLine(status, now)}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono text-meta" data-tooltip={status.cloneDir} data-sync-clone-dir>
                Clone: {pathText(status.cloneDir)}
              </span>
              <Button size="sm" variant="quiet" icon={<FolderSearch size={12} aria-hidden />} onClick={() => void client?.call('editors.open', { path: status.cloneDir, editorId: 'finder' }).catch((e: Error) => setError(e.message))} data-sync-show-clone>
                Show in {fileManagerName()}
              </Button>
            </span>
          </>
        }
        action={
          <Button variant="primary" icon={<RefreshCw size={13} className={busy ? 'animate-spin' : ''} aria-hidden />} disabled={busy || !client} aria-busy={busy} onClick={() => void syncNow()} data-sync-now>
            {busy ? 'Syncing…' : 'Sync now'}
          </Button>
        }
      >
        {error && (
          <Notice tone="error" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        )}
      </SyncBlock>

      <div className="@container pb-6">
        <div className="grid grid-cols-[180px_minmax(0,1fr)] items-start gap-6 @max-[640px]:grid-cols-1">
          <nav aria-label="Sync" className="grid gap-0.5 @max-[640px]:grid-cols-3 @max-[640px]:gap-1 @max-[460px]:grid-cols-3" data-sync-tabs>
            {tabs.map((t) => {
              const selected = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  aria-current={selected ? 'page' : undefined}
                  className={`grid rounded-md px-2.5 py-1.5 text-left ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}
                  data-sync-tab={t.id}
                >
                  <span className={`truncate text-ui text-text ${selected ? 'font-semibold' : ''}`}>{t.label}</span>
                  <span className={`truncate text-meta ${t.tone ?? 'text-muted'}`}>{t.detail}</span>
                </button>
              );
            })}
          </nav>
          <div className="min-w-0" data-sync-panel={tab}>
            {tab === 'overview' && <SyncOverview status={status} issues={issues} settle={settle} projects={projects} client={client} onChanged={reload} onShow={setTab} lines={lines.info} onLines={lines.reload} />}
            {tab === 'lines' && <SyncLines info={lines.info} error={lines.error} client={client} onChanged={lines.reload} />}
            {tab === 'profiles' && <SyncProfiles info={profiles.info} error={profiles.error} onChange={profiles.setInfo} />}
            {tab === 'projects' && <SyncProjects projects={projects} toFix={toFix} client={client} onChanged={reload} />}
            {tab === 'devices' && (
              <SyncBlock title="Devices" attr="data-sync-devices">
                <ul className="grid gap-0.5">
                  {devices.map((d) => (
                    <DeviceRow key={d.id} device={d} now={now} lastSyncAt={status.lastSyncAt} client={client} onChanged={reload} />
                  ))}
                </ul>
              </SyncBlock>
            )}
            {tab === 'activity' && (
              <SyncBlock title="Activity" attr="data-sync-activity">
                {activity.length === 0 ? (
                  <p className="text-ui text-muted">Nothing synced yet.</p>
                ) : (
                  <ul className="grid gap-0.5">
                    {activity.map((entry) => (
                      <ActivityRow key={entry.id} entry={entry} now={now} client={client} onChanged={reload} />
                    ))}
                  </ul>
                )}
              </SyncBlock>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** What needs you, the notices, and the settings of the sync: what to sync, profiles, encryption, turning it off. */
function SyncOverview({ status, issues, settle, projects, client, onChanged, onShow, lines, onLines }: { status: SyncStatus; issues: SyncIssue[]; settle: IssueSettle; projects: SyncProject[]; client: SyncClient | null; onChanged(): void; onShow(tab: SyncTab): void; lines: SyncLinesInfo | null; onLines(): void }) {
  const open = useSync((s) => s.open);
  const notices = useSync((s) => s.notices);
  const [restarting, setRestarting] = useState(false);
  return (
    <>
      {(status.state === 'paused' && status.lastError) || status.state === 'locked' || notices.size > 0 || issues.length > 0 ? (
        <section className="grid gap-3 pb-5">
          {status.state === 'paused' && status.lastError && <Notice tone="error">{status.lastError}</Notice>}
          {status.state === 'locked' && (
            <Notice tone="caution" icon={<KeyRound size={14} aria-hidden />} actions={<Button size="sm" variant="primary" onClick={() => open('unlock')} data-sync-unlock-open>Unlock…</Button>} data-sync-locked>
              This device doesn't have the key to the sync data any more. Enter the passphrase or the recovery key to go on.
            </Notice>
          )}
          {notices.size > 0 && (
            <Notice
              tone="info"
              actions={
                <Button
                  size="sm"
                  disabled={restarting}
                  aria-busy={restarting}
                  onClick={() => {
                    setRestarting(true);
                    void restartIdleForSync(client).finally(() => setRestarting(false));
                  }}
                  data-sync-restart-idle
                >
                  {restarting ? 'Restarting…' : 'Restart idle sessions'}
                </Button>
              }
              data-sync-restart-notice
            >
              New settings reached {notices.size} running {notices.size === 1 ? 'session' : 'sessions'}. {notices.size === 1 ? 'It uses' : 'They use'} them after a restart.
            </Notice>
          )}
          {issues.length > 0 && <IssueList issues={issues} settle={settle} projects={projects} client={client} onChanged={onChanged} onShow={onShow} />}
        </section>
      ) : (
        <p className="pb-5 text-ui text-muted" data-sync-all-good>
          Nothing to fix on this device.
        </p>
      )}

      <OwnOffer info={lines} client={client} onChanged={onLines} />

      <SyncBlock title="Settings" attr="data-sync-links">
        <ul className="grid gap-0.5">
          <SyncRow title="What to sync" detail="Each tool, and each part of it. Seshboard’s own settings can be shared, this device’s own, or off." actions={<Button size="sm" onClick={() => open('what')} data-sync-open-what>What to sync…</Button>} />
          <SyncRow
            title="Schedules"
            detail="Each one runs on one computer, the one it was made on. The others show it. Runs on in its editor moves it, or runs it on every computer."
            actions={<Button size="sm" onClick={() => openUpcoming({ kind: 'schedules' })} data-sync-schedules>Show schedules</Button>}
          />
          <SyncRow title="Shared or own" detail="How each device syncs Seshboard’s settings, and copying one device’s own to this one." actions={<Button size="sm" onClick={() => onShow('lines')} data-sync-open-lines>Shared or own…</Button>} />
          <SyncRow title="Profiles" detail="Which profile of each device stands for which shared one." actions={<Button size="sm" onClick={() => onShow('profiles')} data-sync-open-profiles>Profiles…</Button>} />
          {status.encrypted && (
            <>
              <SyncRow title="Passphrase" detail="The passphrase that opens the sync on a new device." actions={<Button size="sm" onClick={() => open('passphrase')} data-sync-open-passphrase>Change passphrase…</Button>} />
              <SyncRow title="Recovery key" detail="Opens the sync if you forget the passphrase." actions={<Button size="sm" onClick={() => open('recovery')} data-sync-open-recovery>Recovery key…</Button>} />
            </>
          )}
          <SyncRow title="Turn off sync" detail="This device stops syncing. The repo and your other devices keep everything." actions={<Button size="sm" variant="danger" onClick={() => open('turnOff')} data-sync-open-turn-off>Turn off sync…</Button>} />
        </ul>
      </SyncBlock>
    </>
  );
}

/** Projects: the ones to fix on this device first, with what fixes them; Show all lists every synced project. */
function SyncProjects({ projects, toFix, client, onChanged }: { projects: SyncProject[]; toFix: SyncProject[]; client: SyncClient | null; onChanged(): void }) {
  const [showAll, setShowAll] = useState(toFix.length === 0);
  const pathText = usePathText();
  const linked = projects.filter((p) => p.state === 'linked');
  const shown = showAll ? projects : toFix;
  return (
    <SyncBlock
      title="Projects"
      attr="data-sync-projects"
      description={`${linked.length} ${linked.length === 1 ? 'project' : 'projects'} matched on this device${toFix.length ? `, ${toFix.length} not linked here` : ''}`}
      action={
        projects.length > 0 &&
        toFix.length > 0 && (
          <Button size="sm" variant="quiet" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)} data-sync-projects-all>
            {showAll ? 'Show only to fix' : 'Show all'}
          </Button>
        )
      }
    >
      {shown.length === 0 ? (
        <p className="text-ui text-muted">No synced projects yet.</p>
      ) : (
        <ul className="grid gap-0.5">
          {shown.map((p) => (
            <SyncRow
              key={p.projectId || p.path || p.label}
              attr={{ 'data-sync-project': p.projectId || p.path || '' }}
              title={p.label}
              detail={[p.projectId && !p.projectId.startsWith('local:') ? p.projectId : null, p.path ? pathText(p.path) : null, projectStateText(p)].filter(Boolean).join(' · ')}
              actions={
                p.state === 'notHere' || p.state === 'moved' ? (
                  <ProjectFixActions project={p} client={client} onChanged={onChanged} ignore={!isProjectIgnored(p)} />
                ) : p.state === 'choose' ? (
                  <ChooseClone project={p} client={client} onChanged={onChanged} />
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
    </SyncBlock>
  );
}

/**
 * A device in Settings › Sync and backup: its name, OS and profiles, Seshboard's version, when it last synced, and the line saying
 * it needs an update. This device can be renamed; one that is gone can be taken out of the list (after a confirm).
 */
function DeviceRow({ device, now, lastSyncAt, client, onChanged }: { device: SyncDevice; now: number; lastSyncAt: number | null; client: SyncClient | null; onChanged(): void }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(device.name);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const synced = device.thisDevice && lastSyncAt ? lastSyncAt : device.lastSyncedAt;
  const rename = async () => {
    const next = name.trim();
    setRenaming(false);
    if (!client || !next || next === device.name) return setName(device.name);
    try {
      await client.call('sync.renameDevice', { name: next });
      onChanged();
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <SyncRow
      attr={{ 'data-sync-device': device.id }}
      title={
        renaming ? (
          <input
            autoFocus
            className={`${FIELD} h-7 w-full max-w-xs px-2.5 text-ui`}
            value={name}
            maxLength={60}
            aria-label="This device's name"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void rename();
              else if (e.key === 'Escape') {
                e.preventDefault();
                setName(device.name);
                setRenaming(false);
              }
            }}
            data-sync-device-name-field
          />
        ) : (
          <span className="flex items-center gap-1.5">
            <Laptop size={13} className="shrink-0 text-muted" aria-hidden />
            {device.name}
            {device.thisDevice && <span className="text-muted">(this device)</span>}
          </span>
        )
      }
      detail={
        <>
          <span className={device.needsUpdate ? 'text-caution' : ''} data-sync-device-detail>
            {deviceDetail(device)}
          </span>
          {error && <span className="block text-error">{error}</span>}
        </>
      }
      actions={
        <span className="flex items-center gap-2">
          <span className="text-right text-meta text-muted">
            <span className="block">Seshboard {device.appVersion}</span>
            <span className="block" data-sync-device-synced>
              {synced ? `Last synced ${syncedAgo(synced, now)}` : 'Not synced yet'}
            </span>
          </span>
          {device.thisDevice ? (
            <Button size="sm" variant="quiet" icon={<Pencil size={12} aria-hidden />} onClick={() => setRenaming(true)} data-sync-device-rename>
              Rename
            </Button>
          ) : (
            <Button
              size="sm"
              variant="quiet"
              iconOnly
              icon={<MoreHorizontal size={14} aria-hidden />}
              aria-label={`More for ${device.name}`}
              aria-haspopup="menu"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.right - 220, y: r.bottom + 4 });
              }}
              data-sync-device-menu={device.id}
            />
          )}
          {menu && (
            <Menu
              x={menu.x}
              y={menu.y}
              label={`${device.name} options`}
              onClose={() => setMenu(null)}
              entries={[{ label: 'Remove from the device list…', icon: <Trash2 size={13} aria-hidden />, danger: true, data: { 'data-sync-device-remove': device.id }, onSelect: () => setRemoving(true) }]}
            />
          )}
          {removing && (
            <ConfirmDialog
              title={`Remove ${device.name}?`}
              body={`${device.name} leaves the device list on every device. What it synced stays. If it syncs again, it comes back.`}
              confirmLabel="Remove"
              danger
              data={{ 'data-sync-device-remove-dialog': true }}
              onConfirm={async () => {
                if (!client) throw new Error('Not connected to the engine');
                await client.call('sync.removeDevice', { deviceId: device.id });
                onChanged();
              }}
              onClose={() => setRemoving(false)}
            />
          )}
        </span>
      }
    />
  );
}

/** Hits shown under a held item; the rest are counted. */
const HITS_SHOWN = 3;

/** Where a held item looks like it has a secret: each place opens in the editor at its line. */
function HeldHits({ hits, client }: { hits: NonNullable<SyncIssue['hits']>; client: SyncClient | null }) {
  const [error, setError] = useState<string | null>(null);
  const open = (hit: (typeof hits)[number]) => void client?.call('editors.open', { path: hit.path, line: hit.line }).then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <ul className="mt-1 grid gap-0.5" data-sync-held-hits={hits.length}>
      {hits.slice(0, HITS_SHOWN).map((hit) => (
        <li key={`${hit.path}:${hit.line}`} className="flex min-w-0 items-baseline gap-2">
          <button type="button" className="shrink-0 rounded font-mono text-meta text-link hover:underline" data-tooltip={`Open ${hit.path} at line ${hit.line}`} onClick={() => open(hit)} data-sync-held-hit={`${hit.file}:${hit.line}`}>
            {hit.file}:{hit.line}
          </button>
          <span className="min-w-0 truncate font-mono text-meta text-muted" data-tooltip={hit.label}>
            {hit.excerpt}
          </span>
        </li>
      ))}
      {hits.length > HITS_SHOWN && <li className="text-meta text-muted">and {hits.length - HITS_SHOWN} more</li>}
      {error && <li className="text-meta text-error">{error}</li>}
    </ul>
  );
}

/** Include in sync, for a held item that holds no secret after all: it syncs as it is, until it changes. */
function IncludeHeld({ itemId, label, client, onChanged }: { itemId: string; label: string; client: SyncClient | null; onChanged(): void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setAsking(true)} disabled={!client} data-sync-include-held={itemId}>
        Include in sync…
      </Button>
      {asking && (
        <ConfirmDialog
          title={`Include ${label} in sync?`}
          body="It goes to your sync repository as it is, and to your other devices. Do this only if what was found is not a real secret. If the file changes, sync asks again."
          confirmLabel="Include in sync"
          data={{ 'data-sync-include-held-dialog': true }}
          onConfirm={async () => {
            if (!client) throw new Error('Not connected to the engine');
            await client.call('sync.includeHeld', { itemId });
            onChanged();
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}

/**
 * Sync needs you, in Settings › Sync and backup: every issue with what fixes it. Projects not on this device show the first few;
 * the rest are one row that opens Projects, so a long list never pushes the rest of the page away.
 */
function IssueList({ issues, settle, projects, client, onChanged, onShow }: { issues: SyncIssue[]; settle: IssueSettle; projects: SyncProject[]; client: SyncClient | null; onChanged(): void; onShow(tab: SyncTab): void }) {
  const projectIssues = issues.filter((i) => PROJECT_ISSUE_KINDS.has(i.kind));
  const shown = [...issues.filter((i) => !PROJECT_ISSUE_KINDS.has(i.kind)), ...projectIssues.slice(0, PROJECT_ISSUES_SHOWN)];
  const more = projectIssues.length - PROJECT_ISSUES_SHOWN;
  return (
    <div className="grid gap-1 rounded-lg bg-caution/10 p-2" data-sync-issues={issues.length}>
      <p className="px-2 pt-1 text-ui font-semibold text-text">
        {issues.length} {issues.length === 1 ? 'thing' : 'things'} to fix on this device
      </p>
      <ul className="grid gap-0.5">
        {shown.map((issue) => {
          const project = issue.projectId ? projects.find((p) => p.projectId === issue.projectId) : undefined;
          return (
            <SyncRow
              key={issue.key}
              attr={{ 'data-sync-issue': issue.kind }}
              title={issue.label}
              detail={issue.detail}
              children={issue.kind === 'heldItem' && issue.hits?.length ? <HeldHits hits={issue.hits} client={client} /> : undefined}
              actions={
                issue.kind === 'heldItem' && issue.itemId ? (
                  <IncludeHeld itemId={issue.itemId} label={issue.label.replace(/ stays on this device$/, '')} client={client} onChanged={onChanged} />
                ) : project && (issue.kind === 'projectNotHere' || issue.kind === 'projectMoved') ? (
                  <ProjectFixActions project={project} client={client} onChanged={onChanged} settle={settle} />
                ) : project && issue.kind === 'chooseClone' ? (
                  <ChooseClone project={project} client={client} onChanged={onChanged} />
                ) : PROFILE_ISSUE_KINDS.has(issue.kind) ? (
                  <Button size="sm" onClick={() => onShow('profiles')} data-sync-issue-profiles={issue.kind}>
                    {issue.kind === 'profileMatch' || issue.kind === 'profileNotHere' ? 'Match…' : 'Show profiles'}
                  </Button>
                ) : issue.kind === 'canvasConflict' ? (
                  // Which version to keep is chosen beside the canvas: Settings › Canvases lists it with the choices.
                  <Button size="sm" onClick={() => useSessions.getState().openSettings('canvases')} data-sync-issue-canvases>
                    Choose…
                  </Button>
                ) : undefined
              }
            />
          );
        })}
        {more > 0 && (
          <SyncRow
            attr={{ 'data-sync-issues-more': String(more) }}
            title={`${more} more ${more === 1 ? 'project' : 'projects'} to link`}
            detail="Clone them, link their folders, or leave them off this device."
            actions={
              <Button size="sm" onClick={() => onShow('projects')} data-sync-issues-projects>
                Show in Projects
              </Button>
            }
          />
        )}
      </ul>
    </div>
  );
}

function ActivityRow({ entry, now, client, onChanged }: { entry: SyncActivityEntry; now: number; client: SyncClient | null; onChanged(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const restore = () => {
    if (!client || !entry.itemId || busy) return;
    setBusy(true);
    void client
      .call('sync.restoreMine', { itemId: entry.itemId })
      .then(onChanged, (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <SyncRow
      attr={{ 'data-sync-activity-entry': entry.kind }}
      title={
        <span className="flex gap-2">
          <span className="w-16 shrink-0 text-meta text-faint tabular-nums">{syncedAgo(entry.at, now).replace(/ ago$/, '')}</span>
          <span className="w-28 shrink-0 truncate text-muted">{entry.device ?? 'This device'}</span>
          <span className="min-w-0 truncate">{activityText(entry)}</span>
        </span>
      }
      detail={error ?? undefined}
      actions={
        // A canvas's clash keeps this device's version and waits for a choice (Settings › Canvases): nothing to restore.
        entry.kind === 'conflict' && entry.itemId && !entry.itemId.startsWith('canvas/') ? (
          <Button size="sm" variant="quiet" icon={<RotateCcw size={12} aria-hidden />} disabled={busy} aria-busy={busy} onClick={restore} data-sync-restore-mine={entry.itemId}>
            {busy ? 'Restoring…' : 'Restore mine'}
          </Button>
        ) : undefined
      }
    />
  );
}

/** One line of the activity: "Kept MacBook Air's settings.json. Yours is in history." */
function activityText(entry: SyncActivityEntry): string {
  switch (entry.kind) {
    case 'conflict':
      return `Kept ${entry.device ? `${entry.device}'s` : 'the synced'} ${entry.label}. Yours is in history.`;
    case 'imported':
      return `${entry.label} changed${entry.detail ? `, ${entry.detail}` : ''}`;
    case 'exported':
      return `${entry.label}: sent`;
    case 'deleted':
      return `Removed ${entry.label}`;
    case 'removed':
      return `Removed ${entry.label} here`;
    case 'merged':
      return `Merged ${entry.label} with ${entry.device ? `${entry.device}'s` : 'the synced one'}`;
    case 'restored':
      return `Restored ${entry.label}`;
    case 'held':
      return `${entry.label} stays on this device`;
    case 'error':
      return `${entry.label}: ${entry.detail ?? 'failed'}`;
    case 'setup':
      return entry.label;
  }
}
