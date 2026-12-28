import { LoaderCircle, MousePointerClick, RefreshCw, ScanEye, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { clockTime, shortUrl, siteOf, type AgentPageInput, type Contract, type RpcClient } from '@seshboard/protocol/client';
import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { useWindowSeen } from '../../state/streamWatch.ts';
import { PanelResizeEdge, PanelSize, sidePanelClass } from '../transcript/PanelSize.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { AgentPagePad } from './AgentPagePad.tsx';
import { callComputer } from './callComputer.ts';
import { NO_CONTROL, pageControl } from './pageControl.ts';

interface AgentPagePanelProps {
  client: RpcClient<Contract>;
  computerId: string;
  sessionId: string;
  /** That computer's name. */
  name: string;
  /** It shows its agents' pages now: connected, and not turned off there. */
  ready: boolean;
  connected: boolean;
  width: number;
  onWidth(width: number): void;
  full: boolean;
  onFull(full: boolean): void;
  onClose(): void;
}

/**
 * The page the agent of a session on another computer has open there (#551), apart from the session's own Browser, whose
 * pages run here. It shows live. Where it can't (an older Seshboard there, a page that isn't drawn), it says why and
 * keeps a picture, with Refresh. Take over makes the picture work as the page: the agent can't use it until you give it back.
 */
export function AgentPagePanel({ client, computerId, sessionId, name, ready, connected, width, onWidth, full, onFull, onClose }: AgentPagePanelProps) {
  /** The last answer: `page` is null while the agent has none open. */
  const [shown, setShown] = useState<{ page: { src: string; url: string } | null; at: number } | null>(null);
  /** Live: every change comes by itself. `off` says why not; its reason is null while the stream is being opened. */
  const [live, setLive] = useState<'on' | { off: string | null }>({ off: null });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** You use the page: the agent's tools are refused there meanwhile. */
  const [{ state: control, lost }, setControl] = useState(NO_CONTROL);
  const send = (input: AgentPageInput) => client.call('computers.pageInput', { computerId, sessionId, input });
  const panel = useRef<HTMLElement>(null);
  /** You give the page back: the text area over the picture goes, and the keys stay in this panel. */
  const leave = () => {
    if (panel.current?.contains(document.activeElement)) panel.current.focus();
    setControl((now) => pageControl(now, 'give-back'));
  };
  const takeOver = () => {
    if (control !== 'off') return;
    // The text area over the picture only takes the focus from here, and not every click brings it (a screen reader's).
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    setControl((now) => pageControl(now, 'ask'));
    send({ control: true }).catch((e: Error) => setControl((now) => pageControl(now, { failed: e.message })));
  };
  const giveBack = () => {
    leave();
    // Without a connection it went back already.
    send({ control: false }).catch(() => {});
  };
  const controlled = useStableCallback((on: boolean) => {
    // Lost, the focus stays where it is: the text area holds on to what you still type (`holdTyping`).
    const { giveBack: back, ...next } = pageControl({ state: control, lost }, { said: on });
    setControl(next);
    if (back) send({ control: false }).catch(() => {});
  });
  const asking = useRef(false);
  /** How many times the page came by itself: an answer to Refresh that was asked for before the last one is older than what shows. */
  const came = useRef(0);
  const refresh = useStableCallback(async () => {
    if (asking.current || !ready) return;
    asking.current = true;
    const before = came.current;
    setBusy(true);
    setError(null);
    try {
      const { picture } = await callComputer(client, computerId, 'browser.picture', { sessionId });
      if (came.current !== before) return;
      setShown({ page: picture && { src: `data:${picture.mimeType};base64,${picture.data}`, url: picture.url }, at: Date.now() });
    } catch (e) {
      if (came.current === before) setError((e as Error).message);
    } finally {
      asking.current = false;
      setBusy(false);
    }
  });
  const pictured = useRef(false);
  // Out of sight it stops: the page there is drawn, and its pictures sent, for whoever looks.
  const seen = useWindowSeen();
  useEffect(() => {
    if (!ready || !seen) return;
    const ids = { computerId, sessionId };
    const off = client.on('computers.page', ({ line, ...of }) => {
      if (of.computerId !== computerId || of.sessionId !== sessionId) return;
      if ('page' in line) {
        came.current++;
        pictured.current = line.page !== null;
        setLive('on');
        setError(null);
        setShown({ page: line.page && { src: `data:image/jpeg;base64,${line.page.data}`, url: line.page.url }, at: Date.now() });
        return;
      }
      if ('control' in line) return controlled(line.control);
      setLive({ off: line.stopped });
      // Not live from the start: one picture, as Refresh takes.
      if (line.stopped === null || pictured.current) return;
      pictured.current = true;
      void refresh();
    });
    client.call('computers.watchPage', ids).catch((e: Error) => setLive({ off: e.message }));
    return () => {
      off();
      setLive({ off: null });
      setControl(NO_CONTROL);
      client.call('computers.unwatchPage', ids).catch(() => {});
    };
  }, [client, computerId, sessionId, ready, seen]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role=menu], [role=dialog], [role=alertdialog]')) return;
    event.preventDefault();
    onClose();
  };
  const page = shown?.page ?? null;
  const stopped = live === 'on' ? null : live.off;
  return (
    <aside ref={panel} aria-label={`The agent's page on ${name}`} tabIndex={-1} onKeyDown={onKeyDown} className={sidePanelClass(full)} style={full ? undefined : { width }} data-agent-page-panel={live === 'on' ? 'live' : ''}>
      {!full && <PanelResizeEdge width={width} onWidth={onWidth} label="Agent's page panel width" />}
      <header className="@container/toolbar flex shrink-0 items-start gap-1 px-3 pt-2.5 pb-2">
        <ScanEye size={16} aria-hidden className="mt-0.5 mr-1 shrink-0 text-remote" />
        <div className="grid min-w-0 flex-1">
          <h2 className="truncate text-ui font-semibold text-text">Agent's page</h2>
          <span className="truncate text-meta text-muted" data-agent-page-at>
            {live === 'on' && shown ? `Live, last change ${clockTime(shown.at, Date.now())}, on ${name}` : shown ? `From ${clockTime(shown.at, Date.now())}, on ${name}` : ready && !stopped ? `Connecting to ${name}…` : `On ${name}`}
          </span>
        </div>
        {/* Live needs no Refresh. */}
        {live !== 'on' && <Button variant="quiet" size="sm" icon={busy ? <LoaderCircle size={13} aria-hidden className="animate-spin" /> : <RefreshCw size={13} aria-hidden />} aria-busy={busy || undefined} disabled={!ready} onClick={() => void refresh()} data-agent-page-refresh>
          {busy ? 'Taking a picture…' : 'Refresh'}
        </Button>}
        {live === 'on' && page && control !== 'on' && (
          <Button variant="secondary" size="sm" icon={control === 'asking' ? <LoaderCircle size={13} aria-hidden className="animate-spin" /> : <MousePointerClick size={13} aria-hidden />} aria-busy={control === 'asking' || undefined} data-tooltip="Click and type in the page yourself. The agent can't use it meanwhile." onClick={takeOver} data-agent-page-take-over>
            {control === 'asking' ? 'Taking over…' : 'Take over'}
          </Button>
        )}
        <PanelSize full={full} onChange={onFull} />
        <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} aria-label="Close the agent's page" onClick={onClose} data-agent-page-close />
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3">
        {!ready && <Notice>{connected ? `${name} has not said yet whether it shows this computer its agents' pages.` : `${name} is not connected.`}</Notice>}
        {ready && stopped && <Notice data-agent-page-stopped>{`Not live: ${stopped}`}</Notice>}
        {control === 'on' && (
          <Notice icon={<MousePointerClick size={13} aria-hidden className="text-remote" />} actions={<Button variant="secondary" size="sm" shortcut="agent-page.give-back" onClick={giveBack} data-agent-page-give-back>Give back</Button>} data-agent-page-control>
            You use this page. The agent can't until you give it back.
          </Notice>
        )}
        {lost && control === 'off' && (
          <Notice onDismiss={() => setControl(NO_CONTROL)} data-agent-page-lost>
            {lost}
          </Notice>
        )}
        {ready && error && error !== stopped && (
          <Notice tone="error" data-agent-page-error>
            {`No new picture: ${error}`}
          </Notice>
        )}
        {shown && !page && <Notice data-agent-page-empty>{live === 'on' ? 'The agent has no page open in this session. One it opens shows here.' : 'The agent has no page open in this session. Refresh once it opened one.'}</Notice>}
        {page && (
          <>
            <p className="truncate font-mono text-meta text-muted select-text" data-tooltip={page.url} data-agent-page-url>
              {shortUrl(page.url)}
            </p>
            <div className={`relative ${control === 'on' && live === 'on' ? 'rounded-lg ring-2 ring-remote/50 focus-within:ring-remote' : ''}`}>
              <img src={page.src} alt={`The page the agent has open on ${name}: ${shortUrl(page.url)}`} className="h-auto w-full rounded-lg" data-agent-page-picture />
              {control === 'on' && live === 'on' && <AgentPagePad label={`The page on ${name}. What you type and click goes there. ${formatKeys(keysFor('agent-page.give-back'))} gives it back.`} onAct={(act) => void send({ ...act, site: siteOf(page.url) }).catch(() => {})} onGiveBack={giveBack} />}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
