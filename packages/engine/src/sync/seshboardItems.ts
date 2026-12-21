import { isSameOrInside, joinPath, pathInside, SETTINGS_FILE_FORMAT, type BackupSection, type ExportedProject, type FolderMapping, type SettingsFile } from '@seshboard/protocol';
import { exportSettings, planImport, type SettingsStores } from '../settings/settingsTransfer.ts';
import type { SyncItem } from './itemFormat.ts';
import { projectOfItem } from './itemIds.ts';
import type { AppSettings } from './syncState.ts';
import type { ItemProfiles, ItemSource, LocalRead, WriteOutcome } from './itemSources.ts';
import { profileOfEntry, withProfile } from './profileMap.ts';
import type { SharedSchedules } from './sharedSchedules.ts';

/**
 * Seshboard's own settings as sync items, through the settings backup (`settingsTransfer.ts`): one item per project
 * (its name, icon and defaults), per action, schedule, trigger, pipeline, saved prompt, queued prompt, browser profile,
 * bookmark and favourite, one per project for the order of its actions, and one
 * each for the preferences, the themes and the app choices. Folders go by project id, never by path: an entry for a folder that isn't a synced
 * project stays on this device, and one for a project not linked here waits until it is.
 *
 * Coming in, an entry goes through the same import as a settings file (Replace, for that entry alone), so its checks
 * hold here too: a shell action needs approval again, a trigger comes in paused.
 */

/** The app choices that mean the same on every device (not the personal folder's path, not New session's folder). */
export const SYNCED_CHOICES = ['editor.default', 'claudeUpdate.enabled', 'pipelines.showBuiltIns', 'clone.settings', 'worktrees.cleanup'] as const;

/** How a folder is written in a synced entry: the project's id, and the folder inside it. */
const REF = 'seshboard-project:';

export interface ProjectPaths {
  /** The project id of a folder here (and the part inside it), or null when it isn't in a synced project. */
  idOf(path: string): { projectId: string; rest: string } | null;
  /** The folder of a project id on this device, or null when it isn't linked here. */
  pathOf(projectId: string): string | null;
}

export interface SeshboardItemsOptions {
  stores: SettingsStores;
  projects: ProjectPaths;
  /** The preferences and themes the renderer last reported (main keeps them), with when. */
  appSettings(): AppSettings | null;
  /** Hands synced preferences or themes to the renderer, which gives them to main. */
  applyAppSettings(change: { preferences?: unknown; themes?: unknown[] }, at: number): void;
  /** The profile of an entry as the sync names it, and back. Without it, a profile's id goes as it is. */
  profiles?: ItemProfiles;
  appVersion: string;
  /** The home folder: the clone folder inside it syncs as `~/…`, so it means the same folder on every device. */
  home?: string;
  /** Where each schedule runs, which syncs beside the schedules (`sharedSchedules.ts`). */
  shared?: Pick<SharedSchedules, 'toSync' | 'fromSync'>;
  /** Something changed that views show (projects, actions, schedules): they read again. */
  changed(): void;
}

const enc = (part: string) => encodeURIComponent(part);

/**
 * A folder as a synced entry writes it: `seshboard-project:<project id>/<folder inside, with />`. Null for a folder in
 * no synced project (the entry stays here). Platform-free, so a Mac's entry reads on Windows and the other way round.
 */
export function toProjectRef(path: string, projects: Pick<ProjectPaths, 'idOf'>): string | null {
  const found = projects.idOf(path);
  return found ? `${REF}${enc(found.projectId)}${found.rest ? `/${found.rest.replace(/\\/g, '/')}` : ''}` : null;
}

/** A synced folder on this device (in its own separators); null while its project isn't linked here. Other values pass through. */
export function fromProjectRef(value: string, projects: Pick<ProjectPaths, 'pathOf'>): string | null {
  if (!value.startsWith(REF)) return value;
  const [id = '', ...rest] = value.slice(REF.length).split('/');
  const root = projects.pathOf(decodeURIComponent(id));
  return root ? (rest.length ? joinPath(root, rest.join('/')) : root) : null;
}
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The clone settings with their folder as `~/…` when it is in `home`, and back. Other values pass through. */
export function cloneSettingsOut(value: unknown, home: string | undefined): unknown {
  const folder = (value as { folder?: unknown } | null)?.folder;
  if (!home || typeof folder !== 'string' || !isSameOrInside(folder, home)) return value;
  const rest = pathInside(folder, home) ?? '';
  return { ...(value as object), folder: rest ? `~/${rest.replace(/\\/g, '/')}` : '~' };
}

