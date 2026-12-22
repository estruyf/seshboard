/*
 * Companion faces (#424): a small body with a face that shows a companion's state at a glance, or the plain initial.
 * Pure: the drawings are SVG strings built from these constants and a colour from the palette below, so the desktop
 * app and the phone draw the same companion. Nothing here reads input as markup: every value that goes into a string is
 * a number or a colour from `COMPANION_COLORS`. The bodies themselves are in `companionBodies.ts`.
 */
import { bodyDrawing, COMPANION_BODIES, GLOW, INK, type CompanionBody, type FacePaint } from './companionBodies.ts';

export { BODY_LABELS, COMPANION_BODIES, type CompanionBody, type FacePaint } from './companionBodies.ts';

/** A playful face with a body, or the plain initial on a round tile. */
export type CompanionAppearance = 'face' | 'initial';
export const COMPANION_APPEARANCES: readonly CompanionAppearance[] = ['face', 'initial'];

/** How it writes its own messages; Calm adds nothing to its instructions. */
export const COMPANION_VOICES = ['calm', 'cheerful', 'terse'] as const;
export type CompanionVoice = (typeof COMPANION_VOICES)[number];
export const VOICE_LABELS: Record<CompanionVoice, string> = { calm: 'Calm', cheerful: 'Cheerful', terse: 'Terse' };

/**
 * A companion's colour: drawing colours, like a profile's, each with a value for light mode and one for dark mode that
 * keep 3:1 against the app's `bg`, `sidebar` and `card`, and far enough apart to tell two companions from each other
 * (Demo Time's surfaces; both checked in the tests). A new one goes at the end: a new companion gets the first colour no
 * other one has, and a computer or phone on an older Seshboard shows the plain initial for a colour it doesn't know.
 */
export const COMPANION_COLORS = {
  violet: { label: 'Violet', light: '#7c4dd6', dark: '#a98bf0' },
  teal: { label: 'Teal', light: '#13897a', dark: '#3cc5b0' },
  amber: { label: 'Amber', light: '#b86a00', dark: '#f0a23a' },
  blue: { label: 'Blue', light: '#2f6fdb', dark: '#6ea8fe' },
  rose: { label: 'Rose', light: '#d6336c', dark: '#f27aa6' },
  green: { label: 'Green', light: '#2f8a3e', dark: '#63c174' },
  orange: { label: 'Orange', light: '#d9480f', dark: '#ff8c5a' },
  cyan: { label: 'Cyan', light: '#0b84ab', dark: '#58d0f0' },
  magenta: { label: 'Magenta', light: '#b02bb8', dark: '#e27af0' },
  lime: { label: 'Lime', light: '#648a00', dark: '#b6dc4a' },
  red: { label: 'Red', light: '#b3202c', dark: '#f4595f' },
  gold: { label: 'Gold', light: '#8a7400', dark: '#f2d648' },
  brown: { label: 'Brown', light: '#7a4f32', dark: '#c49a7a' },
  slate: { label: 'Slate', light: '#56637a', dark: '#a9b6cb' },
} as const;
export type CompanionColor = keyof typeof COMPANION_COLORS;
export const COMPANION_COLOR_NAMES = Object.keys(COMPANION_COLORS) as CompanionColor[];

export const isCompanionBody = (value: unknown): value is CompanionBody => typeof value === 'string' && (COMPANION_BODIES as readonly string[]).includes(value);
export const isCompanionVoice = (value: unknown): value is CompanionVoice => typeof value === 'string' && (COMPANION_VOICES as readonly string[]).includes(value);
export const isCompanionColor = (value: unknown): value is CompanionColor => typeof value === 'string' && Object.hasOwn(COMPANION_COLORS, value);
export const isCompanionAppearance = (value: unknown): value is CompanionAppearance => value === 'face' || value === 'initial';

/** The first body no other companion has, in `COMPANION_BODIES` order; with all taken, round again from the blob. */
export function firstUnusedBody(used: readonly (string | null | undefined)[]): CompanionBody {
  const counts = new Map<string, number>();
  for (const body of used) if (body) counts.set(body, (counts.get(body) ?? 0) + 1);
  const least = Math.min(...COMPANION_BODIES.map((b) => counts.get(b) ?? 0));
  return COMPANION_BODIES.find((b) => (counts.get(b) ?? 0) === least)!;
}

/** The first colour no other companion has; with all taken, round again. */
export function firstUnusedColor(used: readonly (string | null | undefined)[]): CompanionColor {
  const counts = new Map<string, number>();
  for (const color of used) if (color) counts.set(color, (counts.get(color) ?? 0) + 1);
  const least = Math.min(...COMPANION_COLOR_NAMES.map((c) => counts.get(c) ?? 0));
  return COMPANION_COLOR_NAMES.find((c) => (counts.get(c) ?? 0) === least)!;
}

