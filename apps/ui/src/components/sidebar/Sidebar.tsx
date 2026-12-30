import { Archive, Check, Clock, Ellipsis, GitBranch, Globe, SquareTerminal, Bell, CircleDashed, Inbox, ListEnd, NotebookPen, ListTree, PencilLine, PictureInPicture2, Pin, PinOff, Repeat, RotateCcw, Search, Settings, Trash2, TriangleAlert, UserRound, Zap } from 'lucide-react';
import { RowHighlights } from '../highlights/RowHighlights.tsx';
import { CanvasList } from '../canvas/CanvasList.tsx';
import type { SidebarSort, SidebarStyle } from '@seshboard/protocol/bridge';
import { isOtherProviderSession, startedBy as companionStarter, PROVIDER_NAMES, providerOf, runOfParent as protocolRunOfParent, type CatchUp, type RunView } from '@seshboard/protocol/client';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { basename, shortAge } from '../../lib/format.ts';
import { openUnsentList } from '../drafts/UnsentList.tsx';
import { useDraftPreview, useUnsentCount } from '../drafts/useUnsent.ts';
import { Pill } from '../ui/Pill.tsx';
import { useCheckoutBranches } from '../../state/checkoutBranchesStore.ts';
import { quickInfoOf, useCatchUp } from '../../state/catchUpStore.ts';
import { useScrollEdge } from '../ui/useScrollEdge.ts';
import { isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { queueInList } from '../../state/queue.ts';
import { useQueue } from '../../state/useQueue.ts';
import { BrowserTabList } from './BrowserTabList.tsx';
import { useSidebarList, VIEW_LISTS } from '../../state/browserViewStore.ts';
import { FocusList } from '../focus/FocusCounter.tsx';
import { usePanelSlot } from '../../state/panelSlotStore.ts';
import { useTerminals } from '../../state/terminalsStore.ts';
import { useTabCount } from '../../state/webPreviewStore.ts';
import { rowIndicators } from '../webPreview/browserTabs.ts';
import { openBrowserProfiles } from '../webPreview/openBrowserProfiles.ts';
import { useSidebarSections } from '../../state/sidebarSectionsStore.ts';
import { useSidebarFolds } from '../../state/sidebarFoldsStore.ts';
import { buildProjectRows, projectState } from '../../state/sidebarProjectRows.ts';
import { useKeptSessions } from '../../state/keptSessions.ts';
import { startPass } from '../../state/catchUpPass.ts';
import { openNoteEditor } from '../../state/noteEditorStore.ts';
import { openRemindEditor } from '../../state/remindEditorStore.ts';
import { reminderLabel } from '../../state/reminders.ts';
import { useRowLooseEnds } from '../../state/looseEndsStore.ts';
import { looseEndLines, rowLooseEnds } from '../../state/looseEndsText.ts';
import { useLater } from '../../state/laterStore.ts';
import { closedSections, isSectionKey, type SectionKey } from '../../state/sidebarSections.ts';
import { addedProjects } from '../../state/projectList.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { markKept, useSessions, type SessionRowData } from '../../state/sessionsStore.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { countRender, RENDER_COUNTS } from '../../lib/renderCounts.ts';
import { VirtualRows, type VirtualRowsHandle } from './VirtualRows.tsx';
import { useSchedules } from '../../state/schedulesStore.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { useMinimal, usePreferences } from '../../state/preferencesStore.ts';
import { useLimits } from '../../state/limitsStore.ts';
import { rowLimitLabel, stoppedBy } from '../../lib/usageLimit.ts';
import { useShownSidebar, useSidebar } from '../../state/sidebarStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { openSessionManager } from '../../state/sessionManagerStore.ts';
import { archivedPlacement, archivedRevealTop, buildListRows, buildSessionList, groupLabel, doneReason, doneReasonLabel, headerSummary, inScope, isActive, rowStatus, sessionsByHeader, subGroupOpen, triageOrder, waitingLabel, type HeaderKey, type RowStatus, type SidebarListRow, type SubGroups } from '../../state/sidebarRows.ts';
import { NO_PICKS, pickGroup, rangePick, stepPick, togglePick, visiblePicks, type Picks } from '../../state/sessionPicks.ts';
import type { MenuEntry } from '../Menu.tsx';
import { PROFILE_DOT } from '../profiles/ProfileBadge.tsx';
import { laneBarShape, RAIL_TONE, railShape } from './rail.ts';
import { useRowProfile } from '../../state/profilesStore.ts';
import { usePopouts } from '../../state/popoutsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { Kbd } from '../ui/Kbd.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { inWorktree } from '../worktree/branchMenu.ts';
import { ProjectFilter, useProjectIconEntries, type RemoteProjectSummary, type SourceSummary } from './ProjectMenu.tsx';
import { Menu } from '../Menu.tsx';
import { ProjectGroupRow, ProjectSummaryLine, StateDot } from './ProjectGroupRow.tsx';
import { SidebarViewButton } from './SidebarViewButton.tsx';
import { groupedByComputer, groupedByProject } from './sidebarView.ts';
import { ComputerGroupRow } from './ComputerGroupRow.tsx';
import { buildComputerRows } from '../../state/sidebarComputerRows.ts';
import { thisComputerName } from '../../lib/platform.ts';
import { agentNameOf, minimalRowTooltip, rowLeading, sessionRowLabel } from './rowLabel.ts';
import { useSync } from '../../state/syncStore.ts';
import { SyncFooterState } from '../sync/SyncNotices.tsx';
import { StarOnGithub } from './StarOnGithub.tsx';
import { BrowserIntro } from './BrowserIntro.tsx';
import { CompanionsIntro } from './CompanionsIntro.tsx';
import { useDeviceAnnouncement } from '../remote/ConnectedDevices.tsx';
import { ComputerChip, useComputerTint } from '../computers/ComputerChip.tsx';
import { useComputers } from '../../state/computersStore.ts';
import { filterBySource, isRemoteCompanionChat, markFromOthers, offlineLine, THIS_COMPUTER, whoseRow } from '../../state/remoteRows.ts';
import { openRow, useRemoteRowSplit, useRemoteTreeRuns, useShownRowId } from '../../state/useRemoteRows.ts';
import { ATTENTION_LABEL, waitedText, waitedWords, type AttentionState } from '@seshboard/protocol/client';
import { oldestRequest, waitingFor as waitOfRow } from '../../state/attention.ts';
import { waitingDetail, type WaitingRequest } from '../../state/sidebarOrder.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import type { WaitingOrder } from '../../state/sidebarRows.ts';
import { useHeldRead } from '../../state/heldRead.ts';
import { STATE_FILL, STATE_RING, STATE_TEXT, STATE_TINT, StateSquare } from '../attention/AttentionLook.tsx';
import { StatusIcon } from './StatusIcon.tsx';
import { ProviderMark } from '../providers/ProviderMark.tsx';
import { ARCHIVE, useSessionMenu, type FlagChange } from './useSessionMenu.tsx';
import { formatKeys, keysFor, matches, modKey } from '../../lib/shortcuts.ts';
import { useQueueMenu } from '../queue/queueMenu.tsx';
import { useQueueDrag } from '../queue/useQueueDrag.ts';
import { QueueRow } from './QueueRow.tsx';
import { CompanionsSection } from '../companions/CompanionsSection.tsx';
import { isCompanionSession } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { reducedMotion, tween } from './archivedMotion.ts';
import { usePipelines, runOfParent } from '../../state/pipelinesStore.ts';
import { runIsActive } from '../../state/pipelines.ts';
import { parentRunLine, pipelinesRunning, runRowLine, sidebarForest, treeNeedsYouLine } from '../../state/pipelineTree.ts';
import { orchestratorInfo, orchestratorRowLine, startedBy } from '../../state/orchestrator.ts';
import { subSessionsWord } from '../../state/subSessions.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { OrchestratorIcon } from '../orchestrator/OrchestratorOverview.tsx';
import { subGroupKey, usePipelineTree } from '../../state/pipelineTreeStore.ts';
import { isRunRowId } from '../../state/runSelection.ts';
import { askDeleteTree } from '../pipelines/RunTreeDialogs.tsx';
import { PipelineStepRow, PipelineTile, SubGroupRow, TreeChevron } from './pipelineTreeRow.tsx';
import { quickActionForKey, quickActionsFor, quickRowOf, type QuickActionMethod } from './quickActions.ts';
import { undoLastQuickAction } from './quickUndo.ts';
import { RowActions, rowActionsWidth } from './RowActions.tsx';

const SESSION_ROW_HEIGHT: Record<SidebarStyle, number> = { large: 52, standard: 48, compact: 34 };
/** A pipeline's sub-session under its parent: a smaller row. */
const STEP_ROW_HEIGHT: Record<SidebarStyle, number> = { large: 40, standard: 38, compact: 28 };
const ARCHIVED_HEADER_HEIGHT = 34;
const GROUP_HEADER_HEIGHT = 34;
/** The faint "+N hidden" line under a closed section's kept row. */
const HIDDEN_ROW_HEIGHT = 18;
/** The label over a parent's sub-sessions in one state. */
const SUB_GROUP_HEIGHT = 26;
/** A project's header while grouped by project (32px, with 4px above it but the first), and the lines under one. */
const PROJECT_ROW_HEIGHT = 36;
const PROJECT_LINE_HEIGHT = 20;
/** Grouped by project, a session row sits in from its project's header by this much. */
const PROJECT_INDENT = 20;
/** The space below each session button inside its row: picked rows fill it, so a run of picks reads as one block. */
const SESSION_ROW_GAP: Record<SidebarStyle, number> = { large: 4, standard: 4, compact: 2 };

const rowHeight = (row: SidebarListRow, style: SidebarStyle) =>
  row.kind === 'session'
    ? row.child
      ? STEP_ROW_HEIGHT[style]
      : SESSION_ROW_HEIGHT[style]
    : row.kind === 'queue'
      ? SESSION_ROW_HEIGHT[style]
      : row.kind === 'hidden'
        ? HIDDEN_ROW_HEIGHT
        : row.kind === 'sub-group'
        ? SUB_GROUP_HEIGHT
        : row.kind === 'group' || row.kind === 'queue-header'
          ? GROUP_HEADER_HEIGHT - (row.first ? 6 : 0)
          : row.kind === 'project' || row.kind === 'computer'
            ? PROJECT_ROW_HEIGHT - (row.first ? 4 : 0)
            : row.kind === 'project-summary' || row.kind === 'queue-label'
              ? PROJECT_LINE_HEIGHT
              : ARCHIVED_HEADER_HEIGHT;

/** The key a header row's section is stored under, or null for Needs you (it never closes). */
const sectionOfHeader = (row: SidebarListRow): SectionKey | null => (row.kind === 'queue-header' ? 'queue' : row.kind === 'group' && isSectionKey(row.group) ? row.group : null);

/** The 3px rail at a row's left edge: only the states that ask for a look get one. */
/** A row's review time from its catch-up: none without one, or when it needs nothing from you. */
export const reviewOf = (card: CatchUp | undefined) => (card && card.need.kind !== 'none' ? card.reviewMinutes : null);

const AGE_TONE: Partial<Record<Exclude<RowStatus, null>, string>> = { 'needs-you': 'text-warn', running: 'text-accent-ink', unread: 'text-unread' };

/** The selection sheet's actions: three to a row in the sidebar's width, so they keep less padding than a button usually has. */
const pickButton = 'min-w-0 px-1.5!';

/**
 * A section header in the list, with its count. Needs you and Working take their status colour. Every section but
 * Needs you can close: the chevron sits in the gutter, pointing down while open, a closed header
 * says what matters inside ("2 unread"), ⌥-click opens or closes them all, and ← → close and open the focused one.
 */
function GroupHeader({ row, sort, selectAll, onToggle }: { row: Extract<SidebarListRow, { kind: 'group' | 'queue-header' }>; sort: SidebarSort; selectAll: ReactNode; onToggle(section: SectionKey, all: boolean): void }) {
  const section = sectionOfHeader(row);
  const status = row.kind === 'group' && (row.group === 'needs-you' || row.group === 'working') ? row.group : row.kind === 'group' && row.group === 'still-working' ? 'working' : null;
  const summary = headerSummary(row);
  const queue = row.kind === 'queue-header';
  const label = queue ? 'Queue' : groupLabel(row.group, sort);
  // Minimal mode: no colours and no count badges in the headers; the count is plain text after the name.
  const minimal = useMinimal();
  return (
    // The row is taller than the label: it sits at the bottom, just above its sessions.
    <div className={`flex h-full items-end px-2.5 ${row.first ? 'pb-1' : 'pb-1.5'}`} {...(queue ? { 'data-queue-header': true } : {})}>
      <SectionHeader
        tone={minimal ? 'neutral' : (status ?? 'neutral')}
        count={minimal ? null : row.count}
        toggle={
          section
            ? {
                expanded: row.open,
                leading: true,
                onToggle: (event) => onToggle(section, event.altKey),
                tooltip: queue ? 'Prompts waiting to start. Click one to check it in New session; Start runs it now.' : undefined,
                data: { 'data-section-toggle': section, 'data-open': row.open },
              }
            : undefined
        }
        action={
          (summary || selectAll) && (
            <>
              {summary && (
                <span className={`ml-auto text-meta font-medium tracking-normal normal-case ${minimal ? 'text-faint' : summary.tone === 'ok' ? 'text-ok' : 'text-unread'}`} data-section-summary={section ?? undefined}>
                  {summary.text}
                </span>
              )}
              {selectAll}
            </>
          )
        }
        className="h-[22px] flex-1 whitespace-nowrap"
        data-session-group={queue ? undefined : row.group}
      >
        {queue && <ListEnd size={12} className="shrink-0" aria-hidden />}
        <span className="min-w-0 truncate">{label}</span>
        {minimal && row.count > 0 && <span className="font-normal tracking-normal text-faint tabular-nums">{row.count}</span>}
        {/* Waiting for you: how long the sessions waited, added up (Settings › Attention). Select all takes its place while picking: both don't fit. */}
        {row.kind === 'group' && row.waitedMs !== undefined && !selectAll && (
          <span className="ml-auto pl-2 font-medium tracking-normal normal-case tabular-nums" data-waiting-total={row.waitedMs} aria-label={`${waitedWords(row.waitedMs)} in total`}>
            {waitedText(row.waitedMs)} in total
          </span>
        )}
      </SectionHeader>
    </div>
  );
}

/** The Done header, docked under the list while closed and in the list while open: the same toggle in both places. */
function ArchivedHeader({ count, open, onToggle, onMenu, action }: { count: number; open: boolean; onToggle(): void; onMenu(at: { x: number; y: number }): void; action?: ReactNode }) {
  const days = usePreferences((s) => s.prefs.archiveAfterDays);
  const minimal = useMinimal();
  return (
    <SectionHeader
      count={minimal ? null : count}
      toggle={{
        expanded: open,
        onToggle,
        leading: true,
        tooltip: `Marked done by you, or inactive for ${days === 1 ? 'a day' : `${days} days`}. They come back when there is something new.`,
        data: { 'data-archived-toggle': true, 'data-open': open },
      }}
      action={
        <>
          {action}
          <Button
            variant="quiet"
            size="sm"
            iconOnly
            icon={<Ellipsis size={13} aria-hidden />}
            aria-label="Done options"
            aria-haspopup="menu"
            className="ml-auto tracking-normal normal-case"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onMenu({ x: rect.left, y: rect.bottom + 2 });
            }}
            data-archived-menu
          />
        </>
      }
      className="h-[22px] flex-1"
    >
      Done
      {minimal && count > 0 && <span className="font-normal tracking-normal text-faint tabular-nums">{count}</span>}
    </SectionHeader>
  );
}

