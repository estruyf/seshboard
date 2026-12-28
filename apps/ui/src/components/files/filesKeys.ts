import { matches } from '../../lib/shortcuts.ts';
import { useFilesPanel } from '../../state/filesPanelStore.ts';
import { useTerminals } from '../../state/terminalsStore.ts';

/** Opens Search in files with the keyboard in its field. */
export function openSearch(sessionId: string): void {
  const files = useFilesPanel.getState();
  // A terminal that fills the view would keep it out of sight.
  useTerminals.getState().setMaximized(sessionId, false);
  files.setOpen(sessionId, true);
  files.setMode(sessionId, 'search');
  // Once Search is on screen: its field only hears a request that comes after it.
  setTimeout(() => files.command(sessionId, 'search'));
}

/** The keys of Files in a session's view, here or on another computer: ⌘⌥E, ⌘⌥F and ⌘⌥L. True when it took the key. */
export function filesKey(event: KeyboardEvent, sessionId: string, toggle: () => void): boolean {
  const files = useFilesPanel.getState();
  if (matches(event, 'files.toggle')) {
    event.preventDefault();
    toggle();
    return true;
  }
  // ⌘⌥F: Search in files, with the text selected in the viewer as the query.
  if (matches(event, 'files.search')) {
    event.preventDefault();
    const picked = window.getSelection();
    const text = picked && !picked.isCollapsed && (picked.anchorNode?.parentElement?.closest('[data-files-viewer]') ?? null) ? picked.toString().trim() : '';
    if (text && !text.includes('\n')) files.setSearch(sessionId, { query: text });
    openSearch(sessionId);
    return true;
  }
  const { open, front } = files.get(sessionId);
  if (matches(event, 'files.go-to-line') && open && front) {
    event.preventDefault();
    files.setOpen(sessionId, true);
    files.setMode(sessionId, 'files');
    files.command(sessionId, 'goto');
    return true;
  }
  return false;
}
