import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { isSameOrInside, joinPath, pathInside, RpcError } from '@seshboard/protocol';
import { git as runGit } from '../git/gitChanges.ts';
import type { GitRunner } from './backends.ts';
import { candidateIds, LOCAL_PREFIX, matchFolders, parseProjectId, projectLabel, subfolderOf, type FolderFacts } from './projectIds.ts';
import type { ProjectLink, SyncStateStore } from './syncState.ts';

/**
 * Links project ids to folders on this device (docs/device-sync.md, Projects). The map is this device's own and never
 * syncs. A synced project is linked by itself when exactly one repository here has its remote as `origin` (or, for a
 * fork, as `upstream`); two clones ask which one; a folder without a remote is linked by hand, or stays here.
 */

/** What git says about a folder: its main repository's top (a worktree's main checkout), the folder in it, the remotes. */
export async function folderFacts(root: string, git: GitRunner = runGit): Promise<FolderFacts | null> {
  if (!existsSync(root)) return null;
  const top = (await git(root, ['rev-parse', '--show-toplevel'], { allowExitCodes: [128] }).catch(() => '')).trim();
  if (!top) return { root, repoTop: null, subfolder: '', remotes: {} };
  const common = (await git(root, ['rev-parse', '--git-common-dir']).catch(() => '')).trim();
  const commonDir = common ? (isAbsolute(common) ? common : resolve(root, common)) : '';
  // A worktree's common folder is the main checkout's `.git`; the main checkout is the folder around it.
  const mainTop = commonDir && /[\\/]\.git$/.test(commonDir) ? dirname(commonDir) : resolve(top);
  const topHere = resolve(top);
  // git answers with real paths (`/private/var/…` on a Mac): the folder is compared the same way.
  const real = (() => {
    try {
      return realpathSync(root);
    } catch {
      return resolve(root);
    }
  })();
  const subfolder = subfolderOf(real, topHere) ?? '';
  const out = await git(root, ['config', '--get-regexp', '^remote\\..*\\.url$'], { allowExitCodes: [1] }).catch(() => '');
  const remotes: Record<string, string> = {};
  for (const line of out.split('\n')) {
    const match = /^remote\.(.+)\.url (.+)$/.exec(line.trim());
    if (match) remotes[match[1]!] = match[2]!;
  }
  // A folder inside a worktree stands for the same folder in the main checkout, which is what other devices have.
  // The main checkout itself keeps the spelling Seshboard knows it by.
  const projectPath = mainTop !== topHere ? (subfolder ? joinPath(mainTop, subfolder) : mainTop) : subfolder ? resolve(root) : real === resolve(root) ? mainTop : resolve(root);
  return { root: resolve(root), repoTop: mainTop, subfolder, remotes, projectPath };
}

/**
 * The folder a project id links to here, checked by git: its remote must be the project's (or, for a monorepo project,
 * the repository's, and then the folder inside it is used). Refused with why otherwise (Locate… shows it).
 */
export async function folderForProject(projectId: string, path: string, git: GitRunner = runGit): Promise<string> {
  if (projectId.startsWith(LOCAL_PREFIX)) return path;
  const facts = await folderFacts(path, git);
  const ids = facts ? candidateIds(facts) : [];
  if (ids.includes(projectId)) return path;
  const { remote, subfolder } = parseProjectId(projectId);
  if (subfolder && facts?.subfolder === '' && ids.includes(remote)) return joinPath(path, subfolder);
  const has = ids[0] ? `has the remote ${parseProjectId(ids[0]).remote}` : 'has no Git remote';
  throw new RpcError('PROJECT_MISMATCH', `${path} ${has}. Pick the folder of ${remote}.`);
}

