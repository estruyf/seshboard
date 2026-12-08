import { SNAPSHOT_MESSAGE, type ChannelMessage } from './liveInput.ts';
import { frameCheck } from './streamMode.ts';

/*
 * One live stream from SimDeck into a <video>: a receive-only RTCPeerConnection over loopback (no ICE servers), the
 * `simdeck-control` data channel for input, and a watchdog on the frames. The offer goes through the engine
 * (`simulator.stream.offer`), which adds SimDeck's token. It reports the first frame and any failure once, and closes
 * cleanly however often it is opened and closed (React runs effects twice in development). See docs/simulator.md.
 */

/** SimDeck's page plays a local stream with this little buffer: the lowest latency the receiver allows. */
const RECEIVER_BUFFER_S = 0.001;
/** The longest the offer waits for ICE gathering: on loopback it takes a few milliseconds. */
const GATHER_MS = 2000;
const WATCH_MS = 500;

export interface LiveStreamOptions {
  video: HTMLVideoElement;
  /** Sends the offer to SimDeck through the engine and gives its answer. */
  offer(sdp: string): Promise<{ sdp: string; width: number; height: number }>;
  /** The first frame showed. */
  onLive(): void;
  /** The video's size: from the answer, then from the frames (it changes when the simulator turns). */
  onSize(size: { width: number; height: number }): void;
  /** The stream failed or stalled; it is closed already. Called at most once. */
  onFail(error: string): void;
}

export interface LiveStream {
  /** Sends a message on the control channel; false when it isn't open. */
  send(message: ChannelMessage): boolean;
  close(): void;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Receiver = RTCRtpReceiver & { jitterBufferTarget?: number | null; playoutDelayHint?: number };
const lowLatency = (receiver: RTCRtpReceiver) => {
  const r = receiver as Receiver;
  try {
    if ('jitterBufferTarget' in r) r.jitterBufferTarget = RECEIVER_BUFFER_S;
    if ('playoutDelayHint' in r) r.playoutDelayHint = RECEIVER_BUFFER_S;
  } catch {
    // A receiver that refuses the hint plays with its own buffer.
  }
};

/** Whether this window can show a live stream at all. */
export const canStream = (): boolean => typeof RTCPeerConnection === 'function';

export function openLiveStream(options: LiveStreamOptions): LiveStream {
  const { video } = options;
  let closed = false;
  let answeredAt: number | null = null;
  let lastFrameAt: number | null = null;
  let nudgedAt: number | null = null;
  let frameCallback: number | null = null;
  let watch: ReturnType<typeof setInterval> | undefined;

  const pc = new RTCPeerConnection();
  const control = pc.createDataChannel('simdeck-control', { ordered: true });
  // SimDeck's page opens its telemetry channel too; nothing is sent on it, it keeps the stream the same as theirs.
  const telemetry = pc.createDataChannel('simdeck-telemetry', { ordered: false, maxRetransmits: 0 });

  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(watch);
    if (frameCallback !== null) video.cancelVideoFrameCallback?.(frameCallback);
    video.removeEventListener('resize', onResize);
    const stream = video.srcObject;
    if (stream instanceof MediaStream) for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
    control.close();
    telemetry.close();
    pc.close();
  };
  const fail = (error: string) => {
    if (closed) return;
    close();
    options.onFail(error);
  };

  const onResize = () => {
    if (video.videoWidth > 0 && video.videoHeight > 0) options.onSize({ width: video.videoWidth, height: video.videoHeight });
  };
  const onFrame = () => {
    if (closed) return;
    const first = lastFrameAt === null;
    lastFrameAt = performance.now();
    if (first) {
      onResize();
      options.onLive();
    }
    frameCallback = video.requestVideoFrameCallback(onFrame);
  };

  const transceiver = pc.addTransceiver('video', { direction: 'recvonly' });
  lowLatency(transceiver.receiver);
  pc.ontrack = (event) => {
    if (closed) return;
    event.track.contentHint = 'motion';
    lowLatency(event.receiver);
    video.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    void video.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    // Disconnected can mend itself; the frame watchdog notices if it doesn't.
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fail('The live video lost its connection.');
  };
  control.onclose = () => fail('The live video closed.');
  video.addEventListener('resize', onResize);
  frameCallback = video.requestVideoFrameCallback(onFrame);

  void (async () => {
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === 'complete') return resolve();
        const timer = setTimeout(resolve, GATHER_MS);
        pc.addEventListener('icegatheringstatechange', () => {
          if (pc.iceGatheringState !== 'complete') return;
          clearTimeout(timer);
          resolve();
        });
      });
      if (closed) return;
      const answer = await options.offer(pc.localDescription?.sdp ?? '');
      if (closed) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      if (closed) return;
      if (answer.width > 0 && answer.height > 0) options.onSize({ width: answer.width, height: answer.height });
      answeredAt = performance.now();
      watch = setInterval(() => {
        if (closed || answeredAt === null) return;
        const now = performance.now();
        const check = frameCheck(now, answeredAt, lastFrameAt, nudgedAt);
        if (check === 'stalled') fail(lastFrameAt === null ? 'The live video showed no picture.' : 'The live video stopped.');
        else if (check === 'nudge' && control.readyState === 'open') {
          nudgedAt = now;
          control.send(JSON.stringify(SNAPSHOT_MESSAGE));
        }
      }, WATCH_MS);
    } catch (error) {
      fail(messageOf(error));
    }
  })();

  return {
    send(message) {
      if (closed || control.readyState !== 'open') return false;
      try {
        control.send(JSON.stringify(message));
        return true;
      } catch {
        return false;
      }
    },
    close,
  };
}