export function cloneSettingsIn(value: unknown, home: string | undefined): unknown {
  const folder = (value as { folder?: unknown } | null)?.folder;
  if (!home || typeof folder !== 'string' || !(folder === '~' || folder.startsWith('~/'))) return value;
  return { ...(value as object), folder: folder === '~' ? home : joinPath(home, folder.slice(2)) };
}

export class SeshboardSource implements ItemSource {
  readonly prefix = 'seshboard/';

  constructor(private readonly o: SeshboardItemsOptions) {}

  /** A project's settings and actions only while the project is linked here. */
  owns(id: string): boolean {
    if (!id.startsWith(this.prefix)) return false;
    const projectId = projectOfItem(id);
    return projectId === null || this.o.projects.pathOf(projectId) !== null;
  }

  private ref(path: string): string | null {
    return toProjectRef(path, this.o.projects);
  }

  private unref(value: string): string | null {
    return fromProjectRef(value, this.o.projects);
  }

  private profileOut<T>(kind: string, entry: T): T {
    const { profiles } = this.o;
    return profiles ? withProfile(kind, entry, (p) => profiles.out(p)) : entry;
  }

  /** The profile an entry here has now, for who chose it once the sync's version is in. */
  private profileHere(kind: string, id: string): string | null {
    const { stores } = this.o;
    const entry = kind === 'schedule' ? stores.schedules?.get(id) : kind === 'trigger' ? stores.triggers?.get(id) : kind === 'later' ? stores.later?.get(id) : kind === 'preferences' ? this.o.appSettings()?.preferences : null;
    return profileOfEntry(kind, entry);
  }