/** The Done header's menu: every session in Settings › Projects and sessions (showing Done), or the settings for Done. */
const archivedMenu = (at: { x: number; y: number }): { x: number; y: number; entries: MenuEntry[]; label: string } => ({
  ...at,
  label: 'Done',
  entries: [
    { label: 'Manage sessions…', icon: <Archive size={13} aria-hidden />, onSelect: () => openSessionManager({ status: 'archived' }), data: { 'data-archived-manage': true } },
    { label: 'Done settings…', icon: <Settings size={13} aria-hidden />, onSelect: () => openSessionManager({ focus: 'archive' }), data: { 'data-archived-settings': true } },
  ],
});

/** "Select all" on a header while picking: picks every session under it, or takes them all away again. */
function SelectAllButton({ group, all, onClick }: { group: HeaderKey; all: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      data-select-group={group}
      onClick={onClick}
      className="ml-auto self-center rounded px-1 text-ui font-medium tracking-normal text-link normal-case hover:underline"
    >
      {all ? 'Deselect all' : 'Select all'}
    </button>
  );
}

/** Where a project icon was, while picking: a round checkbox on every row, like Mail. A click toggles the row. */
function PickBox({ on, size, onToggle }: { on: boolean; size: number; onToggle(): void }) {
  return (
    <span
      data-pick-box={on}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      style={{ width: size, height: size }}
      className={`flex shrink-0 items-center justify-center rounded-full ${on ? 'bg-accent text-on-accent' : 'border-[1.5px] border-faint/70 hover:border-text'}`}
      aria-hidden
    >
      {on && <Check size={Math.round(size * 0.62)} strokeWidth={3} />}
    </span>
  );
}

/**
 * A waiting row's look (Settings › Attention): its state, whether it shows in the state's colour, how long it waited
 * (null while the time is off) and its detail.
 */
export interface RowAttention {
  state: AttentionState;
  colour: boolean;
  ms: number | null;
  detail: string | null;
}

