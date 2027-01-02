import { Fragment, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, CornerDownRight, GitPullRequest, MessageSquareReply, Undo2 } from 'lucide-react';
import { isQueuedJob, jobPrLabel, laneColor, liveLine, phoneCardLine, repliesLabel, startedLine, threadLine, threadLineName, threadState, THREAD_STATE_WORD, type ChatThread, type PermissionDecision, type RemotePrompt, type ThreadState } from '@seshboard/protocol/remote-client';
import type { CompanionJob } from '../lib/companionWork.ts';
import { age } from '../lib/groups.ts';
import { opensJob } from '../lib/inDone.ts';
import { answer } from './answer.ts';
import { BoxFace, useDark } from './CompanionParts.tsx';
import { approvalTextFrom, PromptBody, promptTitle } from './PermissionCard.tsx';
import { SessionNamesContext } from './sessionNames.ts';
import { Button } from './ui.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';

/*
 * What a companion's session looks like wherever Detailed names it on the phone: its lane, its state, its chip in a
 * text, its row, and what is next for it. One look, in Messages, in a thread, in Waiting and in Overview.
 */

/** Its lane colour for what is inside, as `--lane`. */
function useLane(): (lane: number) => CSSProperties {
  const dark = useDark();
  return (lane) => ({ '--lane': laneColor(lane, dark) }) as CSSProperties;
}

/** A session that waits for a look from you once finished: in review, or to follow up. */
export const awaitsYou = (job: Pick<CompanionJob, 'state'>): boolean => job.state === 'review' || job.state === 'follow-up';

const DOT: Record<CompanionJob['state'], string> = { 'needs-you': 'bg-warn', running: 'bg-accent-ink', review: 'bg-unread', 'follow-up': 'bg-unread', done: 'bg-ok' };
const TONE: Record<CompanionJob['state'], string> = { 'needs-you': 'text-warn', running: 'text-muted', review: 'text-unread', 'follow-up': 'text-unread', done: 'text-muted' };
const dotOf = (job: CompanionJob) => (job.status === 'error' ? 'bg-error' : DOT[job.state]);
const WORD: Record<CompanionJob['state'], string> = { 'needs-you': 'Needs you', running: 'Running', review: 'In review', 'follow-up': 'Follow up', done: 'Done' };
const wordOf = (job: CompanionJob) => (job.status === 'error' ? 'Failed' : WORD[job.state]);

