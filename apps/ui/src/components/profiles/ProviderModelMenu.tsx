import { ArrowDown, ArrowUp, ChevronRight, GripVertical } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { inMenuOrder, PROVIDER_SHORT_NAMES, type ClaudeProfile, type ModelMenuOrder, type ModelOption } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { comboPresses, matches, shortcutById } from '../../lib/shortcuts.ts';
import { useProviders } from '../../state/providersStore.ts';
import { moveActionId } from '../actions/actionPills.ts';
import { useQueueDrag } from '../queue/useQueueDrag.ts';
import { Button } from '../ui/Button.tsx';
import { Switch } from '../ui/Toggle.tsx';

/** ⌥↑ and ⌥↓ from the registry (the one move of Settings' ordered lists), for the arrows' tooltips and `aria-keyshortcuts`. */
const [MOVE_UP_KEYS, MOVE_DOWN_KEYS] = shortcutById('triggers.project-move').keys.map((combo) => comboPresses(combo)[0]!);

/**
 * A provider profile's model menu (Settings › Profiles): its models in the order every model menu shows them, each with
 * a switch to show or hide it. Drag a row, move it with the arrows, or with ⌥↑ ⌥↓ on them. Models the provider adds
 * later come last. Folded away, and asked only once it is unfolded, since asking starts the profile's runtime.
 */
export function ProviderModelMenu({ profile, onError }: { profile: ClaudeProfile; onError(message: string | null): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [announcement, setAnnouncement] = useState('');
  /** The error shown is this list's: gone once it is answered. */
  const failed = useRef(false);
  const changes = useProviders((s) => s.changes);
  useEffect(() => {
    if (!open || !client) return;
    let current = true;
    void client.call('providers.models', { profileId: profile.id }).then(
      (r) => {
        if (!current) return;
        setModels(r.models);
        if (failed.current) onError(null);
        failed.current = false;
      },
      (e: Error) => {
        if (!current) return;
        setModels([]);
        failed.current = true;
        onError(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [open, client, profile.id, changes]);

  const tool = PROVIDER_SHORT_NAMES[profile.provider];
  const menu = profile.defaults.modelMenu ?? null;
  const hidden = new Set(menu?.hidden ?? []);
  // Every model, hidden ones too, in the menu's order.
  const listed = models ? inMenuOrder(models, menu && { ...menu, hidden: [] }) : [];
  const values = listed.map((m) => m.value);
  const shownCount = listed.filter((m) => !hidden.has(m.value)).length;

  const save = (next: ModelMenuOrder | null) => void client?.call('profiles.setDefaults', { id: profile.id, defaults: { ...profile.defaults, modelMenu: next } }).catch((e: Error) => onError(e.message));
  const nameOf = (value: string) => listed.find((m) => m.value === value)?.displayName ?? value;
  const move = (value: string, to: number) => {
    const next = moveActionId(values, value, to);
    if (next.join('\n') === values.join('\n')) return;
    save({ order: next, hidden: [...hidden] });
    setAnnouncement(`${nameOf(value)}, ${next.indexOf(value) + 1} of ${next.length}`);
  };
  /** Keeps focus on the moved model's arrow once the list is drawn again, or on the other one at an end. */
  const step = (value: string, arrow: 'up' | 'down') => {
    const at = values.indexOf(value);
    move(value, arrow === 'up' ? at - 1 : at + 1);
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-model-menu-row="${CSS.escape(value)}"]`);
      const pick = (which: 'up' | 'down') => row?.querySelector<HTMLButtonElement>(`[data-model-menu-${which}]:not(:disabled)`);
      (pick(arrow) ?? pick(arrow === 'up' ? 'down' : 'up'))?.focus();
    });
  };
  const show = (value: string, on: boolean) => save({ order: values, hidden: on ? [...hidden].filter((v) => v !== value) : [...hidden, value] });
  const drag = useQueueDrag({ ids: () => values, move, mime: 'application/x-seshboard-model-menu' });
  const onKeyDown = (value: string) => (event: KeyboardEvent<HTMLElement>) => {
    if (!matches(event.nativeEvent, 'triggers.project-move') || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    step(value, event.key === 'ArrowUp' ? 'up' : 'down');
  };

  return (
    <div className="grid min-w-0 gap-2.5 border-t border-border pt-2" data-model-menu={profile.id}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 items-center gap-1.5 text-left text-ui text-muted hover:text-text" data-model-menu-toggle>
        <ChevronRight size={13} aria-hidden className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="shrink-0">Models in the menu</span>
        <span className="min-w-0 truncate text-faint" data-model-menu-summary>
          · {menu ? `your order${menu.hidden.length ? `, ${menu.hidden.length} hidden` : ''}` : `${tool}’s order`}
        </span>
      </button>
      {open && (
        <div className="grid min-w-0 gap-2.5 pl-5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="min-w-0 flex-1 text-ui text-muted">The model menus for {profile.name} show these in this order. Drag a model or use its arrows. Models {tool} adds later come last.</p>
            {menu && (
              <Button variant="secondary" size="sm" onClick={() => save(null)} data-model-menu-reset>
                Use {tool}’s order
              </Button>
            )}
          </div>
          {models === null ? (
            <p className="text-ui text-muted" aria-busy="true">
              Asking {tool} for its models…
            </p>
          ) : (
            <ul className="grid gap-0.5" aria-label={`${profile.name}’s models in menu order`} data-model-menu-list>
              {listed.map((model, i) => {
                const on = !hidden.has(model.value);
                const mark = drag.markFor(model.value);
                return (
                  <li
                    key={model.value}
                    className={`relative flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1 hover:bg-border/45 ${drag.dragging === model.value ? 'opacity-50' : ''}`}
                    data-model-menu-row={model.value}
                    data-tooltip="Drag to reorder"
                    onKeyDown={onKeyDown(model.value)}
                    {...drag.props(model.value)}
                  >
                    <GripVertical size={12} className="shrink-0 cursor-grab text-faint" aria-hidden />
                    <span className={`min-w-0 flex-1 truncate text-ui ${on ? 'text-text' : 'text-faint'}`}>{model.displayName}</span>
                    <Button variant="quiet" size="sm" iconOnly icon={<ArrowUp size={13} aria-hidden />} aria-label={`Move ${model.displayName} up`} kbd={MOVE_UP_KEYS} disabled={i === 0} onClick={() => step(model.value, 'up')} data-model-menu-up />
                    <Button variant="quiet" size="sm" iconOnly icon={<ArrowDown size={13} aria-hidden />} aria-label={`Move ${model.displayName} down`} kbd={MOVE_DOWN_KEYS} disabled={i === listed.length - 1} onClick={() => step(model.value, 'down')} data-model-menu-down />
                    {/* The last model shown stays: a menu needs one. */}
                    <Switch checked={on} disabled={on && shownCount === 1} label={`Show ${model.displayName} in the menu`} onChange={(next) => show(model.value, next)} dataAttrs={{ 'data-model-menu-show': model.value }} />
                    {mark && <span aria-hidden className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-ink ${mark === 'before' ? '-top-px' : '-bottom-px'}`} />}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
        </div>
      )}
    </div>
  );
}
