/*
 * The bodies a companion's face can have (#424), one entry each in `BODIES`: its name and its drawing. To add one, add an
 * entry at the end (a new companion is given the first body no other one has, in this order) and look at it with
 * `npm run companions:sheet`. The pickers, the contract, the phone and the tests all read this list, and a computer or a
 * phone on an older Seshboard shows the plain initial for a body it doesn't know.
 *
 * How to draw one, so it sits with the others:
 * - A `0 0 120 120` view box, the feet at about y 108 on `shadow()`, and x 10 to 110. The sign (64px and up) takes the
 *   top right corner, over y 20 from x 88: keep big shapes out of it.
 * - The companion's colour (`p.main`, with `p.light` and `p.shade`) is what you notice first: it tells companions apart.
 * - The eyes go on a dark visor (`visor()`, with `GLOW` eyes) or on a cream part (with `INK` eyes), never straight on the
 *   companion's colour: that has no contrast in one of the two modes. They need 10 around each centre.
 * - Cream and white parts take `edge`, or they vanish on a light surface.
 * - Strings from constants and `FacePaint` only. No gradients or clip paths: they need ids, and a page draws the same
 *   face many times.
 */

/** The colours a drawing takes: the companion's, and its lighter and darker parts. */
export interface FacePaint {
  main: string;
  /** Lit parts: the top of a head, a belly. */
  light: string;
  /** Parts in shade: feet, arms, ears. */
  shade: string;
  /** A visor in the companion's own colour, darkened by about 55% (coffee for an amber cup). */
  visor: string;
}

/** The visor, and eyes on a cream part. */
export const INK = '#1d1b2a';
/** Eyes on a visor. */
export const GLOW = '#fff3d1';
const CREAM = '#f7efe1';
const CREAM_SHADE = '#e2d5bf';
const BEAK = '#ffa630';
const BEAK_SHADE = '#e07f12';
const BLUSH = '#ff8fa3';
/**
 * The outline of the cream parts: without it they vanish on a light surface, since cream on the light sidebar is under
 * 1.2:1. About 1px at 32px.
 */
const EDGE = '#9c8f7b';
const edge = `stroke="${EDGE}" stroke-width="3" stroke-linejoin="round"`;

/** A body without its eyes, and where its eyes go: the centre, the distance of each from it, and their colour. */
export interface BodyDrawing {
  svg: string;
  eyes: { cx: number; cy: number; s: number; c: string };
  /** Drawn over the eyes (the bowl's glass). */
  over?: string;
}

interface Body {
  /** Its name in the pickers; "Atlas is an owl too" takes it in lower case. */
  label: string;
  draw(p: FacePaint): BodyDrawing;
}

const shadow = (rx = 30, cx = 60, cy = 111) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="4" fill="#000" opacity=".1"/>`;
const ellipse = (cx: number, cy: number, rx: number, ry: number, fill: string, more = '') => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" ${more}/>`;
/** A shape on both sides of the middle (x 60): drawn once, and mirrored. */
const both = (svg: string) => `${svg}<g transform="matrix(-1 0 0 1 120 0)">${svg}</g>`;
/** The dark glass the eyes glow on, with a glint on its left. */
const visor = (x: number, y: number, w: number, h: number, fill = INK) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/><path d="M${x + h * 0.36} ${y + h * 0.36}q${h * 0.14} -${h * 0.2} ${h * 0.4} -${h * 0.2}h${w * 0.22}" stroke="#fff" stroke-width="2.5" stroke-linecap="round" fill="none" opacity=".22"/>`;
/** Light on the top left of something round. */
const shine = (cx: number, cy: number, rx = 11, ry = 6, turn = -28) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#fff" opacity=".32" transform="rotate(${turn} ${cx} ${cy})"/>`;
/** Rosy cheeks, either side of the middle. */
const cheeks = (dx: number, cy: number, r = 4.5, cx = 60) => `<g fill="${BLUSH}" opacity=".6"><ellipse cx="${cx - dx}" cy="${cy}" rx="${r}" ry="${r * 0.7}"/><ellipse cx="${cx + dx}" cy="${cy}" rx="${r}" ry="${r * 0.7}"/></g>`;
/** The shade along the bottom of a circle. */
const under = (cx: number, cy: number, r: number) => `<path d="M${cx - r} ${cy}a${r} ${r} 0 0 0 ${2 * r} 0a${r * 1.12} ${r * 1.02} 0 0 1 ${-2 * r} 0z" fill="#000" opacity=".13"/>`;

