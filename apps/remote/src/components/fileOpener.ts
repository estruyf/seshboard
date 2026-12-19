import { createContext } from 'react';

/**
 * Opens a path in Claude's text as a file of the session (`FileSheet`). Set by the session view when the computer reads
 * its sessions' files (`REMOTE_FEATURE_FILES`); null elsewhere, where a path stays text.
 */
export const FileOpenerContext = createContext<((path: string) => void) | null>(null);

/** Reads an image the session made, as a data URL (`SessionFiles`). */
export interface FileImages {
  /** The image if it was read before, at once. */
  peek(path: string): string | null;
  load(path: string): Promise<string>;
}

/** The images in Claude's text, read by the computer; null where `FileOpenerContext` is, so their alt text shows. */
export const FileImageContext = createContext<FileImages | null>(null);
