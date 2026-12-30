import { useState } from 'react';
import { ArrowUpRight, LoaderCircle } from 'lucide-react';
import { MAX_OWN_ANSWER, type AskedHere, type QuestionReply } from '@seshboard/protocol/remote-client';
import { dropAskDraft, useAskDraft } from './askDrafts.ts';
import { LaterButton } from './PhoneLater.tsx';
import { Button } from './ui.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';

/** One of the companion's questions, where it was asked: a card while it waits, one line once you answered it. */
export function PhoneQuestion({ asked }: { asked: AskedHere }) {
  const { companion } = useDetailedChat();
  const [editing, setEditing] = useState(false);
  if (asked.open) return <AskCard key="open" asked={asked} id={asked.open.id} later={asked.open.later} />;
  if (editing && asked.editable) return <AskCard key="edit" asked={asked} id={asked.editable} edit onDone={() => setEditing(false)} />;
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-ui text-muted" data-remote-question-answered={asked.id}>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {asked.answer ? (
          <>
            You chose <span className="font-medium text-text">{asked.answer}</span>
          </>
        ) : asked.answer === null ? (
          `You dismissed “${asked.question}”`
        ) : (
          `${companion.name} no longer needs an answer to “${asked.question}”`
        )}
      </span>
      {asked.editable && (
        <>
          <span aria-hidden>·</span>
          <Button variant="quiet" size="md" onClick={() => setEditing(true)} aria-label="Edit your answer" className="px-2!" data-remote-question-edit={asked.editable}>
            Edit
          </Button>
        </>
      )}
    </p>
  );
}

/** The ask: the question, a row per choice, a note, Send and Later. */
function AskCard({ asked, id, later = false, edit = false, onDone }: { asked: AskedHere; id: string; later?: boolean; edit?: boolean; onDone?: () => void }) {
  const chat = useDetailedChat();
  const draft = `${edit ? 'edit' : 'question'}:${id}`;
  const [picked, setPicked] = useAskDraft<number | null>(draft, 'picked', () => {
    const before = edit && asked.answer ? asked.choices.findIndex((choice) => asked.answer!.startsWith(choice)) : -1;
    return before < 0 ? null : before;
  });
  const [note, setNote] = useAskDraft<string | null>(draft, 'note', () => null);
  const [busy, setBusy] = useState<'send' | 'later' | null>(null);
  const words = note?.trim() ?? '';
  const ready = (picked !== null || words !== '') && chat.client !== null;
  const act = async (what: 'send' | 'later', run: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(what);
    if (await run()) {
      if (what === 'send') dropAskDraft(draft);
      onDone?.();
    }
    setBusy(null);
  };
  const send = () => {
    const reply: QuestionReply = { ...(picked !== null ? { choice: asked.choices[picked]! } : {}), ...(words ? { text: words } : {}) };
    void act('send', () => chat.question(id, edit ? 'edit' : 'answer', reply));
  };
  const job = asked.job ? chat.jobs.get(asked.job) : undefined;
  return (
    <section aria-label={`${chat.companion.name} asks: ${asked.question}`} className="min-w-0 rounded-xl border border-border bg-card px-3.5 py-3" data-remote-question={id} data-remote-question-later={later || undefined}>
      <p className="flex items-center gap-2 text-meta font-semibold tracking-wider text-warn uppercase">
        {edit ? 'Your answer' : 'Asked you'}
        {later && <span className="font-normal tracking-normal text-muted normal-case">put off</span>}
      </p>
      <h3 className="mt-0.5 text-body leading-snug font-semibold [overflow-wrap:anywhere]">{asked.question}</h3>
      {asked.context && <p className="mt-0.5 text-ui text-muted [overflow-wrap:anywhere]">{asked.context}</p>}
      <div role="radiogroup" aria-label={asked.question} className="mt-1.5 flex flex-col">
        {asked.choices.map((choice, i) => (
          <button key={choice} type="button" role="radio" aria-checked={picked === i} disabled={busy !== null} onClick={() => setPicked(i)} className="-mx-1.5 flex min-h-11 items-start gap-3 rounded-lg px-1.5 py-2.5 text-left active:bg-selected disabled:opacity-60 pointer-fine:min-h-9 pointer-fine:py-1.5 pointer-fine:hover:bg-border/45" data-remote-question-choice={choice}>
            <span aria-hidden className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${picked === i ? 'border-accent-ink' : 'border-edge'}`}>
              {picked === i && <span className="size-2.5 rounded-full bg-accent-ink" />}
            </span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="text-body font-semibold">{choice}</span>
              {asked.recommended === i && <span className="ml-2 inline-block rounded bg-accent/15 px-1.5 text-meta text-accent-ink">Recommended</span>}
              {asked.details?.[i] && <span className="block text-ui text-muted">{asked.details[i]}</span>}
            </span>
          </button>
        ))}
      </div>
      {note !== null && (
        <textarea
          autoFocus
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={picked === null ? 'Answer in your own words' : 'A note with your choice'}
          aria-label="Note"
          maxLength={MAX_OWN_ANSWER}
          className="mt-1 w-full resize-none rounded-lg border border-edge bg-bg px-3 py-2 text-body text-text outline-none [field-sizing:content] placeholder:text-faint focus:border-accent-ink"
          data-remote-question-note
        />
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <Button size="md" variant="primary" disabled={!ready || busy !== null} aria-busy={busy === 'send' || undefined} onClick={send} data-remote-question-send>
          {busy === 'send' && <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
          Send
        </Button>
        {edit ? (
          <Button size="md" variant="quiet" className="px-3!" onClick={() => (dropAskDraft(draft), onDone?.())}>
            Cancel
          </Button>
        ) : (
          <LaterButton title={asked.question} timed={chat.putOff !== null} disabled={busy !== null || !chat.client} hook="question" onPick={(until) => void act('later', () => (chat.putOff ? chat.putOff({ key: `question:${id}`, kind: 'question', id }, until) : chat.question(id, 'not-now')))} />
        )}
        {note === null && chat.ownWords && (
          <Button size="md" variant="quiet" className="px-3!" onClick={() => setNote('')} data-remote-question-add-note>
            Add a note
          </Button>
        )}
        {job && (
          <Button size="md" variant="quiet" className="basis-full min-w-0 justify-start! px-0!" onClick={() => chat.openSession(job.id)} data-remote-question-job={job.id}>
            <ArrowUpRight className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{job.title}</span>
          </Button>
        )}
      </div>
    </section>
  );
}
