import { PanelLeftOpen, Search, ShieldAlert } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import type { MyCanvas } from '@seshboard/protocol/client';
import { openCanvasView, useCanvasView } from '../../state/canvasViewStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { CanvasIcon } from './CanvasIcon.tsx';
import { CANVAS_FILTER_FROM, listedCanvases, removeFromBar, showOnBar } from './canvasNav.ts';
import { useMyCanvases } from './useMyCanvases.ts';

/**
 * The activity bar's Canvases item, in the panel (#384): your canvases that are on, each with its icon, a dot while it
 * runs and a shield while it waits for your trust. A click opens it across the main area; Show on activity bar gives
 * it a button of its own. A filter field shows once the list is long.
 */
export function CanvasList() {
  const { canvases } = useMyCanvases();
  const prefs = usePreferences((s) => s.prefs);
  const update = usePreferences((s) => s.update);
  const current = useCanvasView((s) => s.id);
  const onCanvas = useSessions((s) => (s.view === 'settings' ? s.settingsFrom : s.view) === 'canvas');
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; canvas: MyCanvas } | null>(null);
  const on = listedCanvases(canvases, prefs.canvasPrefs, '');
  const rows = listedCanvases(canvases, prefs.canvasPrefs, filter);
  const shown = (id: string) => prefs.navCanvases.includes(id);
  const toggleBar = (canvas: MyCanvas) => update({ navCanvases: shown(canvas.id) ? removeFromBar(prefs.navCanvases, canvas.id) : showOnBar(prefs.navCanvases, canvas.id) });
  const openMenu = (event: MouseEvent, canvas: MyCanvas) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, canvas });
  };
  const entries = (canvas: MyCanvas): MenuEntry[] => [
    { label: 'Open', data: { 'data-canvas-list-open': canvas.id }, onSelect: () => openCanvasView(canvas.id) },
    shown(canvas.id)
      ? { label: 'Remove from activity bar', data: { 'data-canvas-list-remove': canvas.id }, onSelect: () => toggleBar(canvas) }
      : { label: 'Show on activity bar', data: { 'data-canvas-list-show': canvas.id }, onSelect: () => toggleBar(canvas) },
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-panel-canvases>
      <div className="flex h-10 shrink-0 items-center px-2">
        <h2 className="min-w-0 flex-1 truncate pl-1.5 text-ui font-semibold text-text">Canvases</h2>
      </div>
      {on.length >= CANVAS_FILTER_FROM && (
        <div className="flex items-center px-3 pb-1.5">
          <label className="no-drag flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-bg px-2.5 text-faint focus-within:ring-1 focus-within:ring-accent-ink/50">
            <Search size={14} className="shrink-0" aria-hidden />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || !filter) return;
                e.preventDefault();
                e.stopPropagation();
                setFilter('');
              }}
              placeholder="Filter canvases"
              aria-label="Filter canvases by name"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-ui text-text outline-none placeholder:text-muted"
              data-canvas-filter
            />
          </label>
        </div>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label="Your canvases">
        {rows.map((canvas) => {
          const selected = onCanvas && current === canvas.id;
          return (
            <li key={canvas.id} className="group relative" onContextMenu={(e) => openMenu(e, canvas)} data-canvas-list-row={canvas.id}>
              <button
                type="button"
                onClick={() => openCanvasView(canvas.id)}
                aria-current={selected ? 'page' : undefined}
                className={`flex h-9 w-full min-w-0 items-center gap-2.5 rounded-lg pr-9 pl-2.5 text-left text-ui ${selected ? 'bg-selected text-text' : 'text-text hover:bg-border/45'}`}
              >
                <span className="flex size-5 shrink-0 items-center justify-center text-muted">
                  <CanvasIcon name={canvas.name} icon={canvas.icon} />
                </span>
                <span className="min-w-0 flex-1 truncate">{canvas.name}</span>
                {canvas.badge && (
                  <span className="shrink-0 rounded-full bg-border px-1.5 text-meta leading-4 font-semibold text-text tabular-nums" data-canvas-list-badge>
                    {canvas.badge}
                  </span>
                )}
                {!canvas.trusted && (
                  <span className="shrink-0 text-caution" data-tooltip="Waits for your trust" data-canvas-list-untrusted>
                    <ShieldAlert size={13} aria-label="Waits for your trust" />
                  </span>
                )}
                {canvas.running && <span className="size-1.5 shrink-0 rounded-full bg-ok" aria-label="Running" data-tooltip="Running" data-canvas-list-running />}
              </button>
              {!shown(canvas.id) && (
                <Button
                  variant="quiet"
                  size="sm"
                  iconOnly
                  icon={<PanelLeftOpen size={13} aria-hidden />}
                  aria-label={`Show ${canvas.name} on activity bar`}
                  data-tooltip="Show on activity bar"
                  onClick={() => toggleBar(canvas)}
                  className="absolute top-1.5 right-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                  data-canvas-list-show-button={canvas.id}
                />
              )}
            </li>
          );
        })}
        {on.length > 0 && rows.length === 0 && <li className="px-2.5 py-2 text-ui text-muted">No canvas matches.</li>}
      </ul>
      {menu && <Menu x={menu.x} y={menu.y} width={220} label={menu.canvas.name} entries={entries(menu.canvas)} onClose={() => setMenu(null)} />}
    </div>
  );
}
