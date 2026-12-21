/*
 * The app's own steps in the browser's history, and what opening a screen does to them. Pure, with tests. Every entry
 * says how many of ours are under it (`step`) and what the one right under it shows (`under`).
 */

/** What each history entry has beside its route. */
export interface Trail {
  step?: number;
  under?: string;
}

/** What a screen is, to compare two: a companion's chat by its companion, since its session can go on under another id. */
export function placeOf(route: { kind: string; computer?: string | undefined; sessionId?: string; companion?: string | undefined }): string {
  if (route.kind !== 'session') return route.kind;
  return `${route.computer ?? ''}:${route.companion ? `companion:${route.companion}` : route.sessionId}`;
}

/**
 * - `stay`: it is on screen already;
 * - `back`: it is the step right under this one, so one step back, not a second time on top;
 * - `on-top`: a step of its own, so the way back leads here;
 * - `instead`: in this screen's place, and nothing ahead of it stays;
 * - `replace`: in this screen's entry (a wide screen, where picking doesn't stack up steps).
 */
export type Opening = 'stay' | 'back' | 'on-top' | 'instead' | 'replace';

/**
 * How a screen opens. From the drawer on a phone it takes the place of the session on screen, so the way back leads to
 * the sessions and never through every one you looked at; but a companion's chat stays under what you open from it, and
 * no session stays under a companion you go to from the drawer.
 */
export function opening({ target, here, under, atRoot, wide, fromDrawer, companionHere }: { target: string; here: string; under: string | undefined; atRoot: boolean; wide: boolean; fromDrawer: boolean; companionHere: boolean }): Opening {
  if (target === here) return 'stay';
  if (atRoot) return 'on-top';
  if (wide) return 'replace';
  if (target === under) return 'back';
  return fromDrawer && !companionHere ? 'instead' : 'on-top';
}
