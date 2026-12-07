import { describe, expect, it, vi } from 'vitest';

// Opening an item: the view goes (without putting back what was there), then the item opens.
const calls = vi.hoisted(() => [] as string[]);
vi.mock('./companionViewActions.ts', () => ({ leaveCompanionView: (o: { restore?: boolean }) => calls.push(`leave restore=${String(o.restore)}`) }));
vi.mock('./sessionsStore.ts', () => ({ useSessions: { getState: () => ({ select: (id: string) => calls.push(`select ${id}`) }) } }));

const { openElsewhere } = await import('./openElsewhere.ts');
const { HOLD_CHOICES } = await import('./companionElsewhere.ts');

describe('an item of what waits elsewhere', () => {
  it('leaves the view, then opens what waits', () => {
    openElsewhere({ kind: 'session', sessionId: 'login', companionId: null, projectRoot: '/p/login', title: 'Fix login redirect', line: '', state: 'question', at: 1 });
    expect(calls).toEqual(['leave restore=false', 'select login']);
  });

  it('offers the three ways to hold notifications, everything but questions first', () => {
    expect(HOLD_CHOICES.map((c) => c.value)).toEqual(['questions', 'all', 'none']);
  });
});