/** The dot in the state's colour and its word: In review, Running, Needs you. */
export function JobState({ job }: { job: CompanionJob }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 text-meta ${job.status === 'error' ? 'text-error' : TONE[job.state]}`} data-remote-job-state={job.state}>
      <span aria-hidden className={`size-1.5 rounded-full ${dotOf(job)}`} />
      {wordOf(job)}
    </span>
  );
}

const STATE_DOT: Record<ThreadState, string> = { ...DOT, queued: 'bg-faint' };
const STATE_TEXT: Record<ThreadState, string> = { 'needs-you': 'text-warn', running: 'text-accent-ink', review: 'text-unread', 'follow-up': 'text-unread', done: 'text-ok', queued: 'text-muted' };

/** Where a request stands, at the end of the line with who wrote it: a dot and a word. Nothing for one that started no session. */
export function RequestState({ thread }: { thread: Pick<ChatThread, 'root' | 'jobs'> | null }) {
  const chat = useDetailedChat();
  // The companion's own question there needs you as a session's does.
  const state = !thread ? null : chat.asking.has(thread.root) ? 'needs-you' : threadState(thread.jobs, (job) => chat.jobs.get(job)?.state);
  if (!state) return null;
  return (
    <span className={`ml-auto flex shrink-0 items-center gap-1.5 self-center text-meta font-medium ${STATE_TEXT[state]}`} data-remote-thread-state={state}>
      <span aria-hidden className={`size-1.5 rounded-full ${STATE_DOT[state]}`} />
      {THREAD_STATE_WORD[state]}
    </span>
  );
}

/** What it does now, else what the companion said it did. */
export const jobLine = (job: CompanionJob): string | null => phoneCardLine(job, null);

/** A session's name in a text: a tint of its lane with the lane at its left, and how it stands now. A tap opens it. */
function SessionChip({ job, children }: { job: string; children: ReactNode }) {
  const chat = useDetailedChat();
  const lane = useLane();
  const known = chat.jobs.get(job);
  if (!known) return children;
  return (
    <button
      type="button"
      onClick={() => (known.listed ? chat.openSession(job) : chat.openJobThread(job))}
      className="inline-flex max-w-full items-baseline gap-1.5 rounded-r-md rounded-l-[3px] border-l-2 border-[var(--lane)] bg-[color-mix(in_srgb,var(--lane)_13%,transparent)] px-1.5 text-left align-baseline font-medium text-text active:bg-[color-mix(in_srgb,var(--lane)_22%,transparent)]"
      style={lane(known.lane)}
      aria-label={`${known.title}, ${wordOf(known)}`}
      data-remote-session-chip={job}
    >
      <span aria-hidden className={`size-1.5 shrink-0 self-center rounded-full ${dotOf(known)}`} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </button>
  );
}

/** The one way from a session's line to the session itself, where the rest of the line opens its thread. None for one this phone can't open. */
function OpenSession({ job, className = '' }: { job: CompanionJob; className?: string }) {
  const chat = useDetailedChat();
  if (!opensJob(job, chat.features)) return null;
  return (
    <button type="button" onClick={() => chat.openSession(job.id)} aria-label={`Open session: ${job.title}, ${wordOf(job)}`} className={`grid shrink-0 place-items-center rounded-lg text-muted active:bg-selected pointer-fine:hover:bg-border/45 ${className}`} data-remote-open-session={job.id}>
      <ArrowUpRight className="size-4" aria-hidden />
    </button>
  );
}

/** Room for a thumb around something small, without room on screen. */
export const THUMB = "relative min-w-0 before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']";

const chip = (job: string, words: string) => <SessionChip job={job}>{words}</SessionChip>;

/** Text in here shows the sessions it names as chips. */
export function SessionNames({ children }: { children: ReactNode }) {
  const { threadJobs } = useDetailedChat();
  const value = useMemo(() => (threadJobs.length ? { jobs: threadJobs, chip } : null), [threadJobs]);
  return <SessionNamesContext.Provider value={value}>{children}</SessionNamesContext.Provider>;
}

/** Its pull request, "PR #212 · open": an open one is a link, a merged one done, a closed one quiet. */
const PR_TONE = { open: 'border-link/40 text-link', merged: 'border-ok/40 text-ok', closed: 'border-border text-muted' } as const;
export function PrChip({ pr }: { pr: NonNullable<CompanionJob['pr']> }) {
  return (
    <a href={pr.url} target="_blank" rel="noreferrer" className={`relative inline-flex h-7 shrink-0 items-center rounded-full border px-2.5 text-meta tabular-nums before:absolute before:-inset-2 active:bg-selected ${PR_TONE[pr.state]}`} data-remote-job-pr={pr.number}>
      {jobPrLabel(pr)}
    </a>
  );
}

const PR_TEXT = { open: 'text-link', merged: 'text-ok', closed: 'text-muted' } as const;

/** The same in a line of text, after its session's chip: "#212 merged". */
function PrText({ pr }: { pr: NonNullable<CompanionJob['pr']> }) {
  return (
    <a href={pr.url} target="_blank" rel="noreferrer" className={`inline-flex shrink-0 items-baseline gap-1 rounded-sm text-ui tabular-nums active:bg-selected z-10 ${THUMB} ${PR_TEXT[pr.state]}`} aria-label={jobPrLabel(pr)!} data-remote-job-pr={pr.number}>
      <GitPullRequest className="size-3 shrink-0 self-center" aria-hidden />#{pr.number} {pr.state}
    </a>
  );
}

/** One of its sessions as a row: its lane, its title, its state and age, and its pull request. A tap opens it, or does `onOpen`, with a button for the session beside it. */
export function SessionRow({ job, now, onOpen }: { job: string; now: number; onOpen?: () => void }) {
  const chat = useDetailedChat();
  const lane = useLane();
  const known = chat.jobs.get(job);
  if (!known) {
    // A start that waits in the queue has no session to open yet.
    const queued = isQueuedJob(job) ? chat.chat.asks.queued.get(job) : undefined;
    return queued ? (
      <li className="flex min-h-11 min-w-0 flex-col justify-center border-l-2 border-faint/50 pl-2.5" data-remote-session-queued>
        <span className="truncate text-ui font-medium text-muted">{queued.title}</span>
        <span className="text-meta text-faint">Queued · {age(queued.at, now)}</span>
      </li>
    ) : null;
  }
  return (
    <li className="flex min-w-0 items-center gap-2 border-l-2 border-[var(--lane)]" style={lane(known.lane)} data-remote-session-row={job} data-lane={known.lane}>
      <button type="button" onClick={onOpen ?? (() => chat.openSession(job))} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-r-lg pl-2.5 text-left active:bg-selected pointer-fine:hover:bg-border/45" data-remote-session-open={job}>
        <span className="w-full truncate text-ui font-medium">{known.title}</span>
        <span className="flex w-full min-w-0 items-center gap-1.5 text-meta text-faint">
          <JobState job={known} />
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{age(known.at, now)}</span>
          {known.where && <span className="truncate">· on {known.where}</span>}
        </span>
      </button>
      {known.pr && <PrChip pr={known.pr} />}
      {onOpen && <OpenSession job={known} className="size-11" />}
    </li>
  );
}

/** How many sessions a list shows before "and N more". */
const SHOWN = 4;

/** The sessions a thread's turns started. `stands`: with where the companion says each stands, in the thread itself. `onOpen`: what a tap on a row does, if not open its session. */
export function StartedList({ jobs, stands = false, onOpen }: { jobs: readonly string[]; stands?: boolean; onOpen?: () => void }) {
  const chat = useDetailedChat();
  const lane = useLane();
  const [all, setAll] = useState(false);
  const rest = jobs.length - SHOWN;
  return (
    <ul className="flex min-w-0 flex-col gap-1" aria-label="Sessions it started" data-remote-started-list={jobs.length}>
      {(all || rest <= 0 ? jobs : jobs.slice(0, SHOWN)).map((job) => {
        const known = chat.jobs.get(job);
        return (
          <Fragment key={job}>
            <SessionRow job={job} now={chat.now} {...(onOpen ? { onOpen } : {})} />
            {stands && known?.summary && (
              <li className="-mt-1 border-l-2 border-[var(--lane)] pb-1 pl-2.5 text-ui text-muted" style={lane(known.lane)} data-remote-thread-summary={job}>
                {known.summary.lines.map((line) => (
                  <p key={line} className="[overflow-wrap:anywhere]">
                    {line}
                  </p>
                ))}
              </li>
            )}
          </Fragment>
        );
      })}
      {!all && rest > 0 && (
        <li>
          <Button variant="quiet" size="md" onClick={() => setAll(true)} className="px-2.5!" data-remote-started-more={rest}>
            and {rest} more
          </Button>
        </li>
      )}
    </ul>
  );
}

/** "↳ Started 2 sessions ›", which folds the list under it, at the top of a thread. */
export function StartedLine({ count, open, onToggle }: { count: number; open: boolean; onToggle(): void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className={`-ml-1.5 flex min-h-7 items-center gap-1.5 self-start rounded-lg px-1.5 text-ui text-muted active:bg-selected pointer-fine:hover:bg-border/45 ${THUMB}`} data-remote-thread-started={count}>
      <CornerDownRight className="size-3.5" aria-hidden />
      {startedLine(count)}
      <ChevronRight className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden />
    </button>
  );
}

/** How many sessions a request names before "+N". */
const NAMED = 2;

/** "↳", then the sessions a request started by name, each with its pull request and its own way to the session; more than two fold behind "+N". `onOpen` opens the thread. */
function StartedNames({ thread, state, onOpen }: { thread: ChatThread; state: ReactNode; onOpen(): void }) {
  const chat = useDetailedChat();
  const lane = useLane();
  const [open, setOpen] = useState(false);
  const { queued } = chat.chat.asks;
  // A session that is gone has nothing to say.
  const jobs = thread.jobs.filter((job) => chat.jobs.has(job) || queued.has(job));
  const more = jobs.length - NAMED;
  if (!jobs.length) return null;
  return (
    <>
      <div className="flex w-full min-w-0 items-baseline gap-1.5 text-ui" role="group" aria-label="Sessions it started" data-remote-thread-started={jobs.length}>
        <CornerDownRight className="size-3.5 shrink-0 translate-y-0.5 text-muted" aria-hidden />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-2">
          {jobs.slice(0, NAMED).map((job) => {
            const known = chat.jobs.get(job);
            return (
              <span key={job} className="inline-flex max-w-full min-w-0 items-baseline gap-2">
                {known ? (
                  <span className="inline-flex min-w-0 items-baseline gap-1.5 border-l-2 border-[var(--lane)] pl-1.5 text-muted" style={lane(known.lane)} data-remote-session-chip={job}>
                    <span aria-hidden className={`size-1.5 shrink-0 self-center rounded-full ${dotOf(known)}`} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{known.title}</span>
                  </span>
                ) : (
                  <span className="inline-flex min-w-0 items-baseline gap-1.5 rounded-r-md rounded-l-[3px] border-l-2 border-faint/50 bg-text/6 px-1.5 font-medium text-muted" data-remote-session-queued>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{queued.get(job)!.title}</span>
                    <span className="shrink-0 text-meta font-normal">Queued</span>
                  </span>
                )}
                {known?.pr && <PrText pr={known.pr} />}
                {known && <OpenSession job={known} className={`z-10 -my-1.5 h-7 w-8 self-center ${THUMB}`} />}
              </span>
            );
          })}
          {more > 0 && (
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${more} more ${more === 1 ? 'session' : 'sessions'}`} className={`z-10 shrink-0 rounded-sm px-1 text-muted tabular-nums active:bg-selected ${THUMB}`} data-remote-thread-more={more}>
              +{more}
            </button>
          )}
        </div>
        {state}
      </div>
      {open && more > 0 && (
        <div className="relative z-10 w-full min-w-0 pb-1 pl-5">
          <StartedList jobs={jobs} onOpen={onOpen} />
        </div>
      )}
    </>
  );
}

