import { Fragment, useContext, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, CornerDownRight, GitPullRequest, MessageSquareReply, Undo2 } from 'lucide-react';
import { isQueuedJob, jobPrLabel, JOB_LANES, liveLine, repliesLabel, startedLine, threadLine, threadLineName, threadState, THREAD_STATE_WORD, type CatchUp, type ChatThread, type ThreadState } from '@seshboard/protocol/client';
import { useSteadyValue } from '../../lib/useSteadyValue.ts';
import { agoText, shortAge } from '../../lib/format.ts';
import { openWebLink } from '../../state/browserActions.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { markJobReviewed } from '../../state/useJobReview.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { CHIP_DOT, PR_TONE, type ChatJob } from '../companions/companionReplyState.ts';
import { trayJobActions } from '../companions/companionTrayCards.ts';
import { jobCardLine, jobCardWord } from '../companions/jobThread.ts';
import { useRemoteJob } from '../companions/useRemoteJob.ts';
import { Button } from '../ui/Button.tsx';
import { Pill } from '../ui/Pill.tsx';
import { useOpenKey } from '../transcript/useOpenKey.ts';
import { DetailedChatContext, useDetailed, type JobReviewActions } from './DetailedChatContext.ts';

/*
 * What a session looks like wherever Detailed names it: its lane, its state, its chip in a text and its row under the
 * message that started it. One look, in Messages, in a thread and in Overview.
 */

/** A session's lane colour, for whatever has `data-lane`, in either colour scheme. */
export function laneVars(lane: number): CSSProperties {
  const { light, dark } = JOB_LANES[((lane % JOB_LANES.length) + JOB_LANES.length) % JOB_LANES.length]!;
  return { '--lane-light': light, '--lane-dark': dark } as CSSProperties;
}

/** The review state's dot and words, as the sessions view draws a finished session you haven't read (To review). */
const REVIEW_DOT = 'bg-unread';
const REVIEW_TEXT = 'text-unread';

/** Whether a session waits for a look from you once finished: in review, or to follow up (read, with work pending). */
export const awaitsYou = (job: Pick<ChatJob, 'state'>): boolean => job.state === 'review' || job.state === 'follow-up';

/** A session's state dot: the sessions view's review colour while it is in review or to follow up, else its row status's. */
export const jobDot = (job: Pick<ChatJob, 'state' | 'status'>): string => (awaitsYou(job) ? REVIEW_DOT : job.state === 'done' ? 'bg-ok' : CHIP_DOT[job.status ?? 'none']);

/** The state: the dot in the state colour and its word (In review, Running, Needs you…). */
export function JobState({ job }: { job: Pick<ChatJob, 'state' | 'status' | 'followUp'> }) {
  return (
    <span className={`flex shrink-0 items-center gap-1.5 text-meta ${awaitsYou(job) ? REVIEW_TEXT : job.state === 'needs-you' ? 'text-warn' : 'text-muted'}`} data-job-state={job.state} data-job-follow-up={job.followUp || undefined}>
      <span aria-hidden className={`size-1.5 rounded-full ${jobDot(job)}`} />
      {jobCardWord(job)}
    </span>
  );
}

const STATE_DOT: Record<ThreadState, string> = { 'needs-you': 'bg-warn', running: 'bg-accent-ink', review: REVIEW_DOT, 'follow-up': REVIEW_DOT, done: 'bg-ok', queued: 'bg-faint' };
const STATE_TEXT: Record<ThreadState, string> = { 'needs-you': 'text-warn', running: 'text-accent-ink', review: REVIEW_TEXT, 'follow-up': REVIEW_TEXT, done: 'text-ok', queued: 'text-muted' };

/** Where a request stands, at the end of the line with who wrote it: a dot and a word. Nothing for one that started no session. */
export function RequestState({ thread }: { thread: Pick<ChatThread, 'root' | 'jobs'> | undefined }) {
  const chat = useDetailed();
  // The companion's own question there needs you as a session's does.
  const state = !thread ? null : chat.asking.has(thread.root) ? 'needs-you' : threadState(thread.jobs, (job) => chat.jobs.get(job)?.state);
  if (!state) return null;
  return (
    <span className={`ml-auto flex shrink-0 items-center gap-1.5 self-center text-meta font-medium ${STATE_TEXT[state]}`} data-thread-state={state}>
      <span aria-hidden className={`size-1.5 rounded-full ${STATE_DOT[state]}`} />
      {THREAD_STATE_WORD[state]}
    </span>
  );
}

const firstLine = (text: string | undefined): string | null => text?.split('\n').find((l) => l.trim())?.trim() ?? null;

