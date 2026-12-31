import { useEffect, useState } from 'react';
import type { Contract, RpcClient } from '@seshboard/protocol/client';
import { basename } from '../../lib/format.ts';
import { companionOfFolder } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { callComputer } from '../computers/callComputer.ts';
import { BROWSER_OWNER } from './browserTabs.ts';
import { projectTiles, sessionTiles, type RepoTile } from './repoTiles.ts';

/** How long a new tab waits for its repository before it shows without. Git answers here in a few hundredths of a second. */
const WAIT_MS = 300;
/** How many of a companion's projects are looked at. */
const PROJECTS = 6;

export interface RepoSection {
  /**
   * `waiting`: git hasn't answered, so nothing shows yet. `late`: the rest shows, with room kept for the row, which stays
   * empty when there is no repository after all. So nothing moves once it shows.
   */
  state: 'waiting' | 'late' | 'ready';
  title: string;
  tiles: readonly RepoTile[];
}

/** The last answer for each session's folder: the next new tab has its tiles at once. */
const known = new Map<string, readonly RepoTile[]>();

/** Asks for the tiles; `show` hears them once git answered, and again with the pull request once gh did. */
async function readTiles(client: RpcClient<Contract>, owner: string, cwd: string | null, projects: readonly string[] | null, show: (tiles: RepoTile[], last: boolean) => void): Promise<void> {
  const remote = parseRemoteRowId(owner);
  if (projects) {
    show(projectTiles(await Promise.all(projects.slice(0, PROJECTS).map((root) => client.call('git.pages', { cwd: root }).catch(() => null)))), true);
    return;
  }
  if (!remote && !cwd) return show([], true);
  // Another computer that is away, gives no Full access or doesn't know the question has no repository to show.
  const pages = await (remote ? callComputer(client, remote.computerId, 'git.pages', { sessionId: remote.sessionId }) : client.call('git.pages', { cwd: cwd! })).catch(() => null);
  show(sessionTiles(pages, undefined), !pages);
  if (!pages) return;
  const { pr } = await (remote ? callComputer(client, remote.computerId, 'git.prFor', { sessionId: remote.sessionId }) : client.call('git.prFor', { cwd: cwd! })).catch(() => ({ pr: null }));
  show(sessionTiles(pages, pr), true);
}

/** The repository tiles of a new tab, for the session `owner` (`on` false: none, as for the Browser view). Mounted once per tab. */
export function useRepoTiles(owner: string, on: boolean): RepoSection {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const ours = on && owner !== BROWSER_OWNER;
  const remote = parseRemoteRowId(owner);
  const cwd = useSessions((s) => s.sessions.get(owner)?.cwd ?? s.live.get(owner)?.cwd ?? null);
  const root = useSessions((s) => s.sessions.get(owner)?.projectRoot ?? s.live.get(owner)?.projectRoot ?? null);
  const projectName = useProjects((s) => (root ? (s.projects.get(root)?.name ?? basename(root)) : null));
  const remoteName = useComputers((s) => (remote ? (s.lists.get(remote.computerId)?.sessions.find((r) => r.id === remote.sessionId)?.projectName ?? null) : null));
  const connected = useComputers((s) => (remote ? s.status?.computers.find((c) => c.id === remote.computerId)?.state === 'connected' : true));
  const companion = useCompanions((s) => companionOfFolder(cwd, s.companions));
  // One that reaches all your projects has none of its own to show.
  const projects = companion ? (companion.projects ?? []) : null;
  const projectsKey = projects?.join('\n') ?? null;

  const key = `${owner}\n${cwd ?? ''}\n${projectsKey ?? ''}`;
  const [section, setSection] = useState<Pick<RepoSection, 'state' | 'tiles'>>(() => {
    const tiles = known.get(key);
    // None known is asked again: a remote may have been added.
    return tiles?.length || !ours || !client ? { state: 'ready', tiles: tiles ?? [] } : { state: 'waiting', tiles: [] };
  });
  useEffect(() => {
    if (!ours || !client) return;
    let current = true;
    const timer = setTimeout(() => setSection((s) => (s.state === 'waiting' ? { ...s, state: 'late' } : s)), WAIT_MS);
    void readTiles(client, owner, cwd, projects, (tiles, last) => {
      if (last) known.set(key, tiles);
      if (!current) return;
      setSection((s) => {
        // On screen already: the row changes in place, but never comes or goes. The next new tab has it right.
        if (s.state === 'ready' && (s.tiles.length > 0) !== tiles.length > 0) return s;
        // What was known from before has the pull request too: it stays until gh answers again.
        if (s.state === 'ready' && !last && s.tiles.length > tiles.length && s.tiles[0]?.url === tiles[0]?.url) return s;
        return { state: s.state === 'late' && !tiles.length ? 'late' : 'ready', tiles };
      });
    });
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [client, key, ours, connected]);
  return { ...section, title: companion ? 'Projects' : (projectName ?? remoteName ?? 'This project') };
}
