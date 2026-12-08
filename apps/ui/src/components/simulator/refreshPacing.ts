/*
 * When the panel asks the engine for a new picture. The picture is a screenshot, so it is asked for with care: about
 * once a second while the panel can be seen, sooner after an input or a change the engine reports, never two at once,
 * and not at all while the panel is hidden. Pure (the timers are the global ones, read when called), with tests.
 */

export interface RefresherOptions {
  /** How often the picture is asked for while nothing happens. */
  intervalMs?: number;
  /** The least time between the starts of two asks. */
  minGapMs?: number;
  /** After an input or change, one more ask this much later, for the animation that follows. */
  trailMs?: number;
}

export interface Refresher {
  /** Whether the panel can be seen. Becoming seen asks at once; hidden, nothing is asked for and nothing is planned. */
  setActive(active: boolean): void;
  /** Something changed (an input, an event): ask soon, and once more a little later. Ignored while hidden. */
  request(): void;
  /** Stops for good. An ask in flight finishes, and its result is the caller's to drop. */
  dispose(): void;
}

/**
 * Runs `capture` on the pace above, one run at a time. A request that comes while one runs is run once it is done, as
 * one more, however many there were. `capture` errors are the caller's: a failed run is a run, so the next one is not
 * early because of it.
 */
export function createRefresher(capture: () => Promise<unknown>, options: RefresherOptions = {}): Refresher {
  const intervalMs = options.intervalMs ?? 1000;
  const minGapMs = options.minGapMs ?? 150;
  const trailMs = options.trailMs ?? 450;
  let active = false;
  let disposed = false;
  let inFlight = false;
  let again = false;
  let lastStart = -Infinity;
  /** A trailing ask still to come after a request, as a time. */
  let trailAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dueAt: number | null = null;

  /** Plans the next run for `at` unless one is planned sooner. */
  const plan = (at: number) => {
    if (!active || disposed) return;
    if (dueAt !== null && dueAt <= at) return;
    clearTimeout(timer);
    dueAt = at;
    timer = setTimeout(fire, Math.max(0, at - Date.now()));
  };

  const fire = () => {
    timer = undefined;
    dueAt = null;
    if (!active || disposed) return;
    if (inFlight) {
      again = true;
      return;
    }
    void run();
  };

  const run = async () => {
    inFlight = true;
    const started = (lastStart = Date.now());
    if (trailAt !== null && trailAt <= started) trailAt = null;
    try {
      await capture();
    } catch {
      // The caller shows what went wrong.
    } finally {
      inFlight = false;
      if (active && !disposed) {
        if (again) {
          again = false;
          plan(Math.max(Date.now(), started + minGapMs));
        } else {
          plan(Math.min(started + intervalMs, trailAt ?? Infinity));
        }
      }
    }
  };

  return {
    setActive(next) {
      if (disposed || next === active) return;
      active = next;
      if (!next) {
        clearTimeout(timer);
        timer = undefined;
        dueAt = null;
        again = false;
        trailAt = null;
        return;
      }
      if (!inFlight) plan(Math.max(Date.now(), lastStart + minGapMs));
    },
    request() {
      if (!active || disposed) return;
      trailAt = Date.now() + trailMs;
      if (inFlight) again = true;
      else plan(Math.max(Date.now(), lastStart + minGapMs));
    },
    dispose() {
      disposed = true;
      active = false;
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
