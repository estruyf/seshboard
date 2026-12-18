/*
 * Companion faces (#424): a small body with a face that shows a companion's state at a glance, or the plain initial.
 * Pure: the drawings are SVG strings built from these constants and a colour from the palette below, so the desktop
 * app and the phone draw the same companion. Nothing here reads input as markup: every value that goes into a string is
 * a number or a colour from `COMPANION_COLORS`.
 */

/** A playful face with a body, or the plain initial on a round tile. */
export type CompanionAppearance = 'face' | 'initial';
export const COMPANION_APPEARANCES: readonly CompanionAppearance[] = ['face', 'initial'];

/** The bodies, in the order a new companion is given the first one no other companion has. */
export const COMPANION_BODIES = ['blob', 'screen', 'bowl', 'cup', 'mushroom'] as const;
export type CompanionBody = (typeof COMPANION_BODIES)[number];
export const BODY_LABELS: Record<CompanionBody, string> = { blob: 'Blob', screen: 'Screen', bowl: 'Bowl', cup: 'Cup', mushroom: 'Mushroom' };

/** How it writes its own messages; Calm adds nothing to its instructions. */
export const COMPANION_VOICES = ['calm', 'cheerful', 'terse'] as const;
export type CompanionVoice = (typeof COMPANION_VOICES)[number];
export const VOICE_LABELS: Record<CompanionVoice, string> = { calm: 'Calm', cheerful: 'Cheerful', terse: 'Terse' };

/**
 * A companion's colour: drawing colours, like a profile's, each with a value for light mode and one for dark mode that
 * keep 3:1 against the app's `bg`, `sidebar` and `card` (Demo Time's, checked in the tests).
 */
export const COMPANION_COLORS = {
  violet: { label: 'Violet', light: '#7c4dd6', dark: '#a98bf0' },
  teal: { label: 'Teal', light: '#13897a', dark: '#3cc5b0' },
  amber: { label: 'Amber', light: '#b86a00', dark: '#f0a23a' },
  blue: { label: 'Blue', light: '#2f6fdb', dark: '#6ea8fe' },
  rose: { label: 'Rose', light: '#d6336c', dark: '#f27aa6' },
  green: { label: 'Green', light: '#2f8a3e', dark: '#63c174' },
  orange: { label: 'Orange', light: '#d9480f', dark: '#ff8c5a' },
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
export type AvatarState = 'idle' | 'working' | 'question' | 'done' | 'error' | 'looking';
export const AVATAR_STATES: readonly AvatarState[] = ['idle', 'working', 'question', 'done', 'error', 'looking'];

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
}

/** One state, by priority: question, error, working, looking, done, idle. */
export function avatarState(signals: AvatarSignals): AvatarState {
  if (signals.question) return 'question';
  if (signals.error) return 'error';
  if (signals.working) return 'working';
  if (signals.looking) return 'looking';
  if (signals.done) return 'done';
  return 'idle';
}

/** The state in words, for `aria-label` ("Nova, has a question"). */
export const AVATAR_STATE_WORDS: Record<AvatarState, string> = { idle: 'asleep', working: 'working', question: 'has a question', done: 'done', error: 'ran into a problem', looking: 'looking around' };

// --- Drawing ---------------------------------------------------------------------------------------------------------

/** The five sizes, nothing in between. 64 and up draw the sign over the head; 24 and 16 only the visor head. */
export type AvatarSize = 96 | 64 | 32 | 24 | 16;

const VISOR = '#1d1b2a';
const GLOW = '#fff3d1';
const CUP = { body: '#f5eee2', shade: '#d3c4ab', rim: '#d6c8b1' };
/**
 * The outline of the cream parts (the screen's frame and stand, the cup, the mushroom's stem, the bowl's base): without it they vanish on a light surface,
 * since cream on the light sidebar is under 1.2:1. About 1px at 32px.
 */
const EDGE = '#9c8f7b';
const edge = `stroke="${EDGE}" stroke-width="3.5" stroke-linejoin="round"`;

/** A hex colour darkened by `amount` (0 to 1), mixed toward black. */
export function darken(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const part = (shift: number) => Math.round(((n >> shift) & 255) * (1 - amount));
  return `#${[16, 8, 0].map((s) => part(s).toString(16).padStart(2, '0')).join('')}`;
}

/** The colours a drawing takes: the companion's, and its darker parts. */
export interface FacePaint {
  main: string;
  shade: string;
  /** The cup's visor: the companion colour darkened by about 55% (coffee for amber). */
  visor: string;
}