/** The line its voice adds to its instructions; Calm adds none. It changes only how it writes, never what it does. */
export function voiceLine(voice: CompanionVoice): string | null {
  switch (voice) {
    case 'cheerful':
      return 'Write your own messages in a cheerful, warm tone.';
    case 'terse':
      return 'Write your own messages tersely: as few words as still say it.';
    default:
      return null;
  }
}

// --- State -----------------------------------------------------------------------------------------------------------

/** What the face shows. `default` is for pickers and previews only, never a live companion. */
export type AvatarState = 'idle' | 'sleeping' | 'working' | 'question' | 'done' | 'error' | 'looking';
export const AVATAR_STATES: readonly AvatarState[] = ['idle', 'sleeping', 'working', 'question', 'done', 'error', 'looking'];

/** What a companion is doing, from what Seshboard already knows about it (its sessions, its look). */
export interface AvatarSignals {
  /** Its own session or one it started waits on you. */
  question: boolean;
  /** Its own session failed, or its last look did. */
  error: boolean;
  /** Its own session runs a turn, one it started runs, or its session is starting. */
  working: boolean;
  /** Its background look runs. */
  looking: boolean;
  /** Its own session finished a turn you haven't read (clears as unread does). */
  done: boolean;
  /** Its starts are paused. Active work and things needing attention still take precedence. */
  sleeping?: boolean;
}

/** One state, by priority: question, error, working, looking, done, sleeping, idle. */
export function avatarState(signals: AvatarSignals): AvatarState {
  if (signals.question) return 'question';
  if (signals.error) return 'error';
  if (signals.working) return 'working';
  if (signals.looking) return 'looking';
  if (signals.done) return 'done';
  if (signals.sleeping) return 'sleeping';
  return 'idle';
}

/** The state in words, for `aria-label` ("Nova, has a question"). */
export const AVATAR_STATE_WORDS: Record<AvatarState, string> = { idle: 'idle', sleeping: 'asleep', working: 'working', question: 'has a question', done: 'done', error: 'ran into a problem', looking: 'looking around' };

// --- Drawing ---------------------------------------------------------------------------------------------------------

/** The five sizes, nothing in between. 64 and up draw the sign over the head; 24 and 16 only the visor head. */
export type AvatarSize = 96 | 64 | 32 | 24 | 16;

/** A hex colour darkened by `amount` (0 to 1), mixed toward black. */
export function darken(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const part = (shift: number) => Math.round(((n >> shift) & 255) * (1 - amount));
  return `#${[16, 8, 0].map((s) => part(s).toString(16).padStart(2, '0')).join('')}`;
}

/** A hex colour lightened by `amount` (0 to 1), mixed toward white. */
export function lighten(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const part = (shift: number) => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
  return `#${[16, 8, 0].map((s) => part(s).toString(16).padStart(2, '0')).join('')}`;
}

export function facePaint(color: CompanionColor, dark: boolean): FacePaint {
  const main = COMPANION_COLORS[color][dark ? 'dark' : 'light'];
  return { main, light: lighten(main, 0.3), shade: darken(main, 0.2), visor: darken(main, 0.55) };
}

/** The eyes for a state, centred at (cx, cy), `s` apart from the centre, in colour `c`; `scale` makes the pills larger. */
export function eyesSvg(state: AvatarState | 'default', cx: number, cy: number, s: number, c: string, scale = 1): string {
  const L = cx - s;
  const R = cx + s;
  const w = 8 * scale;
  const h = 14 * scale;
  switch (state) {
    case 'sleeping':
      return `<path d="M${L - 6} ${cy + 3}h12M${R - 6} ${cy + 3}h12" stroke="${c}" stroke-width="4.5" stroke-linecap="round"/>`;
    case 'working':
      return `<path d="M${L - 6} ${cy}h12v5a6 6 0 0 1-12 0zM${R - 6} ${cy}h12v5a6 6 0 0 1-12 0z" fill="${c}"/>`;
    case 'question':
      return `<circle cx="${L}" cy="${cy}" r="7" fill="${c}"/><circle cx="${R}" cy="${cy + 1}" r="3.5" fill="${c}"/>`;
    case 'done':
      return `<path d="M${L - 6} ${cy + 3}a6 6 0 0 1 12 0M${R - 6} ${cy + 3}a6 6 0 0 1 12 0" stroke="${c}" stroke-width="4.5" stroke-linecap="round" fill="none"/>`;
    case 'error':
      return `<path d="M${L - 5} ${cy - 5}l10 10M${L + 5} ${cy - 5}l-10 10M${R - 5} ${cy - 5}l10 10M${R + 5} ${cy - 5}l-10 10" stroke="${c}" stroke-width="4" stroke-linecap="round"/>`;
    case 'looking':
      return `<rect x="${L}" y="${cy - 6}" width="8" height="12" rx="4" fill="${c}"/><rect x="${R + 2}" y="${cy - 6}" width="8" height="12" rx="4" fill="${c}"/>`;
    default:
      return `<rect x="${L - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${w / 2}" fill="${c}"/><rect x="${R - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${w / 2}" fill="${c}"/>`;
  }
}

