/*
 * The motion of companion faces (#424), as pure rules so tests can check them. A state change plays one hop; only on the
 * companion's own page does it blink, follow the cursor and have its little moments. With reduced motion, nothing.
 */

/** The classes an avatar gets for its motion now: none with reduced motion. */
export function motionClasses(options: { reduced: boolean; hopping: boolean; blinking: boolean; moment?: Moment['kind'] | null }): string {
  if (options.reduced) return '';
  const moment = options.moment ? `companion-${options.moment}` : '';
  return [options.hopping ? 'companion-hop' : '', options.blinking ? 'companion-blink' : '', moment].filter(Boolean).join(' ');
}

/** A little moment on its own page: a stretch when you come back after a long break, a hop when a session it started finishes, looking away at "Never for this". */
export interface Moment {
  kind: 'stretch' | 'hop' | 'away';
  at: number;
}

/** When it blinks next: every 4 to 7 seconds, at random. */
export const nextBlinkMs = (random: () => number = Math.random): number => 4_000 + Math.round(random() * 3_000);

/** The pupils' shift toward the cursor: at most 2 units each way, from where the cursor is against the avatar's centre. */
export function pupilShift(cursor: { x: number; y: number }, centre: { x: number; y: number }): { x: number; y: number } {
  const dx = cursor.x - centre.x;
  const dy = cursor.y - centre.y;
  const length = Math.hypot(dx, dy) || 1;
  const reach = Math.min(2, length / 60);
  return { x: Math.round((dx / length) * reach * 10) / 10, y: Math.round((dy / length) * reach * 10) / 10 };
}

/** A little moment (a stretch, a hop, looking away): at most one every few minutes, never while it asks or failed. */
export const MOMENT_GAP_MS = 3 * 60_000;
export function mayHaveMoment(state: string, lastMomentAt: number, now: number): boolean {
  return state !== 'question' && state !== 'error' && now - lastMomentAt >= MOMENT_GAP_MS;
}