/** What a session does now while it runs (`liveLine`, the words of its own "now" row), else its own end-of-turn summary. */
export function useJobLine(job: ChatJob | undefined, from: { nowLine(job: string): string | null; cardOf(job: string): CatchUp | null }): string {
  const localStep = useHosts((s) => (job ? s.hosts.get(job.id)?.step : undefined));
  // A session on a paired computer: its step and note as that computer lists it, and the catch-up it wrote there.
  const remote = useRemoteJob(job?.id);
  const step = remote.session ? remote.session.step : localStep;
  // What it does now, once it holds: a step of a few ms never flickers through the line.
  const live = useSteadyValue(job?.state === 'running' ? liveLine({ step }) : null);
  if (!job) return '';
  const card = remote.session ? remote.card : from.cardOf(job.id);
  return jobCardLine({ state: job.state, status: job.status, live, card, fallback: from.nowLine(job.id) ?? firstLine(remote.session?.note) });
}

/** A click opens the session, ⌥-click its thread: the same on its row in Overview and its name in a text. */
const opensJob = (event: MouseEvent, open: { openSession(job: string): void; openJobThread(job: string): void }, job: string) => (event.altKey ? open.openJobThread(job) : open.openSession(job));

/** A session's name in a message, as a chip: a tint of its lane with the lane at its left, and how it stands now. */
export function SessionChip({ job, children }: { job: string; children?: ReactNode }) {
  const chat = useContext(DetailedChatContext);
  const known = chat?.jobs.get(job);
  if (!chat || !known) return <>{children}</>;
  return (
    <button
      type="button"
      onClick={(event) => opensJob(event, chat, job)}
      className="inline-flex max-w-full items-baseline gap-1.5 rounded-r-md rounded-l-[3px] border-l-2 border-[var(--lane)] bg-[color-mix(in_srgb,var(--lane)_13%,transparent)] px-1.5 align-baseline font-medium text-text hover:bg-[color-mix(in_srgb,var(--lane)_22%,transparent)]"
      style={laneVars(known.lane)}
      aria-label={`${known.title}, ${jobCardWord(known)}`}
      data-tooltip={`${jobCardWord(known)}. Click to open the session, ⌥-click for its thread`}
      data-lane={known.lane}
      data-session-chip={job}
    >
      <span aria-hidden className={`size-1.5 shrink-0 self-center rounded-full ${jobDot(known)}`} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children ?? known.title}</span>
    </button>
  );
}

/** The one way from a session's line to the session itself, where the rest of the line opens its thread. */
function OpenSessionButton({ job, className = '' }: { job: ChatJob; className?: string }) {
  const chat = useDetailed();
  return <Button variant="quiet" size="sm" iconOnly icon={<ArrowUpRight size={13} aria-hidden />} aria-label={`Open session: ${job.title}, ${jobCardWord(job)}`} data-tooltip="Open session" onClick={() => chat.openSession(job.id)} className={`shrink-0 ${className}`} data-open-session={job.id} />;
}

/**
 * A session under the message that started it: information, not a button. A click on it is a click on the thread's line,
 * whose button has the keyboard and the name; ⌥-click goes to its latest message in there.
 */
function StartedName({ job, onOpen }: { job: ChatJob; onOpen(): void }) {
  const chat = useDetailed();
  return (
    <span
      onClick={(event) => (event.altKey ? chat.openJobThread(job.id) : onOpen())}
      className="relative z-10 inline-flex min-w-0 cursor-default items-baseline gap-1.5 border-l-2 border-[var(--lane)] pl-1.5 text-muted"
      style={laneVars(job.lane)}
      data-tooltip={jobCardWord(job)}
      data-lane={job.lane}
      data-session-chip={job.id}
    >
      <span aria-hidden className={`size-1.5 shrink-0 self-center rounded-full ${jobDot(job)}`} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{job.title}</span>
    </span>
  );
}

/** The chip of a session's pull request: "PR #212 · open", in its state's tone. It opens in the browser beside the chat, not in that session's. */
export function JobPrChip({ pr }: { pr: NonNullable<ChatJob['pr']> }) {
  const { chat } = useDetailed();
  return (
    <Pill tone={PR_TONE[pr.state]} onClick={() => openWebLink(pr.url, chat)} data-tooltip="Open on GitHub" data-job-pr={pr.number}>
      {jobPrLabel(pr)}
    </Pill>
  );
}

const PR_TEXT: Record<NonNullable<ChatJob['pr']>['state'], string> = { open: 'text-link', merged: 'text-ok', closed: 'text-muted' };

