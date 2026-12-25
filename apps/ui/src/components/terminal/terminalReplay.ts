/**
 * What to write for a terminal's recent output to take the place of everything it shows. A full reset (`ESC c`) empties
 * it and its scrollback, but xterm keeps a hidden cursor hidden, and zsh and bash never show it themselves.
 */
export const replaced = (recent: string): string => `\x1bc\x1b[?25h${recent}`;

/**
 * Whether `data` is what xterm answers a program by itself (its type, the cursor's place, a mode, its size, its focus, a
 * colour), never a key or a paste. Shift+F3 looks like a cursor's place, so it counts as one.
 */
export const isAnswer = (data: string): boolean => /^\x1b(\[[?>]?[\d;]*([cnRtIO]|\$y)$|[P\]].)/.test(data);

/** Whether a terminal takes keys: it runs, and one on another computer shows its recent output (`shown`), which it lost while that computer was away. */
export const takesKeys = (terminal: { exited: boolean; there: boolean; shown: boolean }): boolean => !terminal.exited && (!terminal.there || terminal.shown);

/**
 * What a terminal shows when it couldn't be attached. One on another computer that only wasn't reached is tried again by
 * the engine (`ComputerTerminals`) and shows its output then, so that is no error.
 */
export function attachFailed(error: { message: string; code?: string }, there: boolean): string {
  const retried = there && error.code === 'UNAVAILABLE';
  return `\r\n\x1b[${retried ? 2 : 31}m${error.message}${retried ? '. Trying again…' : ''}\x1b[0m\r\n`;
}
