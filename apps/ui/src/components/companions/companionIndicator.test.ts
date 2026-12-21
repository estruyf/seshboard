import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { companionIndicator, indicatorLabel, indicatorSignals, indicatorTip, type IndicatorSignals } from './companionIndicator.ts';
import { CompanionIndicatorView } from './CompanionIndicatorView.tsx';

const idle: IndicatorSignals = { own: 'idle', started: [] };
const draw = (signals: IndicatorSignals, mode: 'lively' | 'calm' | 'off' = 'lively', unreadDot = true) =>
  renderToStaticMarkup(createElement(CompanionIndicatorView, { indicator: companionIndicator(signals, mode), unreadDot, children: createElement('span', { 'data-face': true }) }));

describe('companionIndicator', () => {
  it('idle: no ring, no badge, no motion', () => {
    const i = companionIndicator(idle, 'lively');
    expect(i).toMatchObject({ ring: 'none', motion: 'still', count: null, unread: false, words: ['Asleep'] });
    expect(indicatorTip('Nova', i)).toBe('Nova · Asleep');
    const html = draw(idle);
    expect(html).toContain('data-companion-indicator="none"');
    expect(html).not.toContain('data-companion-ring');
    expect(html).not.toContain('data-companion-count');
  });

  it('working: its own chat, a session it started, starting or a look turn the ring', () => {
    for (const signals of [{ own: 'running' }, { own: 'idle', started: ['running'] }, { own: 'idle', started: ['background'] }, { own: undefined, starting: true }, { own: 'idle', looking: true }] as const) {
      expect(companionIndicator({ started: [], ...signals } as IndicatorSignals, 'lively')).toMatchObject({ ring: 'working', motion: 'spin' });
    }
    expect(companionIndicator({ own: 'idle', looking: true, started: [] }, 'lively').words).toEqual(['Looking around']);
    expect(companionIndicator({ own: undefined, starting: true, started: [] }, 'lively').words).toEqual(['Working']);
  });

  it('counts the sessions it runs from two, and names them in the tooltip and the label', () => {
    const one = companionIndicator({ own: 'idle', started: ['running', 'idle'] }, 'lively');
    expect(one.count).toBeNull();
    expect(indicatorTip('Nova', one)).toBe('Nova · Working · 1 session running');
    const two = companionIndicator({ own: 'running', started: ['running', 'background', 'unread'] }, 'lively');
    expect(two.count).toBe(2);
    expect(indicatorTip('Nova', two)).toBe('Nova · Working · 2 sessions running');
    expect(indicatorLabel('Nova', two)).toBe('Nova, Working, 2 sessions running');
    expect(draw({ own: 'running', started: ['running', 'running'] })).toContain('data-companion-count="2"');
  });

  it('Has a question beats working: its own question or a started session waiting, in the attention colour', () => {
    const own = companionIndicator({ own: 'needs-you', started: ['running'] }, 'lively');
    expect(own).toMatchObject({ ring: 'needs-you', motion: 'pulse' });
    expect(indicatorTip('Juno', own)).toBe('Juno · Has a question · 1 session running');
    const started = companionIndicator({ own: 'idle', started: ['needs-you', 'needs-you'] }, 'lively');
    expect(started.ring).toBe('needs-you');
    expect(indicatorLabel('Juno', started)).toBe('Juno, Has a question, 2 waiting on you');
    const html = draw({ own: 'needs-you', started: [] });
    expect(html).toContain('border-warn');
    expect(html).toContain('data-companion-ring-pulse');
  });

  it('counts what waits on you as its tab does, over the sessions it runs, in the attention colour', () => {
    const i = companionIndicator({ own: 'unread', started: ['running', 'running'], waits: 3 }, 'lively');
    expect(i).toMatchObject({ ring: 'needs-you', count: 3, unread: true, words: ['Has a question', '3 waiting on you', '2 sessions running', 'new reply'] });
    const html = draw({ own: 'unread', started: [], waits: 1 });
    expect(html).toContain('data-companion-count="1"');
    expect(html).toContain('bg-warn');
  });

  it('a session that waits is quiet once you put it off', () => {
    expect(companionIndicator({ own: 'idle', started: ['needs-you'], waits: 0 }, 'lively')).toMatchObject({ ring: 'none', count: null });
  });

  it('new reply: the unread dot, except where the row has its own or the "?" badge is up', () => {
    const i = companionIndicator({ own: 'unread', started: [] }, 'lively');
    expect(i).toMatchObject({ ring: 'none', unread: true, words: ['new reply'] });
    expect(draw({ own: 'unread', started: [] })).toContain('data-companion-face-unread');
    expect(draw({ own: 'unread', started: [] }, 'lively', false)).not.toContain('data-companion-face-unread');
    expect(draw({ own: 'unread', started: ['needs-you'] })).not.toContain('data-companion-face-unread');
    expect(indicatorTip('Nova', companionIndicator({ own: 'unread', started: ['running'] }, 'lively'))).toBe('Nova · Working · 1 session running · new reply');
  });

  it('Calm turns the working ring slowly and keeps the needs-you ring still', () => {
    expect(companionIndicator({ own: 'running', started: [] }, 'calm').motion).toBe('spin-slow');
    expect(companionIndicator({ own: 'needs-you', started: [] }, 'calm').motion).toBe('still');
    expect(draw({ own: 'running', started: [] }, 'calm')).toContain('companion-ring-slow');
  });

  it('Off (and Reduce motion) keeps every ring and badge, without motion', () => {
    const working = companionIndicator({ own: 'running', started: ['running', 'running'] }, 'off');
    expect(working).toMatchObject({ ring: 'working', motion: 'still', count: 2 });
    const needs = companionIndicator({ own: 'needs-you', started: [] }, 'off');
    expect(needs).toMatchObject({ ring: 'needs-you', motion: 'still' });
    const html = draw({ own: 'running', started: ['running', 'running'] }, 'off');
    expect(html).toContain('data-companion-ring="working"');
    expect(html).toContain('data-companion-count="2"');
    expect(html).not.toContain('companion-ring-spin');
    const still = draw({ own: 'needs-you', started: [] }, 'off');
    expect(still).toContain('data-companion-ring="needs-you"');
    expect(still).not.toContain('companion-ring-pulse');
  });

  it('reads the signals from a companion and its sessions', () => {
    const statuses: Record<string, 'running' | 'needs-you' | 'unread'> = { own: 'unread', a: 'running', b: 'needs-you' };
    const signals = indicatorSignals({ sessionId: 'own', started: [{ sessionId: 'a' }, { sessionId: 'b' }] as never, looking: false, looks: [] }, (id) => statuses[id], true, 1);
    expect(signals).toEqual({ waits: 1, own: 'unread', started: ['running', 'needs-you'], starting: true, looking: false, failed: false });
  });
});
