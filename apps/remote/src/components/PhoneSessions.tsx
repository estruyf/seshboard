import { Fragment, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, CornerDownRight, MessageSquareReply, Undo2 } from 'lucide-react';
import { isQueuedJob, jobPrLabel, laneColor, phoneCardLine, repliesLabel, startedLine, type ChatThread, type PermissionDecision, type RemotePrompt } from '@seshboard/protocol/remote-client';
import type { CompanionJob } from '../lib/companionWork.ts';
import { age } from '../lib/groups.ts';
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

/** One of its sessions as a row: its lane, its title, its state and age, and its pull request. A tap opens it. */
export function SessionRow({ job, now }: { job: string; now: number }) {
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
      <button type="button" onClick={() => chat.openSession(job)} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-r-lg pl-2.5 text-left active:bg-selected pointer-fine:hover:bg-border/45" data-remote-session-open={job}>
        <span className="w-full truncate text-ui font-medium">{known.title}</span>
        <span className="flex w-full min-w-0 items-center gap-1.5 text-meta text-faint">
          <JobState job={known} />
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{age(known.at, now)}</span>
          {known.where && <span className="truncate">· on {known.where}</span>}
        </span>
      </button>
      {known.pr && <PrChip pr={known.pr} />}
    </li>
  );
}

/** How many sessions a list shows before "and N more". */
const SHOWN = 4;

/** The sessions a thread's turns started. `stands`: with where the companion says each stands, in the thread itself. */
export function StartedList({ jobs, stands = false }: { jobs: readonly string[]; stands?: boolean }) {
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
            <SessionRow job={job} now={chat.now} />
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

/** "↳ Started 2 sessions ›", which folds the list under it. */
export function StartedLine({ count, open, onToggle }: { count: number; open: boolean; onToggle(): void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className="-ml-1.5 flex min-h-10 items-center gap-1.5 self-start rounded-lg px-1.5 text-ui text-muted active:bg-selected pointer-fine:min-h-7 pointer-fine:hover:bg-border/45" data-remote-thread-started={count}>
      <CornerDownRight className="size-3.5" aria-hidden />
      {startedLine(count)}
      <ChevronRight className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden />
    </button>
  );
}

/** Under the message a thread hangs off: what its turn started, and how much was said since. */
export function ThreadFoot({ thread }: { thread: ChatThread }) {
  const chat = useDetailedChat();
  const [open, setOpen] = useState(false);
  const count = chat.chat.replies.get(thread.root) ?? 0;
  const fresh = chat.freshOf(thread.root);
  const last = chat.chat.lastAt.get(thread.root);
  // Its first answer is on its way: say so here, since the thread doesn't open by itself.
  const replying = chat.replying === thread.root;
  return (
    <div className="-mt-3 flex min-w-0 flex-col items-start" data-remote-thread-foot={thread.root}>
      {thread.jobs.length > 0 && (
        <>
          <StartedLine count={thread.jobs.length} open={open} onToggle={() => setOpen(!open)} />
          {open && (
            <div className="w-full min-w-0 pb-1 pl-5">
              <StartedList jobs={thread.jobs} />
            </div>
          )}
        </>
      )}
      <button type="button" onClick={() => chat.openThread(thread.root, count === 0)} className={`flex min-h-10 max-w-full min-w-0 items-center gap-1.5 rounded-lg text-ui active:bg-selected pointer-fine:min-h-7 ${count > 0 || replying ? 'border border-border bg-card px-2.5' : '-ml-1.5 px-1.5 pointer-fine:hover:bg-border/45'}`} data-remote-thread-replies={count} data-remote-thread-replying={replying || undefined}>
        {count > 0 || replying ? <BoxFace companion={chat.companion} state={replying ? 'working' : 'done'} size={16} /> : <MessageSquareReply className="size-3.5 text-muted" aria-hidden />}
        {replying ? <span className="truncate text-muted" role="status">{chat.companion.name} is replying…</span> : <span className={count > 0 ? 'font-semibold text-accent-ink' : 'text-muted'}>{repliesLabel(count)}</span>}
        {fresh > 0 && (
          <span className="rounded-full bg-profile-purple px-1.5 text-meta font-semibold text-bg tabular-nums" data-remote-thread-new={fresh}>
            {fresh} new
          </span>
        )}
        {count > 0 && !replying && last !== undefined && <span className="truncate text-meta text-faint">last {age(last, chat.now)}</span>}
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
