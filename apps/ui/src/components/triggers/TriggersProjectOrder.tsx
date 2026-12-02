import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { basename } from '../../lib/format.ts';
import { comboPresses, matches, shortcutById } from '../../lib/shortcuts.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { orderedProjects, placeShown } from '../../state/triggersList.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { moveActionId } from '../actions/actionPills.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { useQueueDrag } from '../queue/useQueueDrag.ts';
import { Button } from '../ui/Button.tsx';

/** ⌥↑ and ⌥↓ from the registry, for the arrows' tooltips and `aria-keyshortcuts`. */
const [MOVE_UP_KEYS, MOVE_DOWN_KEYS] = shortcutById('triggers.project-move').keys.map((combo) => comboPresses(combo)[0]!);

/**
 * The projects that have triggers, in priority order (Settings › Triggers): drag a row, move it with the arrows, or
 * with ⌥↑ ⌥↓ on them. The order is the one the engine goes by when something is short, after each trigger's own
 * priority. Projects you haven't placed come last, by name; a move saves the order with what was stored for projects not
 * shown here left where it is. A screen reader hears where the project went.
 */
export function TriggersProjectOrder({ order, onChange }: { order: readonly string[]; onChange(order: string[]): void }) {
  const triggers = useTriggers((s) => s.triggers);
  const projects = useProjects((s) => s.projects);
  const [announcement, setAnnouncement] = useState('');
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of triggers) map.set(t.projectRoot, (map.get(t.projectRoot) ?? 0) + 1);
    return map;
  }, [triggers]);
  // The same name the Triggers view uses: the project's own, else its folder's.
  const nameOf = (root: string) => projects.get(root)?.name ?? basename(root);
  // `nameOf` reads `projects`, so the list follows it.
  const roots = useMemo(() => orderedProjects([...counts.keys()], order, nameOf), [counts, order, projects]);

  const move = (root: string, to: number) => {
    const next = moveActionId(roots, root, to);
    if (next.join('\n') === roots.join('\n')) return;
    onChange(placeShown(order, next));
    setAnnouncement(`${nameOf(root)}, ${next.indexOf(root) + 1} of ${next.length}`);
  };
  /** Keeps focus on the moved project's control once the list is drawn again: the arrow used, or the other when this one has reached an end. */
  const keepFocus = (root: string, arrow: 'up' | 'down') => {
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-triggers-project-order-row="${CSS.escape(root)}"]`);
      const pick = (which: 'up' | 'down') => row?.querySelector<HTMLButtonElement>(`[data-triggers-project-${which}]:not(:disabled)`);
      (pick(arrow) ?? pick(arrow === 'up' ? 'down' : 'up'))?.focus();
    });
  };
  const step = (root: string, arrow: 'up' | 'down') => {
    const at = roots.indexOf(root);
    move(root, arrow === 'up' ? at - 1 : at + 1);
    keepFocus(root, arrow);
  };
  const drag = useQueueDrag({ ids: () => roots, move, mime: 'application/x-seshboard-trigger-project' });
  const onKeyDown = (root: string) => (event: KeyboardEvent<HTMLElement>) => {
    if (!matches(event.nativeEvent, 'triggers.project-move') || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    step(root, event.key === 'ArrowUp' ? 'up' : 'down');
  };

  if (roots.length === 0) return <p className="text-ui text-muted">Projects with triggers show up here.</p>;
  return (
    <>
      <ul className="grid gap-0.5" aria-label="Projects in priority order" data-triggers-project-order>
        {roots.map((root, i) => {
          const name = nameOf(root);
          const mark = drag.markFor(root);
          const count = counts.get(root) ?? 0;
          return (
            <li
              key={root}
              className={`group/order relative flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1 hover:bg-border/45 ${drag.dragging === root ? 'opacity-50' : ''}`}
              data-triggers-project-order-row={root}
              data-tooltip="Drag to reorder"
              onKeyDown={onKeyDown(root)}
              {...drag.props(root)}
            >
              <GripVertical size={12} className="shrink-0 cursor-grab text-faint" aria-hidden />
              <span className="w-5 shrink-0 text-right text-meta text-faint tabular-nums" aria-hidden>
                {i + 1}
              </span>
              <ProjectIcon project={projects.get(root)} root={root} size={16} />
              <span className="min-w-0 flex-1 truncate text-ui text-text">{name}</span>
              <span className="shrink-0 text-meta text-muted">{count === 1 ? '1 trigger' : `${count} triggers`}</span>
              <Button variant="quiet" size="sm" iconOnly icon={<ArrowUp size={13} aria-hidden />} aria-label={`Move ${name} up`} kbd={MOVE_UP_KEYS} disabled={i === 0} onClick={() => step(root, 'up')} data-triggers-project-up />
              <Button variant="quiet" size="sm" iconOnly icon={<ArrowDown size={13} aria-hidden />} aria-label={`Move ${name} down`} kbd={MOVE_DOWN_KEYS} disabled={i === roots.length - 1} onClick={() => step(root, 'down')} data-triggers-project-down />
              {mark && <span aria-hidden className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-ink ${mark === 'before' ? '-top-px' : '-bottom-px'}`} data-triggers-project-drop={mark} />}
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status" aria-live="polite" data-triggers-project-order-live>
        {announcement}
      </p>
    </>
  );
}