const ago = (at: number, now: number): string => {
  const said = age(at, now);
  return /^\d/.test(said) ? `${said} ago` : said;
};

/**
 * Under the message a thread hangs off: the sessions its turns started, and in one line how much was said since and what was said last.
 * All of it opens the thread: the replies' button reaches over the lines above it, and what does something else sits on
 * top of it. `state`: where it stands, when no line with a name has it.
 */
export function ThreadFoot({ thread, state = null }: { thread: ChatThread; state?: ReactNode }) {
  const chat = useDetailedChat();
  const count = chat.chat.replies.get(thread.root) ?? 0;
  const fresh = chat.freshOf(thread.root);
  // The one that did something last, of those that work now.
  const working = thread.jobs
    .flatMap((id) => chat.jobs.get(id) ?? [])
    .filter((job) => job.state === 'running')
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))[0];
  // Its first answer is on its way: say so here, since the thread doesn't open by itself.
  const replying = chat.replying === thread.root;
  const line = replying ? null : threadLine(chat.chat.previews.get(thread.root) ?? null, working ? (working.hiccup ?? liveLine({ step: working.step ?? null })) : null);
  const when = !line ? null : line.live ? 'now' : line.at === null ? null : ago(line.at, chat.now);
  const label = replying ? `${chat.companion.name} is replying…` : repliesLabel(count);
  const open = () => chat.openThread(thread.root, count === 0);
  return (
    <div className="relative -mx-1.5 flex min-w-0 flex-col items-start gap-0.5 rounded-lg px-1.5 has-[[data-remote-thread-replies]:active]:bg-selected pointer-fine:has-[[data-remote-thread-replies]:hover]:bg-border/45" data-remote-thread-foot={thread.root}>
      <StartedNames thread={thread} state={state} onOpen={open} />
      <button type="button" onClick={open} aria-label={threadLineName(label, fresh, line, when)} className="-ml-1.5 flex min-h-7 w-[calc(100%+0.75rem)] min-w-0 items-center gap-1.5 rounded-lg px-1.5 text-ui after:absolute after:inset-x-0 after:top-0 after:-bottom-2.5 after:content-['']" data-remote-thread-replies={count} data-remote-thread-replying={replying || undefined}>
        {count > 0 || replying ? <BoxFace companion={chat.companion} state={replying ? 'working' : 'done'} size={16} /> : <MessageSquareReply className="size-3.5 shrink-0 text-muted" aria-hidden />}
        {replying ? <span className="truncate text-muted" role="status">{label}</span> : <span className={`shrink-0 ${count > 0 ? 'font-semibold text-accent-ink' : 'text-muted'}`}>{label}</span>}
        {fresh > 0 && (
          <span className="shrink-0 rounded-full bg-profile-purple px-1.5 text-meta font-semibold text-bg tabular-nums" data-remote-thread-new={fresh}>
            {fresh} new
          </span>
        )}
        {line && (
          <span className={`flex min-w-0 flex-1 items-center gap-1.5 text-left ${line.live ? 'text-accent-ink' : 'text-muted'}`} data-remote-thread-preview={line.live ? 'live' : 'said'}>
            {line.live && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent-ink" />}
            <span className="truncate">{line.text}</span>
          </span>
        )}
        {when && <span className="shrink-0 pl-1 text-meta text-faint tabular-nums">{when}</span>}
      </button>
    </div>
  );
}

