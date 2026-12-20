import { createContext, useContext, useEffect, useLayoutEffect, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronUp, ArrowUpRight, Undo2 } from 'lucide-react';
import { JOB_LANES, type CatchUp, type CompanionQuestion, type NamedCompanion } from '@seshboard/protocol/client';
import { trayJobActions } from './companionTrayCards.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { markJobReviewed } from '../../state/useJobReview.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { keysFor, matches } from '../../lib/shortcuts.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { companionColorVars } from './companionAsk.ts';
import { SmallHead } from './CompanionReplyParts.tsx';
import { jobCardLine, jobCardWord, startedLine, type StartedFrom } from './jobThread.ts';
import { liveLine } from '@seshboard/protocol/client';
import { useHosts } from '../../state/hostsStore.ts';
import { chatSide, COMPANION_COMPOSER_FOOT, itemAt } from './companionChatLayout.ts';
import { ComposerTray } from '../composer/ComposerTray.tsx';
import { useMinimal } from '../../state/preferencesStore.ts';
import { threadBoundary } from './companionThreads.ts';
import { CHAT_COLUMN, COMPANION_SCROLL } from '../transcript/chatColumn.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import { ClaudeIcon } from '../providers/ClaudeIcon.tsx';
export { threadBeside, THREAD_SIDE_BY_SIDE } from './companionChatLayout.ts';
import { CHIP_DOT, PR_TONE, type ChatJob } from './companionReplyState.ts';
import { Pill } from '../ui/Pill.tsx';
import { openWebLink } from '../../state/browserActions.ts';
import { jobPrLabel } from '@seshboard/protocol/client';
import type { FollowUpAction } from '../../state/jobReview.ts';
import { answersOnCard } from './jobAsk.ts';
import { useAnswerJobAsk, useJobAsk } from './JobQuestionCard.tsx';
import { useRemoteJob } from './useRemoteJob.ts';
import { useSteadyValue } from '../../lib/useSteadyValue.ts';
import type { NavPlace } from './threadNav.ts';

/** The same lane in the inbox, board and thread, in either colour scheme. */
export function laneVars(lane: number): React.CSSProperties {
  const { light, dark } = JOB_LANES[((lane % JOB_LANES.length) + JOB_LANES.length) % JOB_LANES.length]!;
  return { '--lane-light': light, '--lane-dark': dark } as React.CSSProperties;
}

/** What the overview's rows need from the session view. */
export interface CompanionOverviewValue {
  /** Every job the companion started, by its session id. */
  jobs: ReadonlyMap<string, ChatJob>;
  /** Opens a job's thread. */
  open(job: string): void;
  /** Opens a job's thread at what it asks you, its question card focused. */
  openAtQuestion(job: string): void;
  /** Jump to the words accompanying an ask_user call when they are in this chat. */
  questionSource(question: CompanionQuestion): (() => void) | null;
  /** The job whose thread is open, or null. */
  openJob: string | null;
  /** What a job was asked, or its note: its card's line before its session has a summary. */
  nowLine(job: string): string | null;
  /** A job's session's own end-of-turn summary (its catch-up card), or null: its card's line once a turn ends. */
  cardOf(job: string): CatchUp | null;
  now: number;
  /** To review's buttons: Done, Review later, and the pending step's own action (`useJobReview.ts`). */
  review?: JobReviewActions;
  /** Previous and next in visible inbox order. */
  nav?: { place: NavPlace | null; go(job: string): void };
}

export interface JobReviewActions {
  done(job: string): void;
  later(job: string): void;
  followUp(job: string, action: FollowUpAction): void;
}

export const CompanionOverviewContext = createContext<CompanionOverviewValue | null>(null);

/** The thread only needs the companion's face and the summaries for its jobs. */
export type ThreadCompanion = Pick<NamedCompanion, 'name' | 'color' | 'body' | 'appearance' | 'started'>;

/** The review state's dot and words, as the sessions view draws a finished session you haven't read (To review). */
export const REVIEW_DOT = 'bg-unread';
export const REVIEW_TEXT = 'text-unread';

/** Whether a job waits for a look from you once finished: in review, or to follow up (read, with work pending). */
export const awaitsYou = (job: Pick<ChatJob, 'state'>): boolean => job.state === 'review' || job.state === 'follow-up';

/** A job's state dot: the sessions view's review colour while it is in review or to follow up, else its row status's. */
export const jobDot = (job: Pick<ChatJob, 'state' | 'status'>): string => (awaitsYou(job) ? REVIEW_DOT : CHIP_DOT[job.status ?? 'none']);