  async read(): Promise<LocalRead> {
    const out: LocalRead = { items: [], held: [], skipped: [] };
    const app = this.o.appSettings();
    if (app) {
      out.items.push({ id: 'seshboard/preferences', label: 'Seshboard preferences', files: { 'preferences.json': json(this.profileOut('preferences', app.preferences)) }, modified: app.preferencesAt });
      out.items.push({ id: 'seshboard/themes', label: 'Themes', files: { 'themes.json': json(app.themes) }, modified: app.themesAt });
    }
    const file = exportSettings(this.o.stores, { sections: ['projects', 'actions', 'schedules', 'triggers', 'pipelines', 'prompts', 'later', 'browser', 'choices'], preferences: {}, appVersion: this.o.appVersion });
    const choices = Object.fromEntries(
      SYNCED_CHOICES.flatMap((key) => (file.choices && key in file.choices ? [[key, key === 'clone.settings' ? cloneSettingsOut(file.choices[key], this.o.home) : file.choices[key]]] : [])),
    );
    if (Object.keys(choices).length) out.items.push({ id: 'seshboard/choices', label: 'App choices', files: { 'choices.json': json(choices) }, modified: 0 });
    // exportSettings writes ExportedProject entries (the file's type reads them as unknown, for importing).
    for (const project of (file.projects ?? []) as ExportedProject[]) {
      const ref = this.o.projects.idOf(project.path);
      if (!ref || ref.rest) continue;
      const { path: _path, ...entry } = project;
      out.items.push({ id: `seshboard/project/${enc(ref.projectId)}`, label: `Project ${project.name ?? ref.projectId}`, files: { 'project.json': json(entry) }, modified: 0 });
    }
    const actionScopes = [{ path: null as string | null, actions: file.actions?.global ?? [] }, ...(file.actions?.projects ?? [])];
    for (const scope of actionScopes) {
      const ref = scope.path === null ? null : this.o.projects.idOf(scope.path);
      if (scope.path !== null && (!ref || ref.rest)) continue;
      for (const raw of scope.actions) {
        const action = raw as { id?: unknown; name?: unknown };
        if (typeof action.id !== 'string') continue;
        out.items.push({ id: `seshboard/action/${ref ? enc(ref.projectId) : 'global'}/${enc(action.id)}`, label: `Action ${String(action.name ?? action.id)}`, files: { 'action.json': json(raw) }, modified: 0 });
      }
    }
    // The order of a project's actions. The commands you approved never sync: each device asks you itself.
    for (const { path, ids } of file.actions?.order ?? []) {
      const ref = this.o.projects.idOf(path);
      if (!ref || ref.rest) continue;
      out.items.push({ id: `seshboard/action-order/${enc(ref.projectId)}`, label: 'Order of actions', files: { 'order.json': json(ids) }, modified: 0 });
    }
    // The queue: whether an item starts by itself, and its place, stay this device's, so two devices never both start it.
    for (const raw of (file.later ?? []) as Array<Record<string, unknown>>) {
      if (typeof raw.id !== 'string' || typeof raw.cwd !== 'string') continue;
      const id = `seshboard/later/${enc(raw.id)}`;
      const cwd = this.ref(raw.cwd);
      if (!cwd) {
        out.skipped.push(id);
        continue;
      }
      const { position: _position, autoStart: _autoStart, ...item } = raw;
      out.items.push({ id, label: `Queued ${String(raw.prompt ?? raw.id).slice(0, 40)}`, files: { 'later.json': json(this.profileOut('later', { ...item, cwd })) }, modified: typeof raw.createdAt === 'number' ? raw.createdAt : 0 });
    }
    // Browser profiles (never their pages' data), bookmarks and favourites; one for a project not synced stays here.
    const browserKinds = [
      { kind: 'browser-profile', file: 'profile.json', list: file.browser?.profiles ?? [], label: (e: Record<string, unknown>) => `Browser profile ${String(e.name)}` },
      { kind: 'bookmark', file: 'bookmark.json', list: file.browser?.bookmarks ?? [], label: (e: Record<string, unknown>) => `Bookmark ${String(e.title || e.url)}` },
      { kind: 'favorite', file: 'favorite.json', list: file.browser?.favorites ?? [], label: (e: Record<string, unknown>) => `Favourite ${String(e.title || e.url)}` },
    ];
    for (const { kind, file: name, list, label } of browserKinds) {
      for (const raw of list as Array<Record<string, unknown>>) {
        if (typeof raw.id !== 'string') continue;
        const id = `seshboard/${kind}/${enc(raw.id)}`;
        let entry = raw;
        if (typeof raw.projectRoot === 'string') {
          const ref = this.ref(raw.projectRoot);
          if (!ref) {
            out.skipped.push(id);
            continue;
          }
          entry = { ...raw, projectRoot: ref };
        }
        out.items.push({ id, label: label(raw), files: { [name]: json(entry) }, modified: 0 });
      }
    }
    // Saved prompts: yours, by project like actions. How often you used one stays on this device.
    const promptScopes = [{ path: null as string | null, prompts: file.prompts?.global ?? [] }, ...(file.prompts?.projects ?? [])];
    for (const scope of promptScopes) {
      const ref = scope.path === null ? null : this.o.projects.idOf(scope.path);
      if (scope.path !== null && (!ref || ref.rest)) continue;
      for (const raw of scope.prompts) {
        const { uses: _uses, lastUsedAt: _last, ...prompt } = raw as { id?: unknown; name?: unknown; updatedAt?: unknown; uses?: unknown; lastUsedAt?: unknown };
        if (typeof prompt.id !== 'string') continue;
        out.items.push({
          id: `seshboard/prompt/${ref ? enc(ref.projectId) : 'global'}/${enc(prompt.id)}`,
          label: `Prompt ${String(prompt.name ?? prompt.id)}`,
          files: { 'prompt.json': json(prompt) },
          modified: typeof prompt.updatedAt === 'number' ? prompt.updatedAt : 0,
        });
      }
    }
    const entries: Array<{ section: 'schedules' | 'triggers' | 'pipelines'; kind: string; list: unknown[]; folder: (e: Record<string, unknown>) => { get: string | null; set: (e: Record<string, unknown>, v: string) => Record<string, unknown> } }> = [
      {
        section: 'schedules',
        kind: 'schedule',
        list: file.schedules ?? [],
        folder: (e) => ({ get: typeof (e.draft as { cwd?: unknown } | undefined)?.cwd === 'string' ? ((e.draft as { cwd: string }).cwd) : null, set: (e, v) => ({ ...e, draft: { ...(e.draft as object), cwd: v } }) }),
      },
      {
        section: 'triggers',
        kind: 'trigger',
        list: file.triggers ?? [],
        folder: (e) => ({ get: typeof e.projectRoot === 'string' ? e.projectRoot : null, set: (e, v) => ({ ...e, projectRoot: v }) }),
      },
      {
        section: 'pipelines',
        kind: 'pipeline',
        list: file.pipelines ?? [],
        folder: (e) => {
          const scope = e.scope as { kind?: unknown; root?: unknown } | undefined;
          return { get: scope?.kind === 'project' && typeof scope.root === 'string' ? scope.root : null, set: (e, v) => ({ ...e, scope: { ...(e.scope as object), root: v } }) };
        },
      },
    ];
    for (const { kind, list, folder } of entries) {
      for (const raw of list as Array<Record<string, unknown>>) {
        if (typeof raw.id !== 'string') continue;
        const id = `seshboard/${kind}/${enc(raw.id)}`;
        const where = folder(raw);
        let entry = raw;
        if (where.get !== null) {
          const ref = this.ref(where.get);
          // A folder that isn't in a synced project: the entry stays on this device.
          if (!ref) {
            out.skipped.push(id);
            continue;
          }
          entry = where.set(raw, ref);
        }
        if (kind === 'schedule' && this.o.shared) entry = this.o.shared.toSync(entry);
        const modified = typeof raw.updatedAt === 'number' ? raw.updatedAt : 0;
        out.items.push({ id, label: `${kind[0]!.toUpperCase()}${kind.slice(1)} ${String(raw.name ?? raw.id)}`, files: { [`${kind}.json`]: json(this.profileOut(kind, entry)) }, modified });
      }
    }
    return out;
  }