/** Where you left off in a thread, or in the chat. */
export function NewDivider({ count }: { count: number }) {
  return (
    <div className="flex items-center gap-2 text-meta font-semibold text-profile-purple" role="separator" aria-label={`${count} new`} data-remote-new-divider={count}>
      <span className="h-px flex-1 bg-current opacity-30" />
      {count} new
      <span className="h-px flex-1 bg-current opacity-30" />
    </div>
  );
}

/** What is next for a session that finished: what it has pending, Mark reviewed, Open session, Review later and Done. */
export function JobReview({ job }: { job: CompanionJob }) {
  const chat = useDetailedChat();
  if (!awaitsYou(job)) return null;
  const offline = !chat.client;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1" data-remote-job-review={job.id}>
      {job.pending && <span className="mr-1 w-full truncate text-meta font-semibold text-unread">{job.pending}</span>}
      {job.state === 'review' && job.listed && (
        <Button size="md" variant="primary" disabled={offline} onClick={() => chat.reviewed(job.id)} data-remote-job-reviewed>
          Mark reviewed
        </Button>
      )}
      <Button size="md" onClick={() => chat.openSession(job.id)} data-remote-job-open>
        <ArrowUpRight className="size-4" aria-hidden />
        Open session
      </Button>
      {job.state === 'follow-up' && job.listed && chat.reviewLater && (
        <Button size="md" variant="quiet" className="px-3!" disabled={offline} onClick={() => chat.reviewLater!(job.id)} data-remote-job-review-later>
          <Undo2 className="size-4" aria-hidden />
          Review later
        </Button>
      )}
      {job.listed && (
        <Button size="md" variant="quiet" className="px-3!" disabled={offline} onClick={() => chat.done(job.id)} data-remote-job-done>
          <Check className="size-4" aria-hidden />
          Done
        </Button>
      )}
    </div>
  );
}