/** The job's state: the dot in the state colour and its word (In review, Working, Needs you…). */
export function JobState({ job }: { job: ChatJob }) {
  return (
    <span className={`flex shrink-0 items-center gap-1.5 text-meta ${awaitsYou(job) ? REVIEW_TEXT : 'text-muted'}`} data-job-state={job.state} data-job-follow-up={job.followUp || undefined}>
      <span aria-hidden className={`size-1.5 rounded-full ${jobDot(job)}`} />
      {jobCardWord(job)}
    </span>
  );
}

/**
 * A job's line on its card (board 16), from its session: what it does now while it runs (`liveLine`, the words
 * of its thread's "now" row), else its own end-of-turn summary.
 */
export function useJobLine(job: ChatJob | undefined, overview: CompanionOverviewValue | null): string {
  const localStep = useHosts((s) => (job ? s.hosts.get(job.id)?.step : undefined));
  // A job on a paired computer: its step and note as that computer lists it, and the catch-up it wrote there.
  const remote = useRemoteJob(job?.id);
  const step = remote.session ? remote.session.step : localStep;
  // What it does now, once it holds: a step of a few ms never flickers through the line.
  const live = useSteadyValue(job?.state === 'running' ? liveLine({ step }) : null);
  if (!job || !overview) return '';
  const card = remote.session ? remote.card : overview.cardOf(job.id);
  const fallback = overview.nowLine(job.id) ?? firstLine(remote.session?.note);
  return jobCardLine({ state: job.state, status: job.status, live, card, fallback });
}

const firstLine = (text: string | undefined): string | null => text?.split('\n').find((l) => l.trim())?.trim() ?? null;

/**
 * Under a job in its thread's header: for one to review or to follow up, the step still pending ("Not pushed") with the
 * app's action for it and Review later once read; for any job not done yet, Done, which marks its session Done as the
 * sidebar does (one that still works asks first) and so moves the job to Done.
 */
export function JobReviewBar({ job, actions, className = '' }: { job: ChatJob; actions: JobReviewActions; className?: string }) {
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
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {!read && job.state === 'review' && <Button size="sm" variant={job.pending ? 'secondary' : 'primary'} onClick={() => markJobReviewed(job.id)} data-job-reviewed>Mark reviewed</Button>}
        {read && (
          <Button variant="quiet" size="sm" icon={<Undo2 size={13} aria-hidden />} onClick={() => actions.later(job.id)} data-tooltip="Back to To review, unread" data-job-review-later>
            Review later
          </Button>
        )}
        <Button variant="quiet" size="sm" icon={<Check size={13} aria-hidden />} onClick={() => actions.done(job.id)} data-tooltip="Mark its session Done" data-job-done>
          Done
        </Button>
      </span>
    </div>
  );
}

/** The chip of a job's pull request on its card (board 16): "PR #212 · open", in its state's tone. */
export function JobPrChip({ job, pr }: { job: string; pr: NonNullable<ChatJob['pr']> }) {
  return (
    <div className="-mt-1.5 flex min-w-0 pr-2 pb-2 pl-4" data-job-card-pr={pr.state}>
      <Pill tone={PR_TONE[pr.state]} onClick={() => openWebLink(pr.url, job)} data-tooltip="Open on GitHub" data-job-pr={pr.number}>
        {jobPrLabel(pr)}
      </Pill>
    </div>
  );
}

/**
 * The job card's answer, at its foot (beside the card's button, never in it): Allow and Not now for a plain
 * permission, Answer for the rest, which opens the thread at its card. It wraps in a narrow card.
 */
export function JobCardAnswer({ job, ask, onAnswer }: { job: string; ask: NonNullable<ReturnType<typeof useJobAsk>>; onAnswer(): void }) {
  const answer = useAnswerJobAsk(job);
  const [busy, setBusy] = useState(false);
  const decide = async (allow: boolean) => {
    if (busy) return;
    setBusy(true);
    // Taken, the card goes with the request; refused, the buttons come back.
    if (!(await answer(ask, allow))) setBusy(false);
  };
  return (
    <div className="-mt-1 flex min-w-0 flex-wrap items-center justify-end gap-1.5 pr-2 pb-2 pl-4" data-job-card-answer>
      {answersOnCard(ask) ? (
        <>
          <Button size="sm" disabled={busy} onClick={() => void decide(false)} data-job-card-not-now>
            Not now
          </Button>
          <Button size="sm" variant="primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void decide(true)} data-job-card-allow>
            Allow
          </Button>
        </>
      ) : (
        <Button size="sm" variant="primary" onClick={onAnswer} data-job-card-answer-open>
          Answer
        </Button>
      )}
    </div>
  );
}