export function facePaint(color: CompanionColor, dark: boolean): FacePaint {
  const main = COMPANION_COLORS[color][dark ? 'dark' : 'light'];
  return { main, shade: darken(main, 0.2), visor: darken(main, 0.55) };
}

/** The eyes for a state, centred at (cx, cy), `s` apart from the centre, in colour `c`; `scale` makes the pills larger. */
export function eyesSvg(state: AvatarState | 'default', cx: number, cy: number, s: number, c: string, scale = 1): string {
  const L = cx - s;
  const R = cx + s;
  const w = 8 * scale;
  const h = 14 * scale;
  switch (state) {
    case 'idle':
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
    case 'idle':
      return `<text class="companion-z" x="92" y="30" font-size="18" font-weight="800" font-family="system-ui, sans-serif" fill="${main}">z<tspan font-size="12">z</tspan></text>`;
    case 'working':
      return `<g fill="${main}"><circle class="companion-dot" cx="48" cy="14" r="3.5"/><circle class="companion-dot" cx="60" cy="14" r="3.5" opacity=".6"/><circle class="companion-dot" cx="72" cy="14" r="3.5" opacity=".3"/></g>`;
    case 'question':
      return `<g class="companion-mark"><rect x="88" y="4" width="26" height="26" rx="13" fill="#fff" stroke="#005cc5" stroke-width="2.5"/><text x="101" y="23" text-anchor="middle" font-size="17" font-weight="800" font-family="system-ui, sans-serif" fill="#005cc5">?</text></g>`;
    case 'done':
      return `<path class="companion-confetti" d="M14 18l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z" fill="#ffc933"/><circle class="companion-confetti" cx="104" cy="14" r="4" fill="#51cf66"/><g class="companion-confetti"><rect x="96" y="30" width="7" height="7" rx="1.5" fill="#4dabf7" transform="rotate(25 99 33)"/></g>`;
    case 'error':
      return `<circle class="companion-smoke" cx="98" cy="20" r="9" fill="#cfd3da"/><circle class="companion-smoke" cx="108" cy="10" r="6" fill="#e1e4e9"/>`;
    case 'looking':
      return `<g class="companion-magnifier"><circle cx="100" cy="22" r="11" fill="#fff" fill-opacity=".6" stroke="${VISOR}" stroke-width="4"/><line x1="92" y1="30" x2="84" y2="38" stroke="${VISOR}" stroke-width="5" stroke-linecap="round"/></g>`;
  }
}

const shadow = (cx = 60, ry = 4, rx = 30, cy = 112) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#000" opacity=".08"/>`;

