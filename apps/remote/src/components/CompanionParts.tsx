import { phoneStartedLine, type PhoneJobSteps } from '../lib/companionReplies.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUp, Bot, ChevronDown, ChevronRight, ChevronUp, Clock, ImageIcon, Lightbulb, Play } from 'lucide-react';
import { SwipeRow } from './SwipeRow.tsx';
import { COMPANION_COLORS, companionNameError, isCompanionColor, MAX_COMPANION_NAME, readIndex, type AvatarState, type RemoteCompanion, type RemoteCompanionAsk } from '@seshboard/protocol/remote-client';
import { ACTIVITY_WORD, ASK_FACE, askLine, boxFaceImage, companionLine, computerLabel, faceImage, phoneFace, type ActivityState, type CompanionPanelView, type ListedCompanion, type PanelRow } from '../lib/companions.ts';
import { orderCompanions } from '../lib/companionOrder.ts';
import { useReducedMotion } from '../lib/media.ts';
import { useCompanionOrder } from '../lib/companionOrderChoice.ts';
import { Markdown } from './Markdown.tsx';
import { LinkedText } from './LinkedText.tsx';
import { Sheet } from './Sheet.tsx';
import { Button, ComputerTag, SectionHeader } from './ui.tsx';

/*
 * Companions (#424) on the phone: the strip on Home, the group at the top of the drawer and the sidebar, "Started by
 * Nova" over a session it started, and the sheets of its chat's menu (Rename, Notes).
 */

const STATE_DOT: Record<ListedCompanion['state'], string> = { 'needs-you': 'bg-warn', working: 'bg-accent-ink', idle: 'bg-faint' };

/** Dark mode on the phone: Appearance's choice (`data-mode`), or the phone's own. */
export function useDark(): boolean {
  const query = () => window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => (document.documentElement.dataset.mode ? document.documentElement.dataset.mode === 'dark' : query().matches);
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const update = () => setDark(read());
    const list = query();
    list.addEventListener('change', update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] });
    return () => (list.removeEventListener('change', update), observer.disconnect());
  }, []);
  return dark;
}

/**
 * A companion's 32px body with its state's eyes in the strip and its rows (the desktop's drawing), or its initial in
 * its colour with a status dot; a computer from before faces sends no look, and it keeps the robot. Its name is beside
 * it. `row`: on the sidebar's background, where the robot takes the face's width so the names line up.
 */
export function CompanionFace({ companion, row = false }: { companion: ListedCompanion; row?: boolean }) {
  const dark = useDark();
  const reducedMotion = useReducedMotion();
  const image = faceImage(companion, dark, reducedMotion);
  if (image) return <img key={phoneFace(companion)} src={image} alt="" width={32} height={32} className="companion-face-transition size-8 shrink-0" data-remote-companion-face={phoneFace(companion)} />;
  if (companion.appearance) {
    const color = isCompanionColor(companion.color) ? companion.color : 'violet';
    return (
      <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full text-ui font-semibold" style={{ background: COMPANION_COLORS[color][dark ? 'dark' : 'light'], color: dark ? '#1d1b2a' : '#fff' }} aria-hidden data-remote-companion-face="initial">
        {companion.name.slice(0, 1).toUpperCase()}
        <span className={`absolute -right-px -bottom-px size-2.5 rounded-full ring-2 ${row ? 'ring-sidebar' : 'ring-card'} ${STATE_DOT[companion.state]}`} />
      </span>
    );
  }
  return (
    <span className={row ? 'flex w-8 shrink-0 justify-center' : 'contents'}>
      <span className="relative">
        <Bot className="size-4 text-accent-ink" aria-hidden />
        <span aria-hidden className={`absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ${STATE_DOT[companion.state]}`} />
      </span>
    </span>
  );
}

