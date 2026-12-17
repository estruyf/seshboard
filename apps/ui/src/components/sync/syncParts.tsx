import { Check, Copy, Download, FolderSearch, GitBranch } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SyncProject } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { tildify } from '../../lib/format.ts';
import { useCloneEnabled } from '../../state/cloneStore.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { githubRepoOf } from '../../state/syncView.ts';
import { Button } from '../ui/Button.tsx';
import { blockedIn, type BlockedReason } from '@seshboard/protocol/bridge';
import { BlockedError } from '../blocked/BlockedFix.tsx';

/** The engine's client while it is connected. */
export function useSyncClient() {
  const connection = useEngineConnection();
  return connection.status === 'connected' ? connection.client : null;
}
export type SyncClient = NonNullable<ReturnType<typeof useSyncClient>>;

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A titled block of Settings › Sync and backup (or a setup step): the heading, a line under it, and its content. */
export function SyncBlock({ title, description, action, children, attr }: { title: string; description?: ReactNode; action?: ReactNode; children?: ReactNode; attr?: `data-${string}` }) {
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" {...(attr ? { [attr]: true } : {})}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-body font-semibold" data-settings-heading={title}>{title}</h2>
          {description && <div className="mt-0.5 text-ui text-muted">{description}</div>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A row of a list in Settings › Sync and backup: a label, what is under it, and actions on the right (they wrap in a narrow pane). */
export function SyncRow({ title, detail, actions, children, attr }: { title: ReactNode; detail?: ReactNode; actions?: ReactNode; children?: ReactNode; attr?: Record<`data-${string}`, string | boolean | undefined> }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-1.5 hover:bg-border/45" {...attr}>
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui text-text">{title}</div>
        {detail && <div className="text-meta break-words text-muted">{detail}</div>}
        {children}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
    </li>
  );
}

/** Copy and Save as .txt for a recovery key, with the key itself in a monospace box. */
export function RecoveryKeyBox({ recoveryKey }: { recoveryKey: string }) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    void navigator.clipboard.writeText(recoveryKey).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2_000);
    });
  };
  const save = async () => {
    const path = await window.seshboard?.saveTextFile({ fileName: 'Seshboard sync recovery key.txt', content: `Seshboard sync recovery key\n\n${recoveryKey}\n\nIt opens your sync data if you forget the passphrase. Keep it somewhere safe.\n` });
    if (path) setSaved(path);
  };
  return (
    <div className="grid gap-2">
      <div className="rounded-lg bg-text/6 px-3 py-2.5 font-mono text-body tracking-wide break-all text-text select-all" data-sync-recovery-key={recoveryKey}>
        {recoveryKey}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" icon={copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />} onClick={copy} data-sync-recovery-copy>
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button size="sm" icon={<Download size={12} aria-hidden />} onClick={() => void save()} data-sync-recovery-save>
          Save as .txt…
        </Button>
        {saved && (
          <span role="status" className="min-w-0 truncate text-meta text-ok" data-tooltip={saved}>
            Saved
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * How the Overview hides a project once a fix for it goes out (`IssueSettling` in syncView.ts): Ignore hides it before
 * the engine answers and brings it back with the error if the engine refuses; Locate… and Clone here hide it once done.
 */
export interface IssueSettle {
  hide(projectId: string): void;
  restore(projectId: string, error: string): void;
  error(projectId: string): string | null;
}

/**
 * Clone here, Locate… and Ignore for a synced project that isn't on this device (or has moved): Clone here for a GitHub
 * repository while Clone from GitHub is on; Locate… refuses a folder whose remote is another repository's, and says why.
 * Busy shows on this row only: the other rows' actions stay on.
 */
export function ProjectFixActions({ project, client, onChanged, ignore = true, settle }: { project: SyncProject; client: SyncClient | null; onChanged(): void; ignore?: boolean; settle?: IssueSettle }) {
  const cloneEnabled = useCloneEnabled();
  const [busy, setBusy] = useState<'clone' | 'locate' | 'ignore' | null>(null);
  const [ownError, setError] = useState<string | null>(null);
  /** Clone from GitHub was turned off meanwhile: its switch shows with the row. */
  const [refused, setRefused] = useState<BlockedReason | null>(null);
  const error = ownError ?? settle?.error(project.projectId) ?? null;
  const repo = githubRepoOf(project.projectId);
  const id = project.projectId;
  /** Runs one fix; `work` answers false when nothing was done (the folder picker cancelled). */
  const run = async (kind: 'clone' | 'locate', work: () => Promise<boolean>) => {
    if (!client || busy) return;
    setBusy(kind);
    setError(null);
    setRefused(null);
    try {
      if (await work()) settle?.hide(id);
      onChanged();
    } catch (e) {
      const reason = blockedIn(e);
      if (reason) setRefused(reason);
      else setError(message(e));
    } finally {
      setBusy(null);
    }
  };
  // Ignore is quick and rarely fails: the row goes at once when the Overview can hide it, and comes back if it fails.
  const ignoreIt = async () => {
    if (!client || busy) return;
    setError(null);
    if (settle) settle.hide(id);
    else setBusy('ignore');
    try {
      await client.call('sync.unlinkProject', { projectId: id });
      onChanged();
    } catch (e) {
      if (settle) settle.restore(id, message(e));
      else setError(message(e));
    } finally {
      setBusy(null);
    }
  };
  const locate = () =>
    run('locate', async () => {
      const path = await window.seshboard?.pickFolder();
      if (!path) return false;
      await client!.call('sync.linkProject', { projectId: id, path });
      return true;
    });
  const clone = () =>
    run('clone', async () => {
      const root = await cloneRepo(client!, repo!);
      await client!.call('sync.linkProject', { projectId: id, path: root });
      return true;
    });
  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {repo && cloneEnabled && project.state !== 'moved' && (
          <Button size="sm" icon={<GitBranch size={12} aria-hidden />} disabled={busy !== null} aria-busy={busy === 'clone'} onClick={() => void clone()} data-sync-project-clone={project.projectId}>
            {busy === 'clone' ? 'Cloning…' : 'Clone here'}
          </Button>
        )}
        <Button size="sm" icon={<FolderSearch size={12} aria-hidden />} disabled={busy !== null} aria-busy={busy === 'locate'} onClick={() => void locate()} data-sync-project-locate={project.projectId}>
          Locate…
        </Button>
        {ignore && (
          <Button size="sm" variant="quiet" disabled={busy !== null} aria-busy={busy === 'ignore'} onClick={() => void ignoreIt()} data-sync-project-ignore={project.projectId}>
            {busy === 'ignore' ? 'Ignoring…' : 'Ignore'}
          </Button>
        )}
      </div>
      {refused && <BlockedError reason={refused} again="Clone here" onAgain={() => void clone()} onDismiss={() => setRefused(null)} className="max-w-md" />}
      {error && (
        <p role="alert" className="max-w-md text-right text-meta text-error" data-sync-project-error>
          {error}
        </p>
      )}
    </div>
  );
}

/** Clones a GitHub repository with Clone from GitHub (its folder and gh), and answers where it went. */
function cloneRepo(client: SyncClient, repo: string): Promise<string> {
  const jobId = `sync-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    const off = client.on('projects.cloneProgress', (progress) => {
      if (progress.jobId !== jobId || progress.state === 'running') return;
      off();
      if (progress.state === 'done' && progress.root) resolve(progress.root);
      else reject(new Error(progress.error ?? 'The clone stopped.'));
    });
    void client.call('projects.clone', { jobId, url: `https://github.com/${repo}`, name: repo.split('/')[1]! }).catch((error: Error) => {
      off();
      reject(error);
    });
  });
}

/** A path as this device writes it, with the home folder as `~`. */
export function usePathText() {
  const home = useHomeFolder();
  return (path: string) => tildify(path, home);
}

/** Two clones of one repository here: pick the one the project syncs with. */
export function ChooseClone({ project, client, onChanged }: { project: SyncProject; client: SyncClient | null; onChanged(): void }) {
  const pathText = usePathText();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex flex-wrap justify-end gap-1.5">
        {project.candidates.map((path) => (
          <Button
            key={path}
            size="sm"
            onClick={() =>
              void client?.call('sync.linkProject', { projectId: project.projectId, path }).then(onChanged, (e: Error) => setError(e.message))
            }
            data-sync-choose-clone={path}
          >
            Use {pathText(path)}
          </Button>
        ))}
      </div>
      {error && <p role="alert" className="text-meta text-error">{error}</p>}
    </div>
  );
}
