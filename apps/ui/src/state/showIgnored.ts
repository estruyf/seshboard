const KEY = 'ui.filesShowIgnored';

// Show ignored files in the Files panel: a preference, not a window's layout, so it is kept in localStorage and
// survives a restart. On until it is turned off.

export function readShowIgnored(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeShowIgnored(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // Remembering is a convenience.
  }
}
