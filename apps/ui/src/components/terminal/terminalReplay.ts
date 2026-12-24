/**
 * What to write for a terminal's recent output to take the place of everything it shows. A full reset (`ESC c`) empties
 * it and its scrollback, but xterm keeps a hidden cursor hidden, and zsh and bash never show it themselves.
 */
export const replaced = (recent: string): string => `\x1bc\x1b[?25h${recent}`;
