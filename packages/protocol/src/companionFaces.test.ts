import { describe, expect, it } from 'vitest';
import { avatarState, COMPANION_BODIES, COMPANION_COLORS, darken, faceSvg, facePaint, firstUnusedBody, firstUnusedColor, voiceLine, AVATAR_STATES, type AvatarSignals } from './companionFaces.ts';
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
    expect(avatarState({ ...none, done: true })).toBe('done');
    expect(avatarState({ ...none, done: true, looking: true })).toBe('looking');
    expect(avatarState({ ...none, looking: true, working: true })).toBe('working');
    expect(avatarState({ ...none, working: true, error: true })).toBe('error');
    expect(avatarState({ question: true, error: true, working: true, looking: true, done: true })).toBe('question');
  });
});

describe('companion faces: the drawing', () => {
  it('darkens the companion colour for its darker parts and the cup’s visor', () => {
    expect(darken('#7c4dd6', 0.2)).toBe('#633eab');
    expect(facePaint('violet', false)).toEqual({ main: '#7c4dd6', shade: '#633eab', visor: darken('#7c4dd6', 0.55) });
  });

  it('draws the visor head at 24px and less, the body at 32, and the sign from 64', () => {
    const paint = facePaint('violet', false);
    expect(faceSvg('screen', 'idle', 16, paint)).toContain('r="58"');
    expect(faceSvg('screen', 'idle', 32, paint)).not.toContain('r="58"');
    expect(faceSvg('blob', 'question', 32, paint)).not.toContain('#005cc5');
    expect(faceSvg('blob', 'question', 64, paint)).toContain('#005cc5');
    // The cup stays cream, its visor the companion colour darkened.
    expect(faceSvg('cup', 'idle', 32, paint)).toContain('#f5eee2');
    expect(faceSvg('cup', 'idle', 32, paint)).toContain(paint.visor);
  });

  it('draws each state of a body the same way every time', () => {
    const paint = facePaint('violet', false);
    expect(Object.fromEntries(AVATAR_STATES.map((state) => [state, faceSvg('blob', state, 96, paint)]))).toMatchSnapshot();
  });
});
