import { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { jobMatches, jobStatusWord, laneColor, laterLabel, MAX_OWN_ANSWER, trayButtons, trayCounts, trayGroups, TRAY_LABEL, type JobFilterState, type TrayCard } from '@seshboard/protocol/remote-client';
import { phoneHeaderChips, phoneTrayStates, questionJob, type PhoneJob, type QuestionJob } from '../lib/companionReplies.ts';
import { age } from '../lib/groups.ts';
import { BoxFace, useDark, type BoxCompanion } from './CompanionParts.tsx';
import { Sheet } from './Sheet.tsx';

/*
 * A companion's job tray on the phone (#424, board 17): a row of state buttons with counts above the message box, and
 * a bottom sheet with a state's cards and their actions, the companion's questions among them. The job a message is
 * about sits in its header (`PhoneHeaderJobs`).
 */

/** An open question of the companion's, as the phone gets it (`RemoteCompanion.questions`). */
export interface PhoneQuestion {
  id: string;
  job: string | null;
  question: string;
  context?: string | undefined;
  choices: string[];
  askedAt: number;
  later: boolean;
}

/** An answer to a question: one of its choices, your own words, or null for Not now. */
export type PhoneAnswer = { choice: string } | { text: string } | null;

/** Each state's dot, as on the computer: To follow up a neutral grey. */
const STATE_DOT: Record<JobFilterState, string> = { 'needs-you': 'bg-warn', running: 'bg-accent-ink', review: 'bg-unread', 'follow-up': 'bg-faint', done: 'bg-ok' };

const startOfToday = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** The tray's groups and counts for the phone's jobs and questions. */
export function usePhoneTray(jobs: readonly PhoneJob[], questions: readonly PhoneQuestion[]) {
  const now = Date.now();
  const day = startOfToday(now);
  return useMemo(() => {
    const groups = trayGroups(jobs, questions, day);
    return { groups, counts: trayCounts(groups) };
  }, [jobs, questions, day]);
}

/**
 * The row of states above the box: a tap opens that state's sheet. On a phone it is one line of the states with
 * something in them, with no bar behind it, and it scrolls sideways; with nothing in any, there is no row.
 */
export function PhoneTrayRow({ counts, news, onOpen, wide = false }: { counts: Record<JobFilterState, number>; news: ReadonlySet<JobFilterState>; onOpen: (state: JobFilterState) => void; wide?: boolean }) {
  const states = wide ? trayButtons(counts) : phoneTrayStates(counts);
  if (!states.length) return null;
  return (
    <div className={wide ? 'px-3 pt-2 sm:px-6' : 'px-3 pt-1'} data-job-tray="phone">
      <div role="group" aria-label="Jobs by state" className={`flex w-full items-center gap-1 ${wide ? 'mx-auto max-w-3xl flex-wrap rounded-[14px] bg-text/6 p-1' : 'scroll-row'}`} data-job-tray-states>
        {states.map((state) => (
          <button key={state} type="button" onClick={() => onOpen(state)} aria-haspopup="dialog" aria-label={`${TRAY_LABEL[state]}: ${counts[state]}${news.has(state) ? ', something new' : ''}`} className={`relative flex shrink-0 items-center gap-1.5 rounded-full px-2.5 text-ui whitespace-nowrap text-muted active:bg-selected ${wide ? 'min-h-8' : 'min-h-9'}`} data-job-tray-tab={state} data-job-tray-count={counts[state]}>
            <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${STATE_DOT[state]}`} />
            {TRAY_LABEL[state]}
            <span className="tabular-nums text-text">{counts[state]}</span>
            {news.has(state) && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-warn" data-job-tray-tab-new />}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A state's bottom sheet: its cards, each with its action (Open thread), the companion's questions with their choices
 * and Not now under Needs you (the ones put off folded at the end), and under Done the jobs before today with a search.
 */
export function PhoneTraySheet({
  state,
  jobs,
  questions,
  companion,
  news,
  onOpenJob,
  onAnswer,
  ownAnswers,
  started = [],
  onClose,
}: {
  state: JobFilterState;
  jobs: readonly PhoneJob[];
  questions: readonly PhoneQuestion[];
  companion: BoxCompanion;
  news: ReadonlySet<string>;
  onOpenJob: (job: string) => void;
  /** An answer to a question; false when it didn't go. */
  onAnswer: ((question: string, answer: PhoneAnswer) => Promise<boolean>) | null;
  /** The computer takes answers in your own words (`REMOTE_FEATURE_COMPANION_OWN_ANSWER`). */
  ownAnswers: boolean;
  /** Every session the companion started, for a question about one the phone can't open. */
  started?: Parameters<typeof questionJob>[2] | undefined;
  onClose: () => void;
}) {
  const { groups } = usePhoneTray(jobs, questions);
  const [laterOpen, setLaterOpen] = useState(false);
  const [query, setQuery] = useState('');
  const cards = groups.cards[state];
  const later = state === 'needs-you' ? groups.later : [];
  const earlier = state === 'done' ? groups.earlier.filter((j) => jobMatches(j, query)) : [];
  const now = Date.now();
  const questionCard = (q: PhoneQuestion, later: boolean) => <PhoneQuestionCard key={q.id} question={q} job={questionJob(q.job, jobs, started)} companion={companion} now={now} later={later} ownAnswers={ownAnswers} onAnswer={onAnswer} onOpenJob={onOpenJob} />;
  const card = (c: TrayCard<PhoneJob, PhoneQuestion>) =>
    c.kind === 'job' ? <PhoneTrayJobCard key={c.job.id} job={c.job} fresh={news.has(c.job.id)} now={now} onOpen={() => onOpenJob(c.job.id)} /> : questionCard(c.question, false);
  return (
    <Sheet title={TRAY_LABEL[state]} onClose={onClose} tall hook="companion-tray">
      <ul className="flex flex-col gap-1.5 pt-1" aria-label={TRAY_LABEL[state]} data-job-tray-list={state}>
        {!cards.length && !(state === 'done' && groups.earlier.length) && <li className="px-1.5 py-2 text-body text-muted">{state === 'needs-you' ? 'Nothing needs you.' : 'Nothing here.'}</li>}
        {cards.map(card)}
        {later.length > 0 && (
          <li className="flex flex-col gap-1.5" data-job-tray-later={later.length}>
            <button type="button" aria-expanded={laterOpen} onClick={() => setLaterOpen((o) => !o)} className="flex min-h-9 items-center gap-1 self-start rounded-lg px-2 text-ui text-muted active:bg-selected">
              <ChevronDown className={`size-3.5 ${laterOpen ? '' : '-rotate-90'}`} aria-hidden /> {laterLabel(later.length)}
            </button>
            {laterOpen && (
              <ul className="flex flex-col gap-1.5" aria-label={laterLabel(later.length)}>
                {later.map((q) => questionCard(q, true))}
              </ul>
            )}
          </li>
        )}
        {state === 'done' && groups.earlier.length > 0 && (
          <li className="flex flex-col gap-1.5 pt-2" data-job-tray-earlier={groups.earlier.length}>
            <p className="px-1.5 text-meta font-semibold tracking-wide text-faint uppercase">Earlier</p>
            <label className="field flex min-h-11 items-center gap-2 px-3 text-body">
              <Search className="size-4 shrink-0 text-faint" aria-hidden />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a job" aria-label="Find a job" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" data-job-tray-search />
            </label>
            <ul className="flex flex-col gap-1.5" aria-label="Earlier">
              {earlier.map((job) => (
                <PhoneTrayJobCard key={job.id} job={job} fresh={news.has(job.id)} now={now} onOpen={() => onOpenJob(job.id)} />
              ))}
              {!earlier.length && <li className="px-1.5 py-1 text-body text-muted">No job matches.</li>}
            </ul>
          </li>
        )}
      </ul>
    </Sheet>
  );
}

/**
 * A job's card in the sheet: its lane stripe, title, state and age, and a chevron. A tap anywhere on it opens its
 * thread: one button covers the card, labelled "Open thread: <title>".
 */
function PhoneTrayJobCard({ job, fresh, now, onOpen }: { job: PhoneJob; fresh: boolean; now: number; onOpen: () => void }) {
  const dark = useDark();
  return (
    <li className="relative flex min-h-14 items-center gap-2 rounded-xl bg-text/6 py-1.5 pr-2.5 pl-3.5" data-job-tray-card={job.id} data-job-tray-card-state={job.state}>
      <button type="button" onClick={onOpen} aria-label={`Open thread: ${job.title}`} className="absolute inset-0 rounded-xl active:bg-selected" data-job-tray-open />
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1 rounded-l-xl" style={{ background: laneColor(job.lane, dark) }} data-lane-stripe />
      <span className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-body font-semibold text-text">{job.title}</span>
          {fresh && (
            <span className="shrink-0 rounded bg-warn/15 px-1.5 text-meta font-semibold text-warn" data-job-tray-new>
              NEW
            </span>
          )}
        </span>
        <span className="truncate text-meta text-muted">
          {jobStatusWord(job)} · {job.project} · {age(job.at, now)}
        </span>
      </span>
      <ChevronRight aria-hidden className="pointer-events-none relative size-4 shrink-0 text-faint" data-job-tray-chevron />
    </li>
  );
}

/**
 * A question card: the companion's face asking, the question (two lines of it), "Nova asks · 2h", its choices and Not
 * now. A tap anywhere but on a button opens it in place: the whole question, its job's chip and an answer in your own
 * words. Another tap closes it.
 */
export function PhoneQuestionCard({ question, job, companion, now, later, ownAnswers, onAnswer, onOpenJob }: { question: PhoneQuestion; /** The job it is about (`questionJob`). */ job: QuestionJob | null; companion: BoxCompanion; now: number; later: boolean; /** The computer takes an answer in your own words. */ ownAnswers: boolean; onAnswer: ((question: string, answer: PhoneAnswer) => Promise<boolean>) | null; onOpenJob: (job: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const detailId = useId();
  const answer = async (given: PhoneAnswer) => {
    if (busy || !onAnswer) return;
    setBusy(true);
    if (!(await onAnswer(question.id, given))) setBusy(false);
  };
  return (
    // The button over the card is a sibling of the others, so a tap on one of them never opens or closes it.
    <li className="relative flex flex-col gap-2 rounded-xl bg-text/6 px-3 py-2.5" data-job-tray-question={question.id} data-job-tray-question-state={open ? 'open' : 'closed'}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={open ? detailId : undefined} aria-label={question.question} className="absolute inset-0 rounded-xl active:bg-selected" data-job-tray-question-open />
      <span className="pointer-events-none relative flex min-w-0 items-start gap-2">
        <span className="mt-0.5 shrink-0">
          <BoxFace companion={companion} state="question" size={24} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`text-body font-semibold wrap-break-word text-text ${open ? '' : 'line-clamp-2'}`} data-job-tray-question-text>
            {question.question}
          </span>
          {open && question.context && <span className="wrap-break-word text-ui text-muted" data-job-tray-question-context>{question.context}</span>}
          <span className="text-meta text-muted">
            {companion.name} asks · {age(question.askedAt, now)}
          </span>
        </span>
        <ChevronDown aria-hidden className={`mt-0.5 size-4 shrink-0 text-faint ${open ? 'rotate-180' : ''}`} />
      </span>
      {open && job && (
        <span className="pointer-events-none relative flex min-w-0">
          {job.kind === 'job' ? (
            <PhoneJobChip job={job.job} onOpen={onOpenJob} className="pointer-events-auto max-w-full" />
          ) : (
            <span className="min-w-0 text-ui text-muted" data-job-tray-question-job>
              About {job.title}
              {job.computer && `, on ${job.computer}`}
            </span>
          )}
        </span>
      )}
      <span className="pointer-events-none relative flex flex-wrap justify-end gap-1.5">
        {question.choices.map((choice, i) => (
          <button key={choice} type="button" disabled={busy || !onAnswer} aria-busy={busy || undefined} onClick={() => void answer({ choice })} aria-label={`${choice}: ${question.question}`} className={`pointer-events-auto flex min-h-9 items-center rounded-lg px-3 text-ui disabled:opacity-50 ${i === 0 ? 'bg-accent font-semibold text-on-accent' : 'border border-border text-text'}`} data-job-tray-choice={choice}>
            {choice}
          </button>
        ))}
        {!later && (
          <button type="button" disabled={busy || !onAnswer} onClick={() => void answer(null)} aria-label={`Not now: ${question.question}`} className="pointer-events-auto flex min-h-9 items-center rounded-lg border border-border px-3 text-ui text-text disabled:opacity-50" data-job-tray-choice="not-now">
            Not now
          </button>
        )}
      </span>
      {open && ownAnswers && (
        <form
          id={detailId}
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) void answer({ text: draft.trim() });
          }}
          className="relative flex min-w-0 items-center gap-1.5"
          data-job-tray-question-own
        >
          <input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={MAX_OWN_ANSWER} enterKeyHint="send" placeholder="Answer in your own words" aria-label={`Answer in your own words: ${question.question}`} className="field min-h-11 min-w-0 flex-1 px-3 text-body outline-none placeholder:text-faint" data-job-tray-question-field />
          <button type="submit" disabled={busy || !onAnswer || !draft.trim()} aria-label={`Send your answer: ${question.question}`} className="flex min-h-11 items-center rounded-lg border border-border px-3 text-ui text-text disabled:opacity-50" data-job-tray-question-send>
            Send
          </button>
        </form>
      )}
    </li>
  );
}

/** A job's chip: its title on a light tint of its lane's colour; a tap opens its thread. */
function PhoneJobChip({ job, onOpen, className }: { job: PhoneJob; onOpen: (job: string) => void; className: string }) {
  const lane = laneColor(job.lane, useDark());
  return (
    <button type="button" onClick={() => onOpen(job.id)} aria-label={`About ${job.title}`} className={`flex min-h-8 min-w-0 items-center gap-1.5 rounded-md border px-2 text-ui text-text active:opacity-80 ${className}`} style={{ borderColor: `color-mix(in srgb, ${lane} 45%, transparent)`, background: `color-mix(in srgb, ${lane} 12%, transparent)` }} data-header-job={job.id}>
      <span className="min-w-0 truncate">{job.title}</span>
    </button>
  );
}

/**
 * A companion message's header on the phone (board 17): "Nova on [job]", one chip per job (two, then "+n"), a tap
 * opening its thread. The full title is in the chip's accessible name.
 */
export function PhoneHeaderJobs({ name, jobs, onOpen }: { name: string; jobs: readonly PhoneJob[]; onOpen: (job: string) => void }) {
  const [all, setAll] = useState(false);
  if (!jobs.length) return null;
  const { shown, more } = phoneHeaderChips(jobs.map((j) => j.id));
  const visible = all ? jobs : jobs.filter((j) => shown.includes(j.id));
  return (
    <p className="mb-1 flex min-w-0 flex-wrap items-center gap-1.5 text-meta" data-message-job-header={jobs.length}>
      <span className="shrink-0 font-semibold text-text">{name}</span>
      <span className="shrink-0 text-muted">on</span>
      {visible.map((job) => (
        <PhoneJobChip key={job.id} job={job} onOpen={onOpen} className={jobs.length > 1 ? 'max-w-[11rem]' : 'max-w-[16rem]'} />
      ))}
      {!all && more > 0 && (
        <button type="button" onClick={() => setAll(true)} aria-label={`${more} more ${more === 1 ? 'job' : 'jobs'}`} className="flex min-h-8 items-center rounded-md bg-text/6 px-2 text-ui text-muted active:bg-selected" data-header-more={more}>
          +{more}
        </button>
      )}
    </p>
  );
}