/** The same in a line of text, after its session's chip: "#212 merged". */
export function JobPrText({ pr }: { pr: NonNullable<ChatJob['pr']> }) {
  const { chat } = useDetailed();
  return (
    <button type="button" onClick={() => openWebLink(pr.url, chat)} className={`relative z-10 inline-flex shrink-0 items-baseline gap-1 rounded-sm text-ui hover:underline ${PR_TEXT[pr.state]}`} aria-label={jobPrLabel(pr)!} data-tooltip="Open on GitHub" data-job-pr={pr.number}>
      <GitPullRequest size={12} aria-hidden className="shrink-0 self-center" />#{pr.number} {pr.state}
    </button>
  );
}

/** One of its sessions as a row: its lane, title, pull request, state and age. `opens`: with a button for the session, where a click on the row does something else. A queued start has no session to open yet. */
export function SessionRow({ job, onOpen, tooltip, opens = false }: { job: string; onOpen(event: MouseEvent): void; tooltip?: string; opens?: boolean }) {
  const chat = useDetailed();
  const known = chat.jobs.get(job);
  const queued = isQueuedJob(job) ? chat.model.asks.queued.get(job) : undefined;
  if (!known) {
    return (
      queued ? (
        <li className="flex h-8 min-w-0 items-center gap-2 border-l-2 border-faint/50 pr-2 pl-2.5 text-ui text-muted" data-session-row={job} data-session-queued>
          <span className="min-w-0 flex-1 truncate">{queued.title}</span>
          <span className="shrink-0 text-meta">Queued</span>
          <span className="w-9 shrink-0 text-right text-meta text-faint tabular-nums">{shortAge(queued.at, chat.now)}</span>
        </li>
      ) : null
    );
  }
  return (
    <li className="group/session relative flex h-8 min-w-0 items-center gap-2 rounded-r-md border-l-2 border-[var(--lane)] pr-2 hover:bg-border/45" style={laneVars(known.lane)} data-lane={known.lane} data-session-row={job}>
      <button type="button" onClick={onOpen} className="flex h-full min-w-0 flex-1 items-center rounded-r-md pl-2.5 text-left text-ui font-medium text-text" data-tooltip={tooltip} data-session-open={job}>
        <span className="truncate">{known.title}</span>
      </button>
      {known.pr && <JobPrChip pr={known.pr} />}
      <JobState job={known} />
      <span className="w-9 shrink-0 text-right text-meta text-faint tabular-nums">{shortAge(known.at, chat.now)}</span>
      {opens && <OpenSessionButton job={known} />}
    </li>
  );
}

/** How many sessions a list shows before "and N more". */
const SHOWN = 4;

/** Where a session stands, in the companion's words. */
function StandsAt({ job }: { job: string }) {
  const chat = useDetailed();
  const known = chat.jobs.get(job);
  const summary = chat.summaryOf(job);
  if (!known || !summary?.length) return null;
  return (
    <li className="-mt-0.5 border-l-2 border-[var(--lane)] pb-1.5 pl-2.5 text-ui text-muted select-text" style={laneVars(known.lane)} data-lane={known.lane} data-thread-summary={job}>
      {summary.map((line) => (
        <p key={line} className="[overflow-wrap:anywhere]">
          {line}
        </p>
      ))}
    </li>
  );
}

/**
 * The sessions a thread's turns started. `onOpen`: what a click does (its conversation in the thread, or the session);
 * `stands`: with where the companion says each stands, in the thread itself; `opens`: each row with a button for its session.
 */
export function StartedList({ jobs, onOpen, tooltip, stands = false, opens = false }: { jobs: readonly string[]; onOpen(job: string, event: MouseEvent): void; tooltip?: string; stands?: boolean; opens?: boolean }) {
  const [all, setAll] = useState(false);
  const rest = jobs.length - SHOWN;
  return (
    <ul className="grid min-w-0 gap-0.5" aria-label="Sessions it started" data-started-list={jobs.length}>
      {(all || rest <= 0 ? jobs : jobs.slice(0, SHOWN)).map((job) => (
        <Fragment key={job}>
          <SessionRow job={job} opens={opens} onOpen={(event) => onOpen(job, event)} {...(tooltip ? { tooltip } : {})} />
          {stands && <StandsAt job={job} />}
        </Fragment>
      ))}
      {!all && rest > 0 && (
        <li>
          <Button variant="quiet" size="sm" onClick={() => setAll(true)} data-started-more={rest}>
            and {rest} more
          </Button>
        </li>
      )}
    </ul>
  );
}

