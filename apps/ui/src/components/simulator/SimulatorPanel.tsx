import { ArrowLeft, Camera, Ellipsis, House, LoaderCircle, Lock, Power, RotateCcw, RotateCw, Smartphone, X } from 'lucide-react';
import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { addSimulatorShotToMessage, bootSimulator, rotateSimulator, shutDownSimulator, takeBackSimulator } from '../../state/simulatorActions.ts';
import { loadSimulators, useSimulatorList, useSimulators } from '../../state/simulatorStore.ts';
import { Menu } from '../Menu.tsx';
import { PanelResizeEdge, PanelSize, sidePanelClass } from '../transcript/PanelSize.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Select } from '../ui/Select.tsx';
import { SimulatorChoose } from './SimulatorChoose.tsx';
import { SimulatorScreen, type SimulatorControl, type SimulatorShot } from './SimulatorScreen.tsx';
import type { StreamMode } from './streamMode.ts';
import { chooseSimulator, heldByOther, heldByPerson, panelBody, simulatorLabel } from './simulatorView.ts';

interface SimulatorPanelProps {
  sessionId: string;
  width: number;
  onWidth(width: number): void;
  /** Full: the panel takes the whole session area (`useRightPanel().full`). */
  full?: boolean;
  onFull?(full: boolean): void;
  onClose(): void;
}

const STATE_HINT = { booting: 'Booting…', 'shutting-down': 'Shutting down…' } as const;

/** The header's mark for what the screen shows, and its tooltip. */
const MODE_MARK: Record<StreamMode, { label: string; tip: string }> = {
  live: { label: 'Live', tip: 'Live video from SimDeck' },
  connecting: { label: 'Pictures', tip: 'Still pictures while the live video connects' },
  failed: { label: 'Pictures', tip: 'Still pictures: the live video stopped' },
  pictures: { label: 'Pictures', tip: "Still pictures: SimDeck isn't running" },
};

/**
 * The Simulator panel on the right of a session (a tab beside Changes, Ask and the browser): an iOS Simulator or an
 * Android emulator as live video (or still pictures without SimDeck) you can tap, swipe and type into, while the session's agent can use it too. With none
 * booted it lists them to boot, and what this computer is missing. See docs/simulator.md.
 */