/** A body without its eyes, and where its eyes go (centre, spacing, colour). */
function bodyParts(body: CompanionBody, p: FacePaint): { svg: string; eyes: { cx: number; cy: number; s: number; c: string } } {
  switch (body) {
    case 'blob':
      return {
        svg: `${shadow()}<ellipse cx="20" cy="70" rx="8" ry="12" fill="${p.shade}"/><ellipse cx="100" cy="70" rx="8" ry="12" fill="${p.shade}"/><ellipse cx="46" cy="104" rx="11" ry="7" fill="${p.shade}"/><ellipse cx="74" cy="104" rx="11" ry="7" fill="${p.shade}"/><circle cx="60" cy="62" r="40" fill="${p.main}"/><ellipse cx="46" cy="38" rx="14" ry="8" fill="#fff" opacity=".28"/><rect x="32" y="46" width="56" height="30" rx="15" fill="${VISOR}"/><rect x="38" y="49" width="19.6" height="3" rx="1.5" fill="#fff" opacity=".12"/>`,
        eyes: { cx: 60, cy: 61, s: 11.2, c: GLOW },
      };
    case 'screen':
      return {
        svg: `${shadow()}<path d="M50 70h20l-6 22 14 14H42l10-14z" fill="#ece7df" ${edge}/><rect x="38" y="104" width="44" height="6" rx="3" fill="#cfc8bc" ${edge}/><rect x="22" y="18" width="76" height="56" rx="12" fill="#f4f0e8" ${edge}/><rect x="29" y="25" width="62" height="42" rx="7" fill="${p.main}"/>`,
        eyes: { cx: 60, cy: 46, s: 12, c: VISOR },
      };
    case 'bowl':
      return {
        svg: `${shadow()}<rect x="30" y="98" width="60" height="10" rx="5" fill="#d9d4cc" ${edge}/><circle cx="60" cy="62" r="26" fill="${p.main}"/><circle cx="34" cy="62" r="5" fill="${p.shade}"/><circle cx="86" cy="62" r="5" fill="${p.shade}"/><rect x="42" y="53" width="36" height="18" rx="9" fill="${VISOR}"/><rect x="48" y="56" width="12.6" height="3" rx="1.5" fill="#fff" opacity=".12"/>`,
        eyes: { cx: 60, cy: 62, s: 7.2, c: GLOW },
      };
    case 'cup':
      return {
        svg: `${shadow(59, 3.5, 28, 107)}<ellipse cx="47" cy="100" rx="9" ry="6" fill="${CUP.shade}" ${edge}/><ellipse cx="71" cy="100" rx="9" ry="6" fill="${CUP.shade}" ${edge}/><circle cx="88" cy="68" r="10" fill="none" stroke="${EDGE}" stroke-width="8"/><path d="M28 48h62c0 26-10 48-31 48S28 74 28 48z" fill="${CUP.body}" ${edge}/><ellipse cx="59" cy="48" rx="31" ry="6" fill="${CUP.body}" ${edge}/><ellipse cx="59" cy="48.5" rx="27" ry="4.2" fill="${CUP.rim}"/><rect x="33" y="56" width="4" height="18" rx="2" fill="#fff" opacity=".7"/><rect x="42" y="58" width="34" height="24" rx="10" fill="${p.visor}"/>`,
        eyes: { cx: 59, cy: 70, s: 7, c: CUP.body },
      };
    case 'mushroom':
      return {
        svg: `${shadow()}<ellipse cx="48" cy="106" rx="9" ry="6" fill="#e6d6bf" ${edge}/><ellipse cx="72" cy="106" rx="9" ry="6" fill="#e6d6bf" ${edge}/><rect x="36" y="52" width="48" height="54" rx="22" fill="#f6ead8" ${edge}/><path d="M14 60C14 24 106 24 106 60c0 6-6 8-46 8S14 66 14 60z" fill="${p.main}"/><circle cx="38" cy="49" r="6" fill="#fff" opacity=".9"/><circle cx="66" cy="44" r="7" fill="#fff" opacity=".9"/><circle cx="89" cy="53" r="4" fill="#fff" opacity=".9"/>`,
        eyes: { cx: 60, cy: 82, s: 10, c: VISOR },
      };
  }
}

/** The bowl's glass dome and antenna, drawn over the robot and its eyes. */
const bowlDome = (p: FacePaint) =>
  `<circle cx="60" cy="58" r="42" fill="#dff1f7" opacity=".35"/><circle cx="60" cy="58" r="42" fill="none" stroke="#7f9fab" stroke-width="3.5"/><path d="M30 40a36 36 0 0 1 18-16" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none" opacity=".8"/><line x1="60" y1="16" x2="60" y2="8" stroke="${p.shade}" stroke-width="3"/><circle cx="60" cy="7" r="5" fill="${p.main}"/>`;

/**
 * The inside of a companion's drawing on a `0 0 120 120` view box: the full body with the state's eyes (and the sign at
 * 64px and up), or at 24px and less the visor head every body shares, so it still reads when it is tiny.
 */
export function faceSvgContent(body: CompanionBody, state: AvatarState | 'default', size: AvatarSize, paint: FacePaint): string {
  // The eyes in a group of their own (`companion-eyes`), so the page can blink them and turn them toward the cursor.
  const group = (eyes: string, cx: number, cy: number) => `<g class="companion-eyes" style="transform-origin:${cx}px ${cy}px">${eyes}</g>`;
  if (size <= 24) return `<circle cx="60" cy="60" r="58" fill="${paint.main}"/><rect x="16" y="40" width="88" height="40" rx="20" fill="${VISOR}"/>${group(eyesSvg(state, 60, 60, 18, GLOW, 1.5), 60, 60)}`;
  const { svg, eyes } = bodyParts(body, paint);
  // The body and its eyes in one group (`companion-body`), the sign in another (`companion-sign`): the app moves each.
  const face = `<g class="companion-body">${svg}${group(eyesSvg(state, eyes.cx, eyes.cy, eyes.s, eyes.c), eyes.cx, eyes.cy)}${body === 'bowl' ? bowlDome(paint) : ''}</g>`;
  return size >= 64 && state !== 'default' ? `${face}<g class="companion-sign">${signSvg(state, paint.main)}</g>` : face;
}

/** The whole `<svg>` element as a string, for a place that draws markup it built itself (the phone, tests). */
export function faceSvg(body: CompanionBody, state: AvatarState | 'default', size: AvatarSize, paint: FacePaint): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${size}" height="${size}">${faceSvgContent(body, state, size, paint)}</svg>`;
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