/** The next step of a session, on the message that needs it: its pending step, Mark reviewed, Review later, Done and Open session. */
export function JobReviewBar({ job, actions, onOpenSession, className = '' }: { job: ChatJob; actions: JobReviewActions; onOpenSession?: () => void; className?: string }) {
  if (job.state === 'done') return null;
  const read = awaitsYou(job) && job.status !== 'unread';
  const next = trayJobActions(job)[0];
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-1.5 ${className}`} data-job-review={job.id}>
      {awaitsYou(job) && job.pending && (
        <>
          <span className={`min-w-0 truncate text-meta font-semibold ${REVIEW_TEXT}`} data-job-pending={job.pending.kind}>
            {job.pending.label}
          </span>
          <Button size="sm" variant="primary" onClick={() => actions.followUp(job.id, job.pending!.action)} data-job-pending-action={job.pending.action}>
            {next?.label ?? job.pending.actionLabel}
          </Button>
        </>
      )}
      {!read && job.state === 'review' && (
        <Button size="sm" variant={job.pending ? 'secondary' : 'primary'} onClick={() => markJobReviewed(job.id)} data-job-reviewed>
          Mark reviewed
        </Button>
      )}
      {onOpenSession && (
        <Button size="sm" icon={<ArrowUpRight size={13} aria-hidden />} onClick={onOpenSession} data-job-open-session>
          Open session
        </Button>
      )}
      {read && (
        <Button variant="quiet" size="sm" icon={<Undo2 size={13} aria-hidden />} onClick={() => actions.later(job.id)} data-tooltip="Back to To review, unread" data-job-review-later>
          Review later
        </Button>
      )}
      <Button variant="quiet" size="sm" icon={<Check size={13} aria-hidden />} onClick={() => actions.done(job.id)} data-tooltip="Mark its session Done" data-job-done>
        Done
      </Button>
    </div>
  );
}

/** Where you left off in a thread, or in the chat. */
export function ThreadDivider({ count }: { count: number }) {
  return (
    <div className="my-3 flex items-center gap-2 text-meta font-semibold text-profile-purple" role="separator" aria-label={`${count} new`} data-thread-new-divider={count}>
      <span className="h-px flex-1 bg-current opacity-30" />
      {count} new
      <span className="h-px flex-1 bg-current opacity-30" />
    </div>
  );
}

/** Its face at 18px, in front of what it says about itself. */
export function SmallFace({ state = 'default' }: { state?: 'default' | 'working' | 'question' }) {
  const { companion } = useDetailed();
  return (
    <span className="relative size-4.5 shrink-0" aria-hidden>
      <CompanionAvatar companion={companion} state={state} size={24} labelled={false} className="origin-top-left scale-75" />
    </span>
  );
}

/** "↳ Started 2 sessions ›", which folds the list under it, at the top of a thread. */
export function StartedLine({ count, open, onToggle }: { count: number; open: boolean; onToggle(): void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className="flex h-6 items-center gap-1.5 rounded-md pr-1.5 text-ui text-muted hover:text-text" data-thread-started={count}>
      <CornerDownRight size={13} aria-hidden />
      {startedLine(count)}
      <ChevronRight size={12} aria-hidden className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
    </button>
  );
}

/** How many sessions a request names before "+N". */
const NAMED = 2;

/** "↳", then the sessions a request started by name, each with its pull request and its own way to the session; more than two fold behind "+N". `onOpen` opens the thread. */
function StartedNames({ thread, state, onOpen }: { thread: ChatThread; state: ReactNode; onOpen(): void }) {
  const chat = useDetailed();
  const [open, toggle] = useOpenKey(`started:${chat.chat}:${thread.root}`);
  // A session that is gone has nothing to say.
  const jobs = thread.jobs.filter((job) => chat.jobs.has(job) || chat.model.asks.queued.has(job));
  const more = jobs.length - NAMED;
  if (!jobs.length) return null;
  return (
    <>
      <div className="flex w-full min-w-0 items-baseline gap-1.5 text-ui" role="group" aria-label="Sessions it started" data-thread-started={jobs.length}>
        <CornerDownRight size={13} aria-hidden className="shrink-0 translate-y-0.5 text-muted" />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
          {jobs.slice(0, NAMED).map((job) => {
            const known = chat.jobs.get(job);
            return (
              <span key={job} className="inline-flex max-w-full min-w-0 items-baseline gap-1.5" data-thread-session-chip={job}>
                {known ? <StartedName job={known} onOpen={onOpen} /> : <QueuedChip title={chat.model.asks.queued.get(job)!.title} />}
                {known?.pr && <JobPrText pr={known.pr} />}
                {known && <OpenSessionButton job={known} className="relative z-10 -my-1 self-center" />}
              </span>
            );
          })}
          {more > 0 && (
            <button type="button" onClick={toggle} aria-expanded={open} aria-label={`${more} more ${more === 1 ? 'session' : 'sessions'}`} data-tooltip={open ? 'Fold the list' : 'Show all the sessions it started'} className="relative z-10 shrink-0 rounded-sm px-0.5 text-muted tabular-nums hover:text-text" data-thread-more={more}>
              +{more}
            </button>
          )}
        </div>
        {state}
      </div>
      {open && more > 0 && (
        <div className="relative z-10 w-full min-w-0 pb-1 pl-4.5">
          <StartedList jobs={jobs} opens onOpen={(job, event) => (event.altKey ? chat.openJobThread(job) : onOpen())} tooltip="Open the thread" />
        </div>
      )}
    </>
  );
}

/** A start that waits in the queue has no session to open yet, nor a lane. */
function QueuedChip({ title }: { title: string }) {
  return (
    <span className="inline-flex min-w-0 items-baseline gap-1.5 rounded-r-md rounded-l-[3px] border-l-2 border-faint/50 bg-text/6 px-1.5 font-medium text-muted" data-session-queued>
      <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
      <span className="shrink-0 text-meta font-normal">Queued</span>
    </span>
  );
}

/** The session of a thread that did something last, of those that work now. */
function useWorkingIn(thread: ChatThread): ChatJob | undefined {
  const { jobs } = useDetailed();
  return thread.jobs
    .flatMap((id) => jobs.get(id) ?? [])
    .filter((job) => job.state === 'running')
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))[0];
}

/**
 * Under the message a thread hangs off: the sessions its turns started, and in one line how much was said since and what was said last.
 * All of it opens the thread: the replies' button reaches over the lines above it, and what does something else sits on
 * top of it. `state`: where it stands, when no line with a name has it.
 */
export function ThreadFoot({ thread, state = null }: { thread: ChatThread; state?: ReactNode }) {
  const chat = useDetailed();
  const count = chat.model.replies.get(thread.root) ?? 0;
  const fresh = chat.freshOf(thread.root);
  const working = useWorkingIn(thread);
  const does = useJobLine(working, chat);
  // Its first answer is on its way: say so here, since the thread doesn't open by itself.
  const replying = chat.replying === thread.root;
  const line = replying ? null : threadLine(chat.model.previews.get(thread.root) ?? null, working ? does : null);
  const when = !line ? null : line.live ? 'now' : line.at === null ? null : agoText(line.at, chat.now);
  const label = replying ? `${chat.companion.name} is replying…` : repliesLabel(count);
  const open = () => chat.openThread(thread.root, count === 0);
  return (
    <div className="relative -mx-1.5 mt-1.5 grid min-w-0 justify-items-start gap-0.5 rounded-lg px-1.5 has-[[data-thread-replies]:hover,[data-session-chip]:hover]:bg-border/45" data-thread-foot={thread.root}>
      <StartedNames thread={thread} state={state} onOpen={open} />
      <button
        type="button"
        onClick={open}
        aria-label={threadLineName(label, fresh, line, when)}
        className="-ml-1.5 flex h-7 w-[calc(100%+0.75rem)] min-w-0 items-center gap-1.5 rounded-lg px-1.5 text-ui after:absolute after:inset-0 after:content-['']"
        data-thread-replies={count}
        data-thread-replying={replying || undefined}
      >
        {count > 0 || replying ? <SmallFace state={replying ? 'working' : 'default'} /> : <MessageSquareReply size={13} aria-hidden className="shrink-0 text-muted" />}
        {replying ? (
          <span className="truncate text-muted" role="status">
            {label}
          </span>
        ) : (
          <span className={`shrink-0 ${count > 0 ? 'font-semibold text-accent-ink' : 'text-muted'}`}>{label}</span>
        )}
        {fresh > 0 && (
          <span className="shrink-0 rounded-full bg-profile-purple px-1.5 text-meta font-semibold text-bg tabular-nums" data-thread-new={fresh}>
            {fresh} new
          </span>
        )}
        {line && (
          <span className={`flex min-w-0 flex-1 items-center gap-1.5 text-left ${line.live ? 'text-accent-ink' : 'text-muted'}`} data-thread-preview={line.live ? 'live' : 'said'}>
            {line.live && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent-ink" />}
            <span className="truncate">{line.text}</span>
          </span>
        )}
        {when && <span className="shrink-0 pl-1 text-meta text-faint tabular-nums">{when}</span>}
      </button>
    </div>
  );
}
