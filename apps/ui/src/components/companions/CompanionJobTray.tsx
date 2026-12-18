import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { jobMatches, laterLabel, settledChoice, startOfDay, trayButtons, trayCounts, trayGroups, trayHeight, trayView, TRAY_LABEL, type CompanionQuestion, type NamedCompanion, type TrayCard, type TrayState } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { shortAge } from '../../lib/format.ts';
import { matches } from '../../lib/shortcuts.ts';
import { useReducedMotion } from '../../lib/useMedia.ts';
import { useCompanionTray } from '../../state/companionTrayStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { HeaderJobChip, laneVars, REVIEW_DOT, useJobLine, type CompanionOverviewValue } from './CompanionOverview.tsx';
import { CHIP_DOT, type ChatJob } from './companionReplyState.ts';
import { trayFadeMask, trayJobActions, trayListHeight, trayQuestionActions, trayScroll, trayScrollToCard, TRAY_ROW, type TrayAction } from './companionTrayCards.ts';
import { answersOnCard } from './jobAsk.ts';
import { useAnswerJobAsk, useJobAsk } from './JobQuestionCard.tsx';
import { TrayCardFrame } from './TrayCardFrame.tsx';
import { TrayQuestionFrame } from './TrayQuestionFrame.tsx';

/*
 * The job tray above a companion's message box (#424, board 17): one row of states with counts (a tablist), and the
 * picked state's jobs as compact cards with their next action. The companion's open questions (ask_user) are cards
 * under Needs you, which open in place (`TrayQuestionFrame`). Open, the list keeps one height while you switch states (`trayHeight`), so the chat never jumps;
 * past three rows it scrolls inside.
 */

/** Each state's dot: the state colours (AGENTS.md › Status colours), To follow up a neutral grey. */
const STATE_DOT: Record<TrayState, string> = { 'needs-you': CHIP_DOT['needs-you'], running: CHIP_DOT.running, review: REVIEW_DOT, 'follow-up': 'bg-faint', done: 'bg-ok' };

/** What an empty state says in its list. */
const EMPTY: Record<TrayState, string> = { 'needs-you': 'Nothing needs you.', running: 'Nothing is working.', review: 'Nothing to review.', 'follow-up': 'Nothing to follow up.', done: 'Nothing done today.' };

/** What the question cards share: whose they are, which one is open, and the answers being written. */
interface QuestionView {
  companion: NamedCompanion;
  overview: CompanionOverviewValue;
  now: number;
  openId: string | null;
  onToggle(id: string): void;
  drafts: Readonly<Record<string, string>>;
  onDraft(id: string, text: string): void;
  askedIn(question: CompanionQuestion): string | null;
  onSee(key: string): void;
}

