import { LoaderCircle } from 'lucide-react';
import { useEffect, useReducer, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MutableRefObject, type PointerEvent } from 'react';
import type { Simulator, SimulatorButton } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useSimulatorFrame } from '../../state/simulatorFrameStore.ts';
import { useSimulators } from '../../state/simulatorStore.ts';
import { useWindowSeen } from '../../state/streamWatch.ts';
import { toast } from '../../state/toastStore.ts';
import { isAppShortcut } from './appShortcut.ts';
import { DeviceFrame } from './DeviceFrame.tsx';
import { turnedSize, uprightPoint } from './deviceFrame.ts';
import { createInputQueue, type InputQueue } from './inputQueue.ts';
import { buttonMessage, CHANNEL_KEY_MS, channelKeys, createFrameCoalescer, createThrottle, heldAfter, keyMessage, releaseMessage, settleDelay, touchMessage, touchPoint, type ChannelMessage, type FrameCoalescer, type TouchPhase } from './liveInput.ts';
import { canStream, openLiveStream, type LiveStream } from './liveStream.ts';
import { createRefresher, type Refresher } from './refreshPacing.ts';
import { gestureOf, TAP_SLOP, type ScreenPoint, type Size } from './screenPoint.ts';
import { helperProgressLine } from './simulatorView.ts';
import { INITIAL_STREAM, openConnection, streamStep, type StreamMode } from './streamMode.ts';
import { keyOf, typedText } from './typeBuffer.ts';

