import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Lightbulb } from 'lucide-react';
import { lookScheduleLine, lookSkipLine, type CompanionSuggestion, type NamedCompanion, type SuggestionAction } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { SegmentedControl, type Segment } from '../ui/SegmentedControl.tsx';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { ACTIVITY_AVATAR, ACTIVITY_WORD, activityStrip, companionActivity, filterActivityRows, type ActivityFilter } from '../../state/companions.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useAvatarState, useCompanionMoment } from './useCompanionFace.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { rowStatus, type RowStatus } from '../../state/sidebarRows.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { openCompanionQuestion } from '../../state/companionViewActions.ts';
import { useJobReviews } from '../../state/useJobReview.ts';
import { formatTokens } from '../usage/usageModel.ts';
import { OrchestratorIcon } from '../orchestrator/OrchestratorOverview.tsx';

/** The most rows before Show all. */
const FIRST_ROWS = 6;

const FILTERS: readonly Segment<ActivityFilter>[] = [
  { value: 'active', label: 'Active', tooltip: 'Only the sessions working or waiting for you', data: { 'data-companion-activity-filter': 'active' } },
  { value: 'all', label: 'All', tooltip: 'The done ones too', data: { 'data-companion-activity-filter': 'all' } },
];

/**
 * A companion's Activity (#424, section 7), above its conversation: what it started and how each is doing, the questions
 * waiting for you in its chat or those sessions, and the tokens of both today and this week. It folds to its one line.
 * Suggestions from its background look (phase 4) go in their own part, between the questions and the sessions.
 */
export function CompanionActivity({ sessionId, suggestions, compact = false }: { sessionId: string; suggestions?: ReactNode; compact?: boolean }) {
  const companion = useCompanions((s) => s.companions.find((c) => c.sessionId === sessionId) ?? null);
  if (!companion) return null;
  return (
    // The message box's width and gutters (TranscriptView's composer area), so the card lines up with it.
    <div className="mx-auto max-h-[45%] w-full max-w-4xl shrink-0 overflow-y-auto px-6 pt-3 @max-[860px]:px-4 @max-[560px]:px-3" data-companion-activity-frame>
      <ActivityCard companion={companion} suggestions={suggestions} compact={compact} />
    </div>
  );
}

/**
 * `compact`: in the companion's view, where the panel has its face. Folded to one line of what it did last, with Show;
 * no face of its own, open or folded.
 */