/**
 * The sign over the head (64px and up), in the companion colour where it has one. Its parts carry classes
 * (`companion-z`, `companion-dot`, `companion-mark`, `companion-confetti`, `companion-smoke`, `companion-magnifier`) so
 * the app's styles can move them; the drawing is the same without them.
 */
export function signSvg(state: AvatarState, main: string): string {
  switch (state) {
    case 'sleeping':
      return `<text class="companion-z" x="101" y="17" font-size="18" font-weight="800" font-family="system-ui, sans-serif" fill="${main}">z<tspan font-size="12">z</tspan></text>`;
    case 'idle':
      return '';
    case 'working':
      return `<g fill="${main}"><circle class="companion-dot" cx="91" cy="10" r="3.5"/><circle class="companion-dot" cx="102" cy="10" r="3.5" opacity=".6"/><circle class="companion-dot" cx="113" cy="10" r="3.5" opacity=".3"/></g>`;
    case 'question':
      return `<g class="companion-mark"><rect x="88" y="4" width="26" height="26" rx="13" fill="#fff" stroke="#005cc5" stroke-width="2.5"/><text x="101" y="23" text-anchor="middle" font-size="17" font-weight="800" font-family="system-ui, sans-serif" fill="#005cc5">?</text></g>`;
    case 'done':
      return `<path class="companion-confetti" d="M14 18l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z" fill="#ffc933"/><circle class="companion-confetti" cx="104" cy="14" r="4" fill="#51cf66"/><g class="companion-confetti"><rect x="96" y="30" width="7" height="7" rx="1.5" fill="#4dabf7" transform="rotate(25 99 33)"/></g>`;
    case 'error':
      return `<circle class="companion-smoke" cx="98" cy="20" r="9" fill="#cfd3da"/><circle class="companion-smoke" cx="108" cy="10" r="6" fill="#e1e4e9"/>`;
    case 'looking':
      // Over a pale halo, so the dark ring shows on a dark surface too.
      return `<g class="companion-magnifier"><path d="M96 24l-8 8" stroke="#fff" stroke-width="9" stroke-linecap="round"/><circle cx="104" cy="16" r="11" fill="none" stroke="#fff" stroke-width="8"/><circle cx="104" cy="16" r="11" fill="#fff" fill-opacity=".6" stroke="${INK}" stroke-width="4"/><path d="M96 24l-8 8" stroke="${INK}" stroke-width="5" stroke-linecap="round"/></g>`;
  }
}

/**
 * The inside of a companion's drawing on a `0 0 120 120` view box: the full body with the state's eyes (and the sign at
 * 64px and up), or at 24px and less the visor head every body shares, so it still reads when it is tiny.
 */
export function faceSvgContent(body: CompanionBody, state: AvatarState | 'default', size: AvatarSize, paint: FacePaint): string {
  // The eyes in a group of their own (`companion-eyes`), so the page can blink them and turn them toward the cursor.
  const group = (eyes: string, cx: number, cy: number) => `<g class="companion-eyes" style="transform-origin:${cx}px ${cy}px">${eyes}</g>`;
  if (size <= 24) return `<circle cx="60" cy="60" r="58" fill="${paint.main}"/><rect x="16" y="40" width="88" height="40" rx="20" fill="${INK}"/>${group(eyesSvg(state, 60, 60, 18, GLOW, 1.5), 60, 60)}`;
  const { svg, eyes, over = '' } = bodyDrawing(body, paint);
  // The body and its eyes in one group (`companion-body`), the sign in another (`companion-sign`): the app moves each.
  const face = `<g class="companion-body">${svg}${group(eyesSvg(state, eyes.cx, eyes.cy, eyes.s, eyes.c), eyes.cx, eyes.cy)}${over}</g>`;
  return size >= 64 && state !== 'default' ? `${face}<g class="companion-sign">${signSvg(state, paint.main)}</g>` : face;
}