const BODIES = {
  blob: {
    label: 'Blob',
    draw: (p) => ({
      svg: `${shadow()}${both(ellipse(21, 72, 8, 12, p.shade, 'transform="rotate(16 21 72)"') + ellipse(46, 104, 12, 7, p.shade))}<circle cx="60" cy="62" r="40" fill="${p.main}"/>${under(60, 62, 40)}${shine(43, 35, 13, 7)}${visor(31, 46, 58, 31)}${cheeks(30, 83, 5)}`,
      eyes: { cx: 60, cy: 61.5, s: 11.5, c: GLOW },
    }),
  },
  screen: {
    label: 'Screen',
    draw: (p) => ({
      svg: `${shadow()}<path d="M51 78h18l4 26H47z" fill="${CREAM_SHADE}" ${edge}/><rect x="36" y="100" width="48" height="9" rx="4.5" fill="${CREAM}" ${edge}/><rect x="17" y="20" width="86" height="62" rx="15" fill="${CREAM}" ${edge}/><rect x="24" y="27" width="72" height="44" rx="10" fill="${p.main}"/><rect x="29" y="32" width="62" height="34" rx="7" fill="${p.visor}"/><path d="M36 41q1-4 6-4h12" stroke="#fff" stroke-width="2.5" stroke-linecap="round" fill="none" opacity=".25"/><circle cx="88" cy="76.5" r="2.2" fill="${p.main}"/><path d="M28 76.5h14" stroke="${EDGE}" stroke-width="2.5" stroke-linecap="round" opacity=".6"/>`,
      eyes: { cx: 60, cy: 49.5, s: 13, c: GLOW },
    }),
  },
  bowl: {
    label: 'Bowl',
    draw: (p) => ({
      svg: `${shadow()}<circle cx="60" cy="60" r="41" fill="#dff1f7" opacity=".45"/>${both(`<circle cx="33" cy="64" r="6" fill="${p.shade}"/>`)}<circle cx="60" cy="63" r="28" fill="${p.main}"/>${under(60, 63, 28)}${shine(48, 44, 8, 4)}${visor(39, 52, 42, 22)}<path d="M31 94h58l4 9a5 5 0 0 1-5 6H32a5 5 0 0 1-5-6z" fill="${CREAM}" ${edge}/>`,
      eyes: { cx: 60, cy: 63, s: 9, c: GLOW },
      over: `<circle cx="60" cy="60" r="41" fill="none" stroke="#7f9fab" stroke-width="3"/><path d="M28 47a35 35 0 0 1 17-18" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none" opacity=".85"/><circle cx="26.5" cy="55" r="2.5" fill="#fff" opacity=".85"/><line x1="60" y1="19" x2="60" y2="11" stroke="${p.shade}" stroke-width="3"/><circle cx="60" cy="9" r="5" fill="${p.main}"/>`,
    }),
  },
  cup: {
    label: 'Cup',
    draw: (p) => ({
      svg: `${shadow(28, 57)}${ellipse(44, 104, 9, 6, CREAM_SHADE, edge)}${ellipse(70, 104, 9, 6, CREAM_SHADE, edge)}<path d="M86 58h6a11 11 0 0 1 0 24h-9" fill="none" stroke="${EDGE}" stroke-width="11"/><path d="M86 58h6a11 11 0 0 1 0 24h-9" fill="none" stroke="${CREAM}" stroke-width="5"/><path d="M23 42h68c0 34-8 60-34 60S23 76 23 42z" fill="${CREAM}" ${edge}/><path d="M24.5 52h65q-.5 6-1.6 12H26q-1.2-6-1.5-12z" fill="${p.main}"/>${ellipse(57, 42, 34, 8, CREAM, edge)}${ellipse(57, 43, 28, 5, p.visor)}<path d="M44 42q6-3 12 0t12 0" stroke="${p.light}" stroke-width="2.5" stroke-linecap="round" fill="none" opacity=".8"/>${visor(34, 60, 46, 27, p.visor)}<path d="M46 27q-5-5 0-10t0-10M62 27q-5-5 0-10t0-10" stroke="${p.main}" stroke-width="3.5" stroke-linecap="round" fill="none" opacity=".45"/>`,
      eyes: { cx: 57, cy: 73.5, s: 10, c: GLOW },
    }),
  },
  mushroom: {
    label: 'Mushroom',
    draw: (p) => ({
      svg: `${shadow()}${both(ellipse(47, 106, 10, 6, CREAM_SHADE, edge))}<rect x="33" y="50" width="54" height="56" rx="24" fill="${CREAM}" ${edge}/><path d="M11 58C11 12 109 12 109 58c0 8-10 10-49 10S11 66 11 58z" fill="${p.main}"/><path d="M11 58c0 8 10 10 49 10s49-2 49-10c-6 5-20 6-49 6s-43-1-49-6z" fill="#000" opacity=".15"/>${shine(33, 36, 9, 4.5, -38)}<g fill="#fff" opacity=".92"><circle cx="61" cy="38" r="8.5"/><circle cx="32" cy="51" r="5.5"/><circle cx="88" cy="49" r="6"/><circle cx="83" cy="33" r="3"/></g>${cheeks(19, 92)}`,
      eyes: { cx: 60, cy: 83, s: 10.5, c: INK },
    }),
  },
  cat: {
    label: 'Cat',
    draw: (p) => ({
      svg: `${shadow()}<path d="M82 100c18 5 26-4 20-15" fill="none" stroke="${p.shade}" stroke-width="8" stroke-linecap="round"/><path d="M36 106c-2-22 6-34 24-34s26 12 24 34z" fill="${p.main}"/>${ellipse(60, 99, 12, 11, p.light)}${both(`${ellipse(46, 106, 10, 5.5, p.shade)}<path d="M24 50L27 18q1-4 5-2l21 15z" fill="${p.main}" stroke="${p.main}" stroke-width="3" stroke-linejoin="round"/><path d="M31 37l1.5-11 11 8z" fill="${BLUSH}" stroke="${BLUSH}" stroke-width="3" stroke-linejoin="round"/>`)}${ellipse(60, 57, 39, 31, p.main)}<path d="M54 27v8M60 26v11M66 27v8" stroke="${p.shade}" stroke-width="4" stroke-linecap="round"/>${visor(32, 43, 56, 27)}<path d="M56.5 75h7L60 79z" fill="${BLUSH}" stroke="${BLUSH}" stroke-width="2" stroke-linejoin="round"/>${both(`<path d="M22 70l-12-2M23 76l-11 3" stroke="${p.shade}" stroke-width="2.5" stroke-linecap="round"/>`)}`,
      eyes: { cx: 60, cy: 56.5, s: 12, c: GLOW },
    }),
  },
  fox: {
    label: 'Fox',
    draw: (p) => ({
      svg: `${shadow()}<path d="M82 104c22 2 34-16 24-38-10 4-22 10-28 24z" fill="${p.main}"/><path d="M106 66c5 11 4 20-1 27-6-3-10-9-10-17 3-4 7-8 11-10z" fill="${CREAM}" ${edge}/><path d="M38 106c-2-20 4-32 22-32s24 12 22 32z" fill="${p.main}"/><path d="M49 106c-2-14 2-22 11-22s13 8 11 22z" fill="${CREAM}"/>${both(`${ellipse(47, 106, 9, 5, p.visor)}<path d="M22 50l2-34q1-4 4-2l26 18z" fill="${p.main}" stroke="${p.main}" stroke-width="3" stroke-linejoin="round"/><path d="M29 36l1-13 13 9z" fill="${p.visor}" stroke="${p.visor}" stroke-width="2" stroke-linejoin="round"/>`)}<path d="M60 26c24 0 40 12 42 32-8 18-28 30-42 30S26 76 18 58c2-20 18-32 42-32z" fill="${p.main}"/><path d="M18 58c4-6 12-9 20-9 12 0 18 6 22 16 4-10 10-16 22-16 8 0 16 3 20 9-8 18-28 30-42 30S26 76 18 58z" fill="${CREAM}"/>${shine(43, 36, 9, 4)}${ellipse(60, 80, 6, 4.5, INK)}<ellipse cx="58.5" cy="78.5" rx="2" ry="1.2" fill="#fff" opacity=".6"/>${cheeks(30, 70, 4)}`,
      eyes: { cx: 60, cy: 61, s: 19, c: INK },
    }),
  },
  owl: {
    label: 'Owl',
    draw: (p) => ({
      svg: `${shadow()}${both(`<path d="M45 107v4M51 107v4" stroke="${BEAK_SHADE}" stroke-width="5" stroke-linecap="round"/><path d="M26 44l-3-24q0-4 4-3l22 11z" fill="${p.shade}" stroke="${p.shade}" stroke-width="3" stroke-linejoin="round"/>`)}<path d="M60 22c26 0 38 18 38 46 0 26-14 40-38 40S22 94 22 68c0-28 12-46 38-46z" fill="${p.main}"/><path d="M60 70c14 0 22 8 22 20 0 11-9 18-22 18s-22-7-22-18c0-12 8-20 22-20z" fill="${p.light}"/><path d="M47 88q4 5 8.5 0M56 96q4 5 8 0M64.5 88q4 5 8.5 0" stroke="${p.shade}" stroke-width="3" stroke-linecap="round" fill="none"/>${both(`<path d="M23 60c-9 10-9 26 1 38 6-8 8-24 4-38z" fill="${p.shade}"/><circle cx="43" cy="53" r="18.5" fill="${CREAM}" ${edge}/>`)}<path d="M54 61q6-5 12 0l-6 12z" fill="${BEAK}" stroke="${BEAK_SHADE}" stroke-width="2.5" stroke-linejoin="round"/>`,
      eyes: { cx: 60, cy: 53, s: 17, c: INK },
    }),
  },
  penguin: {
    label: 'Penguin',
    draw: (p) => ({
      svg: `${shadow()}${both(`${ellipse(46, 107, 12, 5.5, BEAK, `stroke="${BEAK_SHADE}" stroke-width="2.5"`)}<path d="M27 60c-12 8-17 20-15 32 10 0 18-8 20-20z" fill="${p.shade}"/>`)}<path d="M60 20c25 0 37 18 37 46 0 25-13 40-37 40S23 91 23 66c0-28 12-46 37-46z" fill="${p.main}"/>${shine(42, 31, 10, 5)}<path d="M60 48c5-9 12-13 19-11 8 2 11 11 8 20 4 5 5 11 5 17-2 17-14 27-32 27S30 91 28 74c0-6 1-12 5-17-3-9 0-18 8-20 7-2 14 2 19 11z" fill="${CREAM}" ${edge}/><path d="M52 69q8-6 16 0l-8 8z" fill="${BEAK}" stroke="${BEAK_SHADE}" stroke-width="2.5" stroke-linejoin="round"/>${cheeks(23, 71)}`,
      eyes: { cx: 60, cy: 57, s: 15, c: INK },
    }),
  },
  frog: {
    label: 'Frog',
    draw: (p) => ({
      svg: `${shadow(34)}${both(`<path d="M30 84c-14 2-18 14-12 24h28z" fill="${p.shade}"/>${ellipse(28, 107, 14, 4.5, p.main)}<circle cx="38" cy="37" r="19" fill="${p.main}"/>`)}${ellipse(60, 74, 42, 34, p.main)}<path d="M60 108c-18 0-28-7-30-17 8-6 18-9 30-9s22 3 30 9c-2 10-12 17-30 17z" fill="${p.light}"/><path d="M34 70q26 18 52 0" stroke="${p.visor}" stroke-width="4" stroke-linecap="round" fill="none"/>${both(`<circle cx="38" cy="37" r="13.5" fill="${CREAM}"/><circle cx="55" cy="62" r="1.6" fill="${p.visor}"/>${ellipse(47, 107, 7, 4, p.shade)}`)}${cheeks(32, 69, 5)}`,
      eyes: { cx: 60, cy: 37, s: 22, c: INK },
    }),
  },
  duck: {
    label: 'Duck',
    draw: (p) => ({
      svg: `${shadow(36)}<path d="M60 16c-3-8 4-11 9-8-3 2-3 5-2 8z" fill="${p.main}" stroke="${p.main}" stroke-width="3" stroke-linejoin="round"/><path d="M14 78c4 2 9 2 14 0 8-5 18-8 32-8s24 3 32 8c5 2 10 2 14 0 2 20-14 32-46 32S12 98 14 78z" fill="${p.main}"/><path d="M14 78c2 18 18 26 46 26s44-8 46-26c2 20-14 32-46 32S12 98 14 78z" fill="#000" opacity=".13"/>${both(`<path d="M26 84c2 12 10 17 20 14 0-8-6-14-20-14z" fill="${p.shade}"/>`)}<circle cx="60" cy="48" r="33" fill="${p.main}"/>${shine(46, 25, 10, 5)}${visor(34, 33, 52, 26)}<path d="M41 68c0-6 9-8 19-8s19 2 19 8-9 11-19 11-19-5-19-11z" fill="${BEAK}" stroke="${BEAK_SHADE}" stroke-width="2.5"/><path d="M43 69q17 6 34 0" stroke="${BEAK_SHADE}" stroke-width="2.5" stroke-linecap="round" fill="none"/>`,
      eyes: { cx: 60, cy: 46, s: 11, c: GLOW },
    }),
  },
  octopus: {
    label: 'Octopus',
    draw: (p) => ({
      svg: `${shadow(38)}${both(`<path d="M30 74c-2 16-8 20-16 18-6-2-5-9 0-9" fill="none" stroke="${p.shade}" stroke-width="9" stroke-linecap="round"/><path d="M40 78c0 18-4 27-14 27-6 0-7-7-2-8" fill="none" stroke="${p.main}" stroke-width="10" stroke-linecap="round"/><path d="M53 80c0 14-1 22-7 26" fill="none" stroke="${p.shade}" stroke-width="10" stroke-linecap="round"/>`)}<path d="M60 18c26 0 40 18 40 38 0 14-6 22-12 30-8 6-48 6-56 0-6-8-12-16-12-30 0-20 14-38 40-38z" fill="${p.main}"/>${shine(40, 32, 11, 6)}<g fill="${p.light}"><circle cx="76" cy="28" r="4"/><circle cx="86" cy="37" r="2.5"/><circle cx="69" cy="23" r="2"/></g>${visor(32, 46, 56, 28)}${cheeks(26, 80)}`,
      eyes: { cx: 60, cy: 60, s: 12, c: GLOW },
    }),
  },
  ghost: {
    label: 'Ghost',
    draw: (p) => ({
      svg: `${shadow(24)}${both(`<path d="M30 60c-10 0-19 7-18 16 7 4 15 1 22-6z" fill="${p.shade}"/>`)}<path d="M60 17c24 0 37 18 37 41v37c0 11-9 13-15 4-4-6-8-6-11 0-5 10-17 10-22 0-3-6-7-6-11 0-6 9-15 7-15-4V58c0-23 13-41 37-41z" fill="${p.main}"/><path d="M23 84v11c0 11 9 13 15 4 4-6 8-6 11 0 5 10 17 10 22 0 3-6 7-6 11 0 6 9 15 7 15-4V84c0 10-9 13-15 4-4-6-8-6-11 0-5 10-17 10-22 0-3-6-7-6-11 0-6 9-15 6-15-4z" fill="${p.shade}"/>${shine(42, 32, 11, 6, -40)}${visor(32, 42, 56, 29)}${cheeks(26, 78, 5)}`,
      eyes: { cx: 60, cy: 56.5, s: 12, c: GLOW },
    }),
  },
  robot: {
    label: 'Robot',
    draw: (p) => ({
      svg: `${shadow()}<path d="M60 26V13" stroke="${p.shade}" stroke-width="4"/><circle cx="60" cy="11" r="5.5" fill="${p.light}"/>${both(`<rect x="40" y="98" width="14" height="11" rx="4" fill="${p.shade}"/><path d="M36 84c-10 0-13 6-12 14" fill="none" stroke="${p.shade}" stroke-width="7" stroke-linecap="round"/><rect x="13" y="42" width="12" height="20" rx="5" fill="${p.shade}"/>`)}<rect x="36" y="74" width="48" height="29" rx="9" fill="${p.main}"/><rect x="36" y="74" width="48" height="8" fill="#000" opacity=".14"/><rect x="47" y="86" width="26" height="11" rx="4" fill="${CREAM}"/><circle cx="54" cy="91.5" r="2.5" fill="${p.main}"/><path d="M60 91.5h8" stroke="${EDGE}" stroke-width="2.5" stroke-linecap="round"/><rect x="20" y="24" width="80" height="54" rx="16" fill="${p.main}"/><path d="M33 31h20" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".32"/><rect x="28" y="37" width="64" height="31" rx="11" fill="${INK}"/><path d="M36 47q1-4 5-4h13" stroke="#fff" stroke-width="2.5" stroke-linecap="round" fill="none" opacity=".22"/><g fill="${p.shade}"><circle cx="27" cy="72" r="2"/><circle cx="93" cy="72" r="2"/></g>`,
      eyes: { cx: 60, cy: 52.5, s: 13, c: GLOW },
    }),
  },
  rocket: {
    label: 'Rocket',
    draw: (p) => ({
      svg: `${shadow(20)}<path d="M48 94c-2 8 4 16 12 20 8-4 14-12 12-20z" fill="${BEAK}"/><path d="M54 94c-1 5 2 9 6 12 4-3 7-7 6-12z" fill="${GLOW}"/>${both(`<path d="M33 62c-14 8-19 20-17 36 8-6 15-8 24-8z" fill="${p.main}"/><path d="M16 98c8-6 15-8 24-8l-2-8c-10 1-17 6-22 16z" fill="#000" opacity=".15"/>`)}<path d="M60 10c22 16 30 36 30 54 0 12-4 22-9 30H39c-5-8-9-18-9-30 0-18 8-38 30-54z" fill="${CREAM}" ${edge}/><path d="M60 10c10 7 17 15 22 24-12 6-32 6-44 0 5-9 12-17 22-24z" fill="${p.main}"/>${shine(50, 26, 7, 3, -48)}<path d="M36 88h48l-3.5 7h-41z" fill="${p.main}"/><rect x="33" y="43" width="54" height="36" rx="18" fill="${p.shade}"/>${visor(37, 47, 46, 28)}`,
      eyes: { cx: 60, cy: 61, s: 10, c: GLOW },
    }),
  },
  cactus: {
    label: 'Cactus',
    draw: (p) => ({
      svg: `${shadow(28)}${both(`<path d="M42 54H30c-7 0-10-4-10-10v-7" fill="none" stroke="${p.shade}" stroke-width="12" stroke-linecap="round"/>`)}<rect x="37" y="18" width="46" height="66" rx="23" fill="${p.main}"/><path d="M49 28v34M71 28v34" stroke="${p.shade}" stroke-width="3" stroke-linecap="round" opacity=".75"/><path d="M60 24v36" stroke="${p.light}" stroke-width="3" stroke-linecap="round"/><g fill="${BLUSH}"><circle cx="60" cy="10" r="5"/><circle cx="53" cy="15" r="5"/><circle cx="67" cy="15" r="5"/><circle cx="56" cy="21" r="5"/><circle cx="64" cy="21" r="5"/></g><circle cx="60" cy="16" r="3.5" fill="${GLOW}"/><path d="M30 70h60l-5 33q-1 7-8 7H43q-7 0-8-7z" fill="${CREAM}" ${edge}/><rect x="26" y="62" width="68" height="13" rx="6" fill="${CREAM_SHADE}" ${edge}/>${cheeks(21, 98, 4)}`,
      eyes: { cx: 60, cy: 89, s: 11, c: INK },
    }),
  },
} as const satisfies Record<string, Body>;

export type CompanionBody = keyof typeof BODIES;

/** The bodies, in the order a new companion is given the first one no other companion has. */
export const COMPANION_BODIES = Object.keys(BODIES) as [CompanionBody, ...CompanionBody[]];
export const BODY_LABELS = Object.fromEntries(COMPANION_BODIES.map((b) => [b, BODIES[b].label])) as Record<CompanionBody, string>;

/** A body's drawing in a companion's colours. */
export const bodyDrawing = (body: CompanionBody, paint: FacePaint): BodyDrawing => BODIES[body].draw(paint);