  /** Brings one entry in with the settings import (Replace for that entry, nothing else taken out). */
  private importEntry(section: BackupSection, part: Partial<SettingsFile>, relocate: FolderMapping[]): void {
    const file: SettingsFile = { kind: 'switchboard-settings', format: SETTINGS_FILE_FORMAT, appVersion: this.o.appVersion, exportedAt: new Date().toISOString(), ...part };
    planImport(this.o.stores, file, { sections: [section], mode: 'replace', relocate, preferences: {}, keepUnlisted: true, versionBy: 'sync' }).apply();
    this.o.changed();
  }

  async write(item: SyncItem): Promise<WriteOutcome> {
    if (!item.files) return this.remove(item.id);
    const text = Object.values(item.files)[0] ?? 'null';
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return {};
    }
    const [, kind = '', a = ''] = item.id.split('/');
    const { profiles } = this.o;
    if (profiles && profileOfEntry(kind, value) !== null) value = withProfile(kind, value, (p) => profiles.in(p, item));
    const before = this.profileHere(kind, decodeURIComponent(a));
    const outcome = await this.writeEntry(item, value, kind, a);
    if (!outcome.deferred) profiles?.came(item, before, this.profileHere(kind, decodeURIComponent(a)));
    return outcome;
  }

  private async writeEntry(item: SyncItem, value: unknown, kind: string, a: string): Promise<WriteOutcome> {
    switch (kind) {
      case 'preferences':
        this.o.applyAppSettings({ preferences: value }, item.updatedAt);
        return {};
      case 'themes':
        this.o.applyAppSettings({ themes: Array.isArray(value) ? value : [] }, item.updatedAt);
        return {};
      case 'choices': {
        const choices = Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .filter(([key]) => (SYNCED_CHOICES as readonly string[]).includes(key))
            .map(([key, v]) => [key, key === 'clone.settings' ? cloneSettingsIn(v, this.o.home) : v]),
        );
        this.importEntry('choices', { choices: choices as SettingsFile['choices'] }, []);
        return {};
      }
      case 'project': {
        const root = this.o.projects.pathOf(decodeURIComponent(a));
        if (!root) return { deferred: 'Its project isn’t on this device' };
        this.importEntry('projects', { projects: [{ ...(value as object), path: root } as NonNullable<SettingsFile['projects']>[number]] }, []);
        return {};
      }
      case 'action': {
        const projectId = decodeURIComponent(a);
        if (projectId === 'global') {
          this.importEntry('actions', { actions: { global: [value], projects: [] } }, []);
          return {};
        }
        const root = this.o.projects.pathOf(projectId);
        if (!root) return { deferred: 'Its project isn’t on this device' };
        this.importEntry('actions', { actions: { global: [], projects: [{ path: root, actions: [value] }] } }, []);
        return {};
      }
      case 'action-order': {
        const root = this.o.projects.pathOf(decodeURIComponent(a));
        if (!root) return { deferred: 'Its project isn’t on this device' };
        const ids = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
        this.importEntry('actions', { actions: { global: [], projects: [], order: [{ path: root, ids }] } }, []);
        return {};
      }
      case 'later': {
        const entry = value as Record<string, unknown>;
        const cwd = typeof entry.cwd === 'string' ? this.unref(entry.cwd) : null;
        if (cwd === null) return { deferred: 'Its project isn’t on this device' };
        // Starting by itself is this device's choice: one that comes from another device waits for you to start it.
        const here = this.o.stores.later?.get(decodeURIComponent(a));
        this.importEntry('later', { later: [{ ...entry, cwd, autoStart: here?.autoStart ?? false, position: here?.position ?? Number.MAX_SAFE_INTEGER }] }, []);
        return {};
      }
      case 'browser-profile':
      case 'bookmark':
      case 'favorite': {
        const entry = value as Record<string, unknown>;
        const root = typeof entry.projectRoot === 'string' ? this.unref(entry.projectRoot) : null;
        if (typeof entry.projectRoot === 'string' && root === null) return { deferred: 'Its project isn’t on this device' };
        const resolved = typeof entry.projectRoot === 'string' ? { ...entry, projectRoot: root } : entry;
        const lists = { profiles: kind === 'browser-profile' ? [resolved] : [], bookmarks: kind === 'bookmark' ? [resolved] : [], favorites: kind === 'favorite' ? [resolved] : [] };
        this.importEntry('browser', { browser: lists }, []);
        return {};
      }
      case 'prompt': {
        const projectId = decodeURIComponent(a);
        if (projectId === 'global') {
          this.importEntry('prompts', { prompts: { global: [value], projects: [] } }, []);
          return {};
        }
        const root = this.o.projects.pathOf(projectId);
        if (!root) return { deferred: 'Its project isn’t on this device' };
        this.importEntry('prompts', { prompts: { global: [], projects: [{ path: root, prompts: [value] }] } }, []);
        return {};
      }
      case 'schedule':
      case 'trigger':
      case 'pipeline': {
        const entry = value as Record<string, unknown>;
        const resolved = this.resolveFolder(kind, entry);
        if (resolved === null) return { deferred: 'Its project isn’t on this device' };
        const section = `${kind}s` as 'schedules' | 'triggers' | 'pipelines';
        this.importEntry(section, { [section]: [kind === 'schedule' && this.o.shared ? this.o.shared.fromSync(resolved) : resolved] }, []);
        return {};
      }
    }
    return {};
  }

  /** The entry with its project reference turned into this device's folder; null while the project isn't here. */
  private resolveFolder(kind: string, entry: Record<string, unknown>): Record<string, unknown> | null {
    const swap = (value: unknown, set: (v: string) => Record<string, unknown>) => {
      if (typeof value !== 'string') return entry;
      const path = this.unref(value);
      return path === null ? null : set(path);
    };
    if (kind === 'schedule') return swap((entry.draft as { cwd?: unknown } | undefined)?.cwd, (v) => ({ ...entry, draft: { ...(entry.draft as object), cwd: v } }));
    if (kind === 'trigger') return swap(entry.projectRoot, (v) => ({ ...entry, projectRoot: v }));
    const scope = entry.scope as { kind?: unknown; root?: unknown } | undefined;
    return scope?.kind === 'project' ? swap(scope.root, (v) => ({ ...entry, scope: { ...scope, root: v } })) : entry;
  }

  async remove(id: string): Promise<WriteOutcome> {
    const [, kind = '', a = '', b = ''] = id.split('/');
    const { stores } = this.o;
    switch (kind) {
      case 'project': {
        const root = this.o.projects.pathOf(decodeURIComponent(a));
        // Off the list only; nothing on disk changes.
        if (root) stores.projects.remove(root);
        break;
      }
      case 'action': {
        const projectId = decodeURIComponent(a);
        const root = projectId === 'global' ? null : this.o.projects.pathOf(projectId);
        if (projectId !== 'global' && !root) return { deferred: 'Its project isn’t on this device' };
        stores.actions.remove(root, decodeURIComponent(b));
        break;
      }
      case 'action-order': {
        const root = this.o.projects.pathOf(decodeURIComponent(a));
        if (!root) return { deferred: 'Its project isn’t on this device' };
        stores.actions.setOrder(root, []);
        break;
      }
      case 'later':
        stores.later?.remove(decodeURIComponent(a));
        break;
      case 'browser-profile':
        stores.browser?.profiles.remove(decodeURIComponent(a));
        break;
      case 'bookmark':
        stores.browser?.bookmarks.remove(decodeURIComponent(a));
        break;
      case 'favorite':
        stores.browser?.favorites.remove(decodeURIComponent(a));
        break;
      case 'prompt': {
        const projectId = decodeURIComponent(a);
        const root = projectId === 'global' ? null : this.o.projects.pathOf(projectId);
        if (projectId !== 'global' && !root) return { deferred: 'Its project isn’t on this device' };
        stores.prompts?.remove(decodeURIComponent(b), root === null ? { kind: 'global' } : { kind: 'personal', root });
        break;
      }
      case 'schedule':
        stores.schedules?.remove(decodeURIComponent(a));
        break;
      case 'trigger':
        stores.triggers?.remove(decodeURIComponent(a));
        break;
      case 'pipeline':
        stores.pipelines?.remove(decodeURIComponent(a));
        break;
      default:
        return {};
    }
    this.o.changed();
    return {};
  }
}
