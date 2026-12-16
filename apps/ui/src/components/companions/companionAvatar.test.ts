import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompanionAvatarView } from './CompanionAvatarView.tsx';
import { afterAnimation, companionPace, DOZE_AFTER_MS, loopState, mayHaveMoment, MomentScheduler, motionClasses, motionMode, MOMENT_GAP_MS, MOMENT_MS, nextBlinkMs, PlayedOnce, pupilShift, SLOW_AFTER_MS, type MomentKind } from './companionMotion.ts';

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
  it('is Off with reduced motion, whatever the setting', () => {
    expect(motionMode('lively', true)).toBe('off');
    expect(motionMode('calm', true)).toBe('off');
    expect(motionMode('lively', false)).toBe('lively');
    expect(motionMode(undefined, false)).toBe('lively');
  });

  it('renders no animation classes when Off or with reduced motion', () => {
    const everything = { hopping: true, blinks: true, moment: 'hop' as const, loop: 'working' as const, size: 96 as const, shake: true };
    expect(motionClasses({ mode: 'off', ...everything })).toBe('');
    expect(motionClasses({ mode: motionMode('lively', true), ...everything })).toBe('');
    expect(render({ motion: motionClasses({ mode: motionMode('lively', true), ...everything }) })).not.toMatch(/companion-(hop|blink|loop|stretch|away|shake|doze)/);
    expect(loopState({ mode: 'off', state: 'working', size: 96, loop: true })).toBeNull();
  });

  it('plays only the hop (and the blink on its page) when Calm: nothing loops, no moments', () => {
    expect(loopState({ mode: 'calm', state: 'question', size: 96, loop: true })).toBeNull();
    expect(motionClasses({ mode: 'calm', hopping: true, moment: 'stretch', loop: 'question', size: 96, shake: true })).toBe('companion-hop');
    expect(motionClasses({ mode: 'calm', hopping: false, blinks: true })).toBe('companion-blinks');
  });

  it('loops every state from 32px when Lively (the sidebar and the rail too), and none below', () => {
    for (const state of ['idle', 'working', 'question', 'done', 'error', 'looking'] as const) {
      expect(loopState({ mode: 'lively', state, size: 96, loop: true })).toBe(state);
      expect(loopState({ mode: 'lively', state, size: 32, loop: true })).toBe(state);
      // Calm, Off and Reduce motion: no loop on a row either.
      expect(loopState({ mode: 'calm', state, size: 32, loop: true })).toBeNull();
      expect(loopState({ mode: motionMode('lively', true), state, size: 32, loop: true })).toBeNull();
      expect(loopState({ mode: 'lively', state, size: 24, loop: true })).toBeNull();
      expect(loopState({ mode: 'lively', state, size: 96, loop: false })).toBeNull();
    }
    expect(motionClasses({ mode: 'lively', hopping: false, loop: 'question', size: 32 })).toBe('companion-loop companion-loop-question companion-loop-small');
    expect(motionClasses({ mode: 'lively', hopping: false, loop: 'idle', size: 32 })).toBe('companion-loop companion-loop-idle companion-loop-small');
    // Off (or Reduce motion): a still face, whatever the state or the change of state.
    expect(motionClasses({ mode: motionMode('lively', true), hopping: true, loop: 'working', size: 32, shake: true })).toBe('');
    // The row's face carries its state's loop as classes, for the CSS to play.
    const row = render({ state: 'idle', size: 32, motion: motionClasses({ mode: 'lively', hopping: false, loop: loopState({ mode: 'lively', state: 'idle', size: 32, loop: true }), size: 32 }) });
    expect(row).toContain('companion-loop-idle companion-loop-small');
    expect(row).toContain('data-avatar-state="idle"');
    expect(render({ state: 'working', size: 96, motion: motionClasses({ mode: 'lively', hopping: false, loop: 'working', size: 96 }) })).toContain('companion-loop-working');
  });

  it('stops done after its three plays and shakes once per new error', () => {
    // styles.css plays done's jump three times; its end settles the face, and it stays settled for that done.
    expect(afterAnimation('companion-done-jump')).toBe('settle');
    expect(afterAnimation('companion-shake')).toBe('shaken');
    expect(afterAnimation('companion-breathe')).toBeNull();
    expect(loopState({ mode: 'lively', state: 'done', size: 96, loop: true, settled: true })).toBeNull();
    const played = new PlayedOnce();
    played.seen('Nova', 'done');
    expect(played.has('Nova', 'done')).toBe(false);
    played.mark('Nova', 'done');
    played.seen('Nova', 'done');
    expect(played.has('Nova', 'done')).toBe(true);
    // A new error after another state shakes again; the same error drawn again does not.
    played.seen('Nova', 'error');
    played.mark('Nova', 'error');
    played.seen('Nova', 'error');
    expect(played.has('Nova', 'error')).toBe(true);
    played.seen('Nova', 'idle');
    played.seen('Nova', 'error');
    expect(played.has('Nova', 'error')).toBe(false);
  });

  it('pauses the loops when the window is not focused and slows them after 30 seconds without input', () => {
    expect(companionPace({ focused: false, lastInputAt: 0, now: 0 })).toBe('paused');
    expect(companionPace({ focused: true, lastInputAt: 0, now: SLOW_AFTER_MS - 1 })).toBe('normal');
    expect(companionPace({ focused: true, lastInputAt: 0, now: SLOW_AFTER_MS })).toBe('slow');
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

describe('moments', () => {
  afterEach(() => vi.useRealTimers());

  it('plays one at a time, at most one every few minutes, never during a question or an error', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const shown: Array<MomentKind | null> = [];
    const moments = new MomentScheduler((kind) => shown.push(kind));
    expect(moments.request('hop', 'idle')).toBe(true);
    expect(shown).toEqual(['hop']);
    vi.advanceTimersByTime(MOMENT_MS.hop);
    expect(shown).toEqual(['hop', null]);
    expect(moments.request('stretch', 'idle')).toBe(false);
    vi.advanceTimersByTime(MOMENT_GAP_MS);
    expect(moments.request('stretch', 'question')).toBe(false);
    expect(moments.request('away', 'error')).toBe(false);
    expect(moments.request('away', 'working')).toBe(true);
    moments.dispose();
  });

  it('dozes off after a long idle and wakes on another state', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const shown: Array<MomentKind | null> = [];
    const moments = new MomentScheduler((kind) => shown.push(kind));
    moments.state('idle');
    vi.advanceTimersByTime(DOZE_AFTER_MS - 1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual(['doze']);
    moments.state('working');
    expect(shown).toEqual(['doze', null]);
    vi.advanceTimersByTime(DOZE_AFTER_MS * 2);
    expect(shown).toEqual(['doze', null]);
    moments.dispose();
  });
});
