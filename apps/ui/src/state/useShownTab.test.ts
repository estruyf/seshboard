import { expect, it, vi } from 'vitest';

/** The layout effects of one component, as React runs them: again when what they depend on changed, cleaned up first. */
const effects: { deps: readonly unknown[]; stop?: (() => void) | void }[] = [];
let at = 0;
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useLayoutEffect: (run: () => (() => void) | void, deps: readonly unknown[]) => {
    const last = effects[at];
    if (!last || last.deps.some((dep, i) => dep !== deps[i])) {
      last?.stop?.();
      effects[at] = { deps, stop: run() };
    }
    at++;
  },
}));
vi.stubGlobal('window', { addEventListener: () => {}, innerWidth: 1600, innerHeight: 1000 });
const { useRightPanel, useShownTab } = await import('./rightPanelStore.ts');

it('says which panes a view has open, without a moment of none when they change', () => {
  const seen: unknown[] = [];
  const stop = useRightPanel.subscribe((s) => seen.push(s.viewTabs.get('a') ?? null));
  const render = (...open: Parameters<typeof useShownTab>[2][number][]) => {
    at = 0;
    useShownTab('a', 'changes', open);
  };
  render('changes', 'mod:one');
  render('changes', 'mod:one');
  render('changes', 'mod:one', 'mod:two');
  // A moment of none is what the history would take for the pane picked before, and drop Forward.
  expect(seen).toEqual([['mod:one'], ['mod:one', 'mod:two']]);
  for (const effect of effects) effect.stop?.();
  expect(seen.at(-1)).toBeNull();
  stop();
});
