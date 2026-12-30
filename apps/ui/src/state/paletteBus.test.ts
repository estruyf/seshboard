import { expect, it, vi } from 'vitest';
import { usePaletteBus, type PaletteDialog } from './paletteBus.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));

it('closes the dialog it is told to, never the one shown since', () => {
  const bus = usePaletteBus.getState();
  const [first, second]: PaletteDialog[] = [{ kind: 'delete-browser-profile', profileId: 'a' }, { kind: 'delete-browser-profile', profileId: 'b' }] as const;
  bus.showDialog(first!);
  bus.showDialog(second!);
  bus.closeDialog(first!);
  expect(usePaletteBus.getState().dialog).toBe(second);
  bus.closeDialog(second!);
  expect(usePaletteBus.getState().dialog).toBeNull();
});
