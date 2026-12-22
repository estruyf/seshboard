import { describe, expect, it } from 'vitest';
import { assignMissingLanes, firstFreeLane, JOB_LANES, laneColor, avatarState, BODY_LABELS, COMPANION_BODIES, COMPANION_COLORS, COMPANION_COLOR_NAMES, darken, lighten, faceSvg, facePaint, firstUnusedBody, firstUnusedColor, voiceLine, AVATAR_STATES, type AvatarSignals } from './companionFaces.ts';
import { bodyDrawing, GLOW, INK } from './companionBodies.ts';
import { companionSystemText } from './companions.ts';

/** WCAG contrast of two hex colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('companion faces: the model', () => {
  it('gives a new companion the first body no other companion has, and round again once all are taken', () => {
    expect(firstUnusedBody([])).toBe('blob');
    expect(firstUnusedBody(['blob', 'screen'])).toBe('bowl');
    expect(firstUnusedBody(['screen', null])).toBe('blob');
    expect(firstUnusedBody([...COMPANION_BODIES])).toBe('blob');
    expect(firstUnusedBody([...COMPANION_BODIES, 'blob'])).toBe('screen');
  });

  it('gives it the first colour no other companion has, Nova’s violet first', () => {
    expect(firstUnusedColor([])).toBe('violet');
    expect(COMPANION_COLORS.violet.light).toBe('#7c4dd6');
    expect(firstUnusedColor(['violet'])).toBe('teal');
  });

  it('keeps every colour at 3:1 against the app’s surfaces, in light and in dark', () => {
    for (const { light, dark } of Object.values(COMPANION_COLORS)) {
      for (const surface of ['#ffffff', '#f4f6fa']) expect(contrast(light, surface)).toBeGreaterThanOrEqual(3);
      for (const surface of ['#15181f', '#202736']) expect(contrast(dark, surface)).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps every two colours far enough apart to tell their companions from each other, in light and in dark', () => {
    /** CIELAB, where a distance is about how different two colours look. */
    const lab = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const [x, y, z] = [f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), f(0.2126 * r + 0.7152 * g + 0.0722 * b), f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089)];
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    const distance = (a: string, b: string) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]!));
    for (const mode of ['light', 'dark'] as const)
      for (const [i, a] of COMPANION_COLOR_NAMES.entries()) for (const b of COMPANION_COLOR_NAMES.slice(0, i)) expect(distance(COMPANION_COLORS[a][mode], COMPANION_COLORS[b][mode]), `${a} and ${b}, ${mode}`).toBeGreaterThan(20);
  });

  it('adds one line to its instructions for a voice, and none for Calm', () => {
    const base = { name: 'Nova', projects: [], allProjects: true, instructions: '', notes: '', notesPath: '/n/notes.md' };
    const calm = companionSystemText({ ...base, voice: 'calm' });
    expect(voiceLine('calm')).toBeNull();
    expect(calm).toBe(companionSystemText(base));
    for (const voice of ['cheerful', 'terse'] as const) {
      const text = companionSystemText({ ...base, voice });
      expect(text.split('\n\n').length).toBe(calm.split('\n\n').length + 1);
      expect(text).toContain(voiceLine(voice)!);
    }
  });
});

describe('a companion’s persona', () => {
  const base = { name: 'Nova', projects: [], allProjects: true, instructions: 'Branch from dev.', notes: '', notesPath: '/n/notes.md' };
  it('adds nothing when empty', () => {
    expect(companionSystemText({ ...base, persona: '  ' })).toBe(companionSystemText(base));
  });

  it('comes as one block after the role and before the instructions, and works with the voice', () => {
    const text = companionSystemText({ ...base, persona: 'A patient senior engineer who likes small steps.', voice: 'terse' });
    const blocks = text.split('\n\n');
    const persona = blocks.findIndex((b) => b.startsWith('Your persona, from the user: A patient senior engineer who likes small steps.'));
    expect(persona).toBeGreaterThan(0);
    expect(blocks[persona]).toContain('never your rules, your tools or your limits');
    expect(persona).toBeLessThan(blocks.findIndex((b) => b.startsWith('Instructions from the user:')));
    expect(text).toContain(voiceLine('terse')!);
    expect(blocks.length).toBe(companionSystemText(base).split('\n\n').length + 2);
  });
});

describe('companion faces: the state', () => {
  const none: AvatarSignals = { question: false, error: false, working: false, looking: false, done: false };
  it('picks one state by priority: question, error, working, looking, done, idle', () => {
    expect(avatarState(none)).toBe('idle');
    expect(avatarState({ ...none, sleeping: true })).toBe('sleeping');
    for (const active of ['question', 'error', 'working', 'looking', 'done'] as const) {
      expect(avatarState({ ...none, sleeping: true, [active]: true })).toBe(active);
    }
    expect(avatarState({ ...none, done: true })).toBe('done');
    expect(avatarState({ ...none, done: true, looking: true })).toBe('looking');
    expect(avatarState({ ...none, looking: true, working: true })).toBe('working');
    expect(avatarState({ ...none, working: true, error: true })).toBe('error');
    expect(avatarState({ question: true, error: true, working: true, looking: true, done: true })).toBe('question');
  });
});