/** A synced project as Settings › Sync and backup › Projects lists it. */
export interface ProjectRow {
  projectId: string;
  label: string;
  /** Its folder here, when linked. */
  path: string | null;
  /**
   * `linked`; `choose` (two clones here: pick one); `notHere` (no folder here has it); `moved` (its folder is gone);
   * `localOnly` (kept on this device, not synced); `noRemote` (a folder here without a remote, not synced yet).
   */
  state: 'linked' | 'choose' | 'notHere' | 'moved' | 'localOnly' | 'noRemote';
  candidates: string[];
  how: ProjectLink['how'] | null;
}

export interface LinkerOptions {
  state: SyncStateStore;
  /** The folders this device links: the projects added in Seshboard (Settings › Projects and sessions), nothing else. */
  knownFolders(): string[];
  git?: GitRunner;
  /** How many folders are asked about at once. */
  batch?: number;
}

/** How long what git said about a folder is used before it is asked again. */
const FACTS_FOR_MS = 60 * 60_000;

export class ProjectLinker {
  private facts = new Map<string, FolderFacts>();
  private readonly askedAt = new Map<string, number>();
  /** Synced projects with more than one folder here, until one is picked. */
  private choices = new Map<string, string[]>();
  private scanning: Promise<void> | null = null;

  constructor(private readonly o: LinkerOptions) {}

  /** Asks git about the known folders again (a few at a time) and links what can be linked by itself. */
  scan(syncedIds: ReadonlySet<string>): Promise<void> {
    this.scanning ??= this.doScan(syncedIds).finally(() => (this.scanning = null));
    return this.scanning;
  }

  private async doScan(syncedIds: ReadonlySet<string>): Promise<void> {
    const folders = [...new Set(this.o.knownFolders().map((f) => resolve(f)))];
    const facts = new Map<string, FolderFacts>();
    const batch = this.o.batch ?? 8;
    // A folder asked about in the last hour isn't asked again: a device can have many projects.
    const now = Date.now();
    const ask = folders.filter((f) => !this.facts.has(f) || now - (this.askedAt.get(f) ?? 0) > FACTS_FOR_MS);
    for (const f of folders) if (!ask.includes(f) && this.facts.has(f)) facts.set(f, this.facts.get(f)!);
    for (let i = 0; i < ask.length; i += batch) {
      const found = await Promise.all(ask.slice(i, i + batch).map((f) => folderFacts(f, this.o.git).catch(() => null)));
      found.forEach((f, index) => {
        this.askedAt.set(ask[i + index]!, now);
        if (f) facts.set(ask[i + index]!, f);
      });
    }
    this.facts = facts;
    this.autoLink(syncedIds);
  }

  /** Links each synced project with one folder here, then each folder here that isn't linked yet to its own id. */
  autoLink(syncedIds: ReadonlySet<string>): void {
    const links = new Map(this.o.state.links().map((l) => [l.projectId, l]));
    const all = [...this.facts.values()];
    const taken = new Set([...links.values()].flatMap((l) => (l.path ? [l.path] : [])));
    this.choices.clear();
    for (const id of syncedIds) {
      if (links.has(id) || id.startsWith(LOCAL_PREFIX)) continue;
      const { strong, fork } = matchFolders(id, all);
      const pick = strong.length ? strong : fork;
      const free = pick.filter((p) => !taken.has(p));
      if (free.length === 1) {
        this.o.state.link(id, free[0]!, 'auto');
        taken.add(free[0]!);
      } else if (free.length > 1) this.choices.set(id, free);
    }
    // Folders here not linked yet: linked under their own id, so their memory and settings sync. Worktrees and folders
    // inside a repository count as their repository (unless they are a monorepo project of their own: a subfolder
    // that is a known folder).
    for (const facts of all) {
      const [own] = candidateIds(facts);
      if (!own || !facts.repoTop) continue;
      const path = facts.projectPath ?? facts.root;
      if (taken.has(path) || links.has(own) || this.choices.has(own)) continue;
      this.o.state.link(own, path, 'auto');
      taken.add(path);
      links.set(own, { projectId: own, path, how: 'auto', linkedAt: Date.now() });
    }
  }

