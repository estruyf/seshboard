import { useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { ArrowUpRight, LoaderCircle } from 'lucide-react';
import type { AskedHere, QuestionReply } from '@seshboard/protocol/client';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { useDetailed } from './DetailedChatContext.ts';
import { LaterButton } from './LaterButton.tsx';
import { inField } from './askKeys.ts';

/** What Waiting on you's keys do with the ask of the open row. */
export interface AskHandle {
  /** Picks a choice by its number, from 1. False when it has none. */
  pick(number: number): boolean;
  /** Sends what is picked or written. False when nothing is. */
  send(): boolean;
  later(): void;
}

/** One of its questions, where it was asked: a card while it waits, one line once you answered it. */
export function QuestionAsk({ asked, handle }: { asked: AskedHere; handle?: Ref<AskHandle> }) {
  const chat = useDetailed();
  const [editing, setEditing] = useState(false);
  if (asked.open) return <AskCard key="open" asked={asked} id={asked.open.id} later={asked.open.later} handle={handle} />;
  if (editing && asked.editable) return <AskCard key="edit" asked={asked} id={asked.editable} edit onDone={() => setEditing(false)} />;
  return (
    <p className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 text-ui text-muted" data-question-answered={asked.id}>
      <span className="min-w-0 [overflow-wrap:anywhere]" data-tooltip={asked.question}>
        {asked.answer ? (
          <>
            You chose <span className="font-medium text-text">{asked.answer}</span>
          </>
        ) : asked.answer === null ? (
          `You dismissed “${asked.question}”`
        ) : (
          `${chat.companion.name} no longer needs an answer to “${asked.question}”`
        )}
      </span>
      {asked.editable && (
        <>
          <span aria-hidden>·</span>
          <Button variant="quiet" size="sm" onClick={() => setEditing(true)} data-tooltip={`Change your answer. ${chat.companion.name} hears what changed`} data-question-edit={asked.editable}>
            Edit
          </Button>
        </>
      )}
    </p>
  );
}

/** The ask: the question, a row per choice with its number, a note, Send and Later. Keys: 1 to 9, ⏎ and H. */
function AskCard({ asked, id, later = false, edit = false, onDone, handle }: { asked: AskedHere; id: string; later?: boolean; edit?: boolean; onDone?: () => void; handle?: Ref<AskHandle> }) {
  const chat = useDetailed();
  const card = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState<number | null>(() => {
    const before = edit && asked.answer ? asked.choices.findIndex((choice) => asked.answer!.startsWith(choice)) : -1;
    return before < 0 ? null : before;
  });
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'later' | null>(null);
  const [laterOpen, setLaterOpen] = useState(false);
  const words = note?.trim() ?? '';
  const ready = picked !== null || words !== '';

  const act = async (what: 'send' | 'later', run: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    try {
      await run();
      onDone?.();
    } catch (error) {
      toast((error as Error).message, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const send = () => {
    if (!ready) return false;
    const reply: QuestionReply = { ...(picked !== null ? { choice: asked.choices[picked] } : {}), ...(words ? { text: words } : {}) };
    void act('send', () => chat.question(id, edit ? 'edit' : 'answer', reply));
    return true;
  };
  const putOff = (until: number | null) => void act('later', () => (chat.putOff ? chat.putOff({ key: `question:${id}`, kind: 'question', id }, until) : chat.question(id, 'not-now')));
  const askLater = () => (chat.putOff ? setLaterOpen(true) : putOff(null));
  const pick = (number: number) => {
    if (number < 1 || number > asked.choices.length) return false;
    setPicked(number - 1);
    return true;
  };
  useImperativeHandle(handle, () => ({ pick, send, later: askLater }));

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      // ⏎ on one of its buttons is that button's own.
      if ((event.target as HTMLElement).closest('button:not([role=radio])')) return;
      if (send()) event.preventDefault();
      return;
    }
    if (inField(event.target)) return;
    if (/^[1-9]$/.test(event.key) && pick(Number(event.key))) event.preventDefault();
    else if (event.key.toLowerCase() === 'h' && !edit) {
      event.preventDefault();
      askLater();
    }
  };

  const job = asked.job ? chat.jobs.get(asked.job) : undefined;
  return (
    <section
      ref={card}
      role="group"
      tabIndex={0}
      aria-label={`${chat.companion.name} asks: ${asked.question}`}
      onKeyDown={onKeyDown}
      className="mt-2 min-w-0 rounded-xl border border-border bg-card px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      data-question-ask={id}
      data-question-later={later || undefined}
    >
      <p className="flex items-center gap-2 text-meta font-semibold tracking-wider text-warn uppercase">
        {edit ? 'Your answer' : 'Asked you'}
        {later && <span className="font-normal tracking-normal text-muted normal-case">put off</span>}
      </p>
      <h3 className="mt-0.5 text-body leading-snug font-semibold text-text select-text [overflow-wrap:anywhere]">{asked.question}</h3>
      {asked.context && <p className="mt-0.5 text-ui text-muted select-text [overflow-wrap:anywhere]">{asked.context}</p>}
      <RadioGroup label={asked.question} className="mt-2 grid gap-0.5">
        {asked.choices.map((choice, i) => (
          <Radio key={choice} checked={picked === i} tabbable={picked === null && i === 0} disabled={busy !== null} onSelect={() => setPicked(i)} className="-mx-1.5 w-full rounded-lg px-1.5 py-1 hover:bg-border/45" dataAttrs={{ 'data-question-choice': choice }}>
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="text-ui font-semibold text-text">{choice}</span>
                {asked.recommended === i && <span className="ml-2 rounded bg-accent/15 px-1.5 py-px text-meta text-accent-ink">Recommended</span>}
                {asked.details?.[i] && <span className="block text-ui text-muted">{asked.details[i]}</span>}
              </span>
              <span aria-hidden className="shrink-0 text-meta text-faint tabular-nums">
                {i + 1}
              </span>
            </span>
          </Radio>
        ))}
      </RadioGroup>
      {note !== null && (
        <textarea
          autoFocus
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={picked === null ? 'Answer in your own words' : 'A note with your choice'}
          aria-label="Note"
          maxLength={2_000}
          className="field mt-2 w-full resize-y px-2.5 py-1.5 text-ui outline-none"
          data-question-note
        />
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="primary" kbd="↵" disabled={!ready || busy !== null} aria-busy={busy === 'send' || undefined} onClick={send} data-question-send>
          {busy === 'send' && <LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden />}
          Send
        </Button>
        {!edit && (chat.putOff ? <LaterButton open={laterOpen} onOpen={setLaterOpen} onPick={putOff} disabled={busy !== null} /> : (
          <Button size="sm" variant="quiet" disabled={busy !== null} onClick={() => putOff(null)} data-later-button>
            Later
          </Button>
        ))}
        {edit && (
          <Button size="sm" variant="quiet" onClick={onDone}>
            Cancel
          </Button>
        )}
        {note === null && (
          <Button size="sm" variant="quiet" onClick={() => setNote('')} data-question-add-note>
            Add a note
          </Button>
        )}
        {job && (
          <Button size="sm" variant="quiet" className="ml-auto max-w-[14rem] min-w-0" icon={<ArrowUpRight size={13} aria-hidden />} onClick={() => chat.openSession(job.id)} data-question-job={job.id}>
            <span className="truncate">{job.title}</span>
          </Button>
        )}
      </div>
    </section>
  );
}
