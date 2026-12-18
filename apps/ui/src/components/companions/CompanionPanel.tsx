import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { LogOut, MoreHorizontal, NotebookPen, Settings } from 'lucide-react';
import { jobTouchedAt, type NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { basename, shortAge } from '../../lib/format.ts';
import { companionPanel, needsCount, panelRows, panelStateLine, reachLine } from '../../state/companionPanel.ts';
import { useCompanionView } from '../../state/companionViewStore.ts';
import { leaveCompanionView, openInCompanionView, showCompanionChat } from '../../state/companionViewActions.ts';
import { editCompanion, pinCompanion, unpinCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import type { SessionRowData } from '../../state/sessionsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useRemoteRowSplit } from '../../state/useRemoteRows.ts';
import { toast } from '../../state/toastStore.ts';
import { Menu, useMenu } from '../Menu.tsx';
import { useOpenIn } from '../OpenInButton.tsx';
import { SessionRow } from '../sidebar/Sidebar.tsx';
import { useSessionMenu } from '../sidebar/useSessionMenu.tsx';
import { Button } from '../ui/Button.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { useActivityMenu } from './useActivityMenu.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { laneVars, REVIEW_TEXT } from './CompanionOverview.tsx';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { jobGroupEntries } from '../../state/jobGroupEntries.ts';
import { useCompanionSeen } from '../../state/companionSeenStore.ts';
import { seenUpTo } from '../../state/companionSeen.ts';
import { openJobAtQuestion, openJobThread } from '../../state/companionViewActions.ts';
import { useAvatarState, useCompanionMoment, useStatusOf } from './useCompanionFace.ts';
import { doneTouchedAt, useJobReviews } from '../../state/useJobReview.ts';

const NO_COMPUTERS: never[] = [];

/** Re-renders the ages once a minute. */
function useMinute(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Its menu's and footer's actions: pause or resume, its notes (its folder), its settings, the rail. */
function useCompanionActions(companion: NamedCompanion) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const openIn = useOpenIn();
  return {
    pause: () => void client?.call('companions.setPaused', { id: companion.id, paused: !companion.paused }).catch((e: Error) => toast(`Could not ${companion.paused ? 'resume' : 'pause'} ${companion.name}: ${e.message}`)),
    notes: () => void openIn(companion.folder).catch((e: Error) => toast(`Could not open the notes: ${e.message}`)),
    settings: () => editCompanion(companion.id),
  };
}

/** The companion's ⋯ menu, shared by the panel and chat headers. */
export function useCompanionMenu(companion: NamedCompanion): { openBelow(el: HTMLElement): void; node: ReactNode } {
  const actions = useCompanionActions(companion);
  const menu = useMenu();
  const activity = useActivityMenu(companion, !!menu.at);
  const node = menu.at && (
    <Menu
      x={menu.at.x}
      y={menu.at.y}
      width={280}
      label={companion.name}
      onClose={menu.close}
      entries={[
        ...activity,
        { label: companion.paused ? 'Resume' : 'Pause', detail: companion.paused ? undefined : 'It starts no sessions until you resume it', onSelect: actions.pause, data: { 'data-companion-view-pause': companion.paused ? 'resume' : 'pause' } },
        { label: 'Notes', onSelect: actions.notes, data: { 'data-companion-view-notes': true } },
        { label: 'Settings', onSelect: actions.settings, data: { 'data-companion-view-settings': true } },
        companion.pinnedToRail ? { label: 'Unpin from rail', onSelect: () => unpinCompanion(companion.id) } : { label: 'Pin to rail', onSelect: () => pinCompanion(companion.id) },
      ]}
    />
  );
  return {
    openBelow: (el) => {
      const rect = el.getBoundingClientRect();
      menu.openAt(rect.left, rect.bottom + 4);
    },
    node,
  };
}

/** A job's review state as the panel's sections take it: To review, To follow up, or neither. */
const PANEL_REVIEW = { 'to-review': 'review', 'follow-up': 'follow-up', done: 'done', none: null } as const;

/**
 * The panel of a companion's view (#424, board 8): its face and state (a click opens its chat), and its world in
 * sections (Needs you, To review, To follow up, Running, Done today), with Notes, Settings and Leave at the foot. The sidebar's rows and group
 * headers, so it reads as one of the lists; the companion's colour shows only in its face.
 */
export function CompanionPanel() {
  const id = useCompanionView((s) => s.id);
  const companion = useCompanions((s) => s.companions.find((c) => c.id === id) ?? null);
  if (!companion) return null;
  return <Panel companion={companion} />;
}

function Panel({ companion }: { companion: NamedCompanion }) {
  const now = useMinute();
  const face = useAvatarState(companion);
  const moment = useCompanionMoment(companion);
  const statusOf = useStatusOf();
  const localRows = useRows((s) => s.byId);
  const remoteSplit = useRemoteRowSplit();
  const computers = useComputers((s) => s.status?.computers ?? NO_COMPUTERS);
  const permissions = useHosts((s) => s.permissions);
  const selectedId = useSessions((s) => s.selectedId);
  const actions = useCompanionActions(companion);
  const menu = useCompanionMenu(companion);
  const [doneOpen, setDoneOpen] = useState(false);
  // Its sessions on paired computers too, from their last lists (offline ones keep theirs), whatever their Mine / All filter.
  const rowOf = useMemo(() => panelRows(companion.started, localRows, [...remoteSplit.shown, ...remoteSplit.hidden], computers, basename), [companion.started, localRows, remoteSplit, computers]);
  // A finished job waits in To review until read (held there while open); read with work pending, in To follow up.
  const reviews = useJobReviews(companion, statusOf);
  const seen = useCompanionSeen(companion.id);
  const sections = useMemo(
    // A job read today (or closed with Done) counts as touched today: Done today lists it (`jobTouchedAt`).
    () => companionPanel(companion, statusOf, (sid) => doneTouchedAt(jobTouchedAt(seen, sid, rowOf.get(sid)?.updatedAt ?? null), reviews.get(sid)), permissions.values(), now, (sid) => PANEL_REVIEW[reviews.get(sid)?.review ?? 'none'], jobGroupEntries),
    [companion, statusOf, rowOf, permissions, now, reviews, seen],
  );
  const order = useMemo(() => [...sections.needs, ...sections.toReview, ...sections.toFollowUp, ...sections.running, ...sections.doneToday].map((s) => s.sessionId), [sections]);
  const menus = useSessionMenu(order);
  const waitingTool = useMemo(() => new Map([...permissions.values()].map((p) => [p.sessionId, p.toolName])), [permissions]);
  const needs = needsCount(sections);
  const chatShown = !!companion.sessionId && selectedId === companion.sessionId;
  // A job's thread open beside the chat: its row is the selected one. NEW: something in it you haven't seen.
  const openJob = useCompanionThread((s) => (companion.sessionId && chatShown ? (s.open[companion.sessionId] ?? null) : null));
  const jobNewsAt = useCompanionThread((s) => (companion.sessionId ? s.newsAt[companion.sessionId] : undefined));
  const laneOf = useMemo(() => new Map(companion.started.map((s) => [s.sessionId, s.lane])), [companion.started]);

  const sessionRows = (list: typeof sections.needs, section: string) =>
    list.flatMap((s) => {
      const row = rowOf.get(s.sessionId);
      if (!row) return [];
      // A session not indexed yet has no title of its own: the one the companion gave it.
      const data = row.summary ? row : { ...row, title: s.title };
      const review = reviews.get(s.sessionId);
      // NEW as in the job tray: a report you haven't seen, read or closed with Done anywhere.
      const fresh = (jobNewsAt?.[s.sessionId] ?? 0) > seenUpTo({ id: s.sessionId, doneAt: review?.doneAt ?? null, readAt: review?.readAt ?? null }, seen);
      const lane = laneOf.get(s.sessionId) ?? 0;
      const pending = section === 'to-follow-up' ? (reviews.get(s.sessionId)?.followUp ?? null) : null;
      return [
        <li key={s.sessionId} className="relative" style={laneVars(lane)} data-lane={lane} data-companion-panel-session={s.sessionId} data-companion-panel-section={section} data-companion-panel-new={fresh || undefined} data-companion-panel-follow-up={pending ? true : undefined}>
          {fresh && <span aria-hidden className="pointer-events-none absolute top-1/2 right-2 z-[1] size-1.5 -translate-y-1/2 rounded-full bg-warn" data-companion-panel-new-dot />}
          <SessionRow
            data={data}
            selected={openJob === s.sessionId || selectedId === s.sessionId}
            archived={false}
            picked={false}
            picking={false}
            now={now}
            tabbable
            waitingFor={s.status === 'needs-you' ? (waitingTool.get(s.sessionId) === 'AskUserQuestion' ? 'Question' : 'Approval') : null}
            // A job that needs you opens its thread at the question; the others at their thread.
            onClick={(_event: MouseEvent, row: SessionRowData) => (companion.sessionId ? (section === 'needs-you' ? openJobAtQuestion : openJobThread)(companion.sessionId, row.id) : openInCompanionView(row.id))}
            onTogglePick={() => {}}
            onMenu={menus.openSessionMenu}
            onMiddleClick={menus.middleClick}
            // Its lane colour at the right edge, the same as its card's and its thread's.
            endBar="lane-fill"
            // A follow-up says what is still pending, on a line inside its row: "Not pushed", "Uncommitted changes".
            extraLine={pending ? { label: `Follow-up: ${pending.label}`, content: <span data-companion-panel-pending={pending.kind}><span className={REVIEW_TEXT}>Follow-up</span> · {pending.label}</span> } : undefined}
          />
        </li>,
      ];
    });

  const header = (label: string, count: number, tone: 'needs-you' | 'unread' | 'working' | 'neutral', hook: string) => (
    <div className="flex items-end px-2.5 pt-3 pb-1">
      <SectionHeader tone={count > 0 ? tone : 'neutral'} count={count || null} className="h-[22px] flex-1" data-companion-panel-group={hook}>
        {label}
      </SectionHeader>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-companion-panel={companion.name}>
      {/* Its face, name and state: a click opens its chat (selected while the main area shows it). The ⋯ is its own button. */}
      <div className="relative mx-2 mt-2 mb-1 shrink-0" data-companion-panel-header>
        <button
          type="button"
          onClick={showCompanionChat}
          aria-current={chatShown ? 'page' : undefined}
          data-tooltip={`Open the chat with ${companion.name}`}
          className={`flex w-full min-w-0 items-start gap-3 rounded-xl py-2 pr-10 pl-2 text-left ${chatShown ? 'bg-selected' : 'hover:bg-border/45'}`}
          data-companion-panel-open-chat
          data-selected={chatShown || undefined}
        >
          <CompanionAvatar companion={companion} state={face} size={64} loop moments moment={moment} labelled={false} />
          <span className="min-w-0 flex-1 pt-1">
            <span className="block truncate text-title font-semibold text-text">{companion.name}</span>
            <span className="block truncate text-meta text-muted" data-companion-panel-state>
              {panelStateLine(face, sections.running.length, companion.paused)}
            </span>
            <span className="block truncate text-meta text-muted" data-companion-panel-reach>
              {reachLine(companion.projects, companion.reach, companion.folders)}
            </span>
          </span>
        </button>
        <Button variant="quiet" iconOnly icon={<MoreHorizontal size={15} aria-hidden />} aria-label={`${companion.name} options`} data-tooltip="More" onClick={(e) => menu.openBelow(e.currentTarget)} className="absolute top-2 right-1.5" data-companion-panel-menu />
      </div>
      <nav aria-label={`${companion.name}'s world`} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {/* Needs you shows even when empty: it says so. */}
        {header('Needs you', needs, 'needs-you', 'needs-you')}
        {needs === 0 ? (
          <p className="px-2.5 py-1 text-meta text-muted" data-companion-panel-nothing>
            Nothing needs you
          </p>
        ) : (
          <ul className="flex flex-col" data-companion-panel-needs>
            {sections.own.map((q) => (
              <li key={q.requestId}>
                <button type="button" onClick={showCompanionChat} className="relative flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-border/45" data-companion-panel-own={q.requestId}>
                  <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-warn" />
                  <CompanionAvatar companion={companion} state="question" size={24} labelled={false} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body text-text">{q.text}</span>
                    <span className="block truncate text-meta text-muted">
                      {companion.name} asks · {shortAge(q.at, now)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {sessionRows(sections.needs, 'needs-you')}
          </ul>
        )}

        {sections.toReview.length > 0 && (
          <>
            {header('To review', sections.toReview.length, 'unread', 'to-review')}
            <ul className="flex flex-col" data-companion-panel-to-review>
              {sessionRows(sections.toReview, 'to-review')}
            </ul>
          </>
        )}

        {/* Read, with work still pending: until it clears (a commit, a push, a merge) or you close it with Done. */}
        {sections.toFollowUp.length > 0 && (
          <>
            {header('To follow up', sections.toFollowUp.length, 'neutral', 'to-follow-up')}
            <ul className="flex flex-col" data-companion-panel-to-follow-up>
              {sessionRows(sections.toFollowUp, 'to-follow-up')}
            </ul>
          </>
        )}

        {sections.running.length > 0 && (
          <>
            {header('Running', sections.running.length, 'working', 'running')}
            <ul className="flex flex-col" data-companion-panel-running>
              {sessionRows(sections.running, 'running')}
            </ul>
          </>
        )}

        {sections.doneToday.length > 0 && (
          <>
            <div className="flex items-end px-2.5 pt-3 pb-1">
              <SectionHeader
                count={sections.doneToday.length}
                className="h-[22px] flex-1"
                toggle={{ expanded: doneOpen, leading: true, onToggle: () => setDoneOpen((o) => !o), tooltip: doneOpen ? 'Hide' : 'Show', data: { 'data-companion-panel-done-toggle': true } }}
                action={
                  <button type="button" onClick={() => setDoneOpen((o) => !o)} className="ml-auto text-meta font-medium tracking-normal text-muted normal-case hover:text-text" aria-expanded={doneOpen}>
                    {doneOpen ? 'Hide' : 'Show'}
                  </button>
                }
                data-companion-panel-group="done-today"
              >
                Done today
              </SectionHeader>
            </div>
            {doneOpen && (
              <ul className="flex flex-col" data-companion-panel-done>
                {sessionRows(sections.doneToday, 'done-today')}
              </ul>
            )}
          </>
        )}
      </nav>
      <footer className="flex h-10 shrink-0 items-center gap-1 px-2 text-meta" data-companion-panel-footer>
        <Button variant="quiet" size="sm" icon={<NotebookPen size={13} aria-hidden />} onClick={actions.notes} data-companion-panel-notes>
          Notes
        </Button>
        <Button variant="quiet" size="sm" icon={<Settings size={13} aria-hidden />} onClick={actions.settings} data-companion-panel-settings>
          Settings
        </Button>
        <Button variant="quiet" size="sm" icon={<LogOut size={13} aria-hidden />} kbd="Esc" onClick={() => leaveCompanionView()} className="ml-auto" data-companion-view-leave>
          Leave
        </Button>
      </footer>
      {menu.node}
      {menus.overlays}
    </div>
  );
}
