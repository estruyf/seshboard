import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { decisionReply, openDecision } from '@seshboard/protocol/client';
import { OVERLAY_SELECTOR } from '../session/permissionKeys.ts';
import { DecisionContext, LatestReplyContext, type DecisionAnswer } from './highlightContext.ts';
import { decisionKey, type DecisionKeyTarget } from './decisionKeys.ts';

/** What the focused element is, for `decisionKey`. */
function keyTarget(el: Element | null): DecisionKeyTarget {
  if (!el || el === document.body || el === document.documentElement) return 'body';
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
  return field ? 'text-field' : 'other';
}

/** Whether this view has the keys: not behind another view, not the other pane, no menu or dialog open. */
function ownsKeys(el: HTMLElement): boolean {
  if (el.closest('[inert]')) return false;
  if (document.querySelector(OVERLAY_SELECTOR)) return false;
  const session = el.closest('[data-current-session]');
  // A pane says it is not the active one on its header, beside the conversation (as for cards, `ownsShortcuts`).
  if (session?.querySelector('[data-pane-active="false"]')) return false;
  const focused = document.activeElement;
  // Focus somewhere else in the window (the sidebar) is not an answer to this session.
  if (session && focused && focused !== document.body && !session.contains(focused)) return false;
  return true;
}

/** An open Decision's answer: buttons in the block, and their number keys while the view has the keys. */
function OpenDecision({ options, send, children }: { options: string[]; send(text: string): Promise<unknown>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({ busy, options, send });
  latest.current = { busy, options, send };
  const choose = useMemo(
    () => (index: number) => {
      const { busy: sending, options: current, send: sendNow } = latest.current;
      const option = current[index];
      if (sending || option === undefined) return;
      setBusy(true);
      void sendNow(decisionReply(option)).finally(() => setBusy(false));
    },
    [],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = ref.current;
      if (!el || !ownsKeys(el)) return;
      // Only what you can click: options that stay a list (a button would show other words, `sameOptions`) have no
      // numbers to press, and neither has a conversation behind a panel in full view.
      if (!el.querySelector('[data-decision-option]')?.checkVisibility()) return;
      const index = decisionKey(event, keyTarget(document.activeElement), latest.current.options.length);
      if (index === null) return;
      event.preventDefault();
      choose(index);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choose]);
  const value = useMemo<DecisionAnswer>(() => ({ options, choose, busy }), [options, choose, busy]);
  return (
    <div ref={ref} className="contents" data-decision-scope>
      <DecisionContext.Provider value={value}>{children}</DecisionContext.Provider>
    </div>
  );
}

/**
 * Around a reply's text: when it is the reply the session waits on you with (`LatestReplyContext`) and it ends with a
 * Decision, its options can be answered. Any other reply renders as it is.
 */
export function DecisionScope({ itemKey, text, children }: { itemKey: string; text: string; children: ReactNode }) {
  const latest = useContext(LatestReplyContext);
  const options = useMemo(() => (latest?.replyKey === itemKey ? openDecision(text) : null), [latest?.replyKey, itemKey, text]);
  if (!latest || !options) return <>{children}</>;
  return (
    <OpenDecision options={options} send={latest.send}>
      {children}
    </OpenDecision>
  );
}
