import { LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MutableRefObject, type PointerEvent } from 'react';
import type { Simulator, SimulatorButton } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useSimulators } from '../../state/simulatorStore.ts';
import { useWindowSeen } from '../../state/streamWatch.ts';
import { toast } from '../../state/toastStore.ts';
import { isAppShortcut } from './appShortcut.ts';
import { DeviceFrame } from './DeviceFrame.tsx';
import { createInputQueue, type InputQueue } from './inputQueue.ts';
import { createRefresher, type Refresher } from './refreshPacing.ts';
import { gestureOf } from './screenPoint.ts';
import { helperProgressLine } from './simulatorView.ts';
import { keyOf, typedText } from './typeBuffer.ts';

/** The last picture the engine sent, as the engine gave it: what Screenshot to message attaches. */
export interface SimulatorShot {
  png: string;
  width: number;
  height: number;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What the panel's buttons use of the screen: its input queue, so a button press keeps its place among taps and typing. */
export interface SimulatorControl {
  press(button: SimulatorButton): void;
}

/**
 * A booted simulator's screen as a picture you can use: a click taps, a drag swipes, and typing while it has the focus
 * types into the simulator. The picture is a screenshot, asked for once a second while the panel is on screen, and
 * after each input or change (`createRefresher`); a hidden panel never mounts this, and a hidden window pauses it.
 * Phase 1 shows still pictures, not live video.
 */
export function SimulatorScreen({ simulator, shotRef, controlRef }: { simulator: Simulator; shotRef: MutableRefObject<SimulatorShot | null>; controlRef: MutableRefObject<SimulatorControl | null> }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const seen = useWindowSeen();
  const helperLine = helperProgressLine(useSimulators((s) => s.setup?.helper));
  const id = simulator.id;
  const [picture, setPicture] = useState<{ src: string; width: number; height: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ripple, setRipple] = useState<{ x: number; y: number; n: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const parts = useRef<{ refresher: Refresher; input: InputQueue } | null>(null);
  const down = useRef<{ x: number; y: number; at: number } | null>(null);
  const lastPng = useRef('');

  useEffect(() => {
    if (!client) return;
    let live = true;
    const refresher = createRefresher(async () => {
      try {
        const shot = await client.call('simulator.screenshot', { id });
        if (!live) return;
        shotRef.current = shot;
        setError(null);
        // A screen that did not change is not a new picture to decode.
        if (shot.png === lastPng.current) return;
        lastPng.current = shot.png;
        setPicture({ src: `data:image/png;base64,${shot.png}`, width: shot.width, height: shot.height });
      } catch (e) {
        if (live) setError(messageOf(e));
      }
    });
    // Everything the person does here goes through one queue, so typing, taps and buttons arrive in the order they were made.
    const done = () => refresher.request();
    const input = createInputQueue(
      {
        text: (text) => client.call('simulator.type', { id, text }).then(done),
        key: (key) => client.call('simulator.key', { id, key }).then(done),
        tap: (at) => client.call('simulator.tap', { id, at }).then(done),
        swipe: (from, to, durationMs) => client.call('simulator.swipe', { id, from, to, durationMs }).then(done),
        press: (button) => client.call('simulator.press', { id, button }).then(done),
      },
      (e) => toast(`Couldn't send that to the simulator: ${messageOf(e)}`, { tone: 'error' }),
    );
    // Something changed the screen (an input here, in another window, or the agent's): a new picture soon.
    const off = useSimulators.subscribe((state, previous) => {
      if (state.screen !== previous.screen && state.screen?.id === id) refresher.request();
    });
    parts.current = { refresher, input };
    controlRef.current = { press: (button) => input.press(button) };
    return () => {
      live = false;
      off();
      refresher.dispose();
      // Text typed just before the panel closed still goes.
      input.dispose();
      parts.current = null;
      controlRef.current = null;
      shotRef.current = null;
    };
  }, [client, id, shotRef, controlRef]);

  // The window hidden or minimised: nothing is asked for until it is seen again.
  useEffect(() => parts.current?.refresher.setActive(seen), [seen, client, id]);

  const place = (event: PointerEvent) => {
    const rect = boxRef.current!.getBoundingClientRect();
    return { rect, x: event.clientX - rect.left, y: event.clientY - rect.top, at: performance.now() };
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !picture) return;
    const { x, y, at } = place(event);
    down.current = { x, y, at };
    event.currentTarget.setPointerCapture(event.pointerId);
    boxRef.current?.focus({ preventScroll: true });
  };
  const onPointerUp = (event: PointerEvent) => {
    const start = down.current;
    down.current = null;
    if (!start || !picture) return;
    const end = place(event);
    const gesture = gestureOf({ width: end.rect.width, height: end.rect.height }, picture, start, end);
    if (!gesture) return;
    if (gesture.kind === 'tap') {
      setRipple((r) => ({ x: start.x, y: start.y, n: (r?.n ?? 0) + 1 }));
      parts.current?.input.tap(gesture.at);
    } else {
      parts.current?.input.swipe(gesture.from, gesture.to, gesture.durationMs);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (isAppShortcut(event)) return;
    // Backspace, Enter, Tab, Escape and the arrows are the simulator's keys here; what was typed goes first.
    const key = keyOf(event);
    if (key !== null) {
      event.preventDefault();
      event.stopPropagation();
      parts.current?.input.key(key);
      return;
    }
    const text = typedText(event);
    if (text === null) return;
    // Typed text is the simulator's, not a one-key shortcut's of the app.
    event.preventDefault();
    event.stopPropagation();
    parts.current?.input.text(text);
  };
  const onPaste = (event: ClipboardEvent) => {
    const text = event.clipboardData.getData('text');
    if (!text) return;
    event.preventDefault();
    parts.current?.input.text(text);
  };

  return (
    <div className="flex min-h-0 flex-1 p-3" data-simulator-body="screen">
      <DeviceFrame simulator={simulator} picture={picture}>
      <div
        ref={boxRef}
        role="application"
        aria-label={`${simulator.name} screen. Click to tap, drag to swipe, type to enter text.`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (down.current = null)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => parts.current?.input.flush()}
        className="relative size-full min-h-0 min-w-0 cursor-pointer touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        data-simulator-screen={id}
      >
        {picture ? (
          <img src={picture.src} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full object-contain select-none" data-simulator-picture data-simulator-size={`${picture.width}x${picture.height}`} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-ui text-muted" role="status" data-simulator-waiting>
            <LoaderCircle size={14} className="animate-spin" aria-hidden />
            {helperLine ?? 'Waiting for the screen…'}
          </div>
        )}
        {ripple && (
          <span
            key={ripple.n}
            aria-hidden
            onAnimationEnd={() => setRipple(null)}
            className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-accent/50 [animation-duration:450ms] [animation-iteration-count:1] motion-reduce:hidden"
            style={{ left: ripple.x, top: ripple.y }}
            data-simulator-tap
          />
        )}
        {error && (
          <p role="alert" className="absolute inset-x-0 bottom-0 rounded-b-md bg-error/10 px-2 py-1.5 text-meta text-error select-text" data-simulator-error>
            {error}
          </p>
        )}
      </div>
      </DeviceFrame>
    </div>
  );
}
