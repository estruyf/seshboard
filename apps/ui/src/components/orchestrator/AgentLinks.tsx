import { Link2, Pause, Play, SquareArrowOutUpRight, Unlink } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentLinkInfo } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { linkCandidates, linksOf } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { agoText } from '../../lib/format.ts';
import { Menu, useMenu } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';

/*
 * Agent links (#419 phase 3): two sessions whose agents may message and wait for each other. The chip in a linked
 * session's header, and the picker behind ⋯ › Link with a session….
 */

/** In the header's meta line: "Linked with <title>" per link; a click opens Open, Pause or Resume, and Unlink. */
export function AgentLinkChips({ sessionId }: { sessionId: string }) {
  const all = useOrchestrators((s) => s.links);
  const links = useMemo(() => linksOf(all, sessionId), [all, sessionId]);
  return links.map(({ link, otherId, otherTitle }) => <AgentLinkChip key={link.id} link={link} otherId={otherId} fallback={otherTitle} />);
}

/** The other session of a link: its title with its computer's name, and what opens it (null when it isn't in the list). */
export function useLinkedPeer(link: AgentLinkInfo, otherId: string, fallback: string | null): { title: string; open: (() => void) | null } {
  // A peer on a paired computer: its title from that computer's list, and the computer's name after it.
  const remote = parseRemoteRowId(otherId);
  const local = useSessions((s) => s.sessions.get(otherId)?.title);
  const there = useComputers((s) => (remote ? s.lists.get(remote.computerId)?.sessions.find((x) => x.id === remote.sessionId)?.title : undefined));
  const computer = useComputers((s) => (remote ? s.status?.computers.find((c) => c.id === remote.computerId)?.name : undefined)) ?? (link.peerDeviceId ? 'another computer' : null);
  const title = `${local ?? there ?? fallback ?? 'a session'}${computer ? ` on ${computer}` : ''}`;
  const open = remote ? () => useComputers.getState().openSession(remote) : local === undefined ? null : () => useSessions.getState().select(otherId);
  return { title, open };
}

function AgentLinkChip({ link, otherId, fallback }: { link: AgentLinkInfo; otherId: string; fallback: string | null }) {
  const { title, open } = useLinkedPeer(link, otherId, fallback);
  const oneWay = link.direction === 'both' ? '' : link.direction === 'out' ? ' (it can’t message this one back)' : ' (this one can’t message it)';
  const menu = useMenu();
  const ref = useRef<HTMLButtonElement>(null);
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const act = (what: string, run: () => Promise<unknown> | undefined) => void run()?.catch((error: Error) => toast(`Couldn't ${what}: ${error.message}`));
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`no-drag flex min-w-0 shrink items-center gap-1 truncate hover:text-text hover:underline @max-[860px]:hidden ${link.paused ? 'text-faint' : 'text-muted'}`}
        onClick={() => (menu.at ? menu.close() : menu.openBelow(ref.current!))}
        aria-haspopup="menu"
        aria-expanded={menu.at !== null}
        data-tooltip={link.paused ? 'Paused: neither session may message the other' : `The agents of both sessions may message each other${oneWay}`}
        data-agent-link={link.id}
        data-agent-link-paused={link.paused || undefined}
      >
        <Link2 size={11} className="shrink-0" aria-hidden />
        <span className="min-w-0 truncate">Linked with {title}</span>
        {/* Only the title is cut: "(paused)" always shows. */}
        {link.paused && <span className="shrink-0">(paused)</span>}
      </button>
      {menu.at && (
        <Menu
          x={menu.at.x}
          y={menu.at.y}
          label="Link"
          anchor={ref}
          onClose={menu.close}
          entries={[
            { label: 'Open', icon: <SquareArrowOutUpRight size={13} />, disabled: !open, onSelect: () => open?.(), data: { 'data-agent-link-open': true } },
            link.paused
              ? { label: 'Resume', icon: <Play size={12} />, disabled: !client, onSelect: () => act('resume the link', () => client?.call('agentLinks.update', { id: link.id, paused: false })), data: { 'data-agent-link-pause': true } }
              : { label: 'Pause', icon: <Pause size={12} />, disabled: !client, onSelect: () => act('pause the link', () => client?.call('agentLinks.update', { id: link.id, paused: true })), data: { 'data-agent-link-pause': true } },
            { label: 'Unlink', icon: <Unlink size={13} />, danger: true, disabled: !client, onSelect: () => act('unlink', () => client?.call('agentLinks.remove', { id: link.id })), data: { 'data-agent-link-remove': true } },
          ]}
        />
      )}
    </>
  );
}

/** Link with a session…: this project's other sessions here, newest first, filtered as you type. Linking needs no card. */
export function LinkSessionDialog({ sessionId, onClose }: { sessionId: string; onClose(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const sessions = useSessions((s) => s.sessions);
  const links = useOrchestrators((s) => s.links);
  const projectRoot = sessions.get(sessionId)?.projectRoot ?? null;
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // This project's sessions on the connected computers that take links, asked once.
  const [remote, setRemote] = useState<Array<{ id: string; title: string; updatedAt: number; computer: string; projectRoot: string }>>([]);
  useEffect(() => {
    if (!client || !projectRoot) return;
    let current = true;
    client.call('agentLinks.candidates', { sessionId }).then(
      ({ sessions }) => current && setRemote(sessions.map((s) => ({ ...s, projectRoot }))),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, sessionId, projectRoot]);
  const candidates = useMemo(
    () => (projectRoot ? linkCandidates<{ id: string; title: string; updatedAt: number; projectRoot: string; computer?: string }>([...sessions.values(), ...remote], sessionId, projectRoot, links, query).slice(0, 50) : []),
    [sessions, remote, sessionId, projectRoot, links, query],
  );

  const pick = async (peerSessionId: string) => {
    if (busy || !client) return;
    setBusy(peerSessionId);
    setError(null);
    try {
      await client.call('agentLinks.create', { sessionId, peerSessionId });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };

  return (
    <Dialog
      width="sm"
      title="Link with a session"
      subtitle="The agents of both sessions can message each other and wait for each other's replies."
      onClose={onClose}
      onSubmit={() => candidates[0] && void pick(candidates[0].id)}
      initialFocus={inputRef}
      data-link-session-dialog
      footer={<Button onClick={onClose}>Cancel</Button>}
    >
      <div className="flex flex-col gap-2">
        <input ref={inputRef} className={`${FIELD} h-7 px-2.5 text-ui`} placeholder="Search this project's sessions" aria-label="Search sessions" value={query} onChange={(e) => setQuery(e.target.value)} data-link-session-search />
        {candidates.length ? (
          <ul className="flex max-h-72 flex-col overflow-y-auto" aria-label="Sessions" aria-busy={busy !== null}>
            {candidates.map((s) => (
              <li key={s.id}>
                <button type="button" className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-ui hover:bg-border/45 disabled:opacity-60" disabled={busy !== null} onClick={() => void pick(s.id)} data-link-session-option={s.id}>
                  <span className="min-w-0 flex-1 truncate">{busy === s.id ? 'Linking…' : s.title}</span>
                  {s.computer && <span className="shrink-0 text-meta text-remote">{s.computer}</span>}
                  <span className="shrink-0 text-meta text-faint">{agoText(s.updatedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-2 py-3 text-ui text-muted">{query.trim() ? 'No session of this project has that in its title.' : 'No other session of this project to link.'}</p>
        )}
        {error && (
          <p role="alert" className="text-meta text-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