export function SimulatorPanel({ sessionId, width, onWidth, full = false, onFull, onClose }: SimulatorPanelProps) {
  useSimulatorList();
  const simulators = useSimulators((s) => s.simulators);
  const setup = useSimulators((s) => s.setup);
  const error = useSimulators((s) => s.error);
  const starting = useSimulators((s) => s.starting);
  const picked = useSimulators((s) => s.picked.get(sessionId));
  const simulator = chooseSimulator(simulators, picked, sessionId);
  const body = panelBody(simulator);
  const other = heldByOther(simulator, sessionId);
  const shotRef = useRef<SimulatorShot | null>(null);
  // The last picture on its side: where a rotation starts when the panel never rotated this simulator.
  const wideNow = () => !!shotRef.current && shotRef.current.width > shotRef.current.height;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const controlRef = useRef<SimulatorControl | null>(null);
  const [takingBack, setTakingBack] = useState(false);
  const shuttingDown = simulator?.busy === 'shutting-down';
  // Turning the simulator is SimDeck's: without it the engine refuses.
  const canRotate = useSimulators((s) => s.setup?.helper.status) === 'running';
  const [stream, setStream] = useState<{ mode: StreamMode; error: string | null }>({ mode: 'pictures', error: null });
  const onMode = useCallback((mode: StreamMode, error: string | null) => setStream((was) => (was.mode === mode && was.error === error ? was : { mode, error })), []);

  // The buttons join the screen's queue, so a press keeps its place among taps and typing.
  const press = (button: 'home' | 'back' | 'lock') => controlRef.current?.press(button);

  const onPanelKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    if (event.defaultPrevented || document.querySelector('[role=menu], [role=dialog], [role=alertdialog], [role=listbox]')) return;
    event.preventDefault();
    onClose();
  };

  return (
    <aside aria-label="Simulator" tabIndex={-1} onKeyDown={onPanelKey} className={sidePanelClass(full)} style={full ? undefined : { width }} data-simulator-panel data-simulator-body-kind={body}>
      {!full && <PanelResizeEdge width={width} onWidth={onWidth} label="Simulator panel width" />}
      <div className="@container/toolbar shrink-0">
        <header className="flex items-center gap-2 px-3 pt-2.5 pb-1.5">
          <Smartphone size={16} aria-hidden className="shrink-0 text-accent-ink" />
          <div className="min-w-0 flex-1">
            {simulators.length > 0 ? (
              <Select
                label="Simulator"
                value={simulator?.id ?? ''}
                placeholder="Pick a simulator"
                options={simulators.map((s) => ({ value: s.id, label: simulatorLabel(s), hint: s.busy ? STATE_HINT[s.busy] : s.booted ? 'Booted' : undefined }))}
                onChange={(id) => useSimulators.getState().pick(sessionId, id)}
                menuWidth={260}
                className="h-7 max-w-full px-1.5 text-ui font-semibold text-text"
                dataAttrs={{ 'data-simulator-picker': true }}
              />
            ) : (
              <h2 className="truncate text-ui font-semibold text-text">Simulator</h2>
            )}
          </div>
          {body === 'screen' && simulator && (
            <span className="shrink-0 px-1 text-meta text-muted" data-tooltip={MODE_MARK[stream.mode].tip} data-simulator-mode={stream.mode}>
              {MODE_MARK[stream.mode].label}
            </span>
          )}
          {onFull && <PanelSize full={full} onChange={onFull} />}
          <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} aria-label="Close simulator" onClick={onClose} data-simulator-close />
        </header>
        {body === 'screen' && simulator && (
          <div className="flex items-center gap-0.5 px-2.5 pb-2" role="toolbar" aria-label="Simulator" data-simulator-toolbar>
            <Button variant="quiet" size="sm" icon={<House size={14} aria-hidden />} aria-label="Home" onClick={() => press('home')} data-simulator-home>
              <span className="@max-[420px]/toolbar:hidden">Home</span>
            </Button>
            {simulator.platform === 'android' && (
              <Button variant="quiet" size="sm" icon={<ArrowLeft size={14} aria-hidden />} aria-label="Back" onClick={() => press('back')} data-simulator-back>
                <span className="@max-[420px]/toolbar:hidden">Back</span>
              </Button>
            )}
            <Button variant="quiet" size="sm" icon={<Camera size={14} aria-hidden />} aria-label="Screenshot to message" onClick={() => addSimulatorShotToMessage(sessionId, simulator.name, shotRef.current?.png ?? null)} data-simulator-screenshot>
              <span className="@max-[560px]/toolbar:hidden">Screenshot to message</span>
            </Button>
            <Button
              ref={menuButton}
              variant="quiet"
              size="sm"
              iconOnly
              icon={shuttingDown ? <LoaderCircle size={14} className="animate-spin" aria-hidden /> : <Ellipsis size={14} aria-hidden />}
              aria-label="More for the simulator"
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              aria-busy={shuttingDown || undefined}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setMenu(menu ? null : { x: rect.left, y: rect.bottom + 4 });
              }}
              className="ml-auto"
              data-simulator-menu
            />
          </div>
        )}
        {body === 'screen' && stream.mode === 'failed' && (
          <div className="flex items-center gap-2 px-3 pb-2 text-meta text-muted" data-simulator-stream-failed>
            <span className="min-w-0 flex-1 truncate" data-tooltip={stream.error ?? undefined}>
              The live video stopped. Showing still pictures.
            </span>
            <Button variant="quiet" size="sm" onClick={() => controlRef.current?.retryLive()} data-simulator-stream-retry>
              Retry
            </Button>
          </div>
        )}
        {heldByPerson(simulator) && (
          <p className="px-3 pb-2 text-meta text-muted" data-simulator-person-hold>
            Agents wait while you use it.
          </p>
        )}
        {other && simulator && (
          <div className="px-3 pb-2">
            <Notice
              tone="info"
              actions={
                <Button
                  size="sm"
                  disabled={takingBack}
                  aria-busy={takingBack || undefined}
                  icon={takingBack ? <LoaderCircle size={12} className="animate-spin" aria-hidden /> : undefined}
                  onClick={() => {
                    setTakingBack(true);
                    void takeBackSimulator(simulator.id).finally(() => setTakingBack(false));
                  }}
                  data-simulator-take-back
                >
                  {takingBack ? 'Taking back…' : 'Take back'}
                </Button>
              }
              data-simulator-held-by={other.sessionId}
            >
              In use by {other.title || 'another session'}
            </Notice>
          </div>
        )}
      </div>
      {body === 'screen' && simulator ? (
        <SimulatorScreen key={simulator.id} simulator={simulator} shotRef={shotRef} controlRef={controlRef} onMode={onMode} />
      ) : body === 'booting' && simulator ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center" role="status" data-simulator-body="booting">
          <LoaderCircle size={18} className="animate-spin text-muted" aria-hidden />
          <p className="text-ui text-text">Booting {simulator.name}…</p>
          <p className="text-meta text-muted">The first boot takes a minute or two.</p>
        </div>
      ) : (
        <SimulatorChoose
          simulators={simulators}
          setup={setup}
          error={error}
          starting={starting}
          onBoot={(id) => void bootSimulator(id, sessionId, { quiet: true })}
          onShow={(id) => useSimulators.getState().pick(sessionId, id)}
          onRetry={() => void loadSimulators()}
        />
      )}
      {menu && simulator && (
        <Menu
          x={menu.x}
          y={menu.y}
          width={200}
          label="Simulator menu"
          anchor={menuButton}
          entries={[
            { label: 'Rotate left', icon: <RotateCcw size={13} aria-hidden />, ...(canRotate ? {} : { disabledReason: 'Needs SimDeck, which is not running' }), data: { 'data-simulator-rotate': 'left' }, onSelect: () => void rotateSimulator(simulator.id, 'left', wideNow()) },
            { label: 'Rotate right', icon: <RotateCw size={13} aria-hidden />, ...(canRotate ? {} : { disabledReason: 'Needs SimDeck, which is not running' }), data: { 'data-simulator-rotate': 'right' }, onSelect: () => void rotateSimulator(simulator.id, 'right', wideNow()) },
            { label: 'Lock', icon: <Lock size={13} aria-hidden />, data: { 'data-simulator-lock': true }, onSelect: () => press('lock') },
            { label: 'Shut down', icon: <Power size={13} aria-hidden />, disabled: shuttingDown, data: { 'data-simulator-shutdown': true }, onSelect: () => void shutDownSimulator(simulator.id) },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </aside>
  );
}
