import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('window', { addEventListener: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

const { openSearch } = await import('./filesKeys.ts');
const { useFilesPanel } = await import('../../state/filesPanelStore.ts');

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('opens Search first, and asks for its field once it is on screen', () => {
  const session = () => useFilesPanel.getState().get('s1');
  openSearch('s1');
  expect(session()).toMatchObject({ open: true, mode: 'search' });
  // Search takes no request from before it was there.
  expect(session().command?.kind).not.toBe('search');
  vi.runAllTimers();
  expect(session().command?.kind).toBe('search');
});