/** A companion's 16px face beside its name in a line (Started by Nova, a Needs you card, Settings); the robot when its computer sends no look. */
export function CompanionMark({ companion }: { companion: ListedCompanion }) {
  if (!companion.appearance) return <Bot className="size-4 shrink-0 text-accent-ink" aria-hidden />;
  return <BoxFace companion={companion} state={phoneFace(companion)} size={16} />;
}

/** The blue dot of something unread in its chat; the line beside it says it in words. */
const UnreadDot = () => <span aria-hidden className="size-2 shrink-0 rounded-full bg-unread" data-remote-companion-unread />;

/**
 * The companions in your own order, or what needs you first (`lib/companionOrder.ts`). `chips`: a row of chips that scrolls sideways (Home on a phone, the wide Home);
 * `rows`: a group of rows (the drawer, the sidebar). A badge counts the questions waiting in its chat and its sessions.
 * `onOrder` (Change order) is on the rows' heading, with more than one companion.
 */
export function CompanionsStrip({ companions, variant, labelOf, selectedKey, onOpen, onOrder }: { companions: readonly ListedCompanion[]; variant: 'chips' | 'rows'; labelOf?: (computer: string) => string | undefined; selectedKey?: string | null; onOpen: (companion: ListedCompanion) => void; onOrder?: () => void }) {
  const order = useCompanionOrder();
  if (!companions.length) return null;
  const ordered = orderCompanions(companions, order);
  if (variant === 'chips')
    return (
      <div className="scroll-row flex gap-2 px-4 pt-3" role="list" aria-label="Companions" data-remote-companions="chips">
        {ordered.map((c) => {
          const badge = c.waiting;
          return (
            <button
              key={c.key}
              type="button"
              role="listitem"
              onClick={() => onOpen(c)}
              aria-label={`${c.name}, ${companionLine(c)}${badge ? `, ${badge} waiting on you` : ''}`}
              className={`relative flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-border bg-card pr-3.5 pl-2.5 text-left active:bg-selected pointer-fine:min-h-9 ${c.paused ? 'opacity-70' : ''}`}
              data-remote-companion={c.name}
              data-remote-companion-state={c.state}
            >
              <CompanionFace companion={c} />
              <span className="flex flex-col leading-tight">
                <span className="flex items-center gap-1.5 text-ui font-semibold">
                  {c.name}
                  {c.unread && <UnreadDot />}
                </span>
                <span className="text-meta text-muted">{companionLine(c)}</span>
              </span>
              {badge > 0 && (
                <span className="ml-0.5 rounded-full bg-warn px-1.5 text-meta font-semibold text-bg tabular-nums" data-remote-companion-badge>
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  return (
    <section aria-labelledby="companions-group" data-remote-companions="rows">
      <div className="flex items-end justify-between pr-2">
        <SectionHeader id="companions-group" label="Companions" count={companions.length} />
        {onOrder && companions.length > 1 && (
          // 44px to tap, without making the heading taller.
          <Button variant="quiet" size="md" onClick={onOrder} aria-haspopup="dialog" className="-mt-2 -mb-2 px-2! text-meta pointer-fine:mb-0" data-remote-companions-order>
            Change order
          </Button>
        )}
      </div>
      <ul className="flex flex-col gap-0.5 pb-1">
        {ordered.map((c) => {
          const badge = c.waiting;
          const label = labelOf?.(c.computer);
          return (
            <li key={c.key} className="flex flex-col">
              <button
                type="button"
                onClick={() => onOpen(c)}
                aria-current={selectedKey && selectedKey === c.sessionKey ? 'page' : undefined}
                className={`mx-2 flex min-h-[46px] items-center gap-2.5 rounded-lg px-3 text-left hover:bg-border/45 active:bg-selected aria-[current=page]:bg-selected ${c.paused ? 'opacity-70' : ''}`}
                data-remote-companion={c.name}
                data-remote-companion-state={c.state}
              >
                <CompanionFace companion={c} row />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 truncate text-body font-semibold">
                    {c.name}
                    {c.unread && <UnreadDot />}
                    {label && <ComputerTag name={label} />}
                  </span>
                  <span className="truncate text-meta text-muted">
                    {c.personaName ? `${c.personaName} · ` : ''}
                    {c.projects} · {companionLine(c)}
                  </span>
                </span>
                {badge > 0 && (
                  <span className="rounded-full bg-warn px-1.5 text-meta font-semibold text-bg tabular-nums" data-remote-companion-badge>
                    {badge}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Over a session a companion started: "Started by Nova", with the message of yours it started from when the computer
 * knows it (board 16). A tap opens the companion's chat, at that message.
 */
export function StartedByCompanion({ companion, from = null, onOpen, steps = null }: { companion: ListedCompanion; from?: { excerpt: string } | null; onOpen: (() => void) | null; /** Previous and next through the jobs in its state (`phoneJobSteps`), at the line's end. */ steps?: (PhoneJobSteps & { onGo(job: string): void }) | null }) {
  const line = phoneStartedLine(companion.name, from);
  return (
    <div className="border-b border-border bg-sidebar px-3 py-1.5 sm:px-6" data-remote-started-by-companion={companion.name}>
      <div className="mx-auto flex w-full max-w-3xl items-center gap-2 text-meta text-muted">
        {onOpen ? (
          <Button variant="quiet" size="md" onClick={onOpen} className="-ml-1 min-w-0 gap-2 px-2!" aria-label={`${line}. Open its chat`} data-remote-started-from={from ? 'message' : undefined}>
            <ArrowUp className="size-4 shrink-0" aria-hidden />
            <CompanionMark companion={companion} />
            <span className="min-w-0 truncate">{line}</span>
          </Button>
        ) : (
          <span className="flex items-center gap-2 px-1">
            <CompanionMark companion={companion} />
            <span className="min-w-0 truncate">{line}</span>
          </span>
        )}
        {steps && (
          <span className="ml-auto flex shrink-0 items-center" role="group" aria-label="Jobs in this state" data-remote-job-steps={`${steps.index}/${steps.total}`}>
            <Button variant="quiet" size="md" className="w-11 px-0! pointer-fine:w-7" aria-label="Previous job" disabled={!steps.previous} onClick={() => steps.previous && steps.onGo(steps.previous)} data-remote-job-previous>
              <ChevronUp className="size-4" aria-hidden />
            </Button>
            <span className="px-0.5 tabular-nums">
              {steps.index} of {steps.total}
            </span>
            <Button variant="quiet" size="md" className="w-11 px-0! pointer-fine:w-7" aria-label="Next job" disabled={!steps.next} onClick={() => steps.next && steps.onGo(steps.next)} data-remote-job-next>
              <ChevronDown className="size-4" aria-hidden />
            </Button>
          </span>
        )}
      </div>
    </div>
  );
}

/** Rename: one field, checked as the computer checks it (no spaces or @, at most 24 characters). */
export function RenameCompanionSheet({ name, onSave, onClose }: { name: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = value.trim() && value.trim() !== name ? companionNameError(value, []) : null;
  const can = !busy && !!value.trim() && value.trim() !== name && !problem;
  const save = async () => {
    if (!can) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(value.trim());
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet
      title={`Rename ${name}`}
      onClose={onClose}
      hook="companion-rename"
      footer={
        <Button variant="primary" onClick={() => void save()} disabled={!can} aria-busy={busy || undefined} className="w-full" data-remote-companion-rename-save>
          {busy ? 'Renaming…' : 'Rename'}
        </Button>
      }
    >
      <form
        className="flex flex-col gap-1.5 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <input value={value} onChange={(event) => setValue(event.target.value)} maxLength={MAX_COMPANION_NAME} aria-label="Name" aria-invalid={problem !== null} autoCapitalize="words" spellCheck={false} className="field min-h-11 px-3 text-body" data-remote-companion-name />
        <p className={`text-meta ${problem || error ? 'text-error' : 'text-muted'}`}>{problem ?? error ?? 'No spaces or @.'}</p>
      </form>
    </Sheet>
  );
}

/**
 * Its notes, to read (you edit them on the computer): the index, whose lines open their topic file (`read`), and Back
 * to the index from one.
 */
export function CompanionNotesSheet({ name, text, read, onClose }: { name: string; text: string | null; read: (path: string) => Promise<string>; onClose: () => void }) {
  const [file, setFile] = useState<{ path: string; title: string; text: string | null } | null>(null);
  const lines = text ? readIndex(text) : [];
  const open = (path: string, title: string) => {
    setFile({ path, title, text: null });
    void read(path).then(
      (body) => setFile((f) => (f?.path === path ? { ...f, text: body } : f)),
      () => setFile((f) => (f?.path === path ? { ...f, text: 'That file is gone.' } : f)),
    );
  };
  return (
    <Sheet title={file ? file.title : `${name}'s notes`} subtitle={file ? file.path : 'Edit them on your computer.'} onClose={onClose} tall hook="companion-notes">
      <div className="pt-1" data-remote-companion-notes={file ? file.path : 'index'}>
        {file ? (
          <>
            <Button variant="quiet" size="md" onClick={() => setFile(null)} className="-ml-2 mb-2 gap-1.5 px-2!" data-remote-companion-notes-back>
              <ArrowUp className="size-4 -rotate-90" aria-hidden />
              All notes
            </Button>
            {file.text === null ? <p className="text-body text-muted">Reading…</p> : <Markdown text={file.text} />}
          </>
        ) : text === null ? (
          <p className="text-body text-muted">Reading…</p>
        ) : !text.trim() ? (
          <p className="text-body text-muted">No notes yet.</p>
        ) : lines.length ? (
          <ul className="flex flex-col">
            {lines.map((line) => (
              <li key={line.path}>
                <button type="button" onClick={() => open(line.path, line.title)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left active:bg-selected" data-remote-companion-note={line.path}>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body font-semibold">{line.title}</span>
                    {line.summary && <span className="truncate text-meta text-muted">{line.summary}</span>}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          // Notes from before the index: shown as they are.
          <Markdown text={text} />
        )}
      </div>
    </Sheet>
  );
}

/** Under a companion's chat header: its Activity's one line, which opens the sheet. */
export function CompanionActivityBar({ companion, line, waiting, onOpen }: { companion: ListedCompanion; line: string; waiting: boolean; onOpen: () => void }) {
  return (
    <div className="border-b border-border bg-sidebar px-3 py-1.5 sm:px-6" data-remote-companion-bar>
      <div className="mx-auto flex w-full max-w-3xl items-center">
        <button type="button" onClick={onOpen} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg text-left pointer-fine:min-h-8" aria-label={`Activity: ${line}. Show it`} data-remote-companion-activity-open>
          <CompanionMark companion={companion} />
          <span className="min-w-0 flex-1 truncate text-ui">
            <span className="font-semibold text-text">Activity</span>
            <span className={waiting ? 'text-warn' : 'text-muted'} data-remote-companion-activity-line>
              {' · '}
              {line}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
        </button>
      </div>
    </div>
  );
}

const ACTIVITY_TONE: Record<ActivityState, string> = { waiting: 'text-warn', review: 'text-unread', 'follow-up': 'text-unread', failed: 'text-error', working: 'text-accent-ink', done: 'text-muted' };

/** One session in a companion's panel: its title, its project, where it runs when that is another computer, its state. */
function PanelSessionRow({ row, onOpen }: { row: PanelRow; onOpen: (key: string) => void }) {
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body font-semibold">{row.title}</span>
        <span className="truncate text-meta text-muted">
          {row.projectName ? `${row.projectName} · ` : ''}
          {row.computer && (
            <span data-remote-companion-computer={row.computer.name}>
              {computerLabel(row.computer)} ·{' '}
            </span>
          )}
          <span className={ACTIVITY_TONE[row.state]}>{ACTIVITY_WORD[row.state]}</span>
          {/* What is still pending: "Follow up · Uncommitted changes". */}
          {row.followUp && <span data-remote-companion-pending> · {row.followUp}</span>}
        </span>
      </span>
      {row.openKey && <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />}
    </>
  );
  const data = { 'data-remote-companion-row': row.key, 'data-activity-state': row.state };
  // One on another computer isn't in this computer's list: it shows here, but opens there.
  return row.openKey ? (
    <button type="button" onClick={() => onOpen(row.openKey!)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left active:bg-selected" {...data}>
      {body}
    </button>
  ) : (
    <div className="flex min-h-11 w-full items-center gap-2 px-1" {...data}>
      {body}
    </div>
  );
}

/** A section of the panel, left out when it has nothing. */
function PanelSection({ id, label, rows, tone, onOpen, children }: { id: string; label: string; rows: readonly PanelRow[]; tone?: string; onOpen: (key: string) => void; children?: ReactNode }) {
  if (!rows.length && !children) return null;
  return (
    <section aria-labelledby={id} data-remote-companion-section={id}>
      <SectionHeader id={id} label={label} count={rows.length + (children ? 1 : 0)} tone={tone} className="px-0" />
      <ul className="flex flex-col">
        {children}
        {rows.map((row) => (
          <li key={row.key}>
            <PanelSessionRow row={row} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A companion's Activity (#424, sections 7 and 8): its panel, as on the computer. What needs you (a question in its
 * chat, and the sessions it started that wait), what runs, and what finished today, those on other computers too, then
 * its tokens today and this week. A tap opens a session this computer lists.
 */
export function CompanionActivitySheet({ name, activity, ownKey, tokens, onOpen, onClose, suggestions }: { name: string; activity: CompanionPanelView; /** Its own chat's key, for its question's row. */ ownKey: string | null; tokens: { today: number; week: number } | null; onOpen: (key: string) => void; onClose: () => void; /** Its suggestion cards (phase 4). */ suggestions?: ReactNode }) {
  const empty = !activity.ownAsks && !activity.needs.length && !activity.toReview.length && !activity.toFollowUp.length && !activity.running.length && !activity.doneToday.length;
  return (
    <Sheet title={`${name}'s activity`} subtitle={tokens ? `${tokenWord(tokens.today)} tokens today · ${tokenWord(tokens.week)} this week` : activity.line} onClose={onClose} tall hook="companion-activity">
      <div className="flex flex-col gap-3 pt-1">
        {suggestions}
        <PanelSection id="companion-needs" label="Needs you" rows={activity.needs} tone="text-warn" onOpen={onOpen}>
          {activity.ownAsks && ownKey && (
            <li>
              <button type="button" onClick={() => onOpen(ownKey)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left active:bg-selected" data-remote-companion-question={ownKey}>
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-warn" />
                <span className="min-w-0 truncate text-body">{name} asks you</span>
              </button>
            </li>
          )}
        </PanelSection>
        <PanelSection id="companion-to-review" label="To review" rows={activity.toReview} tone="text-unread" onOpen={onOpen} />
        <PanelSection id="companion-to-follow-up" label="To follow up" rows={activity.toFollowUp} onOpen={onOpen} />
        <PanelSection id="companion-running" label="Running" rows={activity.running} tone="text-accent-ink" onOpen={onOpen} />
        <PanelSection id="companion-done" label="Done today" rows={activity.doneToday} onOpen={onOpen} />
        {empty && <p className="text-body text-muted">{activity.line === 'No sessions yet' ? `Ask ${name} for something. The sessions it starts show here.` : 'Nothing needs you, and nothing runs.'}</p>}
      </div>
    </Sheet>
  );
}

const tokenWord = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n));

/**
 * What a companion's background look suggests (#424, sections 5 and 8): a card each, with Start (sent to it as a task),
 * Not now and Never for this. A swipe right starts it, a swipe left is Not now.
 */
export function SuggestionCards({ name, suggestions, onAnswer }: { name: string; suggestions: NonNullable<ListedCompanion['suggestions']>; onAnswer: (id: string, action: 'start' | 'not-now' | 'never') => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!suggestions.length) return null;
  const answer = (id: string, action: 'start' | 'not-now' | 'never') => {
    if (busy) return;
    setBusy(id);
    void onAnswer(id, action).finally(() => setBusy(null));
  };
  return (
    <section aria-label={`${name}'s suggestions`} className="flex flex-col gap-2" data-remote-suggestions>
      {suggestions.map((s) => (
        <SwipeRow key={s.id} allowed={{ read: busy === null, archive: busy === null }} onAction={(side) => answer(s.id, side === 'read' ? 'start' : 'not-now')} actions={{ read: { label: 'Start', icon: <Play className="size-5" aria-hidden /> }, archive: { label: 'Not now', icon: <Clock className="size-5" aria-hidden /> } }}>
          <article className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3" data-remote-suggestion={s.id}>
            <p className="flex items-center gap-1.5 text-meta font-semibold text-link">
              <Lightbulb className="size-3.5" aria-hidden />
              {name} suggests{s.project ? ` · ${s.project}` : ''}
            </p>
            <p className="text-body [overflow-wrap:anywhere]">{s.text}</p>
            <div className="grid grid-cols-3 gap-2 pt-1">
              <Button size="md" variant="quiet" disabled={busy !== null} onClick={() => answer(s.id, 'never')} data-remote-suggestion-never>
                Never
              </Button>
              <Button size="md" disabled={busy !== null} onClick={() => answer(s.id, 'not-now')} data-remote-suggestion-not-now>
                Not now
              </Button>
              <Button size="md" variant="primary" disabled={busy !== null} aria-busy={busy === s.id || undefined} onClick={() => answer(s.id, 'start')} data-remote-suggestion-start>
                Start
              </Button>
            </div>
          </article>
        </SwipeRow>
      ))}
    </section>
  );
}

/** A companion as the boxes in a conversation need it: from the list, or just a name for one that was deleted. */
export type BoxCompanion = Pick<RemoteCompanion, 'name' | 'appearance' | 'body' | 'color'> & { sessionId?: string | null };

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Its face at `size` in a state, or its initial in its colour (violet for one deleted since). */
export function BoxFace({ companion, state, size }: { companion: BoxCompanion; state: AvatarState | 'default'; size: 16 | 24 }) {
  const dark = useDark();
  const image = state === 'default' ? null : boxFaceImage(companion, state, dark);
  if (image) return <img src={image} alt="" width={size} height={size} className="shrink-0" style={{ width: size, height: size }} data-companion-avatar="face" data-avatar-state={state} data-avatar-size={size} />;
  const color = isCompanionColor(companion.color) ? companion.color : 'violet';
  return (
    <span className="flex shrink-0 items-center justify-center rounded-full text-meta font-semibold" style={{ width: size, height: size, background: COMPANION_COLORS[color][dark ? 'dark' : 'light'], color: dark ? '#1d1b2a' : '#fff' }} aria-hidden data-companion-avatar="initial" data-avatar-state={state} data-avatar-size={size}>
      {companion.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Your `@Nova …` question where you asked it: on the right, compact, under "To Nova". None of a prompt's actions. */
export function CompanionAskRow({ ask, companion }: { ask: RemoteCompanionAsk; companion: BoxCompanion }) {
  return (
    <div className="flex justify-end">
      <div className="ml-8 min-w-0 rounded-xl bg-text/6 px-3 py-2 sm:ml-16" data-companion-ask={ask.id} data-companion-ask-state={ask.state}>
        <p className="mb-0.5 flex items-center gap-1.5 text-meta text-muted">
          <BoxFace companion={companion} state="default" size={16} />
          <span>To {ask.companionName}</span>
        </p>
        <p className="text-body break-words whitespace-pre-wrap">
          <LinkedText text={ask.text} />
        </p>
        {ask.attachments > 0 && (
          <p className="mt-1 flex items-center gap-1 text-meta text-muted">
            <ImageIcon className="size-3" aria-hidden />
            {ask.attachments === 1 ? '1 picture' : `${ask.attachments} pictures`}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A companion's message box: its 24px face in the state of what it says, its name, the time and Open Nova's chat, in its
 * colour (an 8% tint on the card and a 35% border). `text` is what it said; without it, `line` says where it stands.
 */
export function CompanionBox({ companion, name, face, at, text, line, onOpen, note = null, data }: { companion: BoxCompanion; name: string; face: AvatarState; at: number | null; text: string | null; line: string | null; onOpen: (() => void) | null; /** After the name, such as "approved by you" on a relayed approval. */ note?: string | null; data?: Record<`data-${string}`, string | boolean> }) {
  const dark = useDark();
  const color = COMPANION_COLORS[isCompanionColor(companion.color) ? companion.color : 'violet'][dark ? 'dark' : 'light'];
  const [open, setOpen] = useState(false);
  const long = !!text && text.split('\n').length > 12;
  return (
    <article
      aria-label={`${name}'s answer`}
      className="min-w-0 rounded-xl px-3 py-2.5"
      style={{ ['--companion' as string]: color, background: 'color-mix(in srgb, var(--companion) 8%, var(--sb-card))', border: '1px solid color-mix(in srgb, var(--companion) 35%, transparent)' }}
      data-companion-box
      data-companion-box-face={face}
      {...data}
    >
      <header className="mb-1 flex min-w-0 items-center gap-2">
        <BoxFace companion={companion} state={face} size={24} />
        <span className="min-w-0 truncate text-ui font-semibold">{name}</span>
        {note && <span className="min-w-0 truncate text-meta text-muted" data-companion-box-note>{note}</span>}
        {at !== null && <span className="text-meta text-faint tabular-nums">{clock(at)}</span>}
        {onOpen && (
          <button type="button" onClick={onOpen} className="ml-auto min-h-8 shrink-0 rounded-md px-1.5 text-ui text-link hover:bg-border/45" data-companion-box-open>
            Open {name}'s chat
          </button>
        )}
      </header>
      {text ? (
        <>
          <div className={long && !open ? 'max-h-[12lh] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_calc(100%-1lh),transparent)]' : ''} data-quote-source data-companion-box-answer>
            <Markdown text={text} />
          </div>
          {long && (
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="mt-1 -ml-1.5 flex min-h-8 items-center gap-1 rounded-md px-1.5 text-ui text-muted hover:bg-border/45">
              {open ? <ChevronUp className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
              {open ? 'Show less' : 'Show all'}
            </button>
          )}
        </>
      ) : (
        line && <p className="text-ui text-muted" data-companion-box-line>{line}</p>
      )}
    </article>
  );
}

/** Your question and, right under it, the companion's box: its answer, or where it stands. */
export function CompanionAskView({ ask, companion, onOpen }: { ask: RemoteCompanionAsk; companion: BoxCompanion | null; onOpen: (() => void) | null }) {
  const look: BoxCompanion = companion ?? { name: ask.companionName, appearance: 'initial', color: 'violet' };
  const line = askLine(ask, ask.companionName);
  return (
    <div className="flex flex-col gap-2" data-companion-ask-item={ask.id}>
      <CompanionAskRow ask={ask} companion={look} />
      <CompanionBox companion={look} name={ask.companionName} face={ASK_FACE[ask.state]} at={ask.doneAt ?? ask.at} text={line === null ? ask.answer : null} line={line} onOpen={companion ? onOpen : null} data={{ 'data-companion-reply': ask.state }} />
      <span role="status" aria-live="polite" className="sr-only">
        {ask.state === 'answered' ? `${ask.companionName} answered` : ''}
      </span>
    </div>
  );
}