describe('companion faces: the drawing', () => {
  it('lightens and darkens the companion colour for its lit and shaded parts and the cup’s visor', () => {
    expect(lighten('#7c4dd6', 0.3)).toBe('#a382e2');
    expect(darken('#7c4dd6', 0.2)).toBe('#633eab');
    expect(facePaint('violet', false)).toEqual({ main: '#7c4dd6', light: lighten('#7c4dd6', 0.3), shade: '#633eab', visor: darken('#7c4dd6', 0.55) });
  });

  it('draws the visor head at 24px and less, the body at 32, and the sign from 64', () => {
    const paint = facePaint('violet', false);
    expect(faceSvg('screen', 'idle', 16, paint)).toContain('r="58"');
    expect(faceSvg('screen', 'idle', 32, paint)).not.toContain('r="58"');
    expect(faceSvg('blob', 'question', 32, paint)).not.toContain('#005cc5');
    expect(faceSvg('blob', 'question', 64, paint)).toContain('#005cc5');
    // The cup stays cream, its visor the companion colour darkened.
    expect(faceSvg('cup', 'idle', 32, paint)).toContain('#f7efe1');
    expect(faceSvg('cup', 'idle', 32, paint)).toContain(paint.visor);
  });

  it('draws every body, each its own, in the companion’s colour, without ids (a page draws a face many times)', () => {
    const drawn = new Set<string>();
    for (const body of COMPANION_BODIES) {
      for (const color of COMPANION_COLOR_NAMES) {
        const paint = facePaint(color, false);
        const svg = faceSvg(body, 'idle', 32, paint);
        expect(svg, body).toContain(paint.main);
        expect(svg, body).not.toMatch(/undefined|NaN|\bid=|url\(/);
        // Every group it opens is closed: the eyes, the body, the mirrored halves.
        expect(svg.split('<g').length, body).toBe(svg.split('</g>').length);
      }
      drawn.add(faceSvg(body, 'default', 32, facePaint('violet', false)));
    }
    expect(drawn.size).toBe(COMPANION_BODIES.length);
    expect(new Set(Object.values(BODY_LABELS)).size).toBe(COMPANION_BODIES.length);
  });

  it('keeps the eyes off the companion’s colour: on a visor they glow, on a cream part they are dark', () => {
    for (const body of COMPANION_BODIES) for (const color of COMPANION_COLOR_NAMES) for (const dark of [false, true]) {
      const { eyes, svg } = bodyDrawing(body, facePaint(color, dark));
      expect([GLOW, INK], body).toContain(eyes.c);
      const on = eyes.c === INK ? '#f7efe1' : svg.includes(`fill="${INK}"/><path`) ? INK : facePaint(color, dark).visor;
      expect(contrast(eyes.c, on), `${body}, ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('draws each state of a body the same way every time', () => {
    const paint = facePaint('violet', false);
    expect(Object.fromEntries(AVATAR_STATES.map((state) => [state, faceSvg('blob', state, 96, paint)]))).toMatchSnapshot();
  });

  it('draws distinct still states and supplies motion only when requested and allowed by the system', () => {
    for (const body of COMPANION_BODIES) {
      const paint = facePaint('violet', false);
      for (const state of AVATAR_STATES) {
        const still = faceSvg(body, state, 96, paint, 'off');
        const animated = faceSvg(body, state, 96, paint, 'auto');
        expect(still).not.toContain('<style>');
        expect(animated).toContain('@media (prefers-reduced-motion: no-preference)');
        expect(animated).toContain(still.slice(still.indexOf('<g class="companion-body">'), -6));
      }
      expect(faceSvg(body, 'sleeping', 96, paint)).toContain('companion-z');
      expect(faceSvg(body, 'idle', 96, paint)).not.toContain('companion-z');
      expect(faceSvg(body, 'idle', 24, paint, 'auto')).not.toContain('<style>');
    }
  });
});

describe('job lanes', () => {
  it('gives the first lane no live job uses, in palette order', () => {
    expect(firstFreeLane([])).toBe(0);
    expect(firstFreeLane([0, 1])).toBe(2);
    expect(firstFreeLane([1, 2])).toBe(0);
  });

  it('reuses a lane once its job is done, and with every lane taken the one fewest jobs use', () => {
    expect(firstFreeLane([0, 2])).toBe(1);
    const all = JOB_LANES.map((_, i) => i);
    expect(firstFreeLane(all)).toBe(0);
    expect(firstFreeLane([...all, 0])).toBe(1);
  });

  it('gives rows from before lanes one by the same rule, oldest first, and leaves the rest', () => {
    const live = new Set(['a', 'b', 'c']);
    const lanes = assignMissingLanes([{ sessionId: 'a', lane: 0 }, { sessionId: 'old', lane: null }, { sessionId: 'b', lane: null }, { sessionId: 'c', lane: null }], (id) => live.has(id));
    expect([...lanes]).toEqual([['old', 1], ['b', 1], ['c', 2]]);
  });

  it('keeps every lane at 3:1 against the surfaces, in light and in dark, and apart from the state colours', () => {
    for (const { light, dark } of JOB_LANES) {
      for (const surface of ['#ffffff', '#f4f6fa']) expect(contrast(light, surface)).toBeGreaterThanOrEqual(3);
      for (const surface of ['#15181f', '#202736']) expect(contrast(dark, surface)).toBeGreaterThanOrEqual(3);
    }
    // Pink needs you, yellow working, blue unread, green background, red failed (Demo Time's), in the same mode.
    const states = { light: ['#d1186b', '#916c00', '#005cc5', '#00806f', '#d73a49'], dark: ['#ed217c', '#ffd43b', '#74c0fc', '#51cf66', '#ff6b6b'] };
    const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const distance = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]!));
    for (const lane of JOB_LANES) for (const mode of ['light', 'dark'] as const) for (const state of states[mode]) expect(distance(lane[mode], state)).toBeGreaterThan(45);
    expect(new Set(JOB_LANES.map((l) => l.light)).size).toBe(JOB_LANES.length);
    expect(laneColor(JOB_LANES.length + 1, false)).toBe(JOB_LANES[1].light);
  });
});
