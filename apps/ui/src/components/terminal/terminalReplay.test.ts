import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { attachFailed, isAnswer, replaced, takesKeys } from './terminalReplay.ts';

/** Whether the cursor is hidden after `text`, in a terminal that hid it while it waited for its computer. */
async function hiddenAfter(text: string): Promise<boolean> {
  const term = new Terminal({ allowProposedApi: true });
  await new Promise<void>((done) => term.write(`\x1b[?25l${text}`, done));
  return (term as unknown as { _core: { coreService: { isCursorHidden: boolean } } })._core.coreService.isCursorHidden;
}

describe('replaced', () => {
  it('empties the terminal first, so nothing shows twice', () => {
    expect(replaced('~ % ').startsWith('\x1bc')).toBe(true);
  });

  it('shows the cursor again, unless a program in the recent output hid it', async () => {
    expect(await hiddenAfter(replaced('~ % '))).toBe(false);
    expect(await hiddenAfter(replaced('\x1b[?1049h\x1b[?25lvim'))).toBe(true);
    // Why it is needed: the reset alone leaves the cursor hidden.
    expect(await hiddenAfter('\x1bc~ % ')).toBe(true);
  });
});

describe('isAnswer', () => {
  it('is everything xterm answers to old queries', async () => {
    const term = new Terminal({ allowProposedApi: true });
    const answers: string[] = [];
    term.onData((data) => answers.push(data));
    // Its type (twice), its status, the cursor's place (twice), modes (twice) and a setting.
    const queries = ['\x1b[c', '\x1b[>c', '\x1b[5n', '\x1b[6n', '\x1b[?6n', '\x1b[?2004$p', '\x1b[4$p', '\x1bP$qm\x1b\\'];
    await new Promise<void>((done) => term.write(queries.join(''), done));
    expect(answers).toHaveLength(queries.length);
    expect(answers.filter((data) => !isAnswer(data))).toEqual([]);
    // With a window: a colour, its size and its focus.
    for (const data of ['\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\', '\x1b[8;24;80t', '\x1b[I', '\x1b[O']) expect(isAnswer(data)).toBe(true);
  });

  it('is never what you type or paste', () => {
    // Letters, Ctrl+C, Escape, arrows, Delete, F5, Ctrl+Right, Alt+P, Alt+], Alt+[, a click and a paste.
    for (const data of ['a', 'c', 'R', '\x03', '\r', '\x1b', '\x1b[A', '\x1bOA', '\x1b[3~', '\x1b[15~', '\x1b[1;5C', '\x1bP', '\x1b]', '\x1b[', '\x1b[<0;3;4M', '\x1b[200~\x1b[c\x1b[201~']) expect(isAnswer(data)).toBe(false);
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