/** A session's question, plan or permission with all of its answers, as its own card has them. */
export function PromptCard({ prompt, title, agent, job, onGone, computer }: { prompt: RemotePrompt; title: string; agent?: string | undefined; /** Names the session that asks over the card, where nothing else does. */ job?: CompanionJob; onGone(): void; computer?: string | undefined }) {
  const { client } = useDetailedChat();
  const lane = useLane();
  const [busy, setBusy] = useState(false);
  const respond = async (decision: PermissionDecision) => {
    if (!client || busy) return;
    setBusy(true);
    const result = await answer(client, prompt, decision, title);
    if (result !== 'done') setBusy(false);
    if (result === 'gone') onGone();
  };
  return (
    <section aria-label={`${title}: ${promptTitle(prompt, agent)}`} className="min-w-0 rounded-xl border-2 border-warn bg-card p-3" data-remote-session-prompt={prompt.requestId}>
      {job && (
        <p className="mb-2 truncate border-l-2 border-[var(--lane)] pl-2 text-ui font-medium text-muted" style={lane(job.lane)}>
          {job.title}
        </p>
      )}
      <PromptBody key={prompt.requestId} prompt={prompt} disabled={busy || !client} respond={respond} loadText={approvalTextFrom(client, prompt.requestId)} {...(agent ? { agent } : {})} computer={computer} />
    </section>
  );
}
