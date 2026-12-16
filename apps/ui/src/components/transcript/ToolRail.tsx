import { useThemes } from '../../state/themeStore.ts';
import { memo, useInsertionEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { matches } from '../../lib/shortcuts.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { RAIL_ORDER } from '@seshboard/protocol/bridge';
import { useMinimal, usePreferences } from '../../state/preferencesStore.ts';
import { AppIcon } from '../AppIcon.tsx';
import { GitHubIcon } from '../GitHubIcon.tsx';
import { useRightPanel } from '../../state/rightPanelStore.ts';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { useQueueDrag } from '../queue/useQueueDrag.ts';
import { Badged } from '../ui/Badged.tsx';
import { sameRailItems } from './railItems.ts';
import { moveRailButton, RAIL_GITHUB, RAIL_MENU, railGroup, sameRailGroup, stepRailButton, toggleRailApp, toggleRailCanvas, toggleRailTool, type RailAppId, type RailToolId, type RailToolState } from './toolRail.ts';

/** One of the rail's buttons, as the session view resolves it. */
export interface RailButton {
  id: RailToolId | RailAppId;
  icon: ReactNode;
  /** The tooltip: the name and what is there ("Changes · 3 files"). */
  label: string;
  /** The accessible name, with the badge in words ("Changes, 3 files"). */
  ariaLabel: string;
  /** The shortcut, as `formatKeys` writes it. */
  kbd?: string;
  count?: number;
  /** A word or count of its own on the icon (a canvas's `host.badge`), in place of `count`. */
  badge?: string | null;
  /** Something to look at without a count: an answer in Ask, a server running for the browser. */
  dot?: boolean;
  state: RailToolState;
  data: Record<`data-${string}`, boolean>;
  onClick(): void;
  /** Entries of its own at the top of the rail's right-click menu (a canvas: Copy to my canvases), read when it opens. */
  menu?(): MenuEntry[];
}

export type RailItem = RailButton | 'divider';

/**
 * The rail's items for this render, kept the same array while they draw the same (`sameRailItems`), so the memoised
 * rail doesn't render with its view. Each button's click is a stable function that runs the latest item's handler.
 */
export function useRailItems(items: readonly RailItem[]): readonly RailItem[] {
  const latest = useRef(items);
  useInsertionEffect(() => {
    latest.current = items;
  });
  const clicks = useRef(new Map<string, () => void>());
  const menus = useRef(new Map<string, () => MenuEntry[]>());
  const kept = useRef<readonly RailItem[] | null>(null);
  const next = items.map((item) => {
    if (item === 'divider') return item;
    let onClick = clicks.current.get(item.id);
    if (!onClick) {
      const id = item.id;
      onClick = () => (latest.current.find((i) => i !== 'divider' && i.id === id) as RailButton | undefined)?.onClick();
      clicks.current.set(id, onClick);
    }
    if (!item.menu) return { ...item, onClick };
    let menu = menus.current.get(item.id);
    if (!menu) {
      const id = item.id;
      menu = () => (latest.current.find((i) => i !== 'divider' && i.id === id) as RailButton | undefined)?.menu?.() ?? [];
      menus.current.set(id, menu);
    }
    return { ...item, onClick, menu };
  });
  // Kept during render on purpose: like useMemo, with the rail's own idea of equal.
  if (kept.current && sameRailItems(kept.current, next)) return kept.current;
  kept.current = next;
  return next;
}

/**
 * The session's tools as a vertical toolbar at the right edge of its view (Changes, Terminal, Browser, Preview, Ask,
 * Agents, Commands and mods' panes). The tool in front has the selected fill and an accent mark on its left edge; an
 * open one behind it has an accent dot under its icon. Apps pinned from its menu (VS Code, Finder) come last, by their own
 * icons, and open the session's folder. Show and Hide panel are on the title bar (`panelButton`, `layoutStore`). A
 * right-click picks which tools and apps show. ↑ ↓ move between the buttons. Drag a button (or ⌥↑ ⌥↓ on it) to move it
 * inside its group. Memoised: it renders again only when its items change (`useRailItems` keeps them the same while
 * unchanged).
 */
export const ToolRail = memo(function ToolRail({ items, canvases = [] }: { items: readonly RailItem[]; /** The project's canvases, for the menu to show or hide each on the rail (`railHiddenCanvases`). */ canvases?: ReadonlyArray<{ key: string; name: string }> }) {
  const hidden = usePreferences((s) => s.prefs.railHidden);
  const hiddenCanvases = usePreferences((s) => s.prefs.railHiddenCanvases);
  // Minimal mode: grey icons, dots for counts, and no accent mark on the one in front.
  const minimal = useMinimal();
  const monochrome = useThemes((s) => s.active.entry.file.monochrome === true);
  const apps = usePreferences((s) => s.prefs.railApps);
  const editors = useHosts((s) => s.editors);
  const sizing = useRightPanel((s) => s.sizing);
  const onNewSession = usePreferences((s) => s.prefs.sidePanelOnNewSession);
  const update = usePreferences((s) => s.update);
  const order = usePreferences((s) => s.prefs.railOrder);
  const [menu, setMenu] = useState<{ x: number; y: number; own: MenuEntry[] } | null>(null);
  const [focus, setFocus] = useState(0);
  const buttons = items.filter((item): item is RailButton => item !== 'divider');
  const tabStop = Math.min(focus, buttons.length);
  const ids = useRef<RailButton['id'][]>([]);
  ids.current = buttons.map((b) => b.id);
  const move = (id: RailButton['id'], to: number) => update(moveRailButton(ids.current, id, to, { railOrder: order, railApps: apps }));
  const drag = useQueueDrag({
    ids: () => ids.current,
    move,
    mime: 'application/x-seshboard-rail-button',
    canDrop: (dragged, target) => sameRailGroup(dragged as RailButton['id'], target as RailButton['id']),
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-rail-button]')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const focused = (document.activeElement as HTMLElement | null)?.dataset.railTool as RailButton['id'] | undefined;
    if (matches(event.nativeEvent, 'rail.move')) {
      event.preventDefault();
      const to = focused ? stepRailButton(ids.current, focused, event.key === 'ArrowUp' ? -1 : 1) : null;
      if (focused && to !== null) {
        move(focused, to);
        // React moves the button in the DOM, which can drop focus: keep it on the button.
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-tool-rail] [data-rail-tool="${CSS.escape(focused)}"]`)?.focus());
      }
      return;
    }
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      const rect = (document.activeElement as HTMLElement | null)?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
      setMenu({ x: rect.left - 236, y: rect.top, own: ownMenu(focused) });
      return;
    }
    const next = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : null;
    if (next === null || at === -1) return;
    event.preventDefault();
    const index = (next + all.length) % all.length;
    setFocus(index);
    all[index]?.focus();
  };
  /** A button's own entries, for the top of the menu. */
  const ownMenu = (id: string | undefined): MenuEntry[] => {
    const own = id ? buttons.find((b) => b.id === id)?.menu?.() : undefined;
    return own?.length ? [...own, 'separator'] : [];
  };
  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-rail-tool]')?.dataset.railTool;
    setMenu({ x: Math.max(8, event.clientX - 236), y: event.clientY, own: ownMenu(id) });
  };

  const entries: MenuEntry[] = [
    { heading: 'Tools' },
    ...RAIL_MENU.map(
      ({ tool, label }): MenuEntry => ({ label, checkbox: true, checked: !hidden.includes(tool), data: { 'data-rail-menu-tool': tool }, onSelect: () => update({ railHidden: toggleRailTool(hidden, tool) }) }),
    ),
    'separator',
    // The project's canvases, on by default; your own canvases are on the activity bar instead.
    ...(canvases.length
      ? [
          { heading: 'Canvases' } as MenuEntry,
          ...canvases.map(
            ({ key, name }): MenuEntry => ({ label: name, checkbox: true, checked: !hiddenCanvases.includes(key), data: { 'data-rail-menu-canvas': key.split('\n')[0]! }, onSelect: () => update({ railHiddenCanvases: toggleRailCanvas(hiddenCanvases, key) }) }),
          ),
          'separator' as MenuEntry,
        ]
      : []),
    { heading: 'Open in' },
    ...editors.map(
      (editor): MenuEntry => ({
        label: editor.name,
        icon: <AppIcon editor={editor} size={14} />,
        checkbox: true,
        checked: apps.includes(editor.id),
        data: { 'data-rail-menu-app': editor.id },
        onSelect: () => update({ railApps: toggleRailApp(apps, editor.id) }),
      }),
    ),
    {
      label: 'GitHub',
      icon: <GitHubIcon size={13} />,
      checkbox: true,
      checked: apps.includes(RAIL_GITHUB),
      data: { 'data-rail-menu-app': RAIL_GITHUB, 'data-tooltip': "The folder's page on GitHub. It shows on the rail where the folder has a GitHub remote" },
      onSelect: () => update({ railApps: toggleRailApp(apps, RAIL_GITHUB) }),
    },
    'separator',
    // Every panel on the right at half the session area, kept as the window resizes; dragging its edge is Side again.
    { label: 'Panels at half width', checkbox: true, checked: sizing === 'half', data: { 'data-rail-menu-half': true }, onSelect: () => useRightPanel.getState().setSizing(sizing === 'half' ? 'side' : 'half') },
    // Settings › Conversation has both too: a session you start opens with the empty side panel beside it.
    { label: 'Open panel in new sessions', checkbox: true, checked: onNewSession, data: { 'data-rail-menu-on-new': true }, onSelect: () => update({ sidePanelOnNewSession: !onNewSession }) },
    'separator',
    { label: 'Reset', data: { 'data-rail-menu-reset': true }, onSelect: () => update({ railHidden: [], railApps: [], railOrder: [...RAIL_ORDER] }) },
  ];

  const button = (key: string, index: number, props: { label: string; ariaLabel: string; kbd?: string; pressed?: boolean; state?: RailToolState; icon: ReactNode; data?: Record<`data-${string}`, boolean | string>; onClick(): void; movable?: boolean }) => (
    <button
      {...(props.movable ? drag.props(key) : {})}
      key={key}
      type="button"
      tabIndex={index === tabStop ? 0 : -1}
      aria-label={props.kbd ? `${props.ariaLabel} (${props.kbd})` : props.ariaLabel}
      aria-pressed={props.pressed}
      data-tooltip={props.label}
      data-tooltip-kbd={props.kbd}
      data-tooltip-placement="left"
      data-rail-button
      data-rail-state={props.state}
      onFocus={() => setFocus(index)}
      onClick={props.onClick}
      className={`relative flex size-9 shrink-0 items-center justify-center rounded-[9px] ${props.state === 'front' ? 'bg-selected text-text' : 'text-muted hover:bg-border/50 hover:text-text'} ${drag.dragging === key ? 'opacity-50' : ''}`}
      {...props.data}
    >
      {drag.markFor(key) && <span aria-hidden className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-ink ${drag.markFor(key) === 'before' ? '-top-[3px]' : '-bottom-[3px]'}`} data-rail-drop={drag.markFor(key)} />}
      {/* Minimal mode and a monochrome theme (where the accent is the text colour) show the tool in front by its fill. */}
      {props.state === 'front' && !minimal && !monochrome && <span aria-hidden className="absolute inset-y-[9px] -left-1.5 w-0.5 rounded-full bg-accent-ink" />}
      {props.icon}
      {props.state === 'behind' && <span aria-hidden className={`absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full ${minimal ? 'bg-muted' : 'bg-accent-ink'}`} data-rail-behind />}
    </button>
  );

  let index = -1;
  return (
    <div
      role="toolbar"
      aria-label="Tools"
      aria-orientation="vertical"
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      // The window's chrome, as the rail at its left edge: the conversation and its header keep the lighter surface.
      className="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-l border-border bg-chrome py-2.5"
      data-tool-rail
    >
      {items.map((item, i) => {
        if (item === 'divider') return <span key={`divider-${i}`} aria-hidden className="my-1 h-px w-5.5 shrink-0 bg-border" data-rail-divider />;
        index++;
        return button(item.id, index, {
          label: item.label,
          ariaLabel: item.ariaLabel,
          kbd: item.kbd,
          // An app opens elsewhere: a plain button, not a toggle.
          pressed: item.id.startsWith('app:') ? undefined : item.state === 'front',
          state: item.state,
          icon: <Badged icon={item.icon} count={item.count} text={item.badge} dot={item.dot ? 'link' : false} ring="chrome" minimal={minimal} data={{ 'data-rail-badge': true }} />,
          data: { ...item.data, 'data-rail-tool': item.id },
          onClick: item.onClick,
          movable: railGroup(item.id) !== null,
        });
      })}
      {menu && <Menu x={menu.x} y={menu.y} width={230} label="Tools" entries={[...menu.own, ...entries]} onClose={() => setMenu(null)} />}
    </div>
  );
});
