/**
 * A session went on under another id: the window's owner becomes the new id, and only then do the tabs move to it, so
 * what watches the tabs (`useBrowserWindowTabs`) never sees the old owner without any.
 */
export function followOwner(owner: { current: string }, from: string, to: string, move: (from: string, to: string) => void): void {
  if (owner.current !== from) return;
  owner.current = to;
  move(from, to);
}
