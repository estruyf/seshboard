import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { useMemo } from 'react';
import { useProjects } from '../../state/projectsStore.ts';
import { orderedProjects } from '../../state/triggersList.ts';
import { projectNameOf } from '../../state/triggersActions.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { moveActionId } from '../actions/actionPills.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { useQueueDrag } from '../queue/useQueueDrag.ts';
import { Button } from '../ui/Button.tsx';

/**
 * The projects that have triggers, in priority order (Settings › Triggers): drag a row, or move it with the arrows. The
 * order is the one the engine goes by when something is short, after each trigger's own priority. Projects you haven't
 * placed come last, by name; the first move saves the whole order.
 */
export function TriggersProjectOrder({ order, onChange }: { order: readonly string[]; onChange(order: string[]): void }) {
  const triggers = useTriggers((s) => s.triggers);
  const projects = useProjects((s) => s.projects);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of triggers) map.set(t.projectRoot, (map.get(t.projectRoot) ?? 0) + 1);
    return map;
  }, [triggers]);
  const roots = useMemo(() => orderedProjects([...counts.keys()], order, projectNameOf), [counts, order]);
  const move = (root: string, to: number) => onChange(moveActionId(roots, root, to));
  const drag = useQueueDrag({ ids: () => roots, move, mime: 'application/x-seshboard-trigger-project' });

  if (roots.length === 0) return <p className="text-ui text-muted">Projects with triggers show up here.</p>;
  return (
    <ul className="grid gap-0.5" aria-label="Projects in priority order" data-triggers-project-order>
      {roots.map((root, i) => {
        const name = projectNameOf(root);
        const mark = drag.markFor(root);
        const count = counts.get(root) ?? 0;
        return (
          <li
            key={root}
            className={`group/order relative flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1 hover:bg-border/45 ${drag.dragging === root ? 'opacity-50' : ''}`}
            data-triggers-project-order-row={root}
            data-tooltip="Drag to reorder"
            {...drag.props(root)}
          >
            <GripVertical size={12} className="shrink-0 cursor-grab text-faint" aria-hidden />
            <span className="w-5 shrink-0 text-right text-meta text-faint tabular-nums" aria-hidden>
              {i + 1}
            </span>
            <ProjectIcon project={projects.get(root)} root={root} size={16} />
            <span className="min-w-0 flex-1 truncate text-ui text-text">{name}</span>
            <span className="shrink-0 text-meta text-muted">{count === 1 ? '1 trigger' : `${count} triggers`}</span>
            <Button variant="quiet" size="sm" iconOnly icon={<ArrowUp size={13} aria-hidden />} aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(root, i - 1)} data-triggers-project-up />
            <Button variant="quiet" size="sm" iconOnly icon={<ArrowDown size={13} aria-hidden />} aria-label={`Move ${name} down`} disabled={i === roots.length - 1} onClick={() => move(root, i + 1)} data-triggers-project-down />
            {mark && <span aria-hidden className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-ink ${mark === 'before' ? '-top-px' : '-bottom-px'}`} data-triggers-project-drop={mark} />}
          </li>
        );
      })}
    </ul>
  );
}
