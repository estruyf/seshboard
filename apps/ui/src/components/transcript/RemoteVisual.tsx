import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { remoteVisualCall, visualProblemLine, type RemoteVisualCall } from '@seshboard/protocol/client';
import { Button } from '../ui/Button.tsx';
import { CodeBlock } from './CodeBlock.tsx';
import { VisualBlock, visualHeight } from './VisualBlock.tsx';
import { useVisualHost } from './visualHost.ts';

/** How far outside the view a visual starts to load and draw, so it is mostly there when you reach it. */
const NEAR_PX = 600;

const scrollerOf = (el: HTMLElement): HTMLElement | null => {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  return null;
};

/**
 * A visual in another computer's conversation, drawn as `VisualBlock` draws one made here: the same frame, with nothing
 * of this app in reach. It draws once it comes near the view (that conversation isn't virtualised), and asks the other
 * computer for its code when that left it out. One that can't be drawn says why, with its title and the code there is.
 */
export function RemoteVisual({ id, input, truncated, failed, sessionId }: { id: string; input: unknown; truncated: boolean; failed: boolean; sessionId: string }) {
  const host = useVisualHost();
  const computer = host?.computer ?? 'the other computer';
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [loaded, setLoaded] = useState<RemoteVisualCall | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sent = remoteVisualCall({ input, truncated, failed });
  // Drawn before, then left out of a later update to keep it small: the code that came first stays.
  const before = useRef<RemoteVisualCall | null>(null);
  if (sent.state === 'ready') before.current = sent;
  const call = sent.state === 'later' ? (loaded ?? before.current ?? sent) : sent;
  const title = call.state === 'ready' ? call.visual.title : call.title;

  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { root: scrollerOf(el), rootMargin: `${NEAR_PX}px 0px` });
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);

  const connected = host?.connected === true;
  const wanted = near && call.state === 'later' && connected && error === null;
  const load = host?.load;
  useEffect(() => {
    if (!wanted || !load) return;
    let current = true;
    void load(id).then(
      (full) => {
        if (!current) return;
        const answer = remoteVisualCall({ ...full, failed: false });
        // Still without its code: asking again would get the same.
        setLoaded(answer.state === 'later' ? { state: 'problem', problem: 'missing', title: answer.title, visual: null } : answer);
      },
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [wanted, load, id]);
  // Back after it was away: ask again.
  useEffect(() => setError(null), [connected]);

  const resized = host?.resized;
  useLayoutEffect(() => resized?.(), [resized, call.state, near, error]);

  return (
    <div ref={ref} data-remote-visual={id} data-remote-visual-state={call.state === 'problem' ? call.problem : call.state}>
      {call.state === 'ready' && near ? (
        <VisualBlock id={id} visual={call.visual} sessionId={sessionId} />
      ) : call.state === 'problem' && call.visual ? (
        <CodeBlock code={call.visual.code} language={call.visual.svg ? 'svg' : 'html'} label={call.title} copyLabel="Copy code" preview={<Line>{visualProblemLine(call.problem, computer)}</Line>} />
      ) : (
        <div className="my-2 overflow-clip rounded-md border border-border">
          <div className="truncate border-b border-border bg-code px-3 py-1.5 text-ui text-muted">{title}</div>
          <div className="px-3 py-1" style={call.state === 'problem' ? undefined : { minHeight: visualHeight(id) }}>
            {call.state === 'problem' ? (
              <Line>{visualProblemLine(call.problem, computer)}</Line>
            ) : error !== null ? (
              <div className="flex items-center gap-2">
                <Line>{`Couldn’t get this visual from ${computer}: ${error}`}</Line>
                <Button size="sm" variant="quiet" onClick={() => setError(null)}>
                  Try again
                </Button>
              </div>
            ) : (
              <Line>{call.state === 'later' && !connected ? `This visual loads once ${computer} is back.` : 'Loading the visual…'}</Line>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const Line = ({ children }: { children: string }) => (
  <p className="min-w-0 py-2 text-ui text-muted" role="status" data-remote-visual-line="">
    {children}
  </p>
);