/** The whole SVG for the phone and tests; auto motion runs only when the system permits it. */
export function faceSvg(body: CompanionBody, state: AvatarState | 'default', size: AvatarSize, paint: FacePaint, motion: 'auto' | 'off' = 'off'): string {
  const animation = motion === 'auto' && size >= 32 && state !== 'default' ? `<style>
    @media (prefers-reduced-motion: no-preference) {
      .companion-body,.companion-eyes,.companion-sign *{transform-box:fill-box;transform-origin:center}
      .companion-body{animation:${state === 'working' ? 'bob .8s ease-in-out infinite' : state === 'question' ? 'bounce 2.4s ease-in-out infinite' : state === 'done' ? 'bounce .9s ease-out 1' : state === 'error' ? 'shake .45s ease-in-out 1' : 'breathe 4s ease-in-out infinite'}}
      ${state === 'working' || state === 'looking' ? '.companion-eyes{animation:scan 2.4s ease-in-out infinite}' : ''}
      ${state === 'idle' ? '.companion-eyes{animation:blink 5s linear infinite}' : ''}
      ${state === 'sleeping' ? '.companion-z{animation:drift 3s ease-out infinite}' : ''}
      ${state === 'question' ? '.companion-mark{animation:bounce 2.4s ease-in-out infinite}' : ''}
      @keyframes breathe{50%{transform:scale(1.03)}}
      @keyframes bob{50%{transform:translateY(-3px)}}
      @keyframes bounce{20%{transform:translateY(-5px)}}
      @keyframes shake{25%,75%{transform:translateX(-3px)}50%{transform:translateX(3px)}}
      @keyframes scan{25%{transform:translateX(-3px)}75%{transform:translateX(3px)}}
      @keyframes blink{0%,95%,100%{transform:scaleY(1)}97.5%{transform:scaleY(.1)}}
      @keyframes drift{0%{opacity:0;transform:translateY(4px)}30%{opacity:1}100%{opacity:0;transform:translate(3px,-8px)}}
    }</style>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${size}" height="${size}">${animation}${faceSvgContent(body, state, size, paint)}</svg>`;
}

// --- Job lanes -------------------------------------------------------------------------------------------------------

/**
 * A job's lane colour (#424, board 14): everything about one job a companion started lines up in it (its card's and
 * tray card's stripe, its panel row's bar, its thread's header, its chip in a message's header). Kept clear of the state
 * colours (pink needs you, yellow working, green background, blue unread, red failed): the lane says which job, the
 * state's dot says how it is doing. Each has a value for light mode and one for dark mode, 3:1 against the app's
 * surfaces (checked in the tests).
 */
export const JOB_LANES = [
  { label: 'Violet', light: '#7c4dd6', dark: '#a98bf0' },
  { label: 'Orange', light: '#b94f10', dark: '#ff9450' },
  { label: 'Steel', light: '#2e6f8e', dark: '#a0e0f0' },
  { label: 'Olive', light: '#5e6c0c', dark: '#b2c454' },
  { label: 'Plum', light: '#94358a', dark: '#dc8ad2' },
  { label: 'Brown', light: '#7a5230', dark: '#c8a07a' },
  { label: 'Slate', light: '#4f5b75', dark: '#a3b1cc' },
  { label: 'Maroon', light: '#7d2e46', dark: '#e0a0b0' },
] as const;

/** A lane's colour for the mode, by its number (wrapping, so a lane from a longer palette still draws). */
export const laneColor = (lane: number, dark: boolean): string => JOB_LANES[((lane % JOB_LANES.length) + JOB_LANES.length) % JOB_LANES.length]![dark ? 'dark' : 'light'];

/**
 * The lane a job gets when it starts: the first one no other live job of the companion uses, in palette order. With
 * every lane taken, the one fewest live jobs use (the first of those).
 */
export function firstFreeLane(liveLanes: readonly number[]): number {
  const counts = JOB_LANES.map(() => 0);
  for (const lane of liveLanes) if (lane >= 0 && lane < counts.length) counts[lane]!++;
  const least = Math.min(...counts);
  return counts.indexOf(least);
}

/**
 * Lanes for jobs that have none yet (records from before lanes), oldest first by the same rule as a start: the first
 * lane no live job uses, counting the lanes just given. `live` says whether a job runs now. Returns the new lanes by
 * session id; the jobs that have one keep it.
 */
export function assignMissingLanes(jobs: ReadonlyArray<{ sessionId: string; lane: number | null }>, live: (sessionId: string) => boolean): Map<string, number> {
  const given = new Map<string, number>();
  const liveLanes = jobs.flatMap((j) => (j.lane !== null && live(j.sessionId) ? [j.lane] : []));
  for (const job of jobs) {
    if (job.lane !== null) continue;
    const lane = firstFreeLane(liveLanes);
    given.set(job.sessionId, lane);
    if (live(job.sessionId)) liveLanes.push(lane);
  }
  return given;
}
