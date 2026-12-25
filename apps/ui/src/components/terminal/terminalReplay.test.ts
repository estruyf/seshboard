import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { attachFailed, replaced, takesKeys } from './terminalReplay.ts';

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

describe('takesKeys', () => {
  it('is only for one that runs, and on another computer only once its output shows', () => {
    expect(takesKeys({ exited: false, there: false, shown: false })).toBe(true);
    expect(takesKeys({ exited: true, there: false, shown: true })).toBe(false);
    expect(takesKeys({ exited: false, there: true, shown: false })).toBe(false);
    expect(takesKeys({ exited: false, there: true, shown: true })).toBe(true);
    expect(takesKeys({ exited: true, there: true, shown: true })).toBe(false);
  });
});

describe('attachFailed', () => {
  it('is an error, except for one on another computer that is tried again', () => {
    expect(attachFailed({ message: 'This terminal is gone', code: 'NOT_FOUND' }, true)).toBe('\r\n\x1b[31mThis terminal is gone\x1b[0m\r\n');
    expect(attachFailed({ message: 'No engine', code: 'UNAVAILABLE' }, false)).toContain('[31mNo engine\x1b');
    expect(attachFailed({ message: 'Couldn’t reach this terminal', code: 'UNAVAILABLE' }, true)).toBe('\r\n\x1b[2mCouldn’t reach this terminal. Trying again…\x1b[0m\r\n');
  });
});
