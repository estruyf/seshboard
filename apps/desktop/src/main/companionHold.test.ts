import { describe, expect, it } from 'vitest';
import { companionHeldSummary, heldByCompanionView, parseCompanionView, quietInCompanionView } from './companionHold.ts';

const nova = { name: 'Nova', sessions: ['nova-chat', 'docs'] };

describe('heldByCompanionView', () => {
  it('holds everything but questions by default', () => {
    expect(heldByCompanionView({ kind: 'finished', sessionId: 'other' }, nova, 'questions')).toBe(true);
    expect(heldByCompanionView({ kind: 'action-done', sessionId: '' }, nova, 'questions')).toBe(true);
    expect(heldByCompanionView({ kind: 'needs-you', sessionId: 'other' }, nova, 'questions')).toBe(false);
  });

  it('holds everything, questions from elsewhere too', () => {
    expect(heldByCompanionView({ kind: 'needs-you', sessionId: 'other' }, nova, 'all')).toBe(true);
    expect(heldByCompanionView({ kind: 'finished', sessionId: 'other' }, nova, 'all')).toBe(true);
  });

  it('holds nothing', () => {
    expect(heldByCompanionView({ kind: 'finished', sessionId: 'other' }, nova, 'none')).toBe(false);
    expect(heldByCompanionView({ kind: 'needs-you', sessionId: 'other' }, nova, 'none')).toBe(false);
  });

  it("never holds the companion's own questions or its sessions'", () => {
    for (const hold of ['questions', 'all', 'none'] as const) {
      expect(heldByCompanionView({ kind: 'needs-you', sessionId: 'nova-chat' }, nova, hold)).toBe(false);
      expect(heldByCompanionView({ kind: 'needs-you', sessionId: 'docs' }, nova, hold)).toBe(false);
    }
  });

  it('holds nothing outside a view', () => {
    expect(heldByCompanionView({ kind: 'finished', sessionId: 'other' }, null, 'all')).toBe(false);
  });
});

describe('the summary on leaving', () => {
  it('says how many things came in, once', () => {
    expect(companionHeldSummary('Nova', 3)).toBe('3 things came in while you were with Nova');
    expect(companionHeldSummary('Nova', 1)).toBe('1 thing came in while you were with Nova');
    expect(companionHeldSummary('Nova', 0)).toBeNull();
  });

  it("reads the window's report", () => {
    expect(parseCompanionView({ name: 'Nova', sessions: ['a', 3, 'b'] })).toEqual({ name: 'Nova', sessions: ['a', 'b'] });
    expect(parseCompanionView(null)).toBeNull();
    expect(parseCompanionView({ name: '', sessions: [] })).toBeNull();
  });
});

describe('quietInCompanionView', () => {
  it('keeps a job of its world that finished or runs again quiet while you are in the view', () => {
    expect(quietInCompanionView({ kind: 'finished', sessionId: 'docs' }, nova, true)).toBe(true);
    expect(quietInCompanionView({ kind: 'resumed', sessionId: 'docs' }, nova, true)).toBe(true);
  });

  it('lets a job that needs you or failed through, and anything outside the world or the focused view', () => {
    expect(quietInCompanionView({ kind: 'needs-you', sessionId: 'docs' }, nova, true)).toBe(false);
    expect(quietInCompanionView({ kind: 'failed', sessionId: 'docs' }, nova, true)).toBe(false);
    expect(quietInCompanionView({ kind: 'finished', sessionId: 'other' }, nova, true)).toBe(false);
    expect(quietInCompanionView({ kind: 'finished', sessionId: 'docs' }, nova, false)).toBe(false);
    expect(quietInCompanionView({ kind: 'finished', sessionId: 'docs' }, null, true)).toBe(false);
  });
});
