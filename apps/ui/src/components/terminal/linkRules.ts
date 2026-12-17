import { webPageUrl } from '@seshboard/protocol/client';
import { currentPlatform } from '../../lib/platform.ts';
import { modKey } from '../../lib/shortcuts.ts';

/**
 * Web addresses written out in the output, as xterm's web links addon finds them (its own expression, which it doesn't
 * export). Ours to pass in, so `wholeAddress` reads a link the way the addon found it.
 */
export const PLAIN_LINK = /(https?|HTTPS?):[/]{2}[^\s"'!*(){}|\\\^<>`]*[^\s"':,.!?{}|\\\^~\[\]`()<>]/;

/** A link in a terminal, as the menu, the click and the hover use it. */
export interface TerminalLink {
  /** Where it goes: the whole address, on one line. */
  address: string;
  /** What the terminal shows for it, when the program marked the link itself (OSC 8): that can be another address. */
  text: string | null;
}

/** The part of an xterm buffer these rules read (`Terminal.buffer.active`). */
export interface LinkBuffer {
  getLine(y: number): LinkRow | undefined;
}
interface LinkRow {
  readonly isWrapped: boolean;
  readonly length: number;
  getCell(x: number): { getChars(): string; getWidth(): number } | undefined;
  translateToString(trimRight?: boolean, startColumn?: number, endColumn?: number): string;
}
/** Where xterm says a link is: cells counted from 1, the end included. */
export interface LinkRange {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/**
 * The address of a link a terminal may open, or null: http and https only, as everywhere in the app (`webPageUrl`, and
 * main's window.open rule). `file:`, `javascript:` and apps' own schemes never open from terminal output. Characters
 * that could hide where it goes (spaces, invisible or look-alike letters) come out encoded.
 */
export function linkAddress(uri: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return /^[\x21-\x7e]+$/.test(uri) ? uri : parsed.href;
}

/** How far the pointer may move between press and release and still be a click, in pixels. */
const CLICK_SLOP = 4;

/**
 * Whether a mouse button released on a link opens it: xterm reports every button. Only a click of the main one does,
 * with or without modifiers. ⌃-click on a Mac is a right-click, and a drag (or a double-click) selects text.
 */
export function clickOpensLink(
  event: Pick<MouseEvent, 'button' | 'ctrlKey' | 'clientX' | 'clientY'>,
  pressed: { clientX: number; clientY: number } | null,
  hasSelection: boolean,
  platform = currentPlatform(),
): boolean {
  if (event.button !== 0 || hasSelection) return false;
  if (platform === 'darwin' && event.ctrlKey) return false;
  return !pressed || Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) < CLICK_SLOP;
}

/** Whether a context menu event came from the pointer, not from Shift+F10 or the menu key, which point at no link. */
export const fromPointer = (event: Pick<MouseEvent, 'button' | 'ctrlKey'>): boolean => event.button === 2 || event.ctrlKey;

/** ⌘-click (Ctrl-click), and ⇧ or ⌥ with a click, leave a link to the system browser. */
export const wantsSystemBrowser = (event: Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): boolean => modKey(event) || event.shiftKey || event.altKey;

/** The address as Seshboard's browser opens it, or null when the link goes to the system browser. */
export const inAppAddress = (address: string, browserEnabled: boolean): string | null => (browserEnabled ? webPageUrl(address) : null);

/** Endings that make a name without `https://` read as a site: common ones, without those files end in (`.md`, `.js`). */
const SITE = /^(?:[\p{L}\p{N}-]+\.)+(?:com|org|net|edu|gov|io|ai|app|dev)(?=[:/?#]|$)/iu;

/** The host a link's text names when the whole text is a web address, with or without `https://`; null for other text. */
function hostShown(text: string): string | null {
  const shown = text.trim().replace(/^[<([{"'`]+|[>)\]}"'`.,…]+$/gu, '');
  if (!shown || /\s/.test(shown)) return null;
  const written = /^https?:\/\//i.test(shown) ? shown : /^www\./i.test(shown) || SITE.test(shown) ? `https://${shown}` : null;
  return written && hostOf(written);
}

function hostOf(address: string): string | null {
  try {
    return new URL(address).hostname.replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return null;
  }
}

/**
 * The two hosts when a link shows one web address and opens another, which is worth a question; null for any other
 * link, such as one whose text is a word or its own address.
 */
export function misleadingLink(link: TerminalLink): { shown: string; opens: string } | null {
  const shown = link.text === null ? null : hostShown(link.text);
  const opens = hostOf(link.address);
  return shown && opens && shown !== opens ? { shown, opens } : null;
}

/** Rows a link's text is followed over, so a whole scrollback of one link can't keep it busy. */
const MAX_ROWS = 200;

/**
 * The whole address of a plain link that starts at `range`: every row it wraps over, without line breaks. The addon
 * reads about 2,000 characters on, so a longer address would be cut without a word.
 */
export function wholeAddress(buffer: LinkBuffer, found: string, range: LinkRange): string {
  let text = '';
  for (let y = range.start.y - 1, rows = 0; rows < MAX_ROWS; y++, rows++) {
    const row = buffer.getLine(y);
    if (!row || (rows > 0 && !row.isWrapped)) break;
    const part = row.translateToString(true, rows === 0 ? range.start.x - 1 : 0);
    text += part;
    if (/\s/.test(part)) break;
  }
  const whole = PLAIN_LINK.exec(text);
  return whole?.index === 0 && whole[0].startsWith(found) ? whole[0] : found;
}

/** The id xterm gives the cells of one OSC 8 link. It is on the cell but not in the typings: without it, only the row under the pointer is read. */
function linkIdAt(row: LinkRow, x: number): number {
  return (row.getCell(x) as { extended?: { urlId?: number } } | undefined)?.extended?.urlId ?? 0;
}

/**
 * What the terminal shows for the OSC 8 link at `range`, which is only its part on one row: the same link's text on the
 * rows before and after it is added, so an address that wraps is read whole.
 */
export function shownText(buffer: LinkBuffer, range: LinkRange): string {
  const y = range.start.y - 1;
  const row = buffer.getLine(y);
  if (!row) return '';
  let text = row.translateToString(false, range.start.x - 1, range.end.x);
  const id = linkIdAt(row, range.start.x - 1);
  if (!id) return text;
  const filled = (line: LinkRow) => line.translateToString(true).length > 0;
  // The last column with something in it: a wide letter that didn't fit leaves the last one empty.
  const lastColumn = (line: LinkRow) => {
    let x = line.length - 1;
    while (x > 0 && !line.getCell(x)?.getChars() && line.getCell(x)?.getWidth() !== 0) x--;
    return x;
  };
  let start = range.start.x - 1;
  for (let above = y - 1, rows = 0; start === 0 && rows < MAX_ROWS; above--, rows++) {
    const line = buffer.getLine(above);
    if (!line || !filled(line)) break;
    const end = lastColumn(line);
    if (linkIdAt(line, end) !== id) break;
    start = end;
    while (start > 0 && linkIdAt(line, start - 1) === id) start--;
    text = line.translateToString(false, start, end + 1) + text;
  }
  let current = row;
  let end = range.end.x - 1;
  for (let below = y + 1, rows = 0; end >= lastColumn(current) && rows < MAX_ROWS; below++, rows++) {
    const line = buffer.getLine(below);
    if (!line || linkIdAt(line, 0) !== id) break;
    const last = lastColumn(line);
    end = 0;
    while (end < last && linkIdAt(line, end + 1) === id) end++;
    text += line.translateToString(false, 0, end + 1);
    current = line;
  }
  return text;
}
