import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { decisionReply, openDecision } from '@seshboard/protocol/remote-client';
import { toast } from './Toasts.tsx';
import { Button } from './ui.tsx';

/**
 * The reply a session waits on you with (`waitingReply`): its key and how to answer it. Null while anything else is next.
 */
export const LatestReplyContext = createContext<{ key: string; send(text: string): Promise<unknown> } | null>(null);

/** That reply's open Decision (Highlights in replies), whose options are buttons. Null everywhere else: they stay a list. */
export const DecisionContext = createContext<{ options: readonly string[]; send(text: string): Promise<unknown> } | null>(null);

/** Around a reply's text: its open Decision can be answered when it is the reply the session waits on you with. */
export function DecisionScope({ itemKey, text, children }: { itemKey: string; text: string; children: ReactNode }) {
  const latest = useContext(LatestReplyContext);
  const send = latest?.key === itemKey ? latest.send : null;
  const value = useMemo(() => {
    const options = send && openDecision(text);
    return options ? { options, send } : null;
  }, [send, text]);
  return <DecisionContext.Provider value={value}>{children}</DecisionContext.Provider>;
}

/** A Decision's options as buttons: a tap sends one as your reply. */
export function DecisionButtons({ options, send }: { options: readonly string[]; send(text: string): Promise<unknown> }) {
  // Kept once it is sent, so a second tap sends nothing: the buttons go when your reply is in the conversation.
  const [chosen, setChosen] = useState<number | null>(null);
  // A second tap can come before React draws the first one.
  const sent = useRef(false);
  const choose = (index: number) => {
    if (sent.current) return;
    sent.current = true;
    setChosen(index);
    send(decisionReply(options[index]!)).catch((error: Error) => {
      sent.current = false;
      setChosen(null);
      toast(error.message, { tone: 'error' });
    });
  };
  return (
    <div className="flex flex-col gap-1.5 py-1" data-decision-options>
      <div role="group" aria-label="Options" className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap">
        {options.map((option, i) => (
          <Button key={i} variant={i === 0 ? 'primary' : 'secondary'} disabled={chosen !== null} aria-busy={chosen === i || undefined} onClick={() => choose(i)} className="max-w-full justify-start! py-1.5 text-left" data-decision-option={i + 1}>
            {chosen === i && <LoaderCircle className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
            <span className="min-w-0 [overflow-wrap:anywhere]">{i + 1} · {decisionReply(option)}</span>
          </Button>
        ))}
      </div>
      <p className="text-meta text-muted">Pick one. It goes back as your reply.</p>
    </div>
  );
}
