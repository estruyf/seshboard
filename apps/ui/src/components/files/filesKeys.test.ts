import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('window', { addEventListener: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

const { filesKey, openSearch } = await import('./filesKeys.ts');
const { useTerminals } = await import('../../state/terminalsStore.ts');
const { useFilesPanel } = await import('../../state/filesPanelStore.ts');

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('brings Search out from behind a terminal that fills the view', () => {
  useTerminals.getState().setMaximized('s1', true);
  openSearch('s1');
  expect(useTerminals.getState().maximizedFor.has('s1')).toBe(false);
});

it('opens Search first, and asks for its field once it is on screen', () => {
  const session = () => useFilesPanel.getState().get('s1');
  openSearch('s1');
  expect(session()).toMatchObject({ open: true, mode: 'search' });
  // Search takes no request from before it was there.
  expect(session().command?.kind).not.toBe('search');
  vi.runAllTimers();
  expect(session().command?.kind).toBe('search');
});

it('takes the keys of Files, and Go to line only with a file open', () => {
  // ⌥⌘ and a letter; the letter macOS types with ⌥ held is not the key.
  const press = (code: string) => ({ key: code.at(-1)!.toLowerCase(), code, altKey: true, metaKey: true, ctrlKey: false, shiftKey: false, preventDefault: () => {} }) as unknown as KeyboardEvent;
  const toggle = vi.fn();
  expect(filesKey(press('KeyE'), 's2', toggle)).toBe(true);
  expect(toggle).toHaveBeenCalledOnce();
  expect(filesKey(press('KeyL'), 's2', toggle)).toBe(false);
  useFilesPanel.getState().openFile('s2', '/src/a.ts');
  expect(filesKey(press('KeyL'), 's2', toggle)).toBe(true);
  expect(useFilesPanel.getState().get('s2').command?.kind).toBe('goto');
  expect(filesKey(press('KeyK'), 's2', toggle)).toBe(false);
});