/** Re-renders relative ages (and the archive cut-off) once a minute. */
function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export const SessionRow = memo(function SessionRow({
  data,
  selected,
  beside = false,
  archived,
  picked,
  picking,
  now,
  tabbable,
  waitingFor,
  draft: shownDraft,
  review = null,
  outside = false,
  inProject = false,
  treeLevel,
  expanded,
  childCount = 0,
  childSummary,
  onToggleTree,
  onClick,
  onTogglePick,
  onMenu,
  onMiddleClick,
  onQuickAction,
  attention = null,
  endBar,
  extraLine,
}: {
  /** A bar at the row's right edge in this fill (a companion job's lane colour, `lane-fill`), the rail's mirror. */
  endBar?: string;
  /** A line of its own under the row's lines, inside the row (a companion job's "Follow-up · Uncommitted changes"). `label` is its words for the row's name. */
  extraLine?: { content: ReactNode; label: string };
  /** Settings › Attention: why it waits, how long (null while the time is off), and the detail for its second line. */
  attention?: RowAttention | null;
  data: SessionRowData;
  selected: boolean;
  /** Shown in another (inactive) pane. */
  beside?: boolean;
  /** Listed under Archived. */
  archived: boolean;
  /** One of several sessions picked with ⌘- or ⇧-click. */
  picked: boolean;
  /** Several sessions are picked: every row shows a checkbox instead of its project icon. */
  picking: boolean;
  now: number;
  /** The list's one Tab stop (roving tabindex): ↑ ↓ move between rows from there. */
  tabbable: boolean;
  /** For a session waiting for you: what it asks for ("Permission: Bash", "Question"). */
  waitingFor: string | null;
  /** The start of an unsent message typed here, when the list says so (null: none shown there). Left out, the row selects its own, so typing in one session re-renders that row only. */
  draft?: string | null;
  /** Minutes its catch-up says a review takes, or null without one (or when it needs nothing from you). */
  review?: number | null;
  /** Its last turn changed files outside the plan (or what you asked for). */
  outside?: boolean;
  /** Listed under its project's header: the state dot takes the project icon's place, and the project's name goes. */
  inProject?: boolean;
  /** In the sidebar's tree (#179): the row is a treeitem at this level. Without one it is a plain button. */
  treeLevel?: number;
  /** A pipeline's parent: whether its sub-sessions show, and how many it has. A chevron opens or closes them. */
  expanded?: boolean;
  childCount?: number;
  /** Closed, with three or more sub-sessions: what in them asks for a look ("2 need you · 6 to review"), in place of how many there are. */
  childSummary?: string;
  onToggleTree?(id: string): void;
  onClick(event: MouseEvent, data: SessionRowData): void;
  onTogglePick(id: string): void;
  onMenu(at: { x: number; y: number }, data: SessionRowData): void;
  onMiddleClick(data: SessionRowData): void;
  /** Quick actions on hover (Settings › Appearance): without it, the row has no buttons. */
  onQuickAction?(method: QuickActionMethod, data: SessionRowData): void;
}) {
  if (RENDER_COUNTS) countRender('SessionRow');
  const project = useProjects((s) => (data.remote ? undefined : s.projects.get(data.projectRoot)));
  // The start of an unsent message typed here (one that counts), or null: selected by the row, so typing in one session re-renders that row only.
  const ownDraft = useDraftPreview(data.id);
  const draft = shownDraft === undefined ? ownDraft : shownDraft;
  const style = usePreferences((s) => s.prefs.sidebarStyle);
  const remote = data.remote ?? null;
  // Another computer's row takes its colour: the chip, the badge on the project's icon.
  const tint = useComputerTint(remote?.computerId);
  // A computer that went offline keeps its last list: its rows are dimmed and say since when.
  const away = remote?.offline ? offlineLine(remote.computerName, remote.lastSeen, now) : null;
  // With a project filter on, every row is in that project: the name would only repeat.
  const filtered = useProjects((s) => s.filter !== null) || inProject;
  const status = rowStatus(data);
  // The companion that started it, when one did: its face on the row, in Waiting for you and To review too.
  // Its summary says so once indexed; the companion's own list does from the start, as "Started by" over the session.
  const starterCompanion = useCompanions((s) => {
    if (remote) return null;
    const id = data.summary?.startedByCompanion;
    return (id ? s.companions.find((c) => c.id === id) : null) ?? companionStarter(s.companions, data.id);
  });
  // Settings › Attention: why it waits, in its colours (not in Done).
  const att = archived ? null : attention;
  // Its colours only while its state's colour is on; off, the row looks as it always did, with the timer.
  const look = att?.colour ? att : null;
  // Whose session it is: from its transcript, or while it starts (not indexed yet) from what runs it. A session on
  // another computer has neither.
  const hostProvider = useHosts((s) => s.hosts.get(data.id)?.provider ?? null);
  // With the browser on: small grey marks for a terminal or a browser the session has open.
  const browserPreview = usePreferences((s) => s.prefs.browserEnabled);
  const terminalOpen = useTerminals((s) => browserPreview && !remote && [...s.terminals.values()].some((t) => t.sessionId === data.id));
  const tabCount = useTabCount(browserPreview && !remote ? data.id : '');
  const opened = rowIndicators({ terminal: terminalOpen, tabs: tabCount });
  const whose = data.summary ? data.summary : remote ? null : { provider: hostProvider };
  const agent = agentNameOf(whose);
  // A pipeline (#179): a run row stands for its run; a session a run started from says where the run is while it goes
  // on, or while its sub-sessions are listed under it.
  // Another computer's run row and runs come from its list, by its own ids.
  const runRow = isRunRowId(data.id) || !!remote?.runRow;
  const runs = usePipelines((s) => s.runs);
  const remoteRuns = useComputers((s) => (remote ? s.lists.get(remote.computerId)?.runs : undefined));
  const run = useMemo<RunView | null>(() => (remote ? (remoteRuns ? protocolRunOfParent(remoteRuns, remote.sessionId) : null) : runOfParent(runs, data.id)), [runs, remoteRuns, data.id, remote]);
  const runShown = run && (runRow || expanded !== undefined || runIsActive(run)) ? run : null;
  // An orchestrator (docs/orchestrator.md) says so on its second line, with how many sessions it started.
  const orchestrated = useOrchestrators((s) => (remote ? null : orchestratorInfo(s.orchestrators, data.id)));
  // Quick actions on hover (Settings › Appearance): small buttons take the age's place while the pointer is on the row, or
  // once Tab moves into them, and the lines make room for them only then, so titles don't jump. None while picking.
  const quickOn = usePreferences((s) => s.prefs.quickActions);
  const quickShow = usePreferences((s) => s.prefs.quickActionsShow);
  const hosted = useHosts((s) => isActiveHost(s.hosts.get(data.id)));
  // Where its + starts, as one object that only changes with the projects.
  const places = useProjects(useShallow((s) => ({ projects: s.projects, questionsDir: s.questionsDir, questionsDirs: s.questionsDirs })));
  const actions = useMemo(
    () => (onQuickAction && !picking && !remote?.offline ? quickActionsFor(quickRowOf(data, archived, { hosted, runs: runs.values(), places }), { quickActions: quickOn, quickActionsShow: quickShow }) : []),
    [onQuickAction, picking, remote, data, archived, hosted, runs, places, quickOn, quickShow],
  );
  const hideForActions = actions.length ? 'group-hover/row:hidden group-has-[:focus-visible]/row:hidden' : '';
  /** A schedule started it (#173): the repeat icon before its second line. */
  const scheduled = useSchedules((s) => !remote && s.bySession.has(data.id));
  /** A trigger started it (#180): the bolt, in the trigger colour, before its status. */
  const localTrigger = useTriggers((s) => (remote ? null : (s.bySession.get(data.id)?.triggerName ?? null)));
  // Another computer says which of its triggers started it.
  const triggered = remote ? (remote.trigger ?? null) : localTrigger;
  const starter = whoseRow(data);
  // A usage limit stopped it: it waits for the limit (or for you to resume), which its second line and tooltip say.
  const limit = useLimits((s) => stoppedBy(s.state, data.id, data.profileId));
  const limitText = limit && status !== 'running' && status !== 'needs-you' ? rowLimitLabel(limit, now) : null;
  // A running session on its project's checkout: the branch the header read from git, once it has.
  const liveCwd = data.live?.cwd && !data.isWorktree && !inWorktree(data.live.cwd) ? data.live.cwd : null;
  const liveBranch = useCheckoutBranches((s) => (liveCwd && s.byCwd.has(liveCwd) ? (s.byCwd.get(liveCwd) ?? 'detached') : null));
  const branch = liveBranch ?? data.branch;
  // New settings from a sync reached it: it restarts after its turn, or it can be restarted (its banner says how).
  const syncMark = useSync((st) => (st.afterTurn.has(data.id) ? 'restarts after this turn' : st.notices.has(data.id) ? 'new settings' : null));
  // A reminder that came due (Remind me later): in the unread colour, with a bell, until you open it.
  const reminderText = !archived && !remote && data.summary?.remindAt != null && data.summary.remindedAt != null ? reminderLabel(data.summary.remindAt, data.summary.remindedAt) : null;
  const emphasised = status === 'needs-you' || status === 'running' || status === 'unread' || reminderText !== null;
  const ageTone = (status && AGE_TONE[status]) ?? 'text-faint';
  const projectName = remote?.projectName ?? project?.name ?? basename(data.projectRoot);
  const titleTone = emphasised || selected ? 'font-semibold text-text' : archived ? 'text-muted' : 'text-text/85';
  // In Done: why ("Done", "Inactive 3 days"). Inactive rows are dimmed, so they don't read as finished by you.
  const archiveAfterDays = usePreferences((s) => s.prefs.archiveAfterDays);
  const done = archived ? doneReason(data, now, archiveAfterDays) : null;
  const doneText = done ? doneReasonLabel(done) : null;
  // What's left, in your words: under the title, but not in Done, where it is kept and hidden.
  const note = archived || remote ? null : (data.summary?.note ?? null);
  const age =
    att && att.ms !== null ? (
      <span className={`shrink-0 text-meta tabular-nums ${look ? `font-semibold ${STATE_TEXT[look.state]}` : ageTone} ${hideForActions}`} data-row-wait={att.ms}>
        {waitedText(att.ms)}
      </span>
    ) : (
      <span className={`shrink-0 text-meta tabular-nums ${ageTone} ${hideForActions}`}>{shortAge(status === 'running' && data.workingSince != null ? data.workingSince : data.updatedAt, now)}</span>
    );
  // The line at the row's left edge. With more than one Claude profile it is the profile's colour, on
  // every row, so you see whose account a session uses at a glance; the status then shows in the age's
  // colour, the bold title and the group. With one profile it is the status (needs you, working, unread).
  const profile = useRowProfile(data);
  // Under a project the state dot says it; the rail stays for a profile's colour.
  const statusRail = inProject ? null : (status && RAIL_TONE[status]) || (reminderText ? RAIL_TONE.unread : null);
  // Minimal mode has no rail: the mark before the title says the state by its shape.
  const minimal = useMinimal();
  const profileRail = profile && !minimal ? PROFILE_DOT[profile.color] : null;
  // A waiting state's bar is in its ink (Settings › Attention); a profile's colour still wins, as for the status.
  const stateRail = look && !inProject ? STATE_FILL[look.state] : null;
  const railTone = minimal ? null : (profileRail ?? stateRail ?? statusRail);
  const rail = railTone && (
    <span
      className={`${railShape(!picked && (selected || beside))} ${railTone} ${archived && !selected ? 'opacity-50' : ''}`}
      data-profile-badge={profileRail && profile ? profile.id : undefined}
      aria-hidden
    />
  );
  // The rail's mirror at the right edge: on the fill while the row is selected, a short bar of its own otherwise.
  const end = endBar && <span aria-hidden className={`pointer-events-none z-[1] ${laneBarShape(!picked && (selected || beside))} ${endBar}`} data-lane-bar />;
  // A line under the others, inside the row, so its hover, selection and click are the row's. Compact and minimal rows
  // wrap onto it.
  const extra = (indent: string) => extraLine && <span className={`min-w-0 basis-full truncate text-meta leading-4 text-muted ${indent}`} data-row-extra-line>{extraLine.content}</span>;
  const pin = data.pinned && <Pin size={11} className="shrink-0 text-faint" aria-hidden />;
  // A companion started it (#424): its head says so, wherever the row is listed.
  const companionMark = starterCompanion && (
    <span className="flex shrink-0" role="img" aria-label={`Started by ${starterCompanion.name}`} data-row-companion={starterCompanion.id}>
      <CompanionAvatar companion={starterCompanion} state="default" size={16} labelled={false} />
    </span>
  );
  // With quick actions the steps toggle is the toolbar's last button, in the chevron's place, so a click aimed at the
  // chevron never lands on Done. The chevron only shows while the pointer is elsewhere.
  const tree = expanded !== undefined && onToggleTree ? { open: expanded, count: childCount, noun: runShown ? ('step' as const) : ('session' as const), onToggle: () => onToggleTree(data.id) } : undefined;
  // A parent of sub-sessions (the Claude app's, start_session's) says how many it holds, before its state. Beside a
  // computer's chip only the number, or the branch has no room left.
  const subCount =
    tree && tree.count > 0 ? (
      <span className={`flex items-center gap-1 ${childSummary ? 'min-w-0' : 'shrink-0'}`} data-row-sub-sessions={tree.count}>
        <ListTree size={11} className="shrink-0 text-pipeline" aria-hidden />
        <span className="min-w-0 truncate">{childSummary ?? (remote ? tree.count : subSessionsWord(tree.count))} ·</span>
      </span>
    ) : null;
  // Before what the session waits for or how long its review takes, at most half the line: that text keeps the rest.
  const summary = childSummary && <span className="flex max-w-1/2 min-w-0">{subCount}</span>;
  const treeInActions = actions.length > 0 && tree !== undefined;
  const buttons = actions.length + (treeInActions ? 1 : 0);
  const chevron = tree && <TreeChevron open={tree.open} count={tree.count} noun={tree.noun} className={hideForActions} onToggle={tree.onToggle} />;
  // An unsent message: a pen in the same corner, never in a status colour.
  const pen = draft !== null && <PencilLine size={11} className="shrink-0 text-faint" aria-hidden data-row-pen />;
  // A note the row has no line for (compact rows, or while what the session needs takes the line): a mark in the same corner.
  const noteMark = note !== null && (style === 'compact' || status === 'needs-you') && (
    <span className="flex shrink-0 text-faint" data-tooltip={`Note: ${note}`} aria-hidden data-row-note-mark>
      <NotebookPen size={11} aria-hidden />
    </span>
  );
  // Loose ends: what it left behind in git or on GitHub, or a queued prompt. The tooltip lists them, the unsent message too.
  const gitEnds = useRowLooseEnds(data.id);
  const queued = useLater((s) => s.items.some((item) => item.waitFor.kind === 'session' && item.waitFor.sessionId === data.id));
  const leftLines = remote ? [] : looseEndLines(rowLooseEnds(gitEnds, { draft: draft !== null, queued }));
  const loose = !remote && (gitEnds.length > 0 || queued) && (
    <span className="flex shrink-0 text-muted" data-tooltip={leftLines.join('\n')} aria-hidden data-row-loose-ends={gitEnds.map((e) => e.kind).join(' ') || 'queued'}>
      <CircleDashed size={11} aria-hidden />
    </span>
  );
  // Open in a window of its own: a click brings that window to the front.
  const ownWindow = usePopouts((s) => s.ids.has(data.id));
  const windowMark = ownWindow && <PictureInPicture2 size={11} className="shrink-0 text-faint" aria-hidden data-row-own-window />;
  // Files changed outside the plan: worth a look before anything else is done with it.
  const warning = outside && (
    <span className="flex shrink-0 text-caution" data-tooltip="Files outside the plan" aria-label="Files outside the plan" role="img" data-row-outside>
      <TriangleAlert size={12} aria-hidden />
    </span>
  );
  // What it needs from you and how long that takes, from its catch-up: "needs you · ~1 min", "~2 min to review".
  const reviewText = review === null || status === 'running' ? null : status === 'needs-you' ? `needs you · ~${review} min` : `~${review} min to review`;
  const dot = (size: number) => (
    <span className={`flex shrink-0 items-center justify-center ${archived && !selected ? 'opacity-60' : ''}`} style={{ width: size }}>
      <StateDot state={projectState(data)} />
    </span>
  );
  const icon = (size: number) =>
    picking ? (
      <PickBox on={picked} size={size} onToggle={() => onTogglePick(data.id)} />
    ) : look ? (
      <StateSquare state={look.state} size={22} />
    ) : inProject ? (
      dot(size)
    ) : (
      <span className={`flex shrink-0 ${archived && !selected ? 'opacity-60' : ''}`}>
        {runRow ? <PipelineTile size={size} /> : <ProjectIcon project={project} root={data.projectRoot} size={size} name={remote?.projectName} remote={remote !== null} />}
      </span>
    );
  // Below the row's corner, for menus opened from the keyboard (or VoiceOver, which sends a contextmenu at 0,0).
  const menuAt = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + 24, y: rect.top + Math.min(rect.height, 40) };
  };
  const common = {
    type: 'button' as const,
    'data-session-id': data.id,
    'data-in-app': data.inApp,
    'data-run-row': runRow || undefined,
    'data-tree-parent': expanded,
    ...(treeLevel ? { role: 'treeitem', 'aria-level': treeLevel, 'aria-expanded': expanded, 'aria-selected': selected } : {}),
    tabIndex: tabbable ? 0 : -1,
    'aria-current': selected ? ('true' as const) : undefined,
    // The visible lines lean on icons, colour and short ages; this says the same in words.
    // Indexed sessions have a transcript, so they can be pinned and archived.
    'data-indexed': data.summary !== null,
    'data-archived': archived || undefined,
    'data-done-reason': done?.kind,
    'data-picked': picked || undefined,
    'data-has-draft': draft !== null || undefined,
    'data-attention': att?.state,
    // A session a companion started (#424): it turns unread to review like any other, without a notification of its own.
    'data-companion-started': data.summary?.startedByCompanion ? true : undefined,
    'aria-label': [sessionRowLabel({ attention: att ? { word: ATTENTION_LABEL[att.state], waited: att.ms === null ? null : waitedWords(att.ms) } : null, title: data.title, project: projectName, status, pinned: data.pinned, archived: doneText, note, left: leftLines, reminder: reminderText, picked, beside, ownWindow, draft: draft !== null, agent, pipeline: runShown ? (runRow ? runRowLine(runShown, null) : parentRunLine(runShown, null)) : null, updatedAt: data.updatedAt, now }), childSummary ? `${subSessionsWord(childCount)}: ${childSummary.replaceAll(' · ', ', ')}` : null, scheduled ? 'from a schedule' : null, data.summary && isOtherProviderSession(data.summary) ? `${PROVIDER_NAMES[providerOf(data.summary)]} session` : null, triggered !== null ? `started by ${triggered || 'a trigger'}` : null, starterCompanion ? `started by ${starterCompanion.name}` : null, limitText, extraLine?.label, remote ? `on ${remote.computerName}` : null, ...opened.map((kind) => `${kind} open`)].filter(Boolean).join(', '),
    onClick: (e: MouseEvent) => onClick(e, data),
    // A middle-click archives a finished session, as closing a tab would.
    onAuxClick: (e: MouseEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      onMiddleClick(data);
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault();
      onMenu(e.clientX === 0 && e.clientY === 0 ? menuAt(e.currentTarget) : { x: e.clientX, y: e.clientY }, data);
    },
    // ⇧F10 (and the menu key) open the same menu as a right-click. While picking, Space ticks the row's checkbox.
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
        e.preventDefault();
        onMenu(menuAt(e.currentTarget), data);
      } else if (e.key === ' ' && picking) {
        e.preventDefault();
        onTogglePick(data.id);
      }
    },
    'data-row-limit': limitText !== null || undefined,
    'data-remote-row': remote ? remote.computerId : undefined,
    'data-remote-offline': remote?.offline || undefined,
    'data-tooltip': [
      data.title,
      style === 'compact' ? doneText : null,
      style === 'compact' ? reminderText : null,
      style === 'compact' && note ? `Note: ${note}` : null,
      style === 'compact' && !inProject ? projectName : null,
      style === 'compact' ? branch : null,
      style === 'compact' || childSummary ? waitingFor : null,
      childSummary ? `${subSessionsWord(childCount)}: ${childSummary}` : null,
      limitText,
      starterCompanion ? `Started by ${starterCompanion.name}. ${starterCompanion.name} follows it.` : null,
      profile ? `Profile: ${profile.name}` : null,
      data.summary?.cwd,
      remote && !away ? `On ${remote.computerName}` : null,
      away,
    ]
      .filter(Boolean)
      .join('\n'),
  };
  // A remote session's computer, at the end of its second line. It gives way under the row's buttons, as the age does.
  const chip = remote && <ComputerChip name={remote.computerName} size="sidebar" offline={remote.offline} className={`ml-auto ${hideForActions}`} />;
  const dim = away || (done?.kind === 'inactive' && !selected) ? 'opacity-55' : '';
  // Selection is a neutral fill (a yellow tint vanishes on the light sidebar). Picked rows sit on a
  // tinted block the list draws behind them, so they need no fill of their own.
  const surface = picked
    ? ''
    : look && !minimal
      ? // A waiting row keeps its state's tint; selected, a ring in its ink says so.
        `${STATE_TINT[look.state]} ${selected ? `ring-[1.5px] ring-inset ${STATE_RING[look.state]}` : beside ? 'ring-1 ring-inset ring-border' : ''}`
      : selected
      ? 'bg-selected'
      : beside
        ? 'bg-border/45 ring-1 ring-inset ring-border'
        : // With quick actions the row's wrapper keeps the hover while the pointer is on a button over it.
          onQuickAction
          ? 'group-hover/row:bg-border/45'
          : 'hover:bg-border/45';
  const room = actions.length ? 'group-hover/row:pr-(--row-actions-room) group-has-[:focus-visible]/row:pr-(--row-actions-room)' : '';
  // The buttons sit 6px from the row's right edge, with 4px between them and the lines.
  const roomStyle = actions.length || tint ? ({ ...tint, ...(actions.length ? { '--row-actions-room': `${rowActionsWidth(buttons) + 10}px` } : {}) } as CSSProperties) : undefined;
  const withActions = (row: ReactNode) =>
    onQuickAction ? (
      <div className="group/row relative" role="none" data-row-wrap>
        {row}
        {actions.length > 0 && <RowActions id={data.id} title={data.title} actions={actions} tree={treeInActions ? tree : undefined} tabbable={tabbable} onAction={(action) => onQuickAction(action.method, data)} />}
      </div>
    ) : (
      row
    );

  if (minimal) {
    // Minimal mode: one line, the state as a shape, the title (bold only when it needs you) and the age. The project,
    // branch, computer and what is open move to the tooltip.
    const tooltip = minimalRowTooltip({
      title: data.title,
      waitingFor: look ? [ATTENTION_LABEL[look.state], look.detail].filter(Boolean).join(' · ') : waitingFor,
      subSessions: childSummary ? `${subSessionsWord(childCount)}: ${childSummary}` : null,
      project: inProject ? null : projectName,
      branch,
      computer: remote ? (away ?? remote.computerName) : null,
      terminal: terminalOpen,
      tabs: tabCount,
      note,
      reminder: reminderText,
      done: doneText,
      limit: limitText,
      profile: profile?.name ?? null,
      cwd: data.summary?.cwd ?? null,
    });
    const tone = status === 'needs-you' ? 'font-semibold text-text' : selected ? 'text-text' : archived ? 'text-muted' : 'text-text/85';
    return withActions(
      // Tight on the left: the mark sits near the row's edge and the title right after it.
      <button {...common} data-tooltip={tooltip} data-row-minimal style={roomStyle} className={`relative flex w-full items-center gap-1.5 rounded-md pr-2.5 pl-1.5 text-left text-meta ${extraLine ? 'min-h-8 flex-wrap gap-y-0 py-1.5' : 'h-8'} ${surface} ${dim} ${room}`}>
        {end}
        {picking ? icon(14) : rowLeading(runRow ? 'run' : 'session', { minimal }) === 'state' ? <StatusIcon status={status} agent={agent} variant="minimal" tone={look ? STATE_TEXT[look.state] : undefined} label={look ? ATTENTION_LABEL[look.state] : undefined} /> : icon(14)}
        <span className={`min-w-0 flex-1 truncate text-body ${tone}`} data-row-title>
          {data.title}
        </span>
        {pin}
        {pen}
        <RowHighlights highlights={data.summary?.highlights} />
        {warning}
        {att && att.ms !== null ? age : <span className={`shrink-0 text-meta text-faint tabular-nums ${hideForActions}`}>{shortAge(status === 'running' && data.workingSince != null ? data.workingSince : data.updatedAt, now)}</span>}
        {chevron}
        {extra('pl-5')}
      </button>,
    );
  }

  if (style === 'compact') {
    return withActions(
      // One line: the state dot, the title and the age. The branch, what it waits for and its computer are in the tooltip.
      <button {...common} style={roomStyle} className={`relative flex w-full items-center gap-2 rounded-md px-2.5 text-left text-meta ${extraLine ? 'min-h-8 flex-wrap gap-y-0 py-1.5' : 'h-8'} ${surface} ${dim} ${room}`}>
        {rail}
        {end}
        {picking ? icon(16) : look ? <StateSquare state={look.state} size={16} /> : dot(inProject ? 18 : 16)}
        <span className={`min-w-0 flex-1 truncate text-body ${titleTone}`}>{data.title}</span>
        {companionMark}
        {pin}
        {windowMark}
        {pen}
        {noteMark}
        <RowHighlights highlights={data.summary?.highlights} />
        {loose}
        {warning}
        {status === 'error' && <span className={`flex shrink-0 ${hideForActions}`}><StatusIcon status={status} agent={agent} /></span>}
        {age}
        {chevron}
        {extra('pl-6')}
      </button>,
    );
  }

  // Two lines: the title with its age, then what it waits for (needs you) or where it runs. A session a schedule
  // started has the repeat icon first.
  const place = [branch, filtered ? null : projectName].filter(Boolean);
  const lines = (
    <span className="grid min-w-0 flex-1 gap-px">
      <span className="flex min-w-0 items-center gap-2">
        <span className={`min-w-0 flex-1 truncate text-body leading-5 ${titleTone}`}>{data.title}</span>
        {/* The pin sits with the age in the title's corner, as in the compact row. */}
        <span className="flex shrink-0 items-center gap-1">
          {pin}
          {windowMark}
          {pen}
          {noteMark}
          <RowHighlights highlights={data.summary?.highlights} />
          {loose}
          {warning}
          {age}
          {chevron}
        </span>
      </span>
      <span className="flex h-4 min-w-0 items-center gap-1.5 text-meta text-faint">
        <ProviderMark session={whose} />
        {companionMark}
        {triggered !== null && <Zap size={11} className="shrink-0 text-trigger" aria-label={`Started by ${triggered || 'a trigger'}`} role="img" data-row-triggered />}
        {scheduled && <Repeat size={11} className="shrink-0" aria-label="From a schedule" role="img" data-row-scheduled />}
        {look ? (
          // Why it waits, in its ink: "Question · Push to #2502, or open a new PR?".
          <>
            {summary}
            <span className={`min-w-0 flex-1 truncate ${STATE_TEXT[look.state]}`} data-row-attention={look.state}>
              <span className="font-semibold">{ATTENTION_LABEL[look.state]}</span>
              {look.detail && ` · ${look.detail}`}
            </span>
          </>
        ) : reminderText && status !== 'needs-you' ? (
          <span className="flex min-w-0 flex-1 items-center gap-1 text-unread" data-row-reminder>
            <Bell size={11} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{[reminderText, note].filter(Boolean).join(' · ')}</span>
          </span>
        ) : note && status !== 'needs-you' ? (
          // Your note takes the second line from the review time, the run, the draft and the branch; what a waiting
          // session asks for still wins.
          <span className="flex min-w-0 flex-1 items-center gap-1 text-muted" data-row-note>
            <NotebookPen size={11} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{note}</span>
          </span>
        ) : reviewText ? (
          <span className="flex min-w-0 flex-1 items-center gap-1" data-row-review={review}>
            {summary ?? subCount}
            <span className="min-w-0 truncate">
              {!filtered && `${projectName} · `}
              <span className={status === 'needs-you' ? 'font-medium text-warn' : ''}>{reviewText}</span>
              {/* Who started it from afar stays on this line too (#419: a session another computer started). */}
              {starter && !remote?.fromOthers && (
                <>
                  {' · '}
                  <span className="text-remote" data-row-started-by={remote?.mine ? 'me' : 'other'}>
                    {starter}
                  </span>
                </>
              )}
            </span>
          </span>
        ) : waitingFor ? (
          <>
            {summary}
            {/* The counts already say it needs you. */}
            <span className="min-w-0 flex-1 truncate font-medium text-warn">{childSummary ? waitingFor.replace('Needs you · ', '') : waitingFor}</span>
          </>
        ) : runShown ? (
          // Where the pipeline is: "Validate · 3 of 4 · switchboard", or a run row's "Run · Plan · 1 of 4 · switchboard".
          <span className="flex min-w-0 flex-1 items-center gap-1" data-row-run={runShown.run.id}>
            {!runRow && <ListTree size={11} className="shrink-0 text-pipeline" aria-hidden />}
            <span className="min-w-0 truncate">{runRow ? runRowLine(runShown, filtered ? null : projectName) : parentRunLine(runShown, filtered ? null : projectName)}</span>
          </span>
        ) : orchestrated ? (
          <span className="flex min-w-0 flex-1 items-center gap-1" data-row-orchestrator={orchestrated.workers.length}>
            <OrchestratorIcon size={11} />
            {childSummary && subCount}
            <span className="min-w-0 flex-1 truncate">{orchestratorRowLine(orchestrated.workers.length, filtered ? null : projectName)}</span>
          </span>
        ) : limitText ? (
          <span className="flex min-w-0 flex-1 items-center gap-1 text-muted">
            <Clock size={11} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{limitText}</span>
          </span>
        ) : draft !== null && status !== 'needs-you' && status !== 'running' ? (
          // Nothing going on: the draft takes the line. Needs you and Working keep theirs; only the pen shows then.
          <span className="min-w-0 flex-1 truncate" data-row-draft>
            <span className="text-muted">Draft: </span>
            <span className="text-text/80 italic">{draft}</span>
          </span>
        ) : (
          <>
            {subCount}
            {/* In Done, why comes first, before the branch. */}
            {doneText && status !== 'unread' && (
              <span className="shrink-0" data-row-done={done?.kind}>
                {doneText} ·
              </span>
            )}
            {status !== 'unread' && branch && <GitBranch size={11} className={`shrink-0 ${data.isWorktree ? 'text-accent-ink/80' : ''}`} aria-hidden />}
            {/* Finished with something you haven't read: say so where the branch would be. */}
            <span className="min-w-0 flex-1 truncate">
              {(status === 'unread' ? ['Finished, unread', filtered ? null : projectName].filter(Boolean) : place).join(' · ')}
              {syncMark && <span data-row-sync-restart={syncMark}>{` · ${syncMark}`}</span>}
              {/* Whose it is: Me for mine on another computer, else who started it there, or that a search found it
                  among the hidden. Here, only a session a paired device started from afar, or added to its own, names it. */}
              {remote?.fromOthers ? (
                <span data-row-from-others> (from others on {remote.computerName})</span>
              ) : starter ? (
                <>
                  {' · '}
                  <span className="text-remote" data-row-started-by={remote?.mine ? 'me' : 'other'}>
                    {starter}
                  </span>
                </>
              ) : null}
            </span>
          </>
        )}
        {chip}
        {opened.map((kind) => (
          <span key={kind} role="img" aria-label={kind === 'terminal' ? 'A terminal is open' : 'A browser is open'} data-tooltip={kind === 'terminal' ? 'A terminal is open' : 'A browser is open'} className="flex shrink-0 text-faint" data-session-open={kind}>
            {kind === 'terminal' ? <SquareTerminal size={11} aria-hidden /> : <Globe size={11} aria-hidden />}
          </span>
        ))}
        {/* The rail and the age's colour already say needs you, working and unread; the icon is for the rest. With no
            status its empty slot gives way to the computer's chip and the terminal and browser marks, so they end under
            the age. */}
        {!statusRail && !look && (status || (opened.length === 0 && !chip)) && <StatusIcon status={status} agent={agent} />}
      </span>
      {extra('')}
    </span>
  );

  return withActions(
    <button
      {...common}
      style={roomStyle}
      className={`relative flex w-full items-center gap-2.5 rounded-lg pr-2.5 pl-3 text-left ${extraLine ? `py-1.5 ${style === 'large' ? 'min-h-12' : 'min-h-11'}` : style === 'large' ? 'h-12' : 'h-11'} ${surface} ${dim} ${room}`}
    >
      {rail}
      {end}
      {/* The project's icon tells rows from different projects apart inside a status group. */}
      {icon(style === 'large' ? 24 : 18)}
      {lines}
    </button>,
  );
});