/** A clock time for a message's header ("9:44"). */
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function ThreadHeader({ job, onOpenSession, onClose, back }: { job: ChatJob; onOpenSession(): void; onClose(): void; back: boolean }) {
  const project = useProjects((s) => s.projects.get(job.root));
  const overview = useContext(CompanionOverviewContext);
  const review = overview?.review;
  const nav = overview?.nav;
  const ask = useJobAsk(job.state === 'needs-you' ? job.id : null, job.status === 'needs-you');
  return (
    <div className="shrink-0" data-companion-thread-head>
    <header className="relative flex shrink-0 flex-wrap items-center gap-2 py-2.5 pr-2 pl-4" style={laneVars(job.lane)} data-lane={job.lane} data-companion-thread-header>
      <span aria-hidden className="lane-fill absolute top-2.5 bottom-2.5 left-1.5 w-[3px] rounded-full" data-lane-bar />
      {back && <Button variant="quiet" size="sm" iconOnly icon={<ArrowLeft size={14} aria-hidden />} aria-label="Back to inbox" onClick={onClose} data-companion-thread-back />}
      <span className="mt-0.5 shrink-0">
        <ProjectIcon project={project} root={job.root} size={18} />
      </span>
      <span className="grid min-w-0 flex-[1_1_11rem]">
        <h2 className="truncate text-ui font-semibold text-text" data-companion-thread-title>
          {job.title}
        </h2>
        <span className="flex min-w-0 items-center gap-1.5 truncate text-meta text-muted">
          <JobState job={job} />· {job.project} {job.branch && `on ${job.branch}`} as {(parseRemoteRowId(job.id)?.sessionId ?? job.id).slice(0, 8)}
        </span>
      </span>
      {job.pr && <JobPrChip job={job.id} pr={job.pr} />}
      {nav?.place && nav.place.total > 1 && <ThreadSteps place={nav.place} onGo={nav.go} />}
      {ask && <JobCardAnswer job={job.id} ask={ask} onAnswer={() => overview?.openAtQuestion(job.id)} />}
      {review && !ask && <JobReviewBar job={job} actions={review} />}
      <Button variant="quiet" size="sm" icon={<ArrowUpRight size={13} aria-hidden />} data-tooltip="Open the whole session here" onClick={onOpenSession} data-companion-thread-open>
        Open session
      </Button>
    </header>
    </div>
  );
}

export function ThreadSteps({ place, onGo }: { place: NavPlace; onGo(job: string): void }) {
  return (
    <span className="flex shrink-0 items-center" role="group" aria-label="Threads" data-job-thread-nav={`${place.index}/${place.total}`}>
      <Button variant="quiet" size="sm" iconOnly icon={<ChevronUp size={14} aria-hidden />} aria-label="Previous job" shortcut="companion.thread-previous" disabled={!place.previous} onClick={() => place.previous && onGo(place.previous)} data-job-thread-previous />
      <span className="px-0.5 text-meta text-muted tabular-nums" data-job-thread-place>
        {place.index} of {place.total}
      </span>
      <Button variant="quiet" size="sm" iconOnly icon={<ChevronDown size={14} aria-hidden />} aria-label="Next job" shortcut="companion.thread-next" disabled={!place.next} onClick={() => place.next && onGo(place.next)} data-job-thread-next />
    </span>
  );
}

/**
 * K and J (outside a text field), ⌥↑ and ⌥↓ (also in the thread's message box while it is empty): the previous or next
 * job of the thread's run.
 */
export function threadStepKey(event: KeyboardEvent<HTMLElement>, nav: CompanionOverviewValue['nav']): void {
  const place = nav?.place;
  if (!place || event.defaultPrevented) return;
  const previous = matches(event.nativeEvent, 'companion.thread-previous');
  if (!previous && !matches(event.nativeEvent, 'companion.thread-next')) return;
  const field = (event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]');
  if (field && (!event.altKey || !(field instanceof HTMLTextAreaElement) || field.value !== '')) return;
  const target = previous ? place.previous : place.next;
  event.preventDefault();
  if (target) nav.go(target);
}

/**
 * The pinned line under the header, in the companion's tint: its head, "Started by Nova from your message: “…”", and
 * See, which closes the thread and scrolls the overview to that message.
 */
