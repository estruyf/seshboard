import { createContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, LoaderCircle, PanelsTopLeft, RotateCw, X } from 'lucide-react';
import { canvasEnded, canvasProblem, canvasRowLine, canvasThemeCss, offeredCanvas, REMOTE_FEATURE_CANVASES, sameCanvasName, type CanvasSendChoice, type RemoteCanvas, type RemoteContract, type CanvasProblem, type RemoteMessage, type ThemeTokens } from '@seshboard/protocol/remote-client';
import { saidByFrame, type AppSays, type CanvasNotice } from '../canvasFrame/messages.ts';
import { canvasLink, canvasNoticeLine } from '../lib/canvases.ts';
import { CanvasLine } from '../lib/canvasLine.ts';
import { modeNow, subscribeMode } from '../lib/themeApply.ts';
import type { Client } from './Connected.tsx';
import { useOverlayHistory } from './overlayHistory.ts';
import { Sheet } from './Sheet.tsx';
import { toast, ToastHost } from './Toasts.tsx';
import { useVisualViewport } from './useVisualViewport.ts';
import { Button, RoundButton } from './ui.tsx';

/** The page canvases run in, next to the app (`canvasPage.ts`, `src/canvasFrame/`). */
const FRAME_URL = `${import.meta.env.BASE_URL}canvas.html`;
/** Longer than the computer waits for a canvas to start, so its own words say what went wrong. */
const OPEN_CALL = { timeoutMs: 45_000 };
/** A browser counts a tap for about this long: one on this app's own buttons is not one in the page. */
const OWN_TAP_MS = 5_000;
/** Offers you put away, by session: each until the companion opens or names a canvas again. */
const putAway = new Map<string, string>();

/** A session's canvases and the ways to them: null on a computer that can't show them here. */
export interface PhoneCanvases {
  list: RemoteCanvas[];
  /** The one a call, a card or a message names; null when it isn't among them. */
  find(canvas: string, project?: string | null): RemoteCanvas | null;
  has(canvas: string, project?: string | null): boolean;
  open(canvas: string, project?: string | null): void;
  /** The only one at once, or the list to pick from. */
  show(): void;
  offer: { canvas: RemoteCanvas; close(): void } | null;
  openKey: string | null;
  picking: boolean;
  close(): void;
}
export const PhoneCanvasesContext = createContext<PhoneCanvases | null>(null);

