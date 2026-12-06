import type { CompanionAnimations } from '@seshboard/protocol/bridge';
import type { AvatarSize, AvatarState } from '@seshboard/protocol/client';

/*
 * The motion of companion faces (#424), as pure rules so tests can check them. The setting (Settings › Companions ›
 * Animations) picks how much they move: Lively loops each state's animation and has little moments, Calm
 * plays one hop on a change of state and blinks on the companion's page, Off keeps them still. Reduce motion is Off.
 * The loops are CSS animations on the drawing's groups (styles.css), never timers.
 */

/** How much the faces move now: the setting, or Off while the system asks to reduce motion. */
export function motionMode(setting: CompanionAnimations | undefined, reduced: boolean): CompanionAnimations {
  return reduced ? 'off' : (setting ?? 'lively');
}

/** A little moment: a hop when a session it started finishes, a stretch after a long break, looking away at Never for this, dozing off after a long idle. */
export type MomentKind = 'stretch' | 'hop' | 'away' | 'doze';

/** A moment asked of a companion (the store keeps the last one per companion). */
export interface Moment {
  kind: Exclude<MomentKind, 'doze'>;
  at: number;
}

/**
 * The state whose loop an avatar plays, or null. Lively only, where the view lets it loop (`loop`: its own page, the
 * corner peek, and the one companion of the sidebar and the rail that may). From 64px every state loops; at 32px only
 * working (the eyes scan) and question (a small bounce); smaller, none. Done settles after its three plays.
 */
export function loopState(options: { mode: CompanionAnimations; state: AvatarState | 'default'; size: AvatarSize; loop: boolean; settled?: boolean }): AvatarState | null {
  const { mode, state, size } = options;
  if (mode !== 'lively' || !options.loop || options.settled || state === 'default') return null;
  if (size >= 64) return state;
  if (size === 32 && (state === 'working' || state === 'question')) return state;
  return null;
}

/**
 * The classes an avatar gets for its motion now: none when Off; the hop and the blink when Calm; with Lively also the
 * state's loop, a moment and the shake of a new error.
 */
export function motionClasses(options: { mode: CompanionAnimations; hopping: boolean; blinks?: boolean; moment?: MomentKind | null; loop?: AvatarState | null; size?: AvatarSize; shake?: boolean }): string {
  if (options.mode === 'off') return '';
  const classes = [options.hopping ? 'companion-hop' : '', options.blinks ? 'companion-blinks' : ''];
  if (options.mode === 'lively') {
    if (options.moment) classes.push(`companion-${options.moment}`);
    if (options.loop) classes.push('companion-loop', `companion-loop-${options.loop}`, options.size === 32 ? 'companion-loop-small' : '');
    if (options.shake) classes.push('companion-shake');
  }
  return classes.filter(Boolean).join(' ');
}

/** How often done's squash, jump and land plays before it settles into the happy eyes (styles.css plays it this often). */
export const DONE_PLAYS = 3;

/** What an animation's end means: done has played its three jumps (it settles), or the error's one shake is over. */
export function afterAnimation(animationName: string): 'settle' | 'shaken' | null {
  if (animationName === 'companion-done-jump') return 'settle';
  if (animationName === 'companion-shake') return 'shaken';
  return null;
}

/**
 * What played once for a companion's state already: done's jumps and an error's shake, so a face drawn again (another
 * view, after a re-render that mounts it anew) for the same done or the same error stays settled. A new state forgets it.
 */
export class PlayedOnce {
  private readonly played = new Map<string, AvatarState | 'default'>();
  has(key: string, state: AvatarState | 'default'): boolean {
    return this.played.get(key) === state;
  }
  mark(key: string, state: AvatarState | 'default'): void {
    this.played.set(key, state);
  }
  /** The face shows `state` now: what played for another state is forgotten, so the next error shakes again. */
  seen(key: string, state: AvatarState | 'default'): void {
    if (this.played.has(key) && this.played.get(key) !== state) this.played.delete(key);
  }
}
export const playedOnce = new PlayedOnce();

/** When it blinks: every 4 to 7 seconds, picked at random for each face (the CSS blink's period). */
export const nextBlinkMs = (random: () => number = Math.random): number => 4_000 + Math.round(random() * 3_000);

/** The pupils' shift toward the cursor: at most 2 units each way, from where the cursor is against the avatar's centre. */
export function pupilShift(cursor: { x: number; y: number }, centre: { x: number; y: number }): { x: number; y: number } {
  const dx = cursor.x - centre.x;
  const dy = cursor.y - centre.y;
  const length = Math.hypot(dx, dy) || 1;
  const reach = Math.min(2, length / 60);
  return { x: Math.round((dx / length) * reach * 10) / 10, y: Math.round((dy / length) * reach * 10) / 10 };
}

/** A little moment: at most one every few minutes, never while it asks or failed. */
export const MOMENT_GAP_MS = 3 * 60_000;
export function mayHaveMoment(state: string, lastMomentAt: number, now: number): boolean {
  return state !== 'question' && state !== 'error' && now - lastMomentAt >= MOMENT_GAP_MS;
}

/** How long each moment's class stays on (its animation in styles.css). Dozing stays until the state changes. */
export const MOMENT_MS: Record<Exclude<MomentKind, 'doze'>, number> = { hop: 700, stretch: 700, away: 1_200 };
/** Idle this long on its page or the rail, its eyes slowly close. */
export const DOZE_AFTER_MS = 10 * 60_000;

/**
 * One face's moments: plays one at a time, at most one every few minutes and never during a question or an error, and
 * dozes off after a long idle. `show` gets the moment to play, or null when it is over.
 */
export class MomentScheduler {
  private last = Number.NEGATIVE_INFINITY;
  private clearTimer: ReturnType<typeof setTimeout> | undefined;
  private dozeTimer: ReturnType<typeof setTimeout> | undefined;
  private current: MomentKind | null = null;
  private now: () => number;

  constructor(
    private readonly show: (kind: MomentKind | null) => void,
    now: () => number = Date.now,
  ) {
    this.now = now;
  }

  private set(kind: MomentKind | null): void {
    this.current = kind;
    this.show(kind);
  }

  /** Asks for a moment; true when it plays. */
  request(kind: Exclude<MomentKind, 'doze'>, state: AvatarState | 'default'): boolean {
    if (state === 'default' || !mayHaveMoment(state, this.last, this.now())) return false;
    this.last = this.now();
    clearTimeout(this.clearTimer);
    this.set(kind);
    this.clearTimer = setTimeout(() => this.set(null), MOMENT_MS[kind]);
    return true;
  }

  /** The face's state now: idle, it dozes off after `DOZE_AFTER_MS`; any other state wakes it. */
  state(state: AvatarState | 'default'): void {
    clearTimeout(this.dozeTimer);
    if (this.current === 'doze') this.set(null);
    if (state !== 'idle') return;
    this.dozeTimer = setTimeout(() => {
      if (!mayHaveMoment('idle', this.last, this.now())) return;
      this.last = this.now();
      this.set('doze');
    }, DOZE_AFTER_MS);
  }

  dispose(): void {
    clearTimeout(this.clearTimer);
    clearTimeout(this.dozeTimer);
  }
}

/** The pace of the loops: paused while the window isn't focused, slower after 30 seconds without input. */
export type CompanionPace = 'normal' | 'slow' | 'paused';
export const SLOW_AFTER_MS = 30_000;
export function companionPace(options: { focused: boolean; lastInputAt: number; now: number }): CompanionPace {
  if (!options.focused) return 'paused';
  return options.now - options.lastInputAt >= SLOW_AFTER_MS ? 'slow' : 'normal';
}
