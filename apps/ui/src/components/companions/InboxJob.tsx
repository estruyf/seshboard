import { Clock3, MessageCircle } from 'lucide-react';
import { jobHiccup, panelStateLine } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { useSecondClock } from '../../lib/secondClock.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { JobCardAnswer, JobPrChip, JobReviewBar, JobState, laneVars, useJobLine, type CompanionOverviewValue } from './CompanionOverview.tsx';
import type { ThreadRow } from './companionThreads.ts';
import { jobAskId, jobAskLine } from './jobAsk.ts';
import { useJobAsk } from './JobQuestionCard.tsx';

interface RowProps {
  row: ThreadRow;
  overview: CompanionOverviewValue;
}

function Hiccup({ id }: { id: string }) {
  const host = useHosts((s) => s.hosts.get(id));
  const remote = parseRemoteRowId(id);
  const session = useComputers((s) => remote && s.lists.get(remote.computerId)?.sessions.find((r) => r.id === remote.sessionId));
  const live = session ?? host;
  const now = useSecondClock(!!live?.apiRetry);
  const hiccup = jobHiccup(live, now);
  return hiccup && <span className="truncate text-meta text-caution" data-inbox-hiccup data-tooltip={hiccup}>{hiccup}</span>;
}

/** The list and board share a title, unread badge and live activity. */
function JobLabel({ row, overview, card, question }: RowProps & { card?: boolean; question?: string | undefined }) {
  const { job, fresh, state, lastAt } = row;
  const project = useProjects((s) => job && s.projects.get(job.root));
  const running = state === 'running';
  const line = useJobLine(job && (running || !row.preview) ? job : undefined, overview);
  const preview = question || (running && job ? line : row.preview || line);
  const minutes = job ? Math.max(0, Math.floor((overview.now - job.startedAt) / 60_000)) : 0;
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        {job ? <ProjectIcon root={job.root} project={project ?? undefined} size={16} /> : state === 'queued' ? <Clock3 size={15} aria-hidden /> : <MessageCircle size={15} aria-hidden />}
        <span className={`min-w-0 flex-1 truncate text-body ${card || fresh ? 'font-bold' : 'font-medium'}`} data-tooltip={row.title}>{row.title}</span>
        {fresh > 0 && <span className="shrink-0 rounded-full bg-profile-purple/15 px-1.5 text-meta font-bold text-profile-purple tabular-nums" aria-label={`${fresh} new`} data-inbox-new={fresh}>{fresh}</span>}
        {!card && lastAt > 0 && <span className="shrink-0 text-meta text-muted tabular-nums">{shortAge(lastAt, overview.now)}</span>}
      </span>
      <span className={`flex min-w-0 gap-1.5 text-ui text-muted ${card ? 'flex-col' : 'items-center'}`}>
        {job && !card && <JobState job={job} />}
        {!job && <span className="text-meta">{state === 'queued' ? 'Queued' : panelStateLine(state === 'idle' ? 'idle' : 'working', 0, false)}</span>}
        {preview && <span className={`${question ? 'wrap-break-word text-text' : 'truncate'}`} data-inbox-preview>{running && job && !card ? 'Now: ' : ''}{preview}</span>}
        {card && running && <span className="text-meta text-accent-ink">● now · {minutes} min</span>}
      </span>
      {job && <Hiccup id={job.id} />}
    </>
  );
}

/** A row in the keyboard-navigable list. A queued start doesn't yet have a thread. */
export function InboxRow({ row, overview, selected, tabStop }: RowProps & { selected: boolean; tabStop: boolean }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      disabled={row.state === 'queued'}
      tabIndex={tabStop ? 0 : -1}
      onClick={() => overview.open(row.id)}
      className={`relative flex w-full min-w-0 flex-col gap-1 rounded-lg py-2 pr-2 pl-3 text-left ${selected ? 'bg-selected' : 'enabled:hover:bg-border/45'}`}
      style={row.lane === null ? undefined : laneVars(row.lane)}
      data-lane={row.lane}
      data-inbox-thread={row.id}
      data-inbox-state={row.state}
    >
      {row.state !== 'queued' && <span aria-hidden className={`absolute inset-y-1 left-0 w-1 rounded-full ${row.lane === null ? 'bg-faint' : 'lane-fill'}`} data-lane-stripe />}
      <JobLabel row={row} overview={overview} />
    </button>
  );
}

/** The job's own actions are siblings of its Open thread button. */
export function InboxJobCard({ row, overview, board }: RowProps & { board: boolean }) {
  const job = row.job;
  const waiting = row.state === 'needs-you';
  const ask = useJobAsk(waiting ? row.id : null, job?.status === 'needs-you');
  if (!job) return null;
  const open = () => ask ? overview.openAtQuestion(job.id) : overview.open(job.id);
  return (
    <li
      className={`relative min-w-0 cursor-pointer rounded-xl bg-card hover:bg-selected ${waiting ? 'border border-warn/35' : ''}`}
      style={laneVars(job.lane)}
      onClick={(e) => { if (e.target instanceof Element && !e.target.closest('button, a, [role="button"], input, textarea')) open(); }}
      data-lane={job.lane}
      data-board-job={board ? job.id : undefined}
      data-inbox-job={job.id}
    >
      <span aria-hidden className="lane-fill absolute inset-y-0 left-0 w-1 rounded-l-xl" data-lane-stripe />
      <button type="button" className="flex w-full min-w-0 flex-col gap-1 rounded-xl py-3 pr-2.5 pl-3.5 text-left" onClick={open} data-inbox-job-open>
        <JobLabel row={row} overview={overview} card question={ask ? jobAskLine(ask) : undefined} />
      </button>
      {job.pr && <JobPrChip job={job.id} pr={job.pr} />}
      {ask && <JobCardAnswer key={jobAskId(ask)} job={job.id} ask={ask} onAnswer={open} />}
      {overview.review && (job.state === 'review' || job.state === 'follow-up') && <JobReviewBar job={job} actions={overview.review} className="pr-2 pb-2 pl-3" />}
    </li>
  );
}