/** The canvases of a session, followed while it is open. While the computer is away the ones it had stay. */
export function usePhoneCanvases(client: Client, features: readonly string[], sessionId: string, messages: readonly RemoteMessage[]): PhoneCanvases | null {
  const on = features.includes(REMOTE_FEATURE_CANVASES);
  const [listed, setList] = useState<RemoteCanvas[]>([]);
  // A companion's own one first, then as on the computer.
  const list = useMemo(() => [...listed].sort((a, b) => Number(b.own) - Number(a.own)), [listed]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [, setAway] = useState(0);
  useEffect(() => {
    setList([]);
    setOpenKey(null);
    setPicking(false);
  }, [sessionId]);
  useEffect(() => {
    if (!client || !on) return;
    let live = true;
    const off = client.on('canvases.changed', (event) => event.sessionId === sessionId && setList(event.canvases));
    void client.call('canvases.list', { sessionId }).then((r) => live && setList(r.canvases), () => {});
    return () => {
      live = false;
      off();
    };
  }, [client, on, sessionId]);
  const offered = useMemo(() => offeredCanvas(messages, list), [messages, list]);
  return useMemo(() => {
    if (!on) return null;
    const find = (canvas: string, project?: string | null) => list.find((c) => (sameCanvasName(canvas, c.id) || sameCanvasName(canvas, c.name)) && (!project || !c.project || sameCanvasName(project, c.project))) ?? null;
    return {
      list,
      find,
      has: (canvas, project) => Boolean(find(canvas, project)),
      open: (canvas, project) => setOpenKey(find(canvas, project)?.key ?? null),
      show: () => (list.length === 1 ? setOpenKey(list[0]!.key) : setPicking(true)),
      offer:
        offered && putAway.get(sessionId) !== offered.at
          ? {
              canvas: offered.canvas,
              close: () => {
                putAway.set(sessionId, offered.at);
                setAway((n) => n + 1);
              },
            }
          : null,
      openKey,
      picking,
      close: () => {
        setOpenKey(null);
        setPicking(false);
      },
    };
  }, [on, list, offered, sessionId, openKey, picking, putAway.get(sessionId)]);
}

/** Over the message box, once the conversation opened or named a canvas. It opens only when you tap it. */
export function CanvasOffer({ canvases }: { canvases: PhoneCanvases }) {
  const { offer } = canvases;
  if (!offer) return null;
  return (
    <div className="px-3 pt-2 sm:px-6" data-remote-canvas-offer={offer.canvas.id}>
      <div className="mx-auto flex w-full max-w-3xl items-center rounded-xl border border-border bg-card">
        <button type="button" onClick={() => canvases.open(offer.canvas.id, offer.canvas.project)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-l-xl pl-3 text-left text-ui active:bg-selected">
          <PanelsTopLeft className="size-4 shrink-0 text-accent-ink" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-semibold">{offer.canvas.name}</span>
          <span className="shrink-0 pr-1 font-semibold text-link">Open</span>
        </button>
        <button type="button" onClick={offer.close} aria-label={`Put ${offer.canvas.name} away`} className="grid size-11 shrink-0 place-items-center rounded-r-xl text-muted active:bg-selected">
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** In the header, for a session that has canvases. */
export function CanvasesButton({ canvases }: { canvases: PhoneCanvases | null }) {
  if (!canvases?.list.length) return null;
  const only = canvases.list.length === 1 ? canvases.list[0]! : null;
  return (
    <RoundButton aria-label={only ? `Open ${only.name}` : 'Canvases'} title={only ? only.name : 'Canvases'} onClick={canvases.show} data-remote-canvases>
      <PanelsTopLeft aria-hidden />
    </RoundButton>
  );
}

/** The list to pick from, and the canvas you opened. */
export function CanvasOverlays({ canvases, client, sessionId, computer, chat, onOpenSession }: { canvases: PhoneCanvases | null; client: Client; sessionId: string; computer: string; /** Whose chat Back goes to. */ chat: string; /** Opens another conversation (`host.showSession`). */ onOpenSession?: ((sessionId: string) => void) | undefined }) {
  const opened = canvases?.openKey ?? null;
  // Kept while it is open: one removed on the computer still has a name to say so.
  const last = useRef<RemoteCanvas | null>(null);
  const now = canvases?.list.find((c) => c.key === opened) ?? null;
  if (now) last.current = now;
  if (!canvases) return null;
  return (
    <>
      {canvases.picking && opened === null && (
        <Sheet title="Canvases" onClose={canvases.close} hook="canvases">
          <ul className="flex flex-col">
            {canvases.list.map((canvas) => (
              <li key={canvas.key}>
                <button type="button" onClick={() => canvases.open(canvas.id, canvas.project)} className="-mx-2 flex min-h-12 w-[calc(100%+1rem)] min-w-0 items-center gap-3 rounded-lg px-2 py-1 text-left active:bg-selected pointer-fine:hover:bg-border/60" data-remote-canvas-row={canvas.id}>
                  <PanelsTopLeft className="size-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-semibold">{canvas.name}</span>
                    <span className="block truncate text-meta text-muted">{canvasRowLine(canvas, computer)}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {opened !== null && last.current?.key === opened && <PhoneCanvas key={opened} canvas={last.current} there={now} client={client} sessionId={sessionId} computer={computer} chat={chat} onClose={canvases.close} onOpenSession={onOpenSession} />}
    </>
  );
}

/** The colours in use here, as a canvas gets them on the computer. */
function themeOf(): { css: string; dark: boolean } {
  const style = getComputedStyle(document.documentElement);
  const tokens = new Proxy({}, { get: (_target, token) => style.getPropertyValue(`--sb-${String(token)}`).trim() || undefined }) as ThemeTokens;
  return { css: canvasThemeCss(tokens, tokens, { sans: style.getPropertyValue('--font-sans'), mono: style.getPropertyValue('--font-mono') }), dark: modeNow() === 'dark' };
}

type SendAsk = RemoteContract['events']['canvases.sendAsk']['_output'];

/** You tapped or typed in the canvas's page, not on this app around it. */
function tappedIn(frame: HTMLIFrameElement | null, ownTap: number): boolean {
  if (!frame || !navigator.userActivation?.isActive) return false;
  return document.activeElement === frame || Date.now() - ownTap > OWN_TAP_MS;
}

/** The question before a canvas sends a message (`host.send`), as on the computer. Closing it answers no. */
function CanvasSendSheet({ ask, onAnswer }: { ask: SendAsk; onAnswer(answer: CanvasSendChoice): Promise<void> }) {
  const { canvas, target } = ask;
  const [busy, setBusy] = useState<CanvasSendChoice | null>(null);
  // The second tap of a double tap in the canvas is no answer.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 500);
    return () => clearTimeout(timer);
  }, []);
  const answer = (choice: CanvasSendChoice) => {
    if (busy) return;
    setBusy(choice);
    void onAnswer(choice).finally(() => setBusy(null));
  };
  const off = !ready || busy !== null;
  return (
    <Sheet
      title={`Send this to ${target.name}?`}
      subtitle={`${canvas.name}${canvas.project ? `, a canvas of ${canvas.project},` : ''} wants to send a message to this ${target.kind}. It arrives marked as coming from the canvas.`}
      onClose={() => answer('no')}
      hook="canvas-send"
      footer={
        <div className="grid w-full gap-2" data-canvas-send-ask={ask.askId}>
          <Button variant="primary" disabled={off} aria-busy={busy === 'once'} onClick={() => answer('once')} data-canvas-send-answer="once">
            {busy === 'once' ? 'Sending…' : 'Allow once'}
          </Button>
          {ask.always && (
            <Button disabled={off} aria-busy={busy === 'always'} onClick={() => answer('always')} data-canvas-send-answer="always">
              {busy === 'always' ? 'Sending…' : 'Always allow'}
            </Button>
          )}
          <Button disabled={off} onClick={() => answer('no')} data-canvas-send-answer="no">
            Don’t allow
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        <p className="max-h-[35dvh] overflow-y-auto rounded-lg bg-text/6 px-3 py-2 text-body whitespace-pre-wrap [overflow-wrap:anywhere]" data-canvas-send-text>
          {ask.text}
        </p>
        {target.paused && <p className="text-ui text-caution" data-canvas-send-paused>{`${target.name} is paused. Sending this makes it work on the message now.`}</p>}
        {ask.always && <p className="text-meta text-muted">{`Always allow covers every message from this canvas to ${target.name}, until its code changes. Take it back on your computer, with Configure in the canvas’s header.`}</p>}
      </div>
    </Sheet>
  );
}

interface Page {
  origin: string;
  path: string;
  /** A new one is a new frame. */
  n: number;
}

/**
 * A canvas of the computer, full screen. It runs there; its page runs in a frame with an opaque origin
 * (`sandbox="allow-scripts allow-forms"`, never `allow-same-origin`), so this app's keys, storage and connection are out
 * of its reach. All it can ask, `CanvasLine` takes to that one canvas. A link it opens is offered here first.
 */
function PhoneCanvas({ canvas, there, client, sessionId, computer, chat, onClose, onOpenSession }: { canvas: RemoteCanvas; /** As the computer's list has it now; null once it is gone. */ there: RemoteCanvas | null; client: Client; sessionId: string; computer: string; chat: string; onClose: () => void; onOpenSession: ((sessionId: string) => void) | undefined }) {
  const [page, setPage] = useState<Page | null>(null);
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<CanvasProblem | null>(null);
  const [notice, setNotice] = useState<{ notice: CanvasNotice; detail: string } | null>(null);
  const [link, setLink] = useState<{ url: string; label: string } | null>(null);
  /** What the canvas asks to send (`host.send`). */
  const [send, setSend] = useState<SendAsk | null>(null);
  /** Counts Reload and Open again. */
  const [again, setAgain] = useState(0);
  const [mode, setMode] = useState(modeNow);
  const frame = useRef<HTMLIFrameElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const latest = useRef({ page, again, away: '' });
  latest.current.page = page;
  latest.current.away = `${computer} isn’t connected`;
  useOverlayHistory(onClose);
  // The canvas's page has the focus while you type in it, which doesn't show here: a keyboard over this one is enough.
  const keyboard = useVisualViewport(true);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    return () => before?.focus({ preventScroll: true });
  }, []);

  const line = useMemo(() => new CanvasLine((message, transfer) => frame.current?.contentWindow?.postMessage(message, '*', transfer), () => latest.current.away, () => tappedIn(frame.current, ownTap.current)), []);
  // A tap in the page counts up here too, but so does one on this app's own buttons: those are told apart.
  const ownTap = useRef(Date.now());
  useEffect(() => {
    const tapped = () => void (ownTap.current = Date.now());
    const events = ['pointerdown', 'pointerup', 'click', 'keydown'] as const;
    for (const event of events) window.addEventListener(event, tapped, true);
    return () => events.forEach((event) => window.removeEventListener(event, tapped, true));
  }, []);

  // `host.send` asks on the device you tapped, and `host.showSession` opens the conversation there.
  const going = useRef({ onClose, onOpenSession });
  going.current = { onClose, onOpenSession };
  const handleNow = useRef<string | null>(null);
  useEffect(() => {
    if (!client) return;
    const offs = [
      client.on('canvases.sendAsk', (ask) => ask.handle === handleNow.current && setSend(ask)),
      client.on('canvases.sendDone', ({ askId }) => setSend((now) => (now?.askId === askId ? null : now))),
      client.on('canvases.showSession', (event) => {
        if (event.handle !== handleNow.current) return;
        going.current.onClose();
        if (event.sessionId !== sessionId) going.current.onOpenSession?.(event.sessionId);
      }),
    ];
    return () => {
      // The computer lets go of the question with the connection.
      setSend(null);
      for (const off of offs) off();
    };
  }, [client, sessionId]);
  const answerSend = async (answer: CanvasSendChoice) => {
    if (!client || !send) return;
    try {
      await client.call('canvases.sendAnswer', { askId: send.askId, answer });
    } catch (error) {
      toast((error as Error).message, { tone: 'error' });
    }
    setSend((now) => (now?.askId === send.askId ? null : now));
  };

  // Opened again over each new connection. The page stays when the canvas is still where it was: what you typed is in it.
  useEffect(() => {
    if (!client) return line.use(null);
    let live = true;
    let handle: string | null = null;
    const fresh = latest.current.again !== again;
    latest.current.again = again;
    void client.call('canvases.open', { sessionId, canvas: canvas.key }, OPEN_CALL).then(
      (opened) => {
        if (!live) return void client.call('canvases.close', { handle: opened.handle }).catch(() => {});
        handle = opened.handle;
        handleNow.current = handle;
        line.use({ client, handle });
        setProblem(null);
        const before = latest.current.page;
        if (!fresh && before && before.origin === opened.origin) return;
        line.clear();
        setShown(false);
        setNotice(null);
        setLink(null);
        setPage({ origin: opened.origin, path: opened.path, n: (before?.n ?? 0) + 1 });
      },
      (error: Error & { code?: string }) => {
        // The connection dropped: it is asked again over the next one.
        if (!live || error.code === 'DISCONNECTED') return;
        setPage(null);
        setProblem(canvasProblem(error, canvas.name, computer));
      },
    );
    return () => {
      live = false;
      line.use(null);
      handleNow.current = null;
      if (handle) void client.call('canvases.close', { handle }).catch(() => {});
    };
  }, [client, sessionId, canvas.key, again]);

  // Trusted, started or given its project on the computer meanwhile: it opens by itself then.
  const standing = there && `${there.trusted} ${there.held} ${there.needsProject}`;
  const stood = useRef(standing);
  useEffect(() => {
    if (stood.current === standing) return;
    stood.current = standing;
    if (problem && !problem.retry && there?.trusted && !there.held && !there.needsProject) setAgain((n) => n + 1);
  }, [standing, problem]);

  // In the commit that puts the frame in the page, so its `ready` is never missed.
  const n = page?.n;
  useLayoutEffect(() => {
    if (n === undefined) return;
    let ready = false;
    const post = (message: AppSays) => frame.current?.contentWindow?.postMessage(message, '*');
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = saidByFrame(event.data);
      switch (message?.type) {
        case 'ready': {
          // Once: a second one would be a page that went back to its start by itself.
          if (ready) return;
          ready = true;
          const { origin, path } = latest.current.page!;
          return post({ type: 'start', origin, path, ...themeOf() });
        }
        case 'ask':
          return void line.ask(message);
        case 'cancel':
          return line.cancel(message.id);
        case 'shown':
          return setShown(true);
        case 'failed':
          setPage(null);
          return setProblem(canvasProblem({ message: message.message }, canvas.name, computer));
        case 'link':
          return setLink(canvasLink(message.url, location.origin));
        case 'notice':
          return setNotice({ notice: message.notice, detail: message.detail });
      }
    };
    const repaint = () => {
      setMode(modeNow());
      if (ready) post({ type: 'theme', ...themeOf() });
    };
    window.addEventListener('message', onMessage);
    // A computer's theme goes on <html>'s style, and Appearance on its data-mode (lib/themeApply.ts).
    const observer = new MutationObserver(repaint);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-mode'] });
    const off = subscribeMode(repaint);
    return () => {
      window.removeEventListener('message', onMessage);
      observer.disconnect();
      off();
    };
  }, [n]);
  useEffect(() => () => line.clear(), []);

  const ended = page && client ? canvasEnded(there, computer) : null;
  const reload = () => {
    setProblem(null);
    setAgain((k) => k + 1);
  };
  const state = problem ? 'problem' : shown ? 'shown' : 'opening';
  return (
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={canvas.name}
      tabIndex={-1}
      className="fixed inset-0 z-40 flex flex-col bg-bg pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] outline-none"
      style={keyboard ? { top: keyboard.top, height: keyboard.height, bottom: 'auto' } : undefined}
      data-remote-canvas={canvas.id}
      data-remote-canvas-state={state}
    >
      <header className="safe-top flex shrink-0 items-center gap-1 border-b border-border bg-bg px-2 pb-2">
        <RoundButton aria-label={`Back to ${chat}`} title={`Back to ${chat}`} onClick={onClose} data-remote-canvas-back>
          <ChevronLeft aria-hidden />
        </RoundButton>
        <div className="min-w-0 flex-1 pl-1">
          <h1 className="truncate text-body font-semibold">{canvas.name}</h1>
          <p className="truncate text-meta text-muted">{canvas.project ? `${canvas.project} · runs on ${computer}` : `Runs on ${computer}`}</p>
        </div>
        <RoundButton aria-label="Reload" title="Reload" onClick={reload} disabled={!client} data-remote-canvas-reload>
          <RotateCw aria-hidden />
        </RoundButton>
      </header>
      {!client && page && (
        <Strip hook="offline">
          <LoaderCircle className="size-4 shrink-0 animate-spin text-muted motion-reduce:animate-none" aria-hidden />
          <span className="min-w-0 flex-1">{`Waiting for ${computer}. This is what it showed last.`}</span>
        </Strip>
      )}
      {ended && (
        <Strip hook="ended">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{ended.line}</span>
          {ended.retry && (
            <Button size="md" onClick={reload}>
              Open again
            </Button>
          )}
        </Strip>
      )}
      {notice && !ended && page && (
        <Strip hook="notice" onClose={() => setNotice(null)}>
          <span className="line-clamp-3 min-w-0 flex-1 [overflow-wrap:anywhere]">{canvasNoticeLine(notice.notice, notice.detail, computer)}</span>
        </Strip>
      )}
      <div className="relative min-h-0 flex-1">
        {page && (
          <iframe
            key={page.n}
            ref={frame}
            src={FRAME_URL}
            sandbox="allow-scripts allow-forms"
            title={canvas.name}
            referrerPolicy="no-referrer"
            style={{ colorScheme: mode }}
            className={`absolute inset-0 size-full border-0 ${shown ? '' : 'opacity-0'}`}
            data-remote-canvas-frame
          />
        )}
        {state !== 'shown' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center" role="status" data-remote-canvas-message>
            {problem ? (
              <>
                <PanelsTopLeft className="size-7 text-faint" aria-hidden />
                <h2 className="text-title font-semibold [overflow-wrap:anywhere]">{problem.title}</h2>
                <p className="max-w-sm text-ui text-muted [overflow-wrap:anywhere]">{problem.line}</p>
                {problem.retry && (
                  <Button onClick={reload} disabled={!client}>
                    Try again
                  </Button>
                )}
              </>
            ) : (
              <>
                <LoaderCircle className="size-6 animate-spin text-muted motion-reduce:animate-none" aria-hidden />
                <p className="text-ui text-muted">{client ? `Opening ${canvas.name}…` : `${computer} isn’t connected. This canvas opens once it is back.`}</p>
              </>
            )}
          </div>
        )}
      </div>
      <ToastHost level="overlay" />
      {link && (
        <div className="flex shrink-0 items-center gap-2 border-t border-border bg-card px-3 py-2" role="status" data-remote-canvas-link={link.url}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-ui font-semibold">{`Open ${link.label}?`}</span>
            <span className="block truncate text-meta text-muted">{link.url}</span>
          </span>
          <a href={link.url} target="_blank" rel="noopener noreferrer" onClick={() => setLink(null)} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-4 text-ui font-semibold text-on-accent pointer-fine:min-h-8">
            <ExternalLink className="size-4" aria-hidden />
            Open
          </a>
          <button type="button" onClick={() => setLink(null)} aria-label="Don’t open it" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted active:bg-selected pointer-fine:size-8">
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
      {!keyboard && <div aria-hidden className="h-[env(safe-area-inset-bottom)] shrink-0" />}
      {send && <CanvasSendSheet key={send.askId} ask={send} onAnswer={answerSend} />}
    </div>
  );
}

function Strip({ children, onClose, hook }: { children: ReactNode; onClose?: () => void; hook: string }) {
  return (
    <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-sidebar px-3 py-1.5 text-ui" role="status" data-remote-canvas-strip={hook}>
      {children}
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className="-mr-2 grid size-11 shrink-0 place-items-center rounded-lg text-muted active:bg-selected pointer-fine:size-8">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
