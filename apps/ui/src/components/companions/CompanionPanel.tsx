import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowUpRight, LogOut, MoreHorizontal, NotebookPen, Settings } from 'lucide-react';
import { DONE_TODAY_FIRST, jobStateWord, panelHeaderLine, type NamedCompanion, type PanelSession } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { basename, shortAge } from '../../lib/format.ts';
import { companionPanel, doneTodayRows, jobRowAction, needsCount, panelGroups, panelRows, panelSelection, reachLine } from '../../state/companionPanel.ts';
import { chatLine } from '../../state/companionView.ts';
import { useCompanionView } from '../../state/companionViewStore.ts';
import { leaveCompanionView, openInCompanionView, pickCompanionJob, showCompanionChat } from '../../state/companionViewActions.ts';
import { editCompanion, pinCompanion, unpinCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import type { SessionRowData } from '../../state/sessionsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRemoteRowSplit } from '../../state/useRemoteRows.ts';
import { toast } from '../../state/toastStore.ts';
import { Menu, useMenu } from '../Menu.tsx';
import { useOpenIn } from '../OpenInButton.tsx';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { useSessionMenu } from '../sidebar/useSessionMenu.tsx';
import { Button } from '../ui/Button.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { CompanionHead } from './CompanionHead.tsx';
import { CHIP_DOT } from './companionReplyState.ts';
import { useAvatarState, useCompanionMoment, useStatusOf } from './useCompanionFace.ts';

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

/**
 * The companion's ⋯ menu (the panel's header): About this chat (its agent, profile and reach), its Activity, Pause,
 * Notes, Settings, and its place on the rail.
 */
export function useCompanionMenu(companion: NamedCompanion): { openBelow(el: HTMLElement): void; node: ReactNode } {
  const actions = useCompanionActions(companion);
  const menu = useMenu();
  const profile = useProfiles((s) => (companion.profileId ? s.profiles.find((p) => p.id === companion.profileId) : s.profiles.find((p) => p.isDefault))?.name ?? null);
  const several = useProfiles((s) => s.profiles.length > 1);
  const activityOpen = useCompanionView((s) => s.activity);
  const node = menu.at && (
    <Menu
      x={menu.at.x}
      y={menu.at.y}
      width={240}
      label={companion.name}
      onClose={menu.close}
      entries={[
        { title: 'About this chat', detail: chatLine(companion.agent, several ? profile : null, reachLine(companion.projects, companion.reach)) },
        'separator',
        { label: 'Activity', detail: 'What it started, its questions and its tokens', checked: activityOpen, onSelect: () => useCompanionView.setState((s) => ({ activity: !s.activity })), data: { 'data-companion-view-activity': true } },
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

/**
 * The panel of a companion's view (#424, boards 11 and 12): its header, which is the way to everything with it (its
 * chat), and its jobs, the sessions it started, in groups (Needs you, Running, Done today). A job picked here turns the
 * chat into that job's thread. Notes, Settings and Leave at the foot. The companion's colour shows only in its face.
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
  const job = useCompanionView((s) => s.job);
  const actions = useCompanionActions(companion);
  const menu = useCompanionMenu(companion);
  const [doneOpen, setDoneOpen] = useState(false);
  // Its sessions on paired computers too, from their last lists (offline ones keep theirs), whatever their Mine / All filter.
  const rowOf = useMemo(() => panelRows(companion.started, localRows, [...remoteSplit.shown, ...remoteSplit.hidden], computers, basename), [companion.started, localRows, remoteSplit, computers]);
  const sections = useMemo(() => companionPanel(companion, statusOf, (sid) => rowOf.get(sid)?.updatedAt ?? null, permissions.values(), now), [companion, statusOf, rowOf, permissions, now]);
  const order = useMemo(() => [...sections.needs, ...sections.running, ...sections.doneToday].map((s) => s.sessionId), [sections]);
  const menus = useSessionMenu(order);
  const waitingTool = useMemo(() => new Map([...permissions.values()].map((p) => [p.sessionId, p.toolName])), [permissions]);
  const selection = panelSelection(companion.sessionId, job, selectedId);
  const groups = panelGroups(sections);
  const done = doneTodayRows(sections.doneToday, doneOpen, DONE_TODAY_FIRST);

  const jobRows = (list: readonly PanelSession[], section: string) =>
    list.flatMap((s) => {
      const row = rowOf.get(s.sessionId);
      if (!row) return [];
      const waitingFor = s.status === 'needs-you' ? (waitingTool.get(s.sessionId) === 'AskUserQuestion' ? 'Question' : 'Approval') : null;
      return [
        <JobRow
          key={s.sessionId}
          job={s}
          // A session not indexed yet has no title of its own: the one the companion gave it.
          title={row.summary ? row.title : s.title}
          section={section}
          selected={selection.job === s.sessionId}
          unread={s.status === 'unread'}
          line={`${jobStateWord(s.status, waitingFor)} · ${shortAge(s.at, now)}`}
          onMenu={(event) => menus.openSessionMenu({ x: event.clientX, y: event.clientY }, row)}
        />,
      ];
    });

  const header = (label: string, count: number, tone: 'needs-you' | 'working' | 'neutral', hook: string) => (
    <div className="flex items-end px-2.5 pt-3 pb-1">
      <SectionHeader tone={count > 0 ? tone : 'neutral'} count={count || null} className="h-[22px] flex-1" data-companion-panel-group={hook}>
        {label}
      </SectionHeader>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-companion-panel={companion.name}>
      {/* Its face, name and one line: the way to everything with it. The ⋯ stays its own button in the block. */}
      <div className="relative mx-2 mt-3 shrink-0" data-companion-panel-header>
        <button
          type="button"
          onClick={showCompanionChat}
          aria-current={selection.everything ? 'page' : undefined}
          aria-label={`Everything with ${companion.name}`}
          className={`flex w-full min-w-0 items-center gap-3 rounded-xl py-2 pr-10 pl-2 text-left ${selection.everything ? 'bg-selected' : 'hover:bg-border/45'}`}
          data-companion-panel-everything
          data-selected={selection.everything || undefined}
        >
          <CompanionHead companion={companion} state={face} px={56} from={64} loop moments moment={moment} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-title font-semibold text-text">{companion.name}</span>
            <span className="block truncate text-meta text-muted" data-companion-panel-state>
              {panelHeaderLine(face, sections.running.length, companion.paused, companion.projects, companion.reach)}
            </span>
          </span>
        </button>
        <Button variant="quiet" iconOnly icon={<MoreHorizontal size={15} aria-hidden />} aria-label={`${companion.name} options`} data-tooltip="More" onClick={(e) => menu.openBelow(e.currentTarget)} className="absolute top-1/2 right-1.5 -translate-y-1/2" data-companion-panel-menu />
      </div>
      <nav aria-label={`${companion.name}'s jobs`} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {/* Needs you shows only while something waits. */}
        {groups.includes('needs-you') && (
          <>
            {header('Needs you', needsCount(sections), 'needs-you', 'needs-you')}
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
              {jobRows(sections.needs, 'needs-you')}
            </ul>
          </>
        )}

        {groups.includes('running') && (
          <>
            {header('Running', sections.running.length, 'working', 'running')}
            <ul className="flex flex-col" data-companion-panel-running>
              {jobRows(sections.running, 'running')}
            </ul>
          </>
        )}

        {groups.includes('done-today') && (
          <>
            {header('Done today', sections.doneToday.length, 'neutral', 'done-today')}
            <ul className="flex flex-col" data-companion-panel-done>
              {jobRows(done.shown, 'done-today')}
            </ul>
            {(done.more > 0 || doneOpen) && sections.doneToday.length > DONE_TODAY_FIRST && (
              <button type="button" onClick={() => setDoneOpen((o) => !o)} aria-expanded={doneOpen} className="rounded-lg px-2.5 py-1 text-left text-ui text-muted hover:bg-border/45 hover:text-text" data-companion-panel-done-more>
                {doneOpen ? 'Show less' : `Show ${done.more} more`}
              </button>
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

/**
 * A job in the panel (board 11): its project's icon, its title, and a line with its state dot, word and age. A click
 * picks its thread; a double-click, or ↗ on the selected row, opens the session itself.
 */
function JobRow({ job, title, section, selected, unread, line, onMenu }: { job: PanelSession; title: string; section: string; selected: boolean; unread: boolean; line: string; onMenu(event: MouseEvent): void }) {
  const project = useProjects((s) => s.projects.get(job.projectRoot));
  const act = (input: Parameters<typeof jobRowAction>[0]) => (jobRowAction(input) === 'pick' ? pickCompanionJob(job.sessionId) : openInCompanionView(job.sessionId));
  return (
    <li data-companion-panel-session={job.sessionId} data-companion-panel-section={section}>
      <div className={`relative flex min-w-0 items-center rounded-lg ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}>
        {job.status === 'needs-you' && <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-warn" />}
        <button
          type="button"
          onClick={() => act('click')}
          onDoubleClick={() => act('double-click')}
          onContextMenu={(event) => {
            event.preventDefault();
            onMenu(event);
          }}
          aria-current={selected ? 'true' : undefined}
          className="flex min-w-0 flex-1 items-start gap-2.5 px-2.5 py-1.5 text-left"
          data-companion-job-row={job.sessionId}
          data-selected={selected || undefined}
        >
          <span className="mt-0.5 flex shrink-0">
            <ProjectIcon project={project} root={job.projectRoot} size={22} remote={job.computerId ?? false} />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-body text-text ${unread ? 'font-semibold' : 'font-medium'}`}>{title}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted" data-companion-job-line>
              <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${CHIP_DOT[job.status ?? 'none']}`} />
              <span className="truncate tabular-nums">{line}</span>
            </span>
          </span>
        </button>
        {selected && <Button variant="quiet" size="sm" iconOnly icon={<ArrowUpRight size={14} aria-hidden />} aria-label="Open the session" data-tooltip="Open the session" onClick={() => act('open-button')} className="mr-1.5 shrink-0" data-companion-job-open={job.sessionId} />}
      </div>
    </li>
  );
}