function StartedByLine({ companion, from, onSee }: { companion: ThreadCompanion; from: StartedFrom | null; onSee(key: string): void }) {
  return (
    <div className="mb-1 flex min-w-0 items-center gap-1.5 rounded-lg bg-[color-mix(in_srgb,var(--companion)_12%,transparent)] py-1 pr-1 pl-2 text-meta" style={companionColorVars(companion.color)} data-companion-tint data-job-thread-started={from?.key ?? ''}>
      <span className="relative size-4 shrink-0" aria-hidden>
        <CompanionAvatar companion={companion} state="default" size={16} labelled={false} />
      </span>
      <span className="min-w-0 flex-1 truncate text-muted">
        <span className="text-text">{startedLine(companion.name, from)}</span>
        {from?.yours && from.excerpt && ` “${from.excerpt}”`}
      </span>
      {from && (
        <Button variant="quiet" size="sm" onClick={() => onSee(from.key)} data-tooltip="Show it in the general thread" data-job-thread-see>
          See
        </Button>
      )}
    </div>
  );
}

/** Where the thread's message box sends: the session (by default), or the companion, about this job. */
export type ThreadTarget = 'session' | 'companion';

/** A visit's unread boundary, shared by the virtualised general chat and the job transcript. */
export function ThreadDivider({ count }: { count: number }) {
  return (
    <div className="my-3 flex items-center gap-2 text-meta font-semibold text-profile-purple" data-thread-new-divider>
      <span className="h-px flex-1 bg-current opacity-30" />{count} new since you looked<span className="h-px flex-1 bg-current opacity-30" />
    </div>
  );
}

/** Only mount the session when expanded: it has its own subscriptions and read tracking. */
export function ThreadHistory({ messages, seen, job, companion, about, render, flash, children }: {
  messages: readonly RenderItem[];
  seen: number;
  job: ChatJob;
  companion: ThreadCompanion;
  about: ReadonlyMap<string, readonly string[]>;
  render(item: RenderItem, header?: ReactNode): ReactNode;
  flash: string | null;
  children: ReactNode;
}) {
  const overview = useContext(CompanionOverviewContext)!;
  const [boundary] = useState(() => threadBoundary(messages, seen));
  const [expanded, setExpanded] = useState(false);
  const [session, setSession] = useState(false);
  const earlier = Math.max(0, messages.findIndex((item) => item.key === boundary.key));
  useEffect(() => {
    if (flash && messages.slice(0, earlier).some((item) => item.key === flash)) setExpanded(true);
  }, [flash, messages, earlier]);
  return (
    <>
      {earlier > 0 && <Button variant="quiet" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} data-thread-earlier>Earlier · {earlier} messages</Button>}
      {messages.slice(expanded ? 0 : earlier).map((item) => {
        const side = chatSide(item);
        const at = itemAt(item);
        const also = about.get(item.key)?.filter((id) => id !== job.id);
        const header = side !== 'you' && (
          <div className="mb-1 flex items-center gap-1.5 text-ui font-semibold">
            {side === 'update' ? <><ClaudeIcon size={20} /> Claude Code · session</> : <><CompanionAvatar companion={companion} size={24} className="scale-[.9167]" state="default" labelled={false} />{companion.name}</>}
            {at !== null && <span className="text-meta font-normal text-muted">{clock(at)}</span>}
          </div>
        );
        return (
          <div key={item.key} className={`pt-3 ${flash === item.key ? 'reply-flash' : ''}`} data-thread-item={item.key}>
            {boundary.fresh > 0 && boundary.key === item.key && <ThreadDivider count={boundary.fresh} />}
            {render(item, header)}
            {!!also?.length && <p className="mt-1 text-meta text-muted">Also in: {also.map((id) => overview.jobs.get(id)?.title ?? id).join(', ')}</p>}
          </div>
        );
      })}
      <Button variant="quiet" size="sm" className="mt-3" aria-expanded={session} onClick={() => setSession(!session)} data-thread-session-toggle>
        The session · {job.state === 'running' || job.status === 'needs-you' ? 'live' : 'finished'}
      </Button>
      {session && <div className="flex h-[50vh] min-h-48 flex-col">{children}</div>}
    </>
  );
}

/** The switch above the thread's message box: "The session" or "Ask Nova instead", remembered per companion. */
function SendToSwitch({ companion, value, onChange }: { companion: ThreadCompanion; value: ThreadTarget; onChange(value: ThreadTarget): void }) {
  return (
    <SegmentedControl<ThreadTarget>
      mode="radio"
      size="sm"
      label="Send to"
      className="mb-1.5"
      value={value}
      onChange={onChange}
      data-job-thread-send-to={value}
      segments={[
        { value: 'session', label: 'The session', data: { 'data-job-thread-target': 'session' } },
        { value: 'companion', label: `Ask ${companion.name} instead`, icon: <SmallHead companion={companion} />, kbd: keysFor('companion.thread-send-other'), data: { 'data-job-thread-target': 'companion' } },
      ]}
    />
  );
}