export function CompanionJobTray({ companion, jobs, news, overview, active, askedIn, onSee }: { companion: NamedCompanion; jobs: readonly ChatJob[]; news: { jobs: ReadonlySet<string>; states: ReadonlySet<string> }; overview: CompanionOverviewValue; active: boolean; /** The key of the message a question was asked in, or null. */ askedIn(question: CompanionQuestion): string | null; /** Scrolls the chat to a message and flashes it. */ onSee(key: string): void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const questions = companion.questions;
  const groups = useMemo(() => trayGroups(jobs, questions.map((q) => ({ ...q, ...(q.state === 'later' ? { later: true } : {}) })), startOfDay(now)), [jobs, questions, now]);
  const counts = useMemo(() => trayCounts(groups), [groups]);
  const choice = useCompanionTray((s) => s.choices[companion.id] ?? null);
  const view = trayView(choice, counts);
  // Answered or put off: the next thing that needs you opens the tray again, though the count is no higher than before.
  useEffect(() => {
    const settled = settledChoice(choice, counts);
    if (settled) useCompanionTray.getState().choose(companion.id, settled);
  }, [choice, counts, companion.id]);
  const buttons = trayButtons(counts);
  const choose = (open: boolean, state: TrayState) => useCompanionTray.getState().choose(companion.id, { open, state, needsYou: counts['needs-you'] });
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [findAsked, setFindAsked] = useState(0);

  // ⌥⌘J: Done, with Earlier's search focused, while this chat's pane is the active one.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!matches(event, 'companion.find-job') || event.defaultPrevented) return;
      event.preventDefault();
      useCompanionTray.getState().choose(companion.id, { open: true, state: 'done', needsYou: counts['needs-you'] });
      setFindAsked((n) => n + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, companion.id, counts]);
  useEffect(() => {
    if (findAsked) searchRef.current?.focus();
  }, [findAsked]);

  if (!jobs.length && !questions.length) return null;
  const pick = (state: TrayState) => (state === view.state ? choose(!view.open, state) : choose(true, state));
  const move = (from: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -from : e.key === 'End' ? buttons.length - 1 - from : 0;
    if (!step) return;
    e.preventDefault();
    const to = (from + step + buttons.length) % buttons.length;
    choose(true, buttons[to]!);
    tabs.current[to]?.focus();
  };
  return (
    // In the composer's column, right above the box: its edges are the message box's.
    <div className="min-w-0 shrink-0 rounded-[14px] bg-text/6 p-1" data-job-tray={view.open ? 'open' : 'folded'} data-job-tray-state={view.state}>
      <div className="flex min-w-0 items-center gap-1">
        <div role="tablist" aria-label="Jobs by state" className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5" data-job-tray-states>
          {buttons.map((state, i) => {
            const selected = state === view.state;
            return (
              <button
                key={state}
                ref={(el) => void (tabs.current[i] = el)}
                type="button"
                role="tab"
                id={`${panelId}-tab-${state}`}
                aria-selected={selected}
                aria-controls={panelId}
                aria-expanded={selected ? view.open : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => pick(state)}
                onKeyDown={(e) => move(i, e)}
                className={`relative flex h-7 min-w-0 items-center gap-1.5 rounded-full border px-2.5 text-ui ${selected ? 'border-edge bg-card font-semibold text-text' : 'border-transparent text-muted hover:bg-border/45 hover:text-text'}`}
                data-job-tray-tab={state}
                data-job-tray-count={counts[state]}
              >
                <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${STATE_DOT[state]}`} />
                <span className="truncate">{TRAY_LABEL[state]}</span>
                <span className="tabular-nums">{counts[state]}</span>
                {news.states.has(state) && (
                  <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-warn" data-job-tray-tab-new>
                    <span className="sr-only">, something new</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<ChevronDown size={14} aria-hidden className={view.open ? '' : 'rotate-180'} />}
          aria-label={view.open ? 'Fold the jobs' : 'Show the jobs'}
          aria-expanded={view.open}
          aria-controls={panelId}
          onClick={() => choose(!view.open, view.state)}
          className="shrink-0"
          data-job-tray-fold
        />
      </div>
      <TrayList
        id={panelId}
        labelledBy={`${panelId}-tab-${view.state}`}
        open={view.open}
        state={view.state}
        cards={groups.cards[view.state]}
        later={view.state === 'needs-you' ? groups.later : []}
        earlier={view.state === 'done' ? groups.earlier : []}
        height={Math.max(TRAY_ROW, trayHeight(counts, TRAY_ROW))}
        companion={companion}
        news={news.jobs}
        overview={overview}
        now={now}
        searchRef={searchRef}
        askedIn={askedIn}
        onSee={onSee}
      />
    </div>
  );
}

/**
 * The picked state's list: the tray's fixed height, its cards from the top, calm space under a short list, and inside
 * scroll with a fade and "+n more" past three rows. Done adds Earlier with its search; Needs you the questions you put
 * off, folded (`laterLabel`).
 */
function TrayList({
  id,
  labelledBy,
  open,
  state,
  cards,
  later,
  earlier,
  height,
  companion,
  news,
  overview,
  now,
  searchRef,
  askedIn,
  onSee,
}: {
  id: string;
  labelledBy: string;
  open: boolean;
  state: TrayState;
  cards: ReadonlyArray<TrayCard<ChatJob, CompanionQuestion>>;
  later: readonly CompanionQuestion[];
  earlier: readonly ChatJob[];
  /** What the counts ask for (`trayHeight`). */
  height: number;
  companion: NamedCompanion;
  news: ReadonlySet<string>;
  overview: CompanionOverviewValue;
  now: number;
  searchRef: React.RefObject<HTMLInputElement | null>;
  askedIn(question: CompanionQuestion): string | null;
  onSee(key: string): void;
}) {
  const reduced = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement>(null);
  // What is below the list's bottom edge: the fade and "+n more" show only while something is.
  const [scroll, setScroll] = useState({ more: false, below: 0 });
  const [laterOpen, setLaterOpen] = useState(false);
  // The open question and the answers being written: kept while you look at another state.
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const view: QuestionView = {
    companion,
    overview,
    now,
    openId,
    onToggle: (question) => setOpenId((open) => (open === question ? null : question)),
    drafts,
    onDraft: (question, text) => setDrafts((all) => ({ ...all, [question]: text })),
    askedIn,
    onSee,
  };
  // How tall Needs you's cards are, as last shown: the list is that tall in every state (`trayListHeight`).
  const [needsYou, setNeedsYou] = useState(0);
  const shown = trayListHeight(height, needsYou);
  const [query, setQuery] = useState('');
  const found = useMemo(() => earlier.filter((j) => jobMatches(j, query)), [earlier, query]);
  const measure = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (state === 'needs-you') setNeedsYou(cards.length || later.length ? (el.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0 : 0);
    // A row is a direct item of the list (a card, Later, Earlier), as `trayHeight` counts them.
    const rows = [...el.querySelectorAll<HTMLElement>(':scope > ul > li')].map((li) => li.offsetTop + li.offsetHeight);
    const next = trayScroll(el, rows);
    setScroll((prev) => (prev.more === next.more && prev.below === next.below ? prev : next));
  };
  // A new state starts at its top.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [state]);
  // An opened question shows from its top, in the height the list is about to have.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const card = openId && el?.querySelector<HTMLElement>(`[data-job-tray-question="${CSS.escape(openId)}"]`);
    if (!el || !card) return;
    const tall = trayListHeight(height, (el.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0);
    el.scrollTo({ top: trayScrollToCard(el.scrollTop, tall, { top: card.offsetTop, height: card.offsetHeight }) });
  }, [openId]);
  // Before the paint, so a tall question never shows in a short list first.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [open, state, cards.length, later.length, laterOpen, found.length, openId]);
  // "+n more" scrolls down by what is in view, less a row, so the row you were on stays as context.
  const scrollOn = () => {
    const el = scrollRef.current;
    el?.scrollBy({ top: Math.max(TRAY_ROW, el.clientHeight - TRAY_ROW), behavior: reduced ? 'auto' : 'smooth' });
  };
  const mask = trayFadeMask(scroll.more);
  if (!open) return <div id={id} role="tabpanel" aria-labelledby={labelledBy} hidden data-job-tray-list />;
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      className="relative mt-1 min-w-0"
      style={{ height: shown, transition: reduced ? 'none' : 'height 150ms ease' }}
      data-job-tray-list={state}
      data-job-tray-height={shown}
    >
      {/* The fade is a mask on the scroller, not an overlay: cards, stripes and corners fade alike into the tray's own
          colour, in light and dark. No scrollbar: the fade and "+n more" say there is more. */}
      <div
        ref={scrollRef}
        onScroll={measure}
        className="h-full overflow-y-auto overscroll-contain [scrollbar-width:none]"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        data-job-tray-scroll
        data-job-tray-faded={scroll.more || undefined}
      >
        {!cards.length && !later.length && !earlier.length ? (
          <p className="px-2.5 py-2 text-ui text-muted" data-job-tray-empty>
            {EMPTY[state]}
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-1" aria-label={TRAY_LABEL[state]}>
            {!cards.length && later.length > 0 && (
              <li className="px-2.5 pt-2 text-ui text-muted" data-job-tray-empty>
                {EMPTY[state]}
              </li>
            )}
            {cards.map((card) =>
              card.kind === 'job' ? (
                <TrayJobCard key={card.job.id} job={card.job} fresh={news.has(card.job.id)} overview={overview} />
              ) : (
                <TrayQuestionCard key={card.question.id} question={card.question} later={false} view={view} />
              ),
            )}
            {later.length > 0 && (
              <li className="flex min-w-0 flex-col gap-1" data-job-tray-later={later.length}>
                <Button variant="quiet" size="sm" aria-expanded={laterOpen} onClick={() => setLaterOpen((o) => !o)} className="self-start" data-job-tray-later-toggle>
                  <ChevronDown size={13} aria-hidden className={laterOpen ? '' : '-rotate-90'} /> {laterLabel(later.length)}
                </Button>
                {laterOpen && (
                  <ul className="flex min-w-0 flex-col gap-1" aria-label={laterLabel(later.length)}>
                    {later.map((q) => (
                      <TrayQuestionCard key={q.id} question={q} later view={view} />
                    ))}
                  </ul>
                )}
              </li>
            )}
            {earlier.length > 0 && (
              <li className="flex min-w-0 flex-col gap-1 pt-1" data-job-tray-earlier={earlier.length}>
                <div className="flex min-w-0 items-center gap-2 px-1.5">
                  <span className="shrink-0 text-meta font-semibold tracking-wide text-muted uppercase">Earlier</span>
                  <label className={`${FIELD} flex h-7 min-w-0 flex-1 items-center gap-2 px-2.5 text-ui`}>
                    <Search size={13} className="shrink-0 text-faint" aria-hidden />
                    <input ref={searchRef} aria-label="Find a job" placeholder="Find a job" value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" data-job-tray-search />
                  </label>
                </div>
                <ul className="flex min-w-0 flex-col gap-1" aria-label="Earlier">
                  {found.map((job) => (
                    <TrayJobCard key={job.id} job={job} fresh={news.has(job.id)} overview={overview} />
                  ))}
                  {!found.length && <li className="px-2.5 py-1 text-ui text-muted">No job matches.</li>}
                </ul>
              </li>
            )}
          </ul>
        )}
      </div>
      {scroll.more && scroll.below > 0 && (
        // Over the faded bottom, on a card of its own so it reads on any row. Pointer only: keys reach every card anyway.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onClick={scrollOn}
          className="absolute bottom-1 left-1/2 flex h-6 -translate-x-1/2 items-center rounded-full bg-card px-2.5 text-meta text-muted shadow-sm hover:text-text"
          data-job-tray-more={scroll.below}
        >
          +{scroll.below} more
        </button>
      )}
    </div>
  );
}

/** A card's buttons: the primary one filled, the rest outlined. */
function CardButtons({ actions, onAction, busy }: { actions: readonly TrayAction[]; onAction(action: TrayAction): void; busy: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {actions.map((action) => (
        <Button key={action.kind} size="sm" variant={action.primary ? 'primary' : 'secondary'} disabled={busy} aria-busy={busy && action.primary ? true : undefined} aria-label={action.aria} onClick={() => onAction(action)} data-job-tray-action={action.kind}>
          {action.label}
        </Button>
      ))}
    </span>
  );
}

/**
 * A job's compact card: its lane stripe and project icon, the title, one muted line, its actions and a chevron on the
 * right. The whole card opens its thread (`TrayCardFrame`).
 */
function TrayJobCard({ job, fresh, overview }: { job: ChatJob; fresh: boolean; overview: CompanionOverviewValue }) {
  const project = useProjects((s) => s.projects.get(job.root));
  const ask = useJobAsk(job.state === 'needs-you' ? job.id : null, job.status === 'needs-you');
  const answer = useAnswerJobAsk(job.id);
  const [busy, setBusy] = useState(false);
  const line = useJobLine(job, overview);
  const actions = trayJobActions(job, ask ? (answersOnCard(ask) ? 'allow' : 'answer') : null);
  const run = async (action: TrayAction) => {
    if (busy) return;
    if (action.kind === 'answer') return overview.openAtQuestion(job.id);
    if (action.kind === 'allow' && ask) {
      setBusy(true);
      if (!(await answer(ask, true))) setBusy(false);
      return;
    }
    if (action.followUp) overview.review?.followUp(job.id, action.followUp);
  };
  const actionButtons = actions.length > 0 && <CardButtons actions={actions} onAction={(a) => void run(a)} busy={busy} />;
  return (
    <TrayCardFrame
      title={job.title}
      onOpen={() => overview.open(job.id)}
      style={laneVars(job.lane)}
      className="h-14"
      stripe={<span aria-hidden className="lane-fill absolute inset-y-0 left-0 w-1 rounded-l-[10px]" data-lane-stripe />}
      actions={actionButtons}
      data={{ 'data-lane': job.lane, 'data-job-tray-card': job.id, 'data-job-tray-card-state': job.state }}
    >
      <ProjectIcon project={project} root={job.root} size={16} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-ui font-semibold text-text">{job.title}</span>
          {/* Something came in that you haven't seen: NEW until its thread is opened, its session read, or it is Done. */}
          {fresh && (
            <span className="shrink-0 rounded bg-warn/15 px-1.5 text-meta font-semibold text-warn" data-job-tray-new>
              NEW
            </span>
          )}
        </span>
        <span className="truncate text-meta text-muted" data-job-tray-line>
          {line}
        </span>
      </span>
    </TrayCardFrame>
  );
}

/**
 * One of the companion's questions (`TrayQuestionFrame`): its 20px head with question eyes, the question, "Nova asks · 2h",
 * the choices and Not now. Open: the whole question, where it was asked, its job and your own answer.
 */
function TrayQuestionCard({ question, later, view }: { question: CompanionQuestion; later: boolean; view: QuestionView }) {
  const { companion, overview, now } = view;
  const connection = useEngineConnection();
  const [busy, setBusy] = useState(false);
  const respond = async (answer: { choice: string } | { text: string } | null) => {
    if (busy || connection.status !== 'connected') return;
    setBusy(true);
    try {
      await connection.client.call('companions.question', { id: companion.id, questionId: question.id, ...(answer === null ? { action: 'not-now' as const } : { action: 'answer' as const, ...answer }) });
    } catch (error) {
      // Answered elsewhere or taken back meanwhile (the list catches up with the next change), or it didn't go.
      toast((error as Error).message);
    }
    setBusy(false);
  };
  const open = view.openId === question.id;
  const job = question.job ? overview.jobs.get(question.job) : undefined;
  const asked = open ? view.askedIn(question) : null;
  return (
    <TrayQuestionFrame
      id={question.id}
      question={question.question}
      by={`${companion.name} asks · ${shortAge(question.askedAt, now)}`}
      face={
        <span className="relative mt-0.5 size-5 shrink-0" aria-hidden>
          <span className="absolute top-0 left-0 origin-top-left scale-[0.8333]">
            <CompanionAvatar companion={companion} state="question" size={24} labelled={false} />
          </span>
        </span>
      }
      open={open}
      onToggle={() => view.onToggle(question.id)}
      choices={trayQuestionActions(question, later).map((action) => (
        <Button key={action.label} size="sm" variant={action.primary ? 'primary' : 'secondary'} disabled={busy} aria-busy={busy && action.primary ? true : undefined} aria-label={action.aria} onClick={() => void respond(action.choice === null ? null : { choice: action.choice })} data-job-tray-choice={action.choice ?? 'not-now'}>
          {action.label}
        </Button>
      ))}
      onSee={asked ? () => view.onSee(asked) : null}
      job={job ? <HeaderJobChip job={job} maxWidth={280} onOpen={overview.open} /> : null}
      draft={view.drafts[question.id] ?? ''}
      onDraft={(text) => view.onDraft(question.id, text)}
      onOwnAnswer={(text) => void respond({ text })}
      busy={busy}
      later={later}
    />
  );
}
