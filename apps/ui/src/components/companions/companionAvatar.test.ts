import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CompanionAvatarView } from './CompanionAvatarView.tsx';
import { mayHaveMoment, motionClasses, MOMENT_GAP_MS, nextBlinkMs, pupilShift } from './companionMotion.ts';

const nova = { name: 'Nova', appearance: 'face' as const, body: 'blob' as const, color: 'violet' as const };
const render = (props: Partial<Parameters<typeof CompanionAvatarView>[0]>) => renderToStaticMarkup(createElement(CompanionAvatarView, { companion: nova, state: 'idle', size: 32, dark: false, ...props }));

describe('CompanionAvatarView', () => {
  it('draws the body at 96, 64 and 32, the visor head at 24 and 16, and the sign from 64', () => {
    for (const size of [96, 64, 32, 24, 16] as const) {
      const html = render({ size, state: 'question' });
      expect(html).toContain(`data-avatar-size="${size}"`);
      expect(html.includes('r="58"')).toBe(size <= 24);
      expect(html.includes('#005cc5')).toBe(size >= 32);
    }
    // The 32px question badge, and no sign at 32.
    expect(render({ size: 32, state: 'question' })).toContain('data-avatar-badge');
    expect(render({ size: 64, state: 'question' })).not.toContain('data-avatar-badge');
  });

  it('names itself with its state, or hides when its name is in the text beside it', () => {
    expect(render({ state: 'question' })).toContain('role="img" aria-label="Nova, has a question"');
    expect(render({ labelled: false })).toContain('aria-hidden="true"');
  });

  it('draws the plain initial with a status dot in the state’s colour, at every size', () => {
    for (const size of [96, 64, 32, 24, 16] as const) {
      const html = render({ companion: { ...nova, appearance: 'initial' }, size, state: 'working' });
      expect(html).toContain('>N<');
      expect(html).toContain('data-avatar-dot="working"');
      expect(html).toContain('bg-accent-ink');
      expect(html).not.toContain('<svg');
    }
  });

  it('uses the colour’s dark value in dark mode', () => {
    expect(render({ dark: false })).toContain('#7c4dd6');
    expect(render({ dark: true })).toContain('#a98bf0');
  });
});

describe('companion motion', () => {
  it('renders no animation classes with reduced motion', () => {
    expect(motionClasses({ reduced: true, hopping: true, blinking: true, moment: 'hop' })).toBe('');
    expect(render({ motion: motionClasses({ reduced: true, hopping: true, blinking: true }) })).not.toMatch(/companion-(hop|blink|stretch|away)/);
    expect(motionClasses({ reduced: false, hopping: true, blinking: false })).toBe('companion-hop');
  });

  it('blinks every 4 to 7 seconds, turns its pupils 2 at most, and has a moment every few minutes, never while it asks or failed', () => {
    expect(nextBlinkMs(() => 0)).toBe(4_000);
    expect(nextBlinkMs(() => 1)).toBe(7_000);
    expect(pupilShift({ x: 1000, y: 0 }, { x: 0, y: 0 })).toEqual({ x: 2, y: 0 });
    expect(pupilShift({ x: 30, y: 0 }, { x: 0, y: 0 }).x).toBeLessThan(1);
    expect(mayHaveMoment('idle', 0, MOMENT_GAP_MS)).toBe(true);
    expect(mayHaveMoment('idle', 1, MOMENT_GAP_MS)).toBe(false);
    expect(mayHaveMoment('question', 0, MOMENT_GAP_MS)).toBe(false);
    expect(mayHaveMoment('error', 0, MOMENT_GAP_MS)).toBe(false);
  });
});
