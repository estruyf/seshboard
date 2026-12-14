import { describe, expect, it, vi } from 'vitest';
import { providerEntries } from './MoreMenu.tsx';

// The menu's imports read window.seshboard and localStorage when they load; only providerEntries runs here.
vi.hoisted(() => {
  Object.assign(globalThis, { window: { addEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
});

// The engine connection needs the preload's window.seshboard; these tests only read the store and the entries.
vi.mock('../../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connecting' }) }));

const labels = (entries: ReturnType<typeof providerEntries>) => entries.flatMap((e) => (typeof e === 'object' && 'label' in e ? [e.label] : []));

describe("another provider's session menu", () => {
  it('has Note, Start after, Link and Keep awake from the shared entries, in order', () => {
    const entry = (label: string) => ({ label, onSelect: () => {} });
    const names = labels(
      providerEntries({
        id: 'copilot',
        supports: [],
        onCompact: null,
        onTools: () => {},
        lastReply: '',
        onOpenCli: null,
        onArchive: () => {},
        note: entry('Note…'),
        shared: [entry('Start after this one…'), entry('Link with a session…'), entry('Keep awake until done')],
      }),
    );
    const at = ['Note…', 'Start after this one…', 'Link with a session…', 'Keep awake until done', 'Done'].map((l) => names.indexOf(l));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});