  /** The folder of a project id here (linked, and still there); null otherwise. */
  pathOf(projectId: string): string | null {
    const link = this.o.state.links().find((l) => l.projectId === projectId);
    return link?.path && link.how !== 'local-only' && existsSync(link.path) ? link.path : null;
  }

  /**
   * The project id of a folder here and the part inside its project, through the map (the longest linked folder
   * holding it wins); null for a folder in no synced project. A worktree of a linked repository is its project.
   */
  idOf(path: string): { projectId: string; rest: string } | null {
    let best: { projectId: string; rest: string; length: number } | null = null;
    for (const link of this.o.state.links()) {
      if (!link.path || link.how === 'local-only') continue;
      const rest = pathInside(path, link.path);
      if (rest !== null && (!best || link.path.length > best.length)) best = { projectId: link.projectId, rest, length: link.path.length };
    }
    if (best) return { projectId: best.projectId, rest: best.rest };
    const facts = this.facts.get(resolve(path));
    if (facts?.repoTop) {
      const link = this.o.state.links().find((l) => l.path && l.how !== 'local-only' && isSameOrInside(facts.repoTop!, l.path) && isSameOrInside(l.path, facts.repoTop!));
      if (link) return { projectId: link.projectId, rest: '' };
    }
    return null;
  }

  /** Every project the sync or this device knows, with how it stands here. */
  list(syncedIds: ReadonlySet<string>): ProjectRow[] {
    const links = new Map(this.o.state.links().map((l) => [l.projectId, l]));
    const ids = new Set([...syncedIds, ...links.keys(), ...this.choices.keys()]);
    const rows: ProjectRow[] = [];
    for (const id of [...ids].sort()) {
      const link = links.get(id);
      const candidates = this.choices.get(id) ?? [];
      const state: ProjectRow['state'] = link
        ? link.how === 'local-only'
          ? 'localOnly'
          : link.path && existsSync(link.path)
            ? 'linked'
            : link.path
              ? 'moved'
              : 'notHere'
        : candidates.length > 1
          ? 'choose'
          : 'notHere';
      rows.push({ projectId: id, label: projectLabel(id), path: link?.path ?? null, state, candidates, how: link?.how ?? null });
    }
    const linkedPaths = new Set([...links.values()].flatMap((l) => (l.path ? [l.path] : [])));
    for (const facts of this.facts.values()) {
      if (candidateIds(facts).length || linkedPaths.has(facts.root) || !facts.repoTop || facts.subfolder) continue;
      rows.push({ projectId: '', label: facts.root, path: facts.root, state: 'noRemote', candidates: [], how: null });
    }
    return rows;
  }

  /** Links a project id to a folder by hand (two clones, a moved folder, a repository without a remote elsewhere). */
  link(projectId: string, path: string): void {
    for (const other of this.o.state.links()) if (other.projectId !== projectId && other.path === path && other.how !== 'local-only') this.o.state.unlink(other.projectId);
    this.o.state.link(projectId, path, 'manual');
    this.choices.delete(projectId);
  }

  /** Not on this device: the project's items stay in the sync, untouched here. */
  unlink(projectId: string): void {
    this.o.state.link(projectId, null, 'manual');
  }

  /** A folder without a remote, synced under a made-up id that other devices link by hand. Returns the id. */
  syncWithoutRemote(path: string): string {
    const id = `${LOCAL_PREFIX}${randomUUID()}`;
    this.o.state.link(id, path, 'manual');
    return id;
  }

  /** A project kept on this device only: never exported, nothing imported for it. */
  keepHere(projectId: string, path: string | null): void {
    this.o.state.link(projectId, path, 'local-only');
  }

  /** The linked projects (id → folder), for the sources. */
  linked(): Map<string, string> {
    return new Map(this.o.state.links().flatMap((l) => (l.path && l.how !== 'local-only' && existsSync(l.path) ? [[l.projectId, l.path]] : [])));
  }
}
