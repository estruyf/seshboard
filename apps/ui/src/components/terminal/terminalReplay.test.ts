import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { replaced } from './terminalReplay.ts';

/** Whether the cursor is hidden after `text`, in a terminal that hid it while it waited for its computer. */
async function hiddenAfter(text: string): Promise<boolean> {
  const term = new Terminal({ allowProposedApi: true });
  await new Promise<void>((done) => term.write(`\x1b[?25l${text}`, done));
  return (term as unknown as { _core: { coreService: { isCursorHidden: boolean } } })._core.coreService.isCursorHidden;
}

describe('replaced', () => {
  it('shows the cursor again, unless a program in the recent output hid it', async () => {
    expect(await hiddenAfter(replaced('~ % '))).toBe(false);
    expect(await hiddenAfter(replaced('\x1b[?1049h\x1b[?25lvim'))).toBe(true);
    // Why it is needed: the reset alone leaves the cursor hidden.
    expect(await hiddenAfter('\x1bc~ % ')).toBe(true);
  });
});