/** The last picture the engine sent, as the engine gave it: what Screenshot to message attaches. */
export interface SimulatorShot {
  png: string;
  width: number;
  height: number;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => (ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

/** What the panel's buttons use of the screen: its input queue, so a button press keeps its place among taps and typing. */
export interface SimulatorControl {
  press(button: SimulatorButton): void;
  /** Tries the live video again after it failed. */
  retryLive(): void;
}

/**
 * The last picture as a `SimulatorShot`, read from the live video at the moment it is read: Screenshot to message takes
 * the frame on screen. Before the video has a frame, the last still picture.
 */
function videoShot(video: HTMLVideoElement, still: () => SimulatorShot | null): SimulatorShot {
  const grab = (): SimulatorShot | null => {
    if (!(video.videoWidth > 0 && video.videoHeight > 0)) return still();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      const png = canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
      return png ? { png, width: canvas.width, height: canvas.height } : still();
    } catch {
      return still();
    }
  };
  return {
    get png() {
      return grab()?.png ?? '';
    },
    get width() {
      return video.videoWidth || still()?.width || 0;
    },
    get height() {
      return video.videoHeight || still()?.height || 0;
    },
  };
}

/**
 * A booted simulator's screen as a picture you can use: a click taps, a drag swipes, and typing while it has the focus
 * types into the simulator. With SimDeck running it is SimDeck's live video (`openLiveStream`), and taps and drags go
 * as touches over its data channel; otherwise, or when the stream fails, it is a screenshot, asked for once a second
 * while the panel is on screen, and after each input or change (`createRefresher`). A hidden panel never mounts this,
 * and a hidden window pauses it and closes the stream.
 */
export function SimulatorScreen({
  simulator,
  shotRef,
  controlRef,
  onMode,
}: {
  simulator: Simulator;
  shotRef: MutableRefObject<SimulatorShot | null>;
  controlRef: MutableRefObject<SimulatorControl | null>;
  /** Whether it shows live video or still pictures, for the panel's header. */
  onMode?(mode: StreamMode, error: string | null): void;
}) {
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
  const down = useRef<{ x: number; y: number; at: number; live: boolean; pointerId: number } | null>(null);
  const lastPng = useRef('');
  const lastShot = useRef<SimulatorShot | null>(null);
  const helperRunning = useSimulators((s) => s.setup?.helper.status === 'running');
  const [stream, dispatch] = useReducer(streamStep, INITIAL_STREAM);
  const live = stream.mode === 'live';
  // SimDeck's live video stays upright when the simulator turns (the app is drawn on its side in it), while its
  // screenshots turn: so the panel turns the live view by the turns it made, and never a picture. A picture on its side
  // shows without the upright bezel.
  const panelTurns = useSimulatorFrame((s) => s.turns.get(id)) ?? 0;
  // SimDeck's Android Rotate right turns the screen the other way round from iOS's, and Android takes input on the
  // screen as it is turned now, iOS on the upright one.
  const turns = live ? (simulator.platform === 'android' ? (4 - panelTurns) % 4 : panelTurns) : 0;
  const inputTurns = simulator.platform === 'android' ? 0 : turns;
  const sideways = !live && !!picture && picture.width > picture.height;
  const liveRef = useRef(false);
  liveRef.current = live;
  const attempt = openConnection(stream);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<LiveStream | null>(null);
  const [videoSize, setVideoSize] = useState<Size | null>(null);
  // SimDeck replaces this screen's old stream when the same client offers again (a retry, shown again).
  const [clientId] = useState(() => `seshboard-${crypto.randomUUID()}`);
  const moves = useRef<FrameCoalescer<ScreenPoint> | null>(null);
  /** The touch SimDeck holds down, as far as the panel sent it: let go of it when a channel closes or opens mid-drag. */
  const heldTouch = useRef<ScreenPoint | null>(null);
  const platform = simulator.platform;

  useEffect(() => {
    if (!client) return;
    let mounted = true;
    const refresher = createRefresher(async () => {
      try {
        const shot = await client.call('simulator.screenshot', { id });
        if (!mounted) return;
        lastShot.current = shot;
        // While the video shows, Screenshot to message takes its frame instead.
        if (!liveRef.current) shotRef.current = shot;
        setError(null);
        // A screen that did not change is not a new picture to decode.
        if (shot.png === lastPng.current) return;
        lastPng.current = shot.png;
        setPicture({ src: `data:image/png;base64,${shot.png}`, width: shot.width, height: shot.height });
      } catch (e) {
        if (mounted) setError(messageOf(e));
      }
    });
    // Everything the person does here goes through one queue, so typing, taps and buttons arrive in the order they were made.
    // While the live video's channel is open, touches go over it, and on iOS keys and Home too, in their place in the
    // queue; text, Back and Lock have no message there and stay requests. SimDeck runs channel messages after the send
    // returns, so a request that follows one waits a moment for it (`liveInput.ts`).
    const done = () => refresher.request();
    const renewHold = createThrottle();
    const keysOnChannel = channelKeys(platform);
    let lastChannelAt = -Infinity;
    const channel = (message: ChannelMessage | null): boolean => {
      if (!message || !streamRef.current?.send(message)) return false;
      lastChannelAt = performance.now();
      // The channel skips the engine: tell it the person still uses the simulator, once per burst.
      if (renewHold(lastChannelAt)) void client.call('simulator.panelInput', { id }).catch(() => {});
      return true;
    };
    const rest = (call: () => Promise<unknown>) => sleep(settleDelay(lastChannelAt, performance.now())).then(call).then(done);
    const input = createInputQueue(
      {
        text: (text) => rest(() => client.call('simulator.type', { id, text })),
        // A channel key holds the queue a moment, so a held key can't flood SimDeck: the queue's cap drops the rest.
        key: (key) => (keysOnChannel && channel(keyMessage(key)) ? sleep(CHANNEL_KEY_MS).then(done) : rest(() => client.call('simulator.key', { id, key }))),
        tap: (at) => rest(() => client.call('simulator.tap', { id, at })),
        swipe: (from, to, durationMs) => rest(() => client.call('simulator.swipe', { id, from, to, durationMs })),
        press: (button) => (keysOnChannel && channel(buttonMessage(button)) ? Promise.resolve().then(done) : rest(() => client.call('simulator.press', { id, button }))),
        // A touch with the stream gone has nowhere to go: the next press is a tap on the picture.
        touch: (at, phase) => {
          heldTouch.current = heldAfter(heldTouch.current, at, phase, channel(touchMessage(at, phase)));
          return Promise.resolve();
        },
      },
      (e) => toast(`Couldn't send that to the simulator: ${messageOf(e)}`, { tone: 'error' }),
    );
    // Something changed the screen (an input here, in another window, or the agent's): a new picture soon.
    const off = useSimulators.subscribe((state, previous) => {
      if (state.screen !== previous.screen && state.screen?.id === id) refresher.request();
    });
    moves.current = createFrameCoalescer<ScreenPoint>((at) => input.touch(at, 'moved'), requestAnimationFrame, cancelAnimationFrame);
    parts.current = { refresher, input };
    controlRef.current = { press: (button) => input.press(button), retryLive: () => dispatch({ type: 'retry' }) };
    return () => {
      mounted = false;
      off();
      moves.current?.drop();
      moves.current = null;
      refresher.dispose();
      // Text typed just before the panel closed still goes.
      input.dispose();
      parts.current = null;
      controlRef.current = null;
      shotRef.current = null;
    };
  }, [client, id, platform, shotRef, controlRef]);

  // The window hidden or minimised: nothing is asked for until it is seen again. The live video needs no pictures.
  useEffect(() => parts.current?.refresher.setActive(seen && !live), [seen, live, client, id]);

  // The live view is wanted while SimDeck runs and the window can be seen; hidden, the stream closes.
  const wantLive = !!client && helperRunning && seen && canStream();
  useEffect(() => dispatch({ type: 'want', want: wantLive }), [wantLive]);

  useEffect(() => onMode?.(stream.mode, stream.error), [onMode, stream.mode, stream.error]);
  useEffect(() => () => onMode?.('pictures', null), [onMode]);

  // One peer connection per attempt; connecting and live share it, so going live keeps it open.
  useEffect(() => {
    const video = videoRef.current;
    if (!attempt || !client || !video) return;
    const handle = openLiveStream({
      video,
      offer: (sdp) => {
        const box = boxRef.current;
        return client.call('simulator.stream.offer', { id, sdp, width: box?.clientWidth ?? 0, height: box?.clientHeight ?? 0, clientId });
      },
      onLive: () => dispatch({ type: 'live', connection: attempt, at: performance.now() }),
      onSize: (size) => setVideoSize((was) => (was?.width === size.width && was.height === size.height ? was : size)),
      onFail: (error) => dispatch({ type: 'failed', connection: attempt, error, at: performance.now() }),
      // A touch still down when a channel goes, or left down by the last one, is let go where it was.
      onOpen: (send) => {
        const release = releaseMessage(heldTouch.current);
        if (release && send(release)) heldTouch.current = null;
      },
      beforeClose: (send) => {
        const release = releaseMessage(heldTouch.current);
        if (release && send(release)) heldTouch.current = null;
      },
    });
    streamRef.current = handle;
    return () => {
      handle.close();
      if (streamRef.current === handle) streamRef.current = null;
    };
  }, [attempt, client, id, clientId]);

  // Screenshot to message takes the video's frame while it shows, and the last still picture otherwise.
  useEffect(() => {
    const video = videoRef.current;
    if (live && video) shotRef.current = videoShot(video, () => lastShot.current);
    else if (lastShot.current) shotRef.current = lastShot.current;
  }, [live, shotRef]);

  const place = (event: PointerEvent) => {
    const rect = boxRef.current!.getBoundingClientRect();
    return { rect, x: event.clientX - rect.left, y: event.clientY - rect.top, at: performance.now() };
  };
  /** Where a pointer touches the live video, 0 to 1 of the upright screen; once the touch has begun, clamped to its edges. */
  const livePoint = (event: PointerEvent, phase: TouchPhase) => {
    const { rect, x, y } = place(event);
    const point = videoSize ? touchPoint({ width: rect.width, height: rect.height }, turnedSize(videoSize, turns), { x, y }, phase) : null;
    return point && uprightPoint(point, inputTurns);
  };
  /** Where a press shows its ripple: 0 to 1 of the box's own sides, which turn with the device. */
  const rippleAt = (at: { x: number; y: number }, rect: DOMRect) => uprightPoint({ x: at.x / rect.width, y: at.y / rect.height }, turns);
  /** One pointer at a time: a second finger would make one touch that jumps between them. */
  const ours = (event: PointerEvent) => down.current?.pointerId === event.pointerId;
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary || down.current) return;
    const point = live ? livePoint(event, 'began') : null;
    if (live ? !point : !picture) return;
    const { x, y, at } = place(event);
    down.current = { x, y, at, live, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
    boxRef.current?.focus({ preventScroll: true });
    if (point) parts.current?.input.touch(point, 'began');
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!down.current?.live || !ours(event)) return;
    const point = livePoint(event, 'moved');
    if (point) moves.current?.push(point);
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (!ours(event)) return;
    const start = down.current;
    down.current = null;
    if (!start?.live) return;
    moves.current?.drop();
    const point = livePoint(event, 'cancelled');
    if (point) parts.current?.input.touch(point, 'cancelled');
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!ours(event)) return;
    const start = down.current;
    down.current = null;
    if (start?.live) {
      // The last move goes before the end, so the drag ends where the pointer let go.
      moves.current?.flush();
      const end = place(event);
      const point = livePoint(event, 'ended');
      if (point) parts.current?.input.touch(point, 'ended');
      if (Math.hypot(end.x - start.x, end.y - start.y) <= TAP_SLOP) setRipple((r) => ({ ...rippleAt(start, end.rect), n: (r?.n ?? 0) + 1 }));
      return;
    }
    if (!start || !picture) return;
    const end = place(event);
    const gesture = gestureOf({ width: end.rect.width, height: end.rect.height }, turnedSize(picture, turns), start, end);
    if (!gesture) return;
    if (gesture.kind === 'tap') {
      setRipple((r) => ({ ...rippleAt(start, end.rect), n: (r?.n ?? 0) + 1 }));
      parts.current?.input.tap(uprightPoint(gesture.at, inputTurns));
    } else {
      parts.current?.input.swipe(uprightPoint(gesture.from, inputTurns), uprightPoint(gesture.to, inputTurns), gesture.durationMs);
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
      <DeviceFrame simulator={simulator} turns={turns} bare={sideways}>
      <div
        ref={boxRef}
        role="application"
        aria-label={`${simulator.name} screen. Click to tap, drag to swipe, type to enter text.`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => parts.current?.input.flush()}
        className="relative size-full min-h-0 min-w-0 cursor-pointer touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        data-simulator-screen={id}
      >
        {attempt > 0 && (
          // Behind the picture while it connects, so the screen never goes blank waiting for the first frame. Not fully
          // transparent: Chromium may not paint a video no one can see, and then reports no frames.
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            disablePictureInPicture
            className={`pointer-events-none absolute inset-0 size-full object-contain select-none ${live ? '' : 'opacity-[0.01]'}`}
            data-simulator-video
            data-simulator-size={videoSize ? `${videoSize.width}x${videoSize.height}` : undefined}
          />
        )}
        {live ? null : picture ? (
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
            style={{ left: `${ripple.x * 100}%`, top: `${ripple.y * 100}%` }}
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