function ActivityCard({ companion, suggestions, compact }: { companion: NamedCompanion; suggestions?: ReactNode; compact: boolean }) {
  const [open, setOpen] = useState(!compact);
  const [all, setAll] = useState(false);
  const rows = useRows((s) => s.rows);
  const permissions = useHosts((s) => s.permissions);
  const projects = useProjects((s) => s.projects);
  const statusOf = useMemo(() => {
    const map = new Map<string, RowStatus>();
    for (const row of rows) map.set(row.id, rowStatus(row));
    return (id: string) => map.get(id) ?? undefined;
  }, [rows]);
  const titleOf = useMemo(() => new Map(rows.map((r) => [r.id, r.title])), [rows]);
  // To review and To follow up, as the panel and the cards say them.
  const reviews = useJobReviews(companion, statusOf);
  const activity = useMemo(() => companionActivity(companion, statusOf, [...permissions.values()].map((p) => ({ sessionId: p.sessionId, createdAt: p.createdAt })), (id) => reviews.get(id)?.review), [companion, statusOf, permissions, reviews]);
  const tokens = useActivityTokens(companion);
  // Only the sessions that need attention unless you ask for all, per companion.
  const filter: ActivityFilter = useCompanions((s) => s.showingAll.has(companion.id)) ? 'all' : 'active';
  const listed = filterActivityRows(activity.rows, filter);
  const shown = all ? listed.shown : listed.shown.slice(0, FIRST_ROWS);
  const nameOf = (root: string) => projects.get(root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root;
  const open_ = (id: string) => useSessions.getState().select(id);
  const Chevron = open ? ChevronDown : ChevronRight;
  const face = useAvatarState(companion);
  const moment = useCompanionMoment(companion);
  return (
    <section className="@container rounded-xl border border-border bg-card px-4 py-3 @max-[560px]:px-3" aria-label={`${companion.name}'s activity`} data-companion-activity={companion.name}>
      <div className="flex min-w-0 gap-3">
      {/* Its own page: its face at 96px, alive (it blinks and follows the cursor). Folded, it shrinks to 32. In its view
          the panel has the face. */}
      {!compact && (
        <span className="shrink-0" data-companion-page-avatar>
          <CompanionAvatar companion={companion} state={face} size={open ? 96 : 32} alive loop moment={moment} />
        </span>
      )}
      <div className="min-w-0 flex-1">
      <button type="button" className="flex w-full min-w-0 items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-tooltip={open ? 'Hide the activity' : 'Show the activity'} data-companion-activity-toggle>
        <h2 className="shrink-0 text-ui font-semibold text-text">Activity</h2>
        <span className="min-w-0 flex-1 truncate text-meta text-muted tabular-nums" data-companion-activity-line>
          {compact && !open ? activityStrip(activity) : activity.line}
        </span>
        {compact && <span className="shrink-0 text-meta font-medium text-muted" data-companion-activity-show>{open ? 'Hide' : 'Show'}</span>}
        {tokens && !compact && (
          <span className="shrink-0 text-meta text-faint tabular-nums @max-[560px]:hidden" data-tooltip="Tokens of its own chat and of the sessions it started" data-companion-activity-tokens>
            {formatTokens(tokens.today)} tokens today · {formatTokens(tokens.week)} this week
          </span>
        )}
        {!compact && <Chevron size={14} className="shrink-0 text-faint" aria-hidden />}
      </button>
      {open && activity.questions.length > 0 && (
        <div className="mt-2.5" data-companion-activity-questions>
          <h3 className="text-meta font-semibold text-warn">
            Waiting for you <span className="font-normal text-muted tabular-nums">{activity.questions.length}</span>
          </h3>
          <ul role="list" className="mt-0.5 flex flex-col">
            {activity.questions.map((q) => (
              <li key={q.sessionId}>
                <button type="button" onClick={() => void openCompanionQuestion(companion.id, q.sessionId)} disabled={q.own} className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left enabled:hover:bg-border/45" data-companion-activity-question={q.sessionId}>
                  <CompanionAvatar companion={companion} state="question" size={24} labelled={false} />
                  <span className="min-w-0 truncate text-ui text-text">{q.own ? `${companion.name} asks you, below` : (titleOf.get(q.sessionId) ?? companion.started.find((s) => s.sessionId === q.sessionId)?.title ?? 'A session')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {open && (suggestions ?? <Suggestions companion={companion} />)}
      {open && (
        <div className="mt-2.5" data-companion-activity-sessions>
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="min-w-0 flex-1 truncate text-meta font-semibold text-muted" data-companion-activity-count>
              Started <span className="font-normal tabular-nums">{activity.rows.length}{listed.hidden > 0 && ` · ${listed.hidden} done hidden`}</span>
            </h3>
            {activity.rows.length > 0 && (
              <SegmentedControl<ActivityFilter>
                mode="radio"
                size="sm"
                label="Show sessions"
                segments={FILTERS}
                value={filter}
                onChange={(f) => useCompanions.getState().setShowingAll(companion.id, f === 'all')}
                className="shrink-0"
                data-companion-activity-filters
              />
            )}
          </div>
          {activity.rows.length === 0 && <p className="mt-0.5 text-meta text-muted">Ask {companion.name} for something. The sessions it starts show here.</p>}
          {activity.rows.length > 0 && listed.shown.length === 0 && (
            <p className="mt-0.5 px-1.5 text-meta text-muted" data-companion-activity-empty>
              Nothing running.
            </p>
          )}
          <ul role="list" className="mt-0.5 flex flex-col">
            {shown.map((row) => (
              <li key={row.sessionId}>
                <button type="button" onClick={() => open_(row.sessionId)} className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-border/45" data-companion-activity-row={row.sessionId} data-activity-state={row.state}>
                  {/* The face this entry stands for (a finished one's happy eyes), not the companion's now. */}
                  <CompanionAvatar companion={companion} state={ACTIVITY_AVATAR[row.state]} size={24} labelled={false} />
                  {row.kind === 'orchestrator' && <OrchestratorIcon size={15} />}
                  <span className="min-w-0 flex-1 truncate text-ui font-semibold text-text">{titleOf.get(row.sessionId) ?? row.title}</span>
                  <span className="shrink-0 truncate text-meta text-muted">
                    {nameOf(row.projectRoot)} · <span className={row.state === 'waiting' ? 'text-warn' : row.state === 'failed' ? 'text-error' : row.state === 'review' || row.state === 'follow-up' ? 'text-unread' : ''}>{ACTIVITY_WORD[row.state]}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {listed.shown.length > FIRST_ROWS && (
            <button type="button" onClick={() => setAll((a) => !a)} className="mt-1 px-1.5 text-meta text-link hover:underline" data-companion-activity-all>
              {all ? 'Show fewer' : `Show all ${listed.shown.length}`}
            </button>
          )}
        </div>
      )}
      </div>
      </div>
    </section>
  );
}

/**
 * What its background look suggests (#424, section 5), each with Start (sent to it as a task), Not now and Never for
 * this, and a line about its looks: the schedule, the last one with its tokens, and Look now.
 */
function Suggestions({ companion }: { companion: NamedCompanion }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [busy, setBusy] = useState<string | null>(null);
  const answer = async (s: CompanionSuggestion, action: SuggestionAction) => {
    if (!client || busy) return;
    setBusy(s.id);
    try {
      await client.call('companions.suggestion', { id: companion.id, suggestionId: s.id, action });
      if (action === 'start') toast(`Sent to ${companion.name}`);
      // It looks away, once, at Never for this.
      if (action === 'never') useCompanions.getState().moment(companion.id, 'away');
    } catch (e) {
      toast(`Could not answer it: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const lookNow = async () => {
    if (!client) return;
    const { held } = await client.call('companions.lookNow', { id: companion.id }).catch((e: Error) => ({ held: e.message }));
    if (held) toast(`${companion.name} can’t write its brief now. ${held}`);
  };
  const last = companion.looks[0];
  const lookLine = [
    `Brief: ${companion.work.mode === 'on-demand' ? 'off (on demand)' : lookScheduleLine(companion.look)}`,
    last ? `last ${shortAge(last.at) === 'now' ? 'just now' : `${shortAge(last.at)} ago`}, ${last.error ? 'failed' : `${last.tokens === null ? 'tokens unknown' : `${formatTokens(last.tokens)} tokens`}, ${last.suggestions} ${last.suggestions === 1 ? 'suggestion' : 'suggestions'}`}` : null,
    companion.lookSkip ? lookSkipLine(companion.lookSkip, (at) => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="mt-2.5" data-companion-suggestions>
      {companion.suggestions.length > 0 && (
        <>
          <h3 className="text-meta font-semibold text-link">
            Suggestions <span className="font-normal text-muted tabular-nums">{companion.suggestions.length}</span>
          </h3>
          <ul role="list" className="mt-1 flex flex-col gap-1.5">
            {companion.suggestions.map((s) => (
              <li key={s.id} className="flex min-w-0 items-start gap-2.5 rounded-lg bg-text/5 px-2.5 py-2" data-companion-suggestion={s.id}>
                <Lightbulb size={15} className="mt-0.5 shrink-0 text-link" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-ui text-text [overflow-wrap:anywhere] select-text">{s.text}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Button size="sm" variant="primary" disabled={busy !== null} aria-busy={busy === s.id || undefined} onClick={() => void answer(s, 'start')} data-companion-suggestion-start>
                      Start
                    </Button>
                    <Button size="sm" disabled={busy !== null} onClick={() => void answer(s, 'not-now')} data-companion-suggestion-not-now>
                      Not now
                    </Button>
                    <Button size="sm" variant="quiet" disabled={busy !== null} onClick={() => void answer(s, 'never')} data-companion-suggestion-never>
                      Never for this
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-meta text-muted" data-companion-look-line>
        <span className="tabular-nums">{companion.looking ? 'Writing its brief…' : lookLine}</span>
        <button type="button" className="text-link hover:underline disabled:opacity-60" disabled={companion.looking || !client} onClick={() => void lookNow()} data-companion-look-now>
          Brief now
        </button>
      </p>
    </div>
  );
}

/** Its tokens today and this week (its chat and its sessions), asked again when what it started changes. */
function useActivityTokens(companion: NamedCompanion): { today: number; week: number } | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [tokens, setTokens] = useState<{ today: number; week: number } | null>(null);
  const key = `${companion.id}:${companion.started.length}`;
  useEffect(() => {
    if (!client) return;
    let live = true;
    const read = () =>
      void client.call('companions.activity', { id: companion.id }).then(
        (a) => live && setTokens({ today: a.own.today + a.started.today, week: a.own.week + a.started.week }),
        () => {},
      );
    read();
    // Tokens grow while it works: again every few minutes.
    const timer = setInterval(read, 5 * 60_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [client, key]);
  return tokens;
}
