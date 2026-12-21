import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { frameMessage, remoteVisualCall, visualProblemLine, visualThemeVars, visualTitle, type RemoteVisualCall, type Visual } from '@seshboard/protocol/remote-client';
import type { ToolUse } from '../lib/steps.ts';
import { modeNow, subscribeMode } from '../lib/themeApply.ts';
import { toast } from './Toasts.tsx';
import { Button } from './ui.tsx';

/** What a visual needs of its session: its computer's name, its code when that was left out, and where its text goes. */
export interface PhoneVisualHost {
  computer: string;
  /** `session.visual`; null while the computer isn't connected. */
  load: ((toolUseId: string) => Promise<{ input: unknown; truncated: boolean }>) | null;
  /** `sendPrompt`: puts the text in the message box. Never sends it. */
  prompt(text: string): void;
}
export const PhoneVisualContext = createContext<PhoneVisualHost | null>(null);

/** Called when a visual got another height, so a conversation read at its end stays there. */
export const VisualResizedContext = createContext<() => void>(() => {});

/** The page visuals are drawn in, next to the app (`vite.config.ts`, `packages/protocol/src/visualPage.ts`). */
const FRAME_URL = `${import.meta.env.BASE_URL}visual.html`;
/** How long a visual may take to draw, its scripts from a CDN included. */
const DRAW_LIMIT_MS = 20_000;
/** How far outside the screen a visual starts to load and draw. */
const NEAR_PX = 600;
/** The height each visual drew at, by its call, so it keeps its room when you come back to the session. */
const heights = new Map<string, number>();

/**
 * A visual Claude drew, as on the computer: its title, Preview | Source, Copy, and the visual itself. Its code is an
 * agent's, from another computer, so it runs in a frame of its own with an opaque origin (`sandbox="allow-scripts"`,
 * never `allow-same-origin`): this app's storage, its pairing key and its connection are out of its reach. One that
 * can't be drawn says why, with the code there is under Source.
 */
export function PhoneVisual({ call, failed }: { call: ToolUse; failed: boolean }) {
  const host = useContext(PhoneVisualContext);
  const resized = useContext(VisualResizedContext);
  const computer = host?.computer ?? 'your computer';
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [loaded, setLoaded] = useState<RemoteVisualCall | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState(false);

  const sent = remoteVisualCall({ input: call.input, truncated: call.truncated, failed });
  // Drawn before, then left out of a later update to keep it small: the code that came first stays.
  const before = useRef<RemoteVisualCall | null>(null);
  if (sent.state === 'ready') before.current = sent;
  const shown = sent.state === 'later' ? (loaded ?? before.current ?? sent) : sent;
  const title = shown.state === 'ready' ? visualTitle(shown.visual.title) : shown.title;
  const code = shown.state === 'later' ? null : (shown.visual?.code ?? null);

  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    let root = el.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { root, rootMargin: `${NEAR_PX}px 0px` });
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);

  const load = host?.load ?? null;
  const wanted = near && shown.state === 'later' && error === null;
  useEffect(() => {
    if (!wanted || !load) return;
    let current = true;
    void load(call.id).then(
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
  }, [wanted, load, call.id]);
  // Back after it was away: ask again.
  const connected = load !== null;
  useEffect(() => setError(null), [connected]);
  useLayoutEffect(resized, [shown.state, near, error, source]);

  return (
    <div ref={ref} className="overflow-clip rounded-lg border border-border" data-remote-visual={call.id} data-remote-visual-state={shown.state === 'problem' ? shown.problem : shown.state}>
      <div className="flex items-center gap-1 border-b border-border bg-code py-1 pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate text-ui text-muted">{title}</span>
        {code !== null && (
          <>
            <div role="radiogroup" aria-label="Show as" className="grid shrink-0 grid-cols-2 gap-0.5 rounded-lg border border-edge bg-sidebar p-0.5">
              {[false, true].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  role="radio"
                  aria-checked={source === value}
                  onClick={() => setSource(value)}
                  className={`min-h-9 rounded-md px-2 text-meta pointer-fine:min-h-6 ${source === value ? 'bg-card font-semibold text-text shadow-sm' : 'text-muted active:bg-selected'}`}
                  data-remote-visual-view={value ? 'source' : 'preview'}
                >
                  {value ? 'Source' : 'Preview'}
                </button>
              ))}
            </div>
            <CopyCode code={code} />
          </>
        )}
      </div>
      {source && code !== null ? (
        <pre className="max-h-96 overflow-auto overscroll-x-contain bg-code p-3 font-mono text-meta" data-remote-visual-source>
          {code}
        </pre>
      ) : shown.state === 'ready' && near ? (
        <VisualFrame id={call.id} visual={shown.visual} title={title} />
      ) : (
        <div className="px-3" style={shown.state === 'problem' ? undefined : { minHeight: heights.get(call.id) }}>
          {shown.state === 'problem' ? (
            <Line>{visualProblemLine(shown.problem, computer)}</Line>
          ) : error !== null ? (
            <div className="flex items-center gap-2">
              <Line>{`Couldn’t get this visual from ${computer}: ${error}`}</Line>
              <Button variant="quiet" size="md" onClick={() => setError(null)}>
                Try again
              </Button>
            </div>
          ) : (
            <Line>{shown.state === 'later' && !connected ? `This visual loads once ${computer} is back.` : 'Loading the visual…'}</Line>
          )}
        </div>
      )}
    </div>
  );
}