/** A job's thread fills the remaining room or replaces the inbox when narrow. */
export function ThreadPane({
  job,
  companion,
  from,
  back,
  target,
  onTarget,
  composer,
  question,
  upNext,
  onOpenSession,
  onSee,
  onClose,
  children,
  scrollRef,
}: {
  job: ChatJob;
  companion: ThreadCompanion;
  /** The message it started from (`startedFrom`). */
  from: StartedFrom | null;
  back: boolean;
  target: ThreadTarget;
  onTarget(target: ThreadTarget): void;
  /** Its message box: the chat's own composer, about this job, without the session's option chips. */
  composer: ReactNode;
  /** What the job's session asks you (`JobQuestionCard`), above the message box; null when nothing. */
  question?: ReactNode;
  /** The session's Up next (`ThreadUpNext`), just above the message box. */
  upNext?: ReactNode;
  onOpenSession(): void;
  /** See: closes the thread and scrolls the overview to the message with this key. */
  onSee(key: string): void;
  onClose(): void;
  children: ReactNode;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}) {
  const nav = useContext(CompanionOverviewContext)?.nav;
  const summary = companion.started.find((s) => s.sessionId === job.id)?.summary;
  const minimal = useMinimal();
  // What sits above and below the messages doesn't scroll: it leaves the room their scrollbar takes, so all of it is one column.
  const [gutter, setGutter] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) setGutter(el.offsetWidth - el.clientWidth);
  }, [scrollRef]);
  const sees = (
    <span className="truncate px-1.5 text-meta" data-job-thread-sees>
      {companion.name} sees what you send here
    </span>
  );
  return (
    <aside
      aria-label={`Thread: ${job.title}`}
      onKeyDown={(event) => threadStepKey(event, nav)}
      className="relative flex min-w-0 flex-1 flex-col bg-bg"
      style={{ '--thread-gutter': `${gutter}px` } as CSSProperties}
      data-companion-thread={job.id}
      data-companion-thread-mode={back ? 'replace' : 'beside'}
    >
      <ThreadHeader job={job} onOpenSession={onOpenSession} onClose={onClose} back={back} />
      <div className="shrink-0 pr-[var(--thread-gutter)]">
        <div className={CHAT_COLUMN} data-companion-thread-top>
          {summary && (
            <section className="mb-2 rounded-xl bg-profile-purple/10 p-3 text-ui" data-thread-summary>
              <h3 className="flex items-center gap-1.5 text-meta font-semibold text-profile-purple uppercase">
                <CompanionAvatar companion={companion} state="default" size={16} className="scale-[.875]" labelled={false} />
                Where it stands · kept up to date by {companion.name}
              </h3>
              <ul className="mt-1 list-disc pl-5 break-words">{summary.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
            </section>
          )}
          <StartedByLine companion={companion} from={from} onSee={onSee} />
        </div>
      </div>
      <div ref={scrollRef} className={`min-h-0 flex-1 overflow-y-auto pb-3 ${COMPANION_SCROLL}`} data-thread-history>
        <div className={CHAT_COLUMN} data-thread-column>{children}</div>
      </div>
      {question && (
        // The foot of the thread, always in sight: a long plan scrolls in its own box.
        <div className={`-mb-1 max-h-[55%] shrink-0 overflow-y-auto pt-2 pb-1 ${COMPANION_SCROLL}`} data-companion-thread-question>
          <div className={CHAT_COLUMN}>{question}</div>
        </div>
      )}
      <div className="shrink-0 pr-[var(--thread-gutter)]">
        {upNext && <div className={`${CHAT_COLUMN} pt-1`}>{upNext}</div>}
        {/* The box sits on a tray, as the chat's does beside it, so the two line up: the same tray, the same room under it.
            In Minimal mode neither has a tray under it, and the line goes above the box. */}
        <div className={`${CHAT_COLUMN} pt-1 ${COMPANION_COMPOSER_FOOT}`} data-companion-thread-composer>
          <div className="flex min-w-0 items-center gap-2">
            <SendToSwitch companion={companion} value={target} onChange={onTarget} />
            {minimal && <span className="ml-auto flex min-w-0 text-muted">{sees}</span>}
          </div>
          {composer}
          {!minimal && <ComposerTray controls={sees} />}
        </div>
      </div>
    </aside>
  );
}
