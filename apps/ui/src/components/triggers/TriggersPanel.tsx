import { Bot, Layers, Pause, Play, PowerOff, TriangleAlert, User } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Counts } from '../../state/triggerSwitches.ts';
import type { StatusFilter } from '../../state/triggersList.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import type { ProjectInfo } from '@seshboard/protocol/client';

/** One project of the panel: its folder, name, how many triggers it has and whether its switch is off. */
export interface PanelProject {
  root: string;
  name: string;
  count: number;
  off: boolean;
  info: ProjectInfo | undefined;
}

/**
 * The Triggers view's list in the panel beside the nav rail: All, Needs you, On, Paused (by you, by Seshboard) and Off
 * with their counts, then each
 * project. A status and a project can both be picked (the list shows what fits both), so both rows stay highlighted; All triggers clears both. ↑ ↓ move between the rows.
 */
export function TriggersPanel({ counts, status, project, projects, onStatus, onProject }: { counts: Counts; status: StatusFilter; project: string | null; projects: readonly PanelProject[]; onStatus(status: StatusFilter): void; onProject(root: string | null): void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-panel-filter]')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  const row = (key: string, selected: boolean, icon: ReactNode, name: string, meta: string | undefined, onClick: () => void, tone?: 'caution', nested = false) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      aria-current={selected ? 'true' : undefined}
      aria-label={`${nested ? `Paused ${name.toLowerCase()}` : name}${meta ? `, ${meta}` : ''}`}
      data-panel-filter={key}
      className={`flex h-8 w-full items-center gap-2 rounded-md ${nested ? 'pr-2.5 pl-6' : 'px-2.5'} text-left text-ui ${selected ? 'bg-selected text-text' : 'text-muted hover:bg-border/45 hover:text-text'}`}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {meta && <span className={`shrink-0 text-meta tabular-nums ${tone === 'caution' ? 'text-caution' : 'text-faint'}`}>{meta}</span>}
    </button>
  );
  const statusRow = (value: StatusFilter, icon: ReactNode, name: string, count: number, tone?: 'caution', nested = false) =>
    row(`status-${value}`, status === value, icon, name, String(count), () => (status === value ? onStatus('all') : onStatus(value)), count > 0 ? tone : undefined, nested);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-panel-filters="triggers">
      <div className="flex h-10 shrink-0 items-center px-2">
        <h2 className="min-w-0 flex-1 truncate pl-1.5 text-ui font-semibold text-text">Triggers</h2>
      </div>
      <div role="group" aria-label="Triggers: filter" onKeyDown={onKeyDown} className="grid min-h-0 flex-1 content-start gap-0.5 overflow-y-auto px-2 pb-2">
        {row('status-all', status === 'all' && project === null, <Layers size={14} aria-hidden />, 'All triggers', String(counts.total), () => (onStatus('all'), onProject(null)))}
        {statusRow('needs-you', <TriangleAlert size={14} aria-hidden />, 'Needs you', counts.needsYou, 'caution')}
        {statusRow('on', <Play size={14} aria-hidden />, 'On', counts.on)}
        {statusRow('paused', <Pause size={14} aria-hidden />, 'Paused', counts.paused)}
        {statusRow('paused-you', <User size={13} aria-hidden />, 'By you', counts.pausedByYou, undefined, true)}
        {statusRow('paused-seshboard', <Bot size={13} aria-hidden />, 'By Seshboard', counts.pausedBySeshboard, 'caution', true)}
        {statusRow('off', <PowerOff size={14} aria-hidden />, 'Off', counts.off)}
        {projects.length > 0 && <h3 className="px-2.5 pt-3 pb-1 text-meta font-semibold tracking-wide text-faint uppercase">Projects</h3>}
        {projects.map((p) => row(`project-${p.root}`, project === p.root, <ProjectIcon project={p.info} root={p.root} size={14} />, p.name, p.off ? 'Off' : String(p.count), () => onProject(project === p.root ? null : p.root)))}
      </div>
    </div>
  );
}