const Line = ({ children }: { children: ReactNode }) => (
  <p className="min-w-0 flex-1 py-3 text-ui text-muted" role="status" data-remote-visual-line>
    {children}
  </p>
);

function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(code).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1_500);
      },
      () => toast("Couldn't copy", { tone: 'error' }),
    );
  return (
    <button type="button" onClick={copy} aria-label={copied ? 'Copied' : 'Copy code'} className="grid size-9 shrink-0 place-items-center rounded-md text-muted active:bg-selected pointer-fine:size-7" data-remote-visual-copy>
      {copied ? <Check className="size-3.5 text-ok" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  );
}

/**
 * The frame: it says when it is ready, gets the code and the theme (again whenever that changes), then says how tall it
 * is. It takes the screen's width; a wider chart scrolls sideways inside it. What it says is checked (`frameMessage`),
 * and taken only from this frame's own window.
 */
function VisualFrame({ id, visual, title }: { id: string; visual: Visual; title: string }) {
  const host = useContext(PhoneVisualContext);
  const resized = useContext(VisualResizedContext);
  const ref = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<'loading' | 'drawn' | 'failed'>('loading');
  const [height, setHeight] = useState(() => heights.get(id) ?? 0);
  const [mode, setMode] = useState(modeNow);
  const latest = useRef({ host, code: visual.code });
  latest.current = { host, code: visual.code };

  // In the commit that puts the frame in the page, so its `ready` is never missed (as `VisualBlock` does).
  useLayoutEffect(() => {
    let ready = false;
    const post = (message: object) => ref.current?.contentWindow?.postMessage(message, '*');
    const theme = () => {
      const style = getComputedStyle(ref.current!);
      return { vars: visualThemeVars((name) => style.getPropertyValue(name)), scheme: modeNow() };
    };
    const onMessage = (event: MessageEvent) => {
      if (!ref.current || event.source !== ref.current.contentWindow) return;
      const message = frameMessage(event.data);
      if (!message) return;
      // Only from a click in the visual: its code could post these by itself.
      if ((message.type === 'prompt' || message.type === 'link') && navigator.userActivation?.isActive === false) return;
      switch (message.type) {
        case 'ready':
          ready = true;
          post({ type: 'render', code: latest.current.code, theme: theme() });
          break;
        case 'drawn':
        case 'height':
          heights.set(id, message.height);
          setHeight(message.height);
          if (message.type === 'drawn') setState('drawn');
          break;
        case 'prompt':
          latest.current.host?.prompt(message.text);
          break;
        case 'link':
          window.open(message.url, '_blank', 'noopener,noreferrer');
          break;
      }
    };
    const repaint = () => {
      setMode(modeNow());
      if (ready && ref.current) post({ type: 'theme', theme: theme() });
    };
    window.addEventListener('message', onMessage);
    // A computer's theme goes on <html>'s style, and Appearance on its data-mode (lib/themeApply.ts).
    const observer = new MutationObserver(repaint);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-mode'] });
    const off = subscribeMode(repaint);
    const timer = setTimeout(() => setState((s) => (s === 'loading' ? 'failed' : s)), DRAW_LIMIT_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      observer.disconnect();
      off();
      clearTimeout(timer);
    };
  }, [id]);
  useLayoutEffect(resized, [height, state]);

  const drawn = state === 'drawn';
  return (
    <div className="relative px-3 py-1" style={drawn ? undefined : { minHeight: heights.get(id) }} data-remote-visual-drawn={state}>
      {!drawn && <Line>{state === 'failed' ? 'Couldn’t draw this visual. Its code is under Source.' : (visual.loading[0] ?? 'Drawing the visual…')}</Line>}
      <iframe
        ref={ref}
        src={FRAME_URL}
        sandbox="allow-scripts"
        title={title}
        referrerPolicy="no-referrer"
        // At least 1px while it loads (it is out of the flow then): a cross-origin frame with no area counts as hidden.
        style={{ height: drawn ? height : Math.max(height, 1), colorScheme: mode }}
        className={`block w-full border-0 ${drawn ? '' : 'pointer-events-none absolute inset-x-0 top-0 opacity-0'}`}
        tabIndex={drawn ? undefined : -1}
        aria-hidden={drawn ? undefined : true}
        data-remote-visual-frame
      />
    </div>
  );
}
