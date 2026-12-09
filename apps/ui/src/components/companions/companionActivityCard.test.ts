import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The stores read the window when they load: stand-ins, so the card renders in Node.
const state = vi.hoisted(() => ({ companions: [] as Array<Record<string, unknown>>, rows: [] as Array<Record<string, unknown>> }));
vi.mock('../../state/companionsStore.ts', () => ({ useCompanions: Object.assign((pick: (s: unknown) => unknown) => pick({ companions: state.companions }), { getState: () => ({ moment: () => {} }) }) }));
vi.mock('../../state/rowsStore.ts', () => ({ useRows: (pick: (s: unknown) => unknown) => pick({ rows: state.rows }) }));
vi.mock('../../state/hostsStore.ts', () => ({ useHosts: (pick: (s: unknown) => unknown) => pick({ permissions: new Map() }) }));
vi.mock('../../state/projectsStore.ts', () => ({ useProjects: (pick: (s: unknown) => unknown) => pick({ projects: new Map() }) }));
vi.mock('../../state/sessionsStore.ts', () => ({ useSessions: { getState: () => ({ select: () => {} }) } }));
vi.mock('../../state/toastStore.ts', () => ({ toast: () => {} }));
vi.mock('../../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connecting' }) }));
vi.mock('./useCompanionFace.ts', () => ({ useAvatarState: () => 'idle', useCompanionMoment: () => null }));
vi.mock('./CompanionAvatar.tsx', async () => {
  const react = await import('react');
  return { CompanionAvatar: ({ size }: { size: number }) => react.createElement('span', { 'data-avatar-size': size }) };
});
vi.mock('../orchestrator/OrchestratorOverview.tsx', () => ({ OrchestratorIcon: () => null }));

const { CompanionActivity } = await import('./CompanionActivity.tsx');

const now = Date.now();
const started = (sessionId: string) => ({ sessionId, title: sessionId, projectRoot: '/p/seshboard', startedAt: now - 60_000, kind: 'worker' as const });
const nova = { id: 'c1', name: 'Nova', sessionId: 'own', appearance: 'face', body: 'blob', color: 'violet', started: [started('a'), started('b')], looks: [], suggestions: [], look: { kind: 'off' }, looking: false };

describe('the Activity card', () => {
  it('says its state once, with no Active/All toggle and no second Nothing running line', () => {
    state.companions = [nova];
    state.rows = [];
    const html = renderToStaticMarkup(createElement(CompanionActivity, { sessionId: 'own' }));
    expect(html).toMatch(/data-companion-activity-line[^>]*>Nothing running · 2 done today</);
    expect(html.match(/Nothing running/g)).toHaveLength(1);
    expect(html).not.toContain('data-companion-activity-filters');
    expect(html).not.toContain('data-companion-activity-filter=');
    expect(html).not.toContain('done hidden');
    expect(html).not.toContain('data-companion-activity-count');
  });

  it('keeps its looks line and Look now, and lists every session it started', () => {
    const html = renderToStaticMarkup(createElement(CompanionActivity, { sessionId: 'own' }));
    expect(html).toContain('Looks: Off');
    expect(html).toContain('data-companion-look-now');
    expect(html).toContain('data-companion-activity-row="a"');
    expect(html).toContain('data-companion-activity-row="b"');
  });
});
