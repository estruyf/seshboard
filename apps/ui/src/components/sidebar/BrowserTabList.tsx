import { Plus, X } from 'lucide-react';
import { Fragment } from 'react';
import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { shortUrl } from '@seshboard/protocol/client';
import { matches } from '../../lib/shortcuts.ts';
import { askRename } from '../../state/browserActions.ts';
import { newBrowserTab } from '../../state/browserViewStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { Menu } from '../Menu.tsx';
import { useQueueDrag } from '../queue/useQueueDrag.ts';
import { Button } from '../ui/Button.tsx';
import { hasSound, middleClose, middleDown, middleUp, SoundButton, TabIcon, tabLabel, TabTitle } from '../webPreview/BrowserPane.tsx';
import { BROWSER_OWNER, closeTabButton, listedTabs, sameGroup, tabName, type BrowserTab } from '../webPreview/browserTabs.ts';
import { FavoriteBar } from '../webPreview/FavoriteTiles.tsx';
import { tabMenu } from '../webPreview/tabMenu.tsx';
import { ProfileMark, useNewTabMenu } from '../webPreview/ProfileMenus.tsx';

/**
 * The Browser view's tabs in the sidebar, in place of the sessions, under your favourites' tiles (`FavoriteBar`): pinned
 * ones first, above a line, then the others, each with its icon and title and × on hover, then Open tab. A right click
 * (or Shift+F10 on a focused tab) shows its menu (`tabMenu`: Add to favourites, Bookmark tab, Pin tab, Rename tab,
 * Copy address, Open in default browser, Close tab). A middle click closes it. It scrolls on its own. Drag a
 * tab (or ⌥↑ ⌥↓ on it) to move it, inside its group: pinned tabs stay above the line.
 */
export function BrowserTabList() {
  const all = useWebPreview((s) => s.tabs);
  const activeId = useWebPreview((s) => s.active.get(BROWSER_OWNER) ?? null);
  const confirming = useWebPreview((s) => s.confirming);
  const atBrowser = useSessions((s) => s.view === 'browser');
  // A favourite's tab shows in its tile, not here.
  const tabs = listedTabs({ tabs: all, active: new Map() }, BROWSER_OWNER);
  const [menu, setMenu] = useState<{ x: number; y: number; tab: BrowserTab } | null>(null);
  // Open tab in a browser profile: the ⌄ beside it, or a right click on it.
  const profileMenu = useNewTabMenu(BROWSER_OWNER);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const drag = useQueueDrag({
    ids: () => tabsRef.current.map((t) => t.id),
    move: (id, to) => useWebPreview.getState().move(id, to),
    mime: 'application/x-seshboard-browser-tab',
    canDrop: (dragged, target) => sameGroup(tabsRef.current.find((t) => t.id === dragged), tabsRef.current.find((t) => t.id === target)),
  });

  const show = (tab: BrowserTab) => {
    useWebPreview.getState().selectTab(tab.id);
    if (useSessions.getState().view !== 'browser') useSessions.getState().setView('browser');
  };
  const openMenu = (event: MouseEvent<HTMLElement>, tab: BrowserTab) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ x: event.clientX || rect.left, y: event.clientY || rect.bottom, tab });
  };
  const onKey = (event: KeyboardEvent<HTMLButtonElement>, tab: BrowserTab) => {
    if (!matches(event.nativeEvent, 'browser.move-tab') || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    useWebPreview.getState().step(tab.id, event.key === 'ArrowUp' ? -1 : 1);
    // React moves the row in the DOM, which can drop focus: keep it on the tab.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-browser-tab-list] [data-browser-tab="${CSS.escape(tab.id)}"]`)?.focus());
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-browser-tab-list>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <FavoriteBar />
        {/* One column no wider than the sidebar: a long title is cut, instead of widening every row past the edge. */}
        <ul aria-label="Browser tabs" className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
          {tabs.map((tab, index) => {
            const selected = atBrowser && tab.id === activeId;
            // A line under the pinned tabs sets them apart, in place of a pin on each.
            const lastPinned = tab.pinned && !tabs[index + 1]?.pinned;
            const mark = drag.markFor(tab.id);
            const asking = confirming === tab.id;
            const close = closeTabButton(tab, { selected, asking });
            return (
              <Fragment key={tab.id}>
              <li className={`group relative min-w-0 ${drag.dragging === tab.id ? 'opacity-50' : ''}`} {...drag.props(tab.id)}>
                {mark && <span aria-hidden className={`pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-accent-ink ${mark === 'before' ? '-top-px' : '-bottom-px'}`} data-browser-tab-drop={mark} />}
                <button
                  type="button"
                  onClick={() => show(tab)}
                  onContextMenu={(e) => openMenu(e, tab)}
                  onMouseDown={middleDown}
                  onMouseUp={middleUp}
                  onAuxClick={(e) => middleClose(e, tab.id)}
                  aria-current={selected ? 'page' : undefined}
                  aria-label={tabLabel(tab, confirming === tab.id)}
                  onDoubleClick={() => askRename(tab)}
                  onKeyDown={(e) => onKey(e, tab)}
                  data-tooltip={tab.url ? `${tabName(tab)}\n${shortUrl(tab.url)}` : tabName(tab)}
                  className={`flex h-8 w-full min-w-0 items-center gap-2 rounded-lg pl-2.5 text-left text-ui ${hasSound(tab) ? 'pr-14' : 'pr-8'} ${selected ? 'bg-selected font-medium text-text' : 'text-text/90 hover:bg-border/45'}`}
                  data-browser-tab={tab.id}
                  data-browser-pinned={tab.pinned ? '' : undefined}
                  data-browser-confirm-close={confirming === tab.id ? '' : undefined}
                >
                  <TabIcon tab={tab} size={14} />
                  <TabTitle tab={tab} confirming={confirming === tab.id} />
                  <ProfileMark tab={tab} />
                </button>
                <SoundButton tab={tab} className="top-1.5 right-8" />
                {/* A sibling of the tab, not inside it: a click closes the tab without bringing it to the front. A pinned one asks first (`askClose`). */}
                <Button
                  variant="quiet"
                  size="sm"
                  iconOnly
                  icon={<X size={13} aria-hidden />}
                  aria-label={close.label}
                  data-tooltip={close.tooltip}
                  shortcut={close.shortcut ? 'browser.close-tab' : undefined}
                  onClick={() => useWebPreview.getState().askClose(tab.id)}
                  className={`absolute top-1 right-1 focus-visible:opacity-100 ${asking ? 'text-error opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                  data-browser-tab-close={tab.id}
                />
              </li>
              {lastPinned && <li role="separator" className="mx-2.5 my-1.5 border-t border-border" data-browser-pinned-line="" />}
              </Fragment>
            );
          })}
        </ul>
        <div className="mt-1 flex items-center gap-0.5">
          <button type="button" onClick={newBrowserTab} onContextMenu={profileMenu.onContextMenu} className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left text-ui text-muted hover:bg-border/45 hover:text-text" data-browser-open-tab>
            <Plus size={14} aria-hidden />
            Open tab
          </button>
          {profileMenu.button}
        </div>
      </div>
      {menu && <Menu x={menu.x} y={menu.y} entries={tabMenu(menu.tab)} label={`${tabName(menu.tab)} menu`} onClose={() => setMenu(null)} />}
    </div>
  );
}