/**
 * A sentence for the sidebar's polite live region when a session starts waiting for you (a permission
 * or a question). Only new arrivals count, not the ones already waiting when the list loaded, and the
 * text clears after a while so the same session waiting again is announced again.
 */
function useWaitingAnnouncement(rows: SessionRowData[], loaded: boolean): string {
  const [notice, setNotice] = useState('');
  const seen = useRef<Set<string> | null>(null);
  const clear = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(clear.current), []);
  useEffect(() => {
    if (!loaded) return;
    const waiting = rows.filter((row) => row.live?.status === 'needs-you');
    const before = seen.current;
    seen.current = new Set(waiting.map((row) => row.id));
    const fresh = before ? waiting.filter((row) => !before.has(row.id)) : [];
    if (fresh.length === 0) return;
    setNotice(fresh.length === 1 ? `“${fresh[0]!.title}” is waiting for you.` : `${fresh.length} sessions are waiting for you.`);
    clearTimeout(clear.current);
    clear.current = setTimeout(() => setNotice(''), 5_000);
  }, [rows, loaded]);
  return notice;
}

export function Sidebar() {
  if (RENDER_COUNTS) countRender('Sidebar');
  const baseRows = useRows((s) => s.rows);
  const anySessions = useSessions((s) => s.sessions.size > 0);
  const waiting = useHosts((s) => s.permissions.size);
  const search = useSessions((s) => s.filter);
  // The filter field shows from the header's button, and stays while it has text.
  const [filterOpen, setFilterOpen] = useState(false);
  const filterShown = filterOpen || search !== '';
  const filterRef = useRef<HTMLInputElement>(null);
  const filterId = useId();
  const revealFilter = () => {
    setFilterOpen(true);
    requestAnimationFrame(() => filterRef.current?.focus());
  };
  const filterButton = () => document.querySelector<HTMLElement>('[data-sidebar-open] [data-filter-toggle]');
  const selectedId = useSessions((s) => s.selectedId);
  const paneIds = useSessions((s) => s.paneIds);
  const complete = useSessions((s) => s.complete);
  const loaded = useSessions((s) => s.loaded);
  // Settings is a sheet over the session, which stays selected in the list behind it.
  const listView = useSessions((s) => (s.view === 'settings' ? s.settingsFrom : s.view));
  const { setFilter: setSearch, select } = useSessions.getState();
  const projectFilter = useProjects((s) => s.filter);
  const archivedOpen = useProjects((s) => s.archivedOpen);
  const queue = useQueue();
  const queueEntries = useMemo(() => queueInList(queue.entries, { search, project: projectFilter }), [queue.entries, search, projectFilter]);
  const queueReady = queueEntries.filter((e) => e.state === 'ready').length;
  const sectionsOpen = useSidebarSections((s) => s.open);
  // Search and the project filter show every section; the saved state comes back when they're cleared.
  const closed = useMemo(() => closedSections(sectionsOpen, { search, project: projectFilter }), [sectionsOpen, search, projectFilter]);
  const { toggleArchived } = useProjects.getState();
  const noProjects = useProjects((s) => s.loaded && addedProjects(s.projects).length === 0);
  const [picks, setPicks] = useState<Picks>(NO_PICKS);
  const now = useNow();
  // Minimal mode lists every row on one line, so the list measures them as Compact.
  const sidebarStyle = usePreferences((s) => (s.prefs.minimalMode ? 'compact' : s.prefs.sidebarStyle));
  const scope = usePreferences((s) => s.prefs.sessionScope);
  const archiveAfterDays = usePreferences((s) => s.prefs.archiveAfterDays);
  const updatePrefs = usePreferences((s) => s.update);
  const sort = usePreferences((s) => s.prefs.sidebarSort);
  // The View button: grouped by state, by project (with All projects only) or by computer, and whether Done shows.
  const grouping = usePreferences((s) => s.prefs.sidebarGroup);
  const showDone = usePreferences((s) => s.prefs.sidebarShowDone);
  const byProject = groupedByProject(grouping, projectFilter);
  const byComputer = groupedByComputer(grouping);
  const folded = useSidebarFolds((s) => s.folded);
  const projectMap = useProjects((s) => s.projects);
  const catchUps = useCatchUp((s) => s.cards);
  const quick = useMemo(() => quickInfoOf(catchUps), [catchUps]);
  const savedWidth = useSidebar((s) => s.width);
  // Drawn at the open width while the frame eases open or closed, so it slides rather than reflows. In a small window the
  // frame is fitted narrower: the panel takes that width, or its rows would be cut at the frame's edge (the selected row
  // a grey strip beside the view, the counts gone).
  const fitted = useShownSidebar();
  const width = fitted.state === 'open' ? fitted.width : savedWidth;
  // Unsent messages: a pen (and the draft's start) on their rows, the count in the footer (New session's pen is on the nav rail).
  // Only the count: each row selects the start of its own draft (`useDraftPreview`), so a keystroke re-renders one row.
  const unsentCount = useUnsentCount();

  const kept = useKeptSessions();
  // A companion's own sessions show in the Companions section above the list, not in it (#424).
  const companions = useCompanions((s) => s.companions);
  const all = useMemo(() => markKept(baseRows, kept).filter((row) => inScope(row, scope) && !isCompanionSession(row.projectRoot, companions)), [baseRows, kept, scope, companions]);
  // Other computers' sessions sit in the same groups; the Computers filter can leave out any computer, this one too.
  // A computer set to Mine leaves out the others' sessions there (its chip's menu counts them); a search still finds
  // them, marked as theirs.
  // Another computer's companion chats are in the Companions section too, as this computer's are.
  const remoteSplit = useRemoteRowSplit();
  const remoteRows = useMemo(() => remoteSplit.shown.filter((row) => !isRemoteCompanionChat(row)), [remoteSplit.shown]);
  const othersRows = useMemo(() => remoteSplit.hidden.filter((row) => !isRemoteCompanionChat(row)), [remoteSplit.hidden]);
  const hidden = useComputers((s) => s.hidden);
  const searchingOthers = search.trim() !== '' && othersRows.length > 0;
  const merged = useMemo(
    () => filterBySource([...all, ...remoteRows, ...(searchingOthers ? othersRows.map(markFromOthers) : [])], hidden),
    [all, remoteRows, othersRows, searchingOthers, hidden],
  );
  // Pipelines (#179): run rows join the list, sub-sessions nest under their parent, and a parent takes its children's
  // most urgent state. Parents start closed.
  const runs = usePipelines((s) => s.runs);
  const remoteRuns = useRemoteTreeRuns();
  // An orchestrator's sessions nest under it the same way (docs/orchestrator.md).
  const orchestrators = useOrchestrators((s) => s.orchestrators);
  // So do the sessions other sessions started (start_session).
  const startedChildren = useOrchestrators((s) => s.started);
  const started = useMemo(() => startedBy(orchestrators, startedChildren), [orchestrators, startedChildren]);
  const forest = useMemo(() => sidebarForest(merged, runs.values(), now, archiveAfterDays, kept, remoteRuns, started), [merged, runs, now, archiveAfterDays, kept, remoteRuns, started]);
  const openParents = usePipelineTree((s) => s.open);
  // Three or more sub-sessions are split by state under their parent (Settings › Appearance › Sidebar). A search opens every group.
  const groupsOn = usePreferences((s) => s.prefs.subSessionGroups);
  const groupsClosed = usePreferences((s) => s.prefs.subSessionGroupsClosed);
  const groupsByHand = usePipelineTree((s) => s.groups);
  // Sessions read while open keep their section (`heldRead.ts`): the list regroups when one is released.
  const heldRead = useHeldRead((s) => s.ids);
  const { active, archived, snoozed } = useMemo(
    () => buildSessionList(forest.roots, { search, project: projectFilter, now, archiveAfterDays, children: forest.children }),
    [forest, search, projectFilter, now, archiveAfterDays],
  );
  const counts = useMemo(() => {
    const map = new Map<string, { total: number; active: number }>();
    for (const row of [...all, ...remoteRows]) {
      const entry = map.get(row.projectRoot) ?? { total: 0, active: 0 };
      entry.total++;
      if (isActive(row, now, archiveAfterDays)) entry.active++;
      map.set(row.projectRoot, entry);
    }
    return map;
  }, [all, now, archiveAfterDays]);

  // "Show sessions from" in the project menu: each computer with its counts, and the projects other computers list.
  const computers = useComputers((s) => s.status?.computers);
  const sourceSummaries = useMemo<SourceSummary[]>(() => {
    if (!computers?.length) return [];
    const needs = (rows: readonly SessionRowData[]) => rows.filter((row) => rowStatus(row) === 'needs-you').length;
    return [
      { source: THIS_COMPUTER, label: thisComputerName(), total: all.filter((row) => isActive(row, now, archiveAfterDays)).length, waiting: needs(all), offline: false, remote: false },
      ...computers.map((computer) => {
        const rows = remoteRows.filter((row) => row.remote?.computerId === computer.id);
        return { source: computer.id, label: computer.name, total: rows.length, waiting: needs(rows), offline: computer.state !== 'connected', remote: true };
      }),
    ];
  }, [computers, all, remoteRows, now, archiveAfterDays]);
  const remoteProjects = useMemo<RemoteProjectSummary[]>(() => {
    const seen = new Map<string, RemoteProjectSummary>();
    for (const row of remoteRows) if (row.remote && !seen.has(row.projectRoot)) seen.set(row.projectRoot, { key: row.projectRoot, name: row.remote.projectName, computerId: row.remote.computerId, computerName: row.remote.computerName, offline: row.remote.offline });
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.computerName.localeCompare(b.computerName));
  }, [remoteRows]);

  // Sections (Needs you, Working, the Queue, Pinned, To review, Open), then Archived while it's open. Closed
  // sections keep their header (and the open session's row). Closed, Archived is docked under the list; while
  // searching, its matches are listed under the rest.
  const searching = search.trim() !== '';
  // With Show Done off, Done is gone from the list, but a search still finds what is in it.
  const archivedAt = showDone || searching ? archivedPlacement(archived.length, { open: archivedOpen, searching }) : null;
  // The row of what the main area shows: a local session, or one on another computer.
  const shownId = useShownRowId();
  const listSelected = shownId;
  // Settings › Attention: what each session waits on (this computer's prompts and other computers'), and since when.
  const attentionShowWaiting = usePreferences((s) => s.prefs.attention.showWaiting);
  const attentionTable = usePreferences((s) => s.prefs.attention.byState);
  const ownPrompts = useHosts((s) => s.permissions);
  const computerLists = useComputers((s) => s.lists);
  const hostErrors = useHosts((s) => s.hosts);
  const waitRequests = useMemo<WaitingRequest[]>(
    () => [...ownPrompts.values(), ...[...computerLists].flatMap(([computerId, list]) => list.prompts.map((p) => ({ ...p, sessionId: remoteRowId({ computerId, sessionId: p.sessionId }) })))],
    [ownPrompts, computerLists],
  );
  const waitingOrder = useMemo<WaitingOrder>(() => ({ sinceOf: (row) => waitOfRow(row, waitRequests, now)?.since ?? null, showWaiting: attentionShowWaiting }), [waitRequests, now, attentionShowWaiting]);
  /** A row's attention for its look: the state, the wait (while the time shows) and its second line's detail. */
  const attentionOfRow = (data: SessionRowData): RowAttention | null => {
    const wait = waitOfRow(data, waitRequests, now);
    const colour = !!wait && attentionTable[wait.state].colour;
    // Neither the colour nor the time: the row as it always was.
    if (!wait || (!colour && !attentionShowWaiting)) return null;
    const files = catchUps.get(data.id)?.signals.diff?.files ?? null;
    const detail =
      wait.state === 'question' || wait.state === 'permission'
        ? waitingDetail(oldestRequest(data.id, waitRequests))
        : wait.state === 'review'
          ? files
            ? `${files} ${files === 1 ? 'file' : 'files'} changed`
            : null
          : (hostErrors.get(data.id)?.error?.split('\n')[0]?.trim() || null);
    return { state: wait.state, colour, ms: attentionShowWaiting ? wait.ms : null, detail };
  };
  const subGroups = useMemo<SubGroups | undefined>(
    () =>
      groupsOn
        ? {
            steps: forest.steps,
            isOpen: (parentId, group) => subGroupOpen(group, searching, group === 'needs-you' ? undefined : groupsByHand.get(subGroupKey(parentId, group)), groupsClosed),
            selectedId: listSelected,
          }
        : undefined,
    [groupsOn, groupsClosed, groupsByHand, forest, searching, listSelected],
  );
  const rows = useMemo(
    () =>
      byComputer
        ? buildComputerRows(active, archived, {
            thisName: thisComputerName(),
            thisHidden: hidden.has(THIS_COMPUTER),
            computers: (computers ?? []).map((c) => ({ id: c.id, name: c.name, offline: c.state !== 'connected' })).filter((c) => !hidden.has(c.id)),
            folded,
            searching,
            selectedId: listSelected,
            sort,
            quick,
            children: forest.children,
            openParents,
            subGroups,
            queue: queueEntries,
            archivedOpen: archivedAt === 'list',
            ...(searching ? { snoozed } : {}),
          })
        : byProject
        ? buildProjectRows(active, archived, {
            nameOf: (root) => projectMap.get(root)?.name ?? basename(root),
            folded,
            searching,
            selectedId: listSelected,
            sort,
            quick,
            children: forest.children,
            openParents,
            subGroups,
            queue: queueEntries,
            archivedOpen: archivedAt === 'list',
            ...(searching ? { snoozed } : {}),
          })
        : buildListRows(active, archived, {
        now,
        archivedOpen: archivedAt === 'list',
        queue: { entries: queueEntries, ready: queueReady },
        closed,
        selectedId: listSelected,
        sort,
        quick,
        children: forest.children,
        openParents,
        subGroups,
        // Snoozed sessions are out of the list; a search still finds them, under Snoozed.
        ...(searching ? { snoozed } : {}),
        waiting: waitingOrder,
      }),
    [active, archived, archivedAt, now, queueEntries, queueReady, closed, listSelected, sort, quick, forest, openParents, subGroups, searching, snoozed, byProject, byComputer, computers, hidden, projectMap, folded, waitingOrder, heldRead],
  );
  // The projects (or computers) on screen, for ⌥-click and Collapse all.
  const projectKeys = useMemo(() => rows.flatMap((row) => (row.kind === 'project' || row.kind === 'computer' ? [row.key] : [])), [rows]);
  const toggleProject = useCallback((key: string, all: boolean) => (all ? useSidebarFolds.getState().toggleAll(key, projectKeys) : useSidebarFolds.getState().toggle(key)), [projectKeys]);
  // The project menu (⋯ on a project's header, or a right-click on it): the one the project filter offers.
  const projectIcons = useProjectIconEntries();
  const [projectMenu, setProjectMenu] = useState<{ root: string; x: number; y: number } | null>(null);
  // ⌥⌘[: Collapse all projects, or Expand all projects when they are all folded.
  const foldKeys = useRef({ byProject: byProject || byComputer, projectKeys, folded });
  foldKeys.current = { byProject: byProject || byComputer, projectKeys, folded };
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !matches(event, 'sidebar.fold-projects')) return;
      const { byProject, projectKeys, folded } = foldKeys.current;
      if (!byProject || projectKeys.length === 0) return;
      event.preventDefault();
      useSidebarFolds.getState().foldAll(projectKeys, !projectKeys.every((key) => folded.has(key)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const queueMenus = useQueueMenu(queue.rows);
  const drag = useQueueDrag();
  /** A header's chevron or label: that section, or (⌥-click) every section. */
  const toggleSection = useCallback((section: SectionKey, all: boolean) => {
    const sections = useSidebarSections.getState();
    if (all) sections.toggleAll(section);
    else sections.toggle(section);
  }, []);
  // What each waiting session asks for, from its oldest open request. Sessions waiting in another app have none.
  const permissions = useHosts((s) => s.permissions);
  const waitingTool = useMemo(() => {
    const map = new Map<string, { tool: string; at: number }>();
    for (const request of permissions.values()) {
      const seen = map.get(request.sessionId);
      if (!seen || request.createdAt < seen.at) map.set(request.sessionId, { tool: request.toolName, at: request.createdAt });
    }
    return map;
  }, [permissions]);
  /**
   * What a row that needs you waits for: its own request, or for a pipeline's parent, which sub-session asks what (or
   * why the run waits).
   */
  const waitingFor = (data: SessionRowData): string | null => {
    if (rowStatus(data) !== 'needs-you') return null;
    if (data.remote) return waitingLabel(data.remote.waitingTool);
    if (data.live?.status === 'needs-you') return waitingLabel(waitingTool.get(data.id)?.tool ?? null);
    const asking = forest.children.get(data.id)?.find((child) => rowStatus(child) === 'needs-you');
    return treeNeedsYouLine(runOfParent(runs, data.id), asking ? { title: asking.title, toolName: waitingTool.get(asking.id)?.tool ?? null } : null);
  };
  const toggleSubGroup = usePipelineTree.getState().setGroupOpen;
  const toggleParent = useCallback((id: string) => usePipelineTree.getState().toggle(id), []);
  const titleOf = (id: string) => forest.roots.find((row) => row.id === id)?.title ?? null;

  // The sessions on screen, in list order: what ⇧-click ranges run over, and the picks that still count.
  const order = useMemo(() => rows.flatMap((r) => (r.kind === 'session' ? [r.data.id] : [])), [rows]);
  const picked = useMemo(() => new Set(visiblePicks(picks, order)), [picks, order]);
  const pickedRows = rows.flatMap((r) => (r.kind === 'session' && picked.has(r.data.id) ? [r.data] : []));
  const multi = picked.size > 1;
  const headerSessions = useMemo(() => sessionsByHeader(rows), [rows]);
  const menus = useSessionMenu(order, () => setPicks(NO_PICKS), () => forest.children);
  const { showMenu: setMenu, requestDelete: setDeleting, requestRename: setRenaming, flagAll } = menus;
  const togglePicked = useStableCallback((id: string) => setPicks((p) => togglePick(p, id, selectedId, order)));
  /** "Select all" for a header while picking (Archived only while it's open, when its sessions are listed). */
  const selectAll = (group: HeaderKey) => {
    const ids = headerSessions.get(group) ?? [];
    if (!multi || ids.length === 0) return null;
    const all = ids.every((id) => picked.has(id));
    return <SelectAllButton group={group} all={all} onClick={() => setPicks((p) => pickGroup(p, ids, !all))} />;
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  // The bottom block's hairline shows only while sessions scroll under it.
  const listEdge = useScrollEdge(scrollRef);
  const archivedIndex = rows.findIndex((row) => row.kind === 'archived');
  // The virtualised list is its own component (`VirtualRows`): scrolling re-renders it, not the sidebar. The sidebar scrolls it through this.
  const listHandle = useRef<VirtualRowsHandle>(null);
  const virtualizer = useMemo(() => ({ scrollToIndex: (index: number, options?: { align?: 'start' | 'center' | 'end' | 'auto' }) => listHandle.current?.scrollToIndex(index, options) }), []);
  const estimateRow = useCallback((row: SidebarListRow) => rowHeight(row, sidebarStyle), [sidebarStyle]);

  // Archived moves between the dock under the list and its place in the list, right under the last active row.
  // Opening, the header slides up from the dock (FLIP) while the list scrolls it near the top when it would land
  // low, and its sessions fade in after; closing, they fade out and the header slides back down to the dock.
  const dockRef = useRef<HTMLDivElement>(null);
  const [archivedMotion, setArchivedMotion] = useState<'opening' | 'closing' | null>(null);
  /** Set just before Archived opens or closes: where its header was, for the layout effect to animate from. */
  const archivedMove = useRef<{ to: 'list' | 'dock'; from: number | null; focus: boolean } | null>(null);
  const stopArchivedMotion = useRef<(() => void) | null>(null);
  useEffect(() => () => stopArchivedMotion.current?.(), []);
  const archivedToggle = (where: 'list' | 'dock') =>
    (where === 'dock' ? dockRef.current : scrollRef.current?.querySelector('[data-archived-header]'))?.querySelector<HTMLElement>('[data-archived-toggle]') ?? null;
  const toggleArchivedSection = () => {
    stopArchivedMotion.current?.();
    stopArchivedMotion.current = null;
    // While searching the header stays in the list either way.
    if (searching) return toggleArchived();
    // Clicked again while its sessions fade out: it stays open.
    if (archivedMotion === 'closing') return setArchivedMotion(null);
    const focus = !!document.activeElement?.closest('[data-archived-dock], [data-archived-header]');
    if (!archivedOpen) {
      archivedMove.current = { to: 'list', from: archivedToggle('dock')?.getBoundingClientRect().top ?? null, focus };
      setArchivedMotion('opening');
      toggleArchived();
      return;
    }
    const close = () => {
      stopArchivedMotion.current = null;
      archivedMove.current = { to: 'dock', from: archivedToggle('list')?.getBoundingClientRect().top ?? null, focus };
      setArchivedMotion(null);
      toggleArchived();
    };
    if (reducedMotion()) return close();
    setArchivedMotion('closing');
    const timer = window.setTimeout(close, 100);
    stopArchivedMotion.current = () => window.clearTimeout(timer);
  };
  useLayoutEffect(() => {
    const move = archivedMove.current;
    if (!move) return;
    archivedMove.current = null;
    const list = scrollRef.current;
    const toggle = archivedToggle(move.to);
    if (move.focus) toggle?.focus({ preventScroll: true });
    if (!list || !toggle) return setArchivedMotion(null);
    const still = reducedMotion() || move.from === null;
    if (move.to === 'list') {
      const header = toggle.closest<HTMLElement>('[data-archived-header]')!;
      const offset = rows.slice(0, archivedIndex).reduce((top, row) => top + rowHeight(row, sidebarStyle), 0);
      const start = list.scrollTop;
      // Set directly rather than with scrollToIndex: that keeps pulling the list back to the row for a few seconds
      // whenever the rows change, as unarchiving does.
      const end = archivedRevealTop(offset, { scrollTop: start, height: list.clientHeight, maxScroll: list.scrollHeight - list.clientHeight }) ?? start;
      if (still) {
        list.scrollTop = end;
        return setArchivedMotion(null);
      }
      // The scroll and the slide run on the same frames, so the header moves in one line from the dock to its place.
      const from = move.from!;
      const natural = toggle.getBoundingClientRect().top;
      const to = natural - (end - start);
      stopArchivedMotion.current = tween(
        200,
        (t) => {
          list.scrollTop = start + (end - start) * t;
          header.style.transform = `translateY(${from + (to - from) * t - (natural - (list.scrollTop - start))}px)`;
        },
        () => {
          header.style.transform = '';
          stopArchivedMotion.current = null;
          setArchivedMotion(null);
        },
      );
      return;
    }
    if (still) return;
    // Back to the dock, from wherever the header was in sight.
    const dock = dockRef.current!;
    const to = toggle.getBoundingClientRect().top;
    const bounds = list.getBoundingClientRect();
    const from = Math.min(Math.max(move.from!, bounds.top), to);
    stopArchivedMotion.current = tween(
      200,
      (t) => (dock.style.transform = `translateY(${(from - to) * (1 - t)}px)`),
      () => {
        dock.style.transform = '';
        stopArchivedMotion.current = null;
      },
    );
  }, [rows]);

  // The queue has its own Tab stop: its first item.
  const firstQueued = queueEntries[0]?.item.id ?? null;
  const firstReady = queueEntries.find((entry) => entry.state === 'ready')?.item.id ?? null;

  // The rail asked to show a section: scroll its header into view and focus it.
  const reveal = useSidebarSections((s) => s.reveal);
  useEffect(() => {
    if (!reveal) return;
    const index = rows.findIndex((row) => sectionOfHeader(row) === reveal.section);
    if (index === -1) return;
    virtualizer.scrollToIndex(index, { align: 'start' });
    requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLElement>(`[data-section-toggle="${reveal.section}"]`)?.focus({ preventScroll: true }));
    // Only a new request scrolls; the rows changing afterwards must not pull the list back.
  }, [reveal]);

  const focusRow = (id: string) =>
    requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
  const focusProject = (key: string) => {
    virtualizer.scrollToIndex(rows.findIndex((r) => (r.kind === 'project' || r.kind === 'computer') && r.key === key), { align: 'auto' });
    requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLElement>(`[data-sidebar-project="${CSS.escape(key)}"]`)?.focus({ preventScroll: true }));
  };

  // ⌘-click adds a row to the selection, ⇧-click selects a range, ⌥-click opens it in the other pane.
  const rowClick = useStableCallback((event: MouseEvent, data: SessionRowData) => {
    if (data.remote) {
      setPicks(NO_PICKS);
      // In Done there, it can't be read: a click reopens it, then opens it.
      if (data.remote.done) return menus.openRemoteDone(data, { beside: event.altKey });
      return openRow(data.id, { beside: event.altKey });
    }
    if (modKey(event)) togglePicked(data.id);
    else if (event.shiftKey) setPicks((p) => rangePick(p, data.id, selectedId, order));
    else {
      setPicks(NO_PICKS);
      if (event.altKey) useSessions.getState().openBeside(data.id);
      else select(data.id);
    }
  });

  // ↑/↓ moves through visible sessions, like a native source list (⇧ extends the selection); ⌘A picks the
  // focused row's group; ⌘⌫ deletes the picked sessions, or the focused (else the selected) one; F2 renames it.
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    // ← → on a section header close and open it, Archived's too.
    if (target.closest('[data-archived-header]') && matches(event.nativeEvent, 'sidebar.section-toggle')) {
      event.preventDefault();
      if ((event.key === 'ArrowRight') !== archivedOpen) toggleArchivedSection();
      return;
    }
    const header = target.closest<HTMLElement>('[data-section-toggle]');
    if (header && matches(event.nativeEvent, 'sidebar.section-toggle')) {
      const section = header.dataset.sectionToggle;
      if (isSectionKey(section)) {
        event.preventDefault();
        useSidebarSections.getState().setOpen(section, event.key === 'ArrowRight');
      }
      return;
    }
    // ← → on a project's header fold and unfold it.
    const projectRow = target.closest<HTMLElement>('[data-sidebar-project]');
    if (projectRow && matches(event.nativeEvent, 'sidebar.section-toggle')) {
      event.preventDefault();
      useSidebarFolds.getState().setFolded(projectRow.dataset.sidebarProject!, event.key === 'ArrowLeft');
      return;
    }
    // ← → on the label of a group of sub-sessions close and open it.
    const subGroupToggle = target.closest<HTMLElement>('[data-sub-group-toggle]');
    if (subGroupToggle && matches(event.nativeEvent, 'sidebar.section-toggle')) {
      event.preventDefault();
      if ((event.key === 'ArrowRight') !== (subGroupToggle.dataset.subGroupToggle === 'true')) subGroupToggle.click();
      return;
    }
    // ← → on a pipeline's parent close and open it; ← on a sub-session goes to its parent, and on a session in a
    // project to the project's header.
    const treeRow = target.closest<HTMLElement>('[data-session-id]');
    if (treeRow && matches(event.nativeEvent, 'sidebar.section-toggle')) {
      const id = treeRow.dataset.sessionId!;
      const listed = rows.find((r) => r.kind === 'session' && r.data.id === id);
      if (listed?.kind !== 'session') return;
      if (listed.parent && (event.key === 'ArrowRight') !== listed.parent.open) {
        event.preventDefault();
        usePipelineTree.getState().setOpen(id, event.key === 'ArrowRight');
      } else if (listed.child && event.key === 'ArrowLeft') {
        event.preventDefault();
        setPicks(NO_PICKS);
        openRow(listed.child.parentId);
        virtualizer.scrollToIndex(rows.findIndex((r) => r.kind === 'session' && r.data.id === listed.child!.parentId), { align: 'auto' });
        focusRow(listed.child.parentId);
      } else if (listed.project !== undefined && event.key === 'ArrowLeft') {
        event.preventDefault();
        focusProject(listed.project);
      }
      return;
    }
    // ↑ ↓ on a queued item move between queued items (they aren't sessions to select).
    const queued = target.closest<HTMLElement>('[data-queue-item]')?.dataset.queueItem;
    if (queued) {
      if (!matches(event.nativeEvent, 'sidebar.move')) return;
      event.preventDefault();
      const ids = queueEntries.map((e) => e.item.id);
      const next = ids[ids.indexOf(queued) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      virtualizer.scrollToIndex(rows.findIndex((r) => r.kind === 'queue' && r.entry.item.id === next), { align: 'auto' });
      requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLElement>(`[data-queue-item="${CSS.escape(next)}"]`)?.focus({ preventScroll: true }));
      return;
    }
    // E, U and P: the focused row's quick action (or the one under the pointer's), as its button would do it, with Undo.
    const quickKey = matches(event.nativeEvent, 'sidebar.quick-archive') ? 'archive' : matches(event.nativeEvent, 'sidebar.quick-read') ? 'read' : matches(event.nativeEvent, 'sidebar.quick-pin') ? 'pin' : null;
    if (quickKey) {
      if (multi || target.closest('input, textarea, [contenteditable="true"]')) return;
      const id =
        target.closest<HTMLElement>('[data-session-id]')?.dataset.sessionId ??
        target.closest<HTMLElement>('[data-row-actions]')?.dataset.rowActions ??
        scrollRef.current?.querySelector<HTMLElement>('[data-row-wrap]:hover > [data-session-id]')?.dataset.sessionId;
      const listed = rows.find((r) => r.kind === 'session' && r.data.id === id);
      if (listed?.kind !== 'session') return;
      const action = quickActionForKey(quickKey, quickRowOf(listed.data, listed.archived, { hosted: isActiveHost(useHosts.getState().hosts.get(listed.data.id)), runs: runs.values(), places: useProjects.getState() }));
      if (!action) return;
      event.preventDefault();
      menus.quickAction(action.method, listed.data);
      return;
    }
    if (matches(event.nativeEvent, 'sidebar.clear-selection') && picked.size > 0) {
      event.preventDefault();
      event.stopPropagation();
      setPicks(NO_PICKS);
      return;
    }
    if (matches(event.nativeEvent, 'sidebar.select-group')) {
      const focused = (event.target as HTMLElement).closest<HTMLElement>('[data-session-id]')?.dataset.sessionId ?? selectedId;
      const group = [...headerSessions.values()].find((ids) => focused && ids.includes(focused));
      if (group) {
        event.preventDefault();
        setPicks((p) => pickGroup(p, group));
      }
      return;
    }
    if (matches(event.nativeEvent, 'sidebar.delete')) {
      // Like ⌘A, the focused row wins over the open one.
      const focused = (event.target as HTMLElement).closest<HTMLElement>('[data-session-id]')?.dataset.sessionId ?? selectedId;
      const selected = rows.find((r) => r.kind === 'session' && r.data.id === focused);
      // A run row or the parent of a run deletes its tree (#179).
      if (!multi && selected?.kind === 'session' && askDeleteTree(selected.data.id, selected.data.title)) {
        event.preventDefault();
        return;
      }
      const targets = multi ? pickedRows.filter((row) => row.summary) : selected?.kind === 'session' && selected.data.summary ? [selected.data] : [];
      if (targets.length) {
        event.preventDefault();
        setDeleting(targets);
      }
      return;
    }
    // L: Remind me later, for the picked sessions or the focused (or hovered) one. Sessions of this computer only.
    if (matches(event.nativeEvent, 'sidebar.remind') && !target.closest('input, textarea, [contenteditable="true"]')) {
      const id =
        target.closest<HTMLElement>('[data-session-id]')?.dataset.sessionId ??
        scrollRef.current?.querySelector<HTMLElement>('[data-row-wrap]:hover > [data-session-id]')?.dataset.sessionId;
      const remindable = (row: SessionRowData) => !!row.summary && !row.remote;
      const targets = multi ? pickedRows.filter(remindable) : rows.flatMap((r) => (r.kind === 'session' && r.data.id === id && remindable(r.data) ? [r.data] : []));
      if (targets.length) {
        event.preventDefault();
        openRemindEditor(targets.map((row) => row.id));
      }
      return;
    }
    // N: the focused (or hovered) session's note. A session of this computer only, with a transcript.
    if (matches(event.nativeEvent, 'sidebar.note') && !multi && !target.closest('input, textarea, [contenteditable="true"]')) {
      const id =
        target.closest<HTMLElement>('[data-session-id]')?.dataset.sessionId ??
        scrollRef.current?.querySelector<HTMLElement>('[data-row-wrap]:hover > [data-session-id]')?.dataset.sessionId;
      const listed = rows.find((r) => r.kind === 'session' && r.data.id === id);
      if (listed?.kind === 'session' && listed.data.summary && !listed.data.remote && !isRunRowId(listed.data.id)) {
        event.preventDefault();
        openNoteEditor(listed.data.id);
      }
      return;
    }
    if (matches(event.nativeEvent, 'sidebar.rename') && !multi) {
      const focused = (event.target as HTMLElement).closest<HTMLElement>('[data-session-id]')?.dataset.sessionId ?? selectedId;
      const target = rows.find((r) => r.kind === 'session' && r.data.id === focused);
      if (target?.kind === 'session' && target.data.summary) {
        event.preventDefault();
        setRenaming(target.data);
      }
      return;
    }
    const extend = matches(event.nativeEvent, 'sidebar.select');
    if (!extend && !matches(event.nativeEvent, 'sidebar.move')) return;
    event.preventDefault();
    if (extend) {
      const next = stepPick(picks, event.key === 'ArrowDown' ? 1 : -1, selectedId, order);
      if (!next?.end) return;
      setPicks(next);
      virtualizer.scrollToIndex(rows.findIndex((r) => r.kind === 'session' && r.data.id === next.end), { align: 'auto' });
      focusRow(next.end);
      return;
    }
    setPicks(NO_PICKS);
    // Grouped by project, ↑ ↓ go through the projects' headers too: a header takes focus, a session opens.
    const ids = rows.flatMap((r, index) => (r.kind === 'session' ? [{ id: r.data.id, index, project: false }] : r.kind === 'project' || r.kind === 'computer' ? [{ id: r.key, index, project: true }] : []));
    if (ids.length === 0) return;
    const onProject = target.closest<HTMLElement>('[data-sidebar-project]')?.dataset.sidebarProject;
    const current = onProject !== undefined ? ids.findIndex((r) => r.project && r.id === onProject) : ids.findIndex((r) => !r.project && r.id === listSelected);
    // ↓ from the last row goes on to the docked Archived header.
    if (event.key === 'ArrowDown' && current === ids.length - 1 && archivedAt === 'dock') {
      archivedToggle('dock')?.focus();
      return;
    }
    const next = ids[current === -1 ? 0 : Math.min(ids.length - 1, Math.max(0, current + (event.key === 'ArrowDown' ? 1 : -1)))]!;
    if (next.project) return focusProject(next.id);
    openRow(next.id);
    virtualizer.scrollToIndex(next.index, { align: 'auto' });
    // Focus follows the selection, so VoiceOver reads the new row and Tab stays where you are.
    focusRow(next.id);
  };

  /** On the docked Archived header: ↑ goes back to the last row of the list, → opens it. */
  const onDockKeyDown = (event: KeyboardEvent) => {
    if (matches(event.nativeEvent, 'sidebar.section-toggle')) {
      event.preventDefault();
      if (event.key === 'ArrowRight') toggleArchivedSection();
      return;
    }
    if (event.key !== 'ArrowUp' || !matches(event.nativeEvent, 'sidebar.move')) return;
    const last = order.at(-1);
    if (!last) return;
    event.preventDefault();
    setPicks(NO_PICKS);
    openRow(last);
    virtualizer.scrollToIndex(rows.findIndex((r) => r.kind === 'session' && r.data.id === last), { align: 'auto' });
    focusRow(last);
  };

  // What the picked sessions can do: only indexed ones have flags and a transcript to delete.
  const pickTargets = pickedRows.filter((row) => row.summary);
  const pickActive = pickTargets.filter((row) => isActive(row, now, archiveAfterDays));
  const pickArchived = pickTargets.filter((row) => !isActive(row, now, archiveAfterDays));
  const allPinned = pickTargets.length > 0 && pickTargets.every((row) => row.pinned);
  const actOnPicks = (targets: SessionRowData[], change: FlagChange) => () => {
    flagAll(targets, change);
    setPicks(NO_PICKS);
  };

  /** The menu for several picked sessions: the same actions as the selection bar. */
  const pickedMenu = (at: { x: number; y: number }) => {
    const count = (rows: SessionRowData[]) => `${rows.length} ${rows.length === 1 ? 'session' : 'sessions'}`;
    const entries: MenuEntry[] = [{ heading: `${picked.size} selected` }];
    if (pickActive.length) entries.push({ label: `Done: ${count(pickActive)}`, hint: 'until new activity', onSelect: actOnPicks(pickActive, ARCHIVE) });
    if (pickArchived.length) entries.push({ label: `Reopen ${count(pickArchived)}`, onSelect: actOnPicks(pickArchived, { archived: false }) });
    const remindable = pickTargets.filter((row) => !row.remote);
    if (remindable.length) entries.push({ label: `Remind me about ${count(remindable)}…`, hint: formatKeys(keysFor('sidebar.remind')), onSelect: () => openRemindEditor(remindable.map((row) => row.id)), data: { 'data-picked-remind': true } });
    if (pickTargets.length) entries.push({ label: `${allPinned ? 'Unpin' : 'Pin'} ${count(pickTargets)}`, onSelect: actOnPicks(pickTargets, { pinned: !allPinned }) });
    entries.push('separator', { label: 'Clear selection', hint: 'Esc', onSelect: () => setPicks(NO_PICKS) });
    if (pickTargets.length) entries.push('separator', { label: `Delete ${count(pickTargets)}…`, hint: '⌘⌫', danger: true, onSelect: () => setDeleting(pickTargets) });
    setMenu({ ...at, label: `${picked.size} selected sessions`, entries });
  };

  const sessionMenu = useStableCallback((at: { x: number; y: number }, data: SessionRowData) => {
    if (multi && picked.has(data.id)) return pickedMenu(at);
    setPicks(NO_PICKS);
    menus.openSessionMenu(at, data);
  });

  // Only open sessions the main list shows: a process idling elsewhere sits under Archived and
  // would make the count disagree with what's visible.
  const middleClick = useStableCallback((data: SessionRowData) => menus.middleClick(data));
  const quickAction = useStableCallback((method: QuickActionMethod, data: SessionRowData) => menus.quickAction(method, data));

  // ⌘Z undoes the last quick action: in the sidebar, or with focus nowhere (the row a button archived has left the
  // list, taking focus with it). Never in a text field, where ⌘Z is the field's own.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !matches(event, 'sidebar.undo')) return;
      const at = document.activeElement;
      if (at && at !== document.body && !at.closest('[data-sidebar-open]')) return;
      if (at?.closest('input, textarea, [contenteditable="true"]')) return;
      if (undoLastQuickAction()) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const running = useMemo(() => pipelinesRunning(runs.values()), [runs]);
  const liveCount = all.filter((row) => row.live !== null && isActive(row, now, archiveAfterDays)).length;
  // What is still yours to go through: To review and Open, as listed (search and the project filter apply).
  const openCount = useMemo(() => triageOrder(active).length, [active]);
  const waitingNotice = useWaitingAnnouncement(all, loaded);
  const deviceNotice = useDeviceAnnouncement();
  const browserPreview = usePreferences((s) => s.prefs.browserEnabled);
  // What the panel lists, one per item on the nav rail. The sessions stay mounted under the others, hidden.
  const list = useSidebarList((s) => (s.list === 'browser' && !browserPreview ? 'sessions' : s.list));
  const showTabs = list === 'browser';
  // Projects, Upcoming, Activity and Settings put their own list here (`usePanelSlot`).
  const viewList = VIEW_LISTS.includes(list);
  const otherList = list !== 'sessions' && !showTabs;
  // The sessions' header and footer show with the sessions and the Browser's tabs only.
  const notSessions = otherList || showTabs;
  const minimal = useMinimal();
  const setSlot = usePanelSlot((s) => s.setSlot);

  return (
    // `width`: the open width while the frame eases, the fitted one in a small window (see above).
    <aside aria-label="Sidebar" className="relative flex h-full shrink-0 flex-col bg-sidebar forced-colors:border-r" style={{ width }} data-sidebar-open>
      {/* The panel's header: the list's name and, for the sessions, the project, the order and the filter. */}
      <div className={`h-10 shrink-0 items-center gap-0.5 px-2 ${otherList ? 'hidden' : 'flex'}`} data-panel-header>
        <h2 className="min-w-0 flex-1 truncate pl-1.5 text-ui font-semibold text-text">{showTabs ? 'Browser' : 'Sessions'}</h2>
        {!showTabs && (
          <>
            {/* Minimal mode: the View menu holds the project filter too. */}
            {!minimal && <ProjectFilter variant="header" counts={counts} sources={sourceSummaries} remoteProjects={remoteProjects} />}
            <SidebarViewButton projects={projectKeys} withProjects={minimal} />
            <Button
              variant="quiet"
              iconOnly
              icon={<Search size={15} aria-hidden />}
              aria-label="Filter sessions"
              aria-expanded={filterShown}
              aria-controls={filterId}
              selected={filterShown}
              onClick={() => (filterShown && search === '' ? setFilterOpen(false) : revealFilter())}
              data-filter-toggle
            />
          </>
        )}
      </div>

      {/* The filter: shown from the header's button, and while it has text. Escape clears and hides it. */}
      {!notSessions && filterShown && (
        <div className="flex items-center px-3 pb-1.5" id={filterId}>
          {/* A real field on the darkest surface, so it reads as the place to type. */}
          <label className="no-drag flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-bg px-2.5 text-faint focus-within:ring-1 focus-within:ring-accent-ink/50">
            <Search size={14} className="shrink-0" aria-hidden />
            <input
              ref={filterRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return;
                e.preventDefault();
                e.stopPropagation();
                setSearch('');
                setFilterOpen(false);
                filterButton()?.focus();
              }}
              placeholder="Filter sessions"
              aria-label="Filter sessions by title, project or branch"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-ui text-text outline-none placeholder:text-muted"
              data-session-filter
            />
          </label>
        </div>
      )}

      {/* With the browser on, Browser swaps the sessions for its tabs; the sessions stay mounted (their notices too). */}
      {/* Behind another list the sessions stay laid out, invisible and out of reach, so the list keeps its rows and scroll. */}
      <div
        className={notSessions ? 'pointer-events-none invisible absolute inset-x-0 top-10 bottom-0 flex flex-col' : 'contents'}
        aria-hidden={notSessions || undefined}
        data-sidebar-sessions={notSessions ? 'hidden' : 'shown'}
      >
      <CompanionsSection />
      {noProjects && (
        <div className="mx-3 mb-2 grid justify-items-start gap-1 rounded-lg border border-dashed border-border px-3 py-2.5 text-ui" data-sidebar-onboarding>
          <p className="font-medium text-text">Add a project</p>
          <p className="text-muted">Choose the folders you work in. They are offered when you start a session.</p>
          <button type="button" onClick={() => useProjects.getState().showAdd(true)} className="mt-1 text-link hover:underline">
            Add project…
          </button>
        </div>
      )}

      {/* Keys go to the list and the selection bar floating over it, so Esc clears picks from either. */}
      <div onKeyDown={onKeyDown} className="relative flex min-h-0 flex-1 flex-col">
      {/* While picking, the list scrolls far enough for its last rows to clear the floating bar. */}
      <div ref={scrollRef} className={`min-h-0 flex-1 overflow-y-auto px-2 ${multi ? 'pb-36' : 'pb-2'}`} data-session-list>
        {loaded && rows.length === 0 ? (
          <div className="grid justify-items-start gap-2 px-2 py-4 text-ui text-muted" data-empty-sidebar>
            <p>
              {search
                ? `No sessions match “${search.trim()}”. Search looks at titles, projects and branches; ⌘⇧F searches inside conversations.`
                : projectFilter
                  ? `No sessions in this project yet. Start one with ${formatKeys(keysFor('session.new'))}.`
                  : scope === 'switchboard'
                    ? `Sessions you start or continue in Seshboard show up here. Start one with ${formatKeys(keysFor('session.new'))}.`
                    : `No Claude Code sessions found yet. Start one with ${formatKeys(keysFor('session.new'))}.`}
            </p>
            {search && (
              <button type="button" onClick={() => setSearch('')} className="text-link hover:underline">
                Clear search
              </button>
            )}
            {scope === 'switchboard' && anySessions && (
              <button type="button" onClick={() => updatePrefs({ sessionScope: 'all' })} className="text-link hover:underline">
                Show sessions from other apps
              </button>
            )}
          </div>
        ) : (
          <VirtualRows
            rows={rows}
            scrollRef={scrollRef}
            handle={listHandle}
            estimateSize={estimateRow}
            measureKey={sidebarStyle}
            archivedIndex={archivedIndex}
            selectedId={listSelected}
            renderRow={(item, row, { sessionId: tabStopId, projectKey: projectTabStop }) => {
              const isPicked = (r: SidebarListRow | undefined) => multi && r?.kind === 'session' && picked.has(r.data.id);
              // A run of picked rows shares one tinted block: rounded where the run starts and ends.
              const block = isPicked(row) && { top: !isPicked(rows[item.index - 1]), bottom: !isPicked(rows[item.index + 1]) };
              return (
                <div
                  key={item.key}
                  role="none"
                  data-list-row={item.index + 1}
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, height: item.size, transform: `translateY(${item.start}px)`, ...(((row.kind === 'session' || row.kind === 'sub-group') && row.project !== undefined) || row.kind === 'queue' ? { paddingLeft: byProject ? PROJECT_INDENT : 0 } : {}) }}
                  // Archived sessions fade in once their header has landed, and out before it goes back to the dock.
                  className={row.kind === 'session' && row.archived ? `transition-opacity ${archivedMotion === 'closing' ? 'duration-100' : 'duration-150'} ${archivedMotion ? 'opacity-0' : ''}` : undefined}
                >
                  {block && (
                    <div
                      aria-hidden
                      data-pick-block
                      className={`absolute inset-x-0 top-0 border-x border-accent-ink/25 bg-accent-ink/10 ${block.top ? 'rounded-t-lg border-t' : ''} ${block.bottom ? 'rounded-b-lg border-b' : ''}`}
                      style={{ bottom: block.bottom ? SESSION_ROW_GAP[sidebarStyle] : 0 }}
                    />
                  )}
                  {row.kind === 'computer' ? (
                    <ComputerGroupRow row={row} tabbable={row.key === projectTabStop} onToggle={toggleProject} />
                  ) : row.kind === 'project' ? (
                    <ProjectGroupRow row={row} tabbable={row.key === projectTabStop} onToggle={toggleProject} onMenu={row.remote ? null : (root, at) => setProjectMenu({ root, ...at })} />
                  ) : row.kind === 'project-summary' ? (
                    <ProjectSummaryLine row={row} />
                  ) : row.kind === 'queue-label' ? (
                    <p className="flex h-full items-end gap-1 pb-0.5 pl-[2.375rem] text-meta font-medium text-faint" data-sidebar-project-queued={row.key}>
                      <ListEnd size={11} className="shrink-0" aria-hidden />
                      Queued
                    </p>
                  ) : row.kind === 'group' || row.kind === 'queue-header' ? (
                    <GroupHeader row={row} sort={sort} selectAll={row.kind === 'group' ? selectAll(row.group) : null} onToggle={toggleSection} />
                  ) : row.kind === 'sub-group' ? (
                    <SubGroupRow row={row} onToggle={toggleSubGroup} />
                  ) : row.kind === 'hidden' ? (
                    <p className="flex h-full items-start justify-end px-3 text-meta text-faint" data-section-hidden={row.group}>
                      +{row.count} hidden
                    </p>
                  ) : row.kind === 'queue' ? (
                    <QueueRow
                      entry={row.entry}
                      now={now}
                      style={sidebarStyle}
                      tabbable={row.entry.item.id === firstQueued}
                      firstReady={row.entry.item.id === firstReady}
                      mark={drag.markFor(row.entry.item.id)}
                      drag={drag.props(row.entry.item.id)}
                      onMenu={queueMenus.openMenu}
                      onKeyDown={queueMenus.onKeyDown}
                    />
                  ) : row.kind === 'session' && row.child ? (
                    <PipelineStepRow
                      data={row.data}
                      parentTitle={titleOf(row.child.parentId)}
                      archived={row.archived}
                      level={row.child.level}
                      position={row.child.position}
                      count={row.child.count}
                      style={sidebarStyle}
                      // A closed parent stands for its open sub-session, at every level of the tree.
                      selected={row.data.id === listSelected || (row.parent?.open === false && forest.parentOf.get(listSelected ?? '') === row.data.id)}
                      expanded={row.parent?.open}
                      childCount={row.parent?.count}
                      onToggleTree={toggleParent}
                      beside={listView === 'session' && row.data.id !== selectedId && paneIds.length > 1 && paneIds.includes(row.data.id)}
                      tabbable={row.data.id === tabStopId}
                      waitingFor={waitingFor(row.data)}
                      onClick={rowClick}
                      onMenu={sessionMenu}
                      onMiddleClick={middleClick}
                    />
                  ) : row.kind === 'session' ? (
                    <SessionRow
                      data={row.data}
                      archived={row.archived}
                      picked={multi && picked.has(row.data.id)}
                      picking={multi}
                      // A closed parent stands for its open sub-session.
                      selected={row.data.id === listSelected || (row.parent?.open === false && forest.parentOf.get(listSelected ?? '') === row.data.id)}
                      beside={listView === 'session' && row.data.id !== selectedId && paneIds.length > 1 && paneIds.includes(row.data.id)}
                      now={now}
                      tabbable={row.data.id === tabStopId}
                      waitingFor={waitingFor(row.data)}
                      attention={row.project === undefined ? attentionOfRow(row.data) : null}
                      review={reviewOf(catchUps.get(row.data.id))}
                      outside={(catchUps.get(row.data.id)?.signals.outOfScope.length ?? 0) > 0}
                      inProject={row.project !== undefined}
                      treeLevel={row.project !== undefined ? 2 : 1}
                      expanded={row.parent?.open}
                      childCount={row.parent?.count}
                      childSummary={row.parent?.summary}
                      onToggleTree={toggleParent}
                      onClick={rowClick}
                      onTogglePick={togglePicked}
                      onMenu={sessionMenu}
                      onMiddleClick={middleClick}
                      onQuickAction={quickAction}
                    />
                  ) : (
                    // Like a section header: the label sits at the foot of the row, just above its sessions.
                    <div className="flex h-full items-end px-2.5 pb-1.5" data-archived-header>
                      <ArchivedHeader count={row.count} open={row.open} onToggle={toggleArchivedSection} onMenu={(at) => setMenu(archivedMenu(at))} action={selectAll('archived')} />
                    </div>
                  )}
                </div>
              );
            }}
          />
        )}
      </div>
      {multi && (
        // Floats over the list's bottom edge, like a sheet, and holds every action for the picks with its keys.
        <div className="absolute inset-x-2 bottom-2 z-10 grid gap-2 rounded-xl border overlay p-2.5" role="toolbar" aria-label="Selected sessions" data-selection-bar>
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-meta font-semibold tabular-nums text-on-accent" data-selection-count={picked.size}>
              {picked.size}
            </span>
            <span className="min-w-0 flex-1 truncate text-ui font-semibold text-text">sessions selected</span>
            <Button variant="quiet" size="sm" shortcut="sidebar.clear-selection" onClick={() => setPicks(NO_PICKS)} data-clear-selection className="shrink-0">
              Clear
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {pickActive.length > 0 || pickArchived.length === 0 ? (
              <Button icon={<Check size={13} className="shrink-0" aria-hidden />} data-archive-selected disabled={pickActive.length === 0} onClick={actOnPicks(pickActive, ARCHIVE)} className={pickButton}>
                <span className="truncate">Done</span>
              </Button>
            ) : (
              <Button icon={<RotateCcw size={13} className="shrink-0" aria-hidden />} data-unarchive-selected onClick={actOnPicks(pickArchived, { archived: false })} className={pickButton}>
                <span className="truncate">Reopen</span>
              </Button>
            )}
            <Button
              icon={allPinned ? <PinOff size={13} className="shrink-0" aria-hidden /> : <Pin size={13} className="shrink-0" aria-hidden />}
              data-pin-selected
              disabled={pickTargets.length === 0}
              onClick={actOnPicks(pickTargets, { pinned: !allPinned })}
              className={pickButton}
            >
              <span className="truncate">{allPinned ? 'Unpin' : 'Pin'}</span>
            </Button>
            <Button variant="danger" icon={<Trash2 size={13} className="shrink-0" aria-hidden />} data-delete-selected disabled={pickTargets.length === 0} onClick={() => setDeleting(pickTargets)} className={pickButton}>
              <span className="truncate">Delete…</span>
            </Button>
          </div>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-meta text-faint">
            {([[keysFor('sidebar.select-group'), 'all in group'], ['⇧↑↓', 'extend'], [keysFor('sidebar.delete'), 'delete']] as const).map(([key, what]) => (
              <span key={key} className="flex items-center gap-1">
                <Kbd keys={key} /> {what}
              </span>
            ))}
          </p>
        </div>
      )}
      </div>
      </div>
      {showTabs && <BrowserTabList />}
      {viewList && <div ref={setSlot} className="flex min-h-0 flex-1 flex-col" data-panel-view={list} data-panel-projects={list === 'projects' || undefined} />}
      {list === 'canvases' && <CanvasList />}
      {list === 'running' && (
        <div className="flex min-h-0 flex-1 flex-col" data-panel-running>
          <div className="flex h-10 shrink-0 items-center px-2">
            <h2 className="min-w-0 flex-1 truncate pl-1.5 text-ui font-semibold text-text">Running</h2>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <FocusList />
          </div>
        </div>
      )}

      {/* One block under the list: Done, Star on GitHub and the footer, with space between them instead of lines. Under the
          Browser's tabs only Browser profiles: the rest is about sessions (hidden, not gone, so it is as it was on the way back). */}
      <div className={`edge-t shrink-0 flex-col gap-2 ${otherList ? 'hidden' : 'flex'}`} data-scrolled={(!showTabs && !listEdge.atBottom) || undefined} data-sidebar-bottom>
      <div className={showTabs ? 'hidden' : 'contents'} data-sidebar-session-footer>
      {/* Closed, Archived is docked under the list, so a short list never scrolls and a long one keeps it in sight. */}
      {archivedAt === 'dock' && (
        <div ref={dockRef} onKeyDown={onDockKeyDown} className="relative z-10 flex h-9 shrink-0 items-center bg-sidebar px-4.5" data-archived-dock>
          <ArchivedHeader count={archived.length} open={false} onToggle={toggleArchivedSection} onMenu={(at) => setMenu(archivedMenu(at))} />
        </div>
      )}

      <BrowserIntro />
      <CompanionsIntro />
      <StarOnGithub sessions={all.length} />
      </div>

      <footer className="flex h-10 shrink-0 items-center gap-2 px-3 text-meta text-muted">
        <div className={showTabs ? 'hidden' : 'contents'}>
        {/* The count opens every session, in Settings › Projects and sessions. */}
        <button type="button" onClick={() => openSessionManager()} className="min-w-0 flex-1 truncate rounded text-left hover:text-text" data-tooltip="Manage sessions" data-footer-sessions>
          {all.length} {all.length === 1 ? 'session' : 'sessions'}{liveCount > 0 && ` · ${liveCount} running`}
          {running && <span data-footer-pipelines>{` · ${running}`}</span>}
          {queue.entries.length > 0 && <span data-footer-queued>{` · ${queue.entries.length} queued`}</span>}
          {waiting > 0 && <span className={minimal ? 'text-text' : 'text-warn'}>{` · ${waiting} waiting`}</span>}
          {!complete && loaded && ' · scanning…'}
        </button>
        <SyncFooterState />
        {/* Minimal mode: no count pill here; catch-up stays in the palette. */}
        {openCount > 0 && !minimal && (
          <Pill
            icon={<Inbox size={11} className="shrink-0" aria-hidden />}
            onClick={() => startPass()}
            aria-label={`${openCount} open ${openCount === 1 ? 'session' : 'sessions'}. Go through them`}
            data-tooltip="Go through them in catch-up: To review first, then Open"
            data-footer-open={openCount}
            className="shrink-0"
          >
            {openCount} open
          </Pill>
        )}
        {unsentCount > 0 && (
          <Pill
            icon={<PencilLine size={11} className="shrink-0" aria-hidden />}
            onClick={() => (useDrafts.getState().list ? useDrafts.getState().closeList() : openUnsentList())}
            aria-haspopup="dialog"
            aria-label={`${unsentCount} unsent ${unsentCount === 1 ? 'message' : 'messages'}. Show them`}
            data-drafts-count={unsentCount}
            className="shrink-0"
          >
            {unsentCount} unsent
          </Pill>
        )}
        </div>
        {/* Under the Browser's tabs: its profiles (Projects and Settings are on the nav rail). */}
        {showTabs && (
          <Button variant="quiet" iconOnly icon={<UserRound size={15} aria-hidden />} aria-label="Browser profiles" className="ml-auto" data-open-browser-profiles onClick={openBrowserProfiles} />
        )}
      </footer>
      </div>

      <p className="sr-only" aria-live="polite" data-waiting-announcement>
        {[waitingNotice, deviceNotice].filter(Boolean).join(' ')}
      </p>
      {menus.overlays}
      {queueMenus.overlay}
      {projectMenu && (
        <Menu x={projectMenu.x} y={projectMenu.y} label={`${projectMap.get(projectMenu.root)?.name ?? basename(projectMenu.root)} options`} entries={projectIcons.entries(projectMenu.root, projectMenu)} onClose={() => setProjectMenu(null)} />
      )}
      {projectIcons.overlays}
    </aside>
  );
}
