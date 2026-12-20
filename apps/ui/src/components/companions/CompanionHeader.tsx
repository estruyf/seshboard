import type { ReactNode } from 'react';
import { MoreHorizontal, NotebookPen, Settings } from 'lucide-react';
import { panelStateLine, reachLine, type NamedCompanion } from '@seshboard/protocol/client';
import { basename } from '../../lib/format.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { Button } from '../ui/Button.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useCompanionActions, useCompanionMenu } from './companionMenu.tsx';
import { useAvatarState, useCompanionIndicator, useCompanionMoment, useStatusOf } from './useCompanionFace.ts';

export const COMPANION_HEADER = 'drag flex min-h-22 shrink-0 items-center gap-3 border-b border-border bg-sidebar px-4 py-3 @max-[600px]:gap-1 @max-[600px]:px-2 @max-[400px]:flex-wrap';

interface ViewSwitch {
  board: boolean;
  onBoard(value: boolean): void;
}

/** Shared identity and view controls. Pane actions follow these in the owning header. */
export function CompanionHeading({ avatar, name, state, reach, view, notes, settings, disabled, tiled }: {
  avatar: ReactNode; name: string; state: string; reach: ReactNode; view: ViewSwitch | null;
  notes(): void; settings?: () => void; disabled?: string | undefined; tiled: boolean;
}) {
  return (
    <>
      <div className="size-16 shrink-0 @max-[400px]:size-10 @max-[400px]:[&>*]:origin-top-left @max-[400px]:[&>*]:scale-[0.625]">{avatar}</div>
      <div className={`min-w-0 flex-1 @max-[400px]:basis-[75%] ${tiled ? 'no-drag cursor-grab select-none' : ''}`} data-pane-handle={tiled || undefined}>
        <h1 className="truncate text-title font-bold">{name}</h1>
        <p className="truncate text-ui" data-companion-state>{state}</p>
        {reach && <div className="flex min-w-0 items-center gap-1 truncate text-meta text-muted @max-[400px]:hidden">{reach}</div>}
      </div>
      {view && <div className="no-drag shrink-0">
        <SegmentedControl mode="radio" label="View" value={view.board ? 'board' : 'inbox'} onChange={(value) => view.onBoard(value === 'board')}
          segments={[
            { value: 'inbox', label: 'Inbox', data: { 'data-inbox-view': 'inbox' } },
            { value: 'board', label: 'Board', data: { 'data-inbox-view': 'board' } },
          ]} />
      </div>}
      <Button variant="quiet" iconOnly icon={<NotebookPen size={16} />} aria-label="Notes" data-tooltip={disabled ?? 'Notes'} disabled={!!disabled} onClick={notes} className="no-drag shrink-0 @max-[400px]:hidden" />
      {settings && <Button variant="quiet" iconOnly icon={<Settings size={16} />} aria-label="Settings" data-tooltip="Settings" onClick={settings} className="no-drag shrink-0 @max-[400px]:hidden" />}
    </>
  );
}

/** A companion's chat, whether selected from Sessions, the rail or a link. */
export function CompanionHeader({ companion, tiled, simple = false, canvas, ...view }: ViewSwitch & { /** Its canvas's button, while there is no room for it beside the chat. */ canvas?: ReactNode; companion: NamedCompanion; tiled: boolean; /** Its chat is in Simple chat: one line with its state and projects, and no views to switch. */ simple?: boolean }) {
  const face = useAvatarState(companion);
  const moment = useCompanionMoment(companion);
  const indicator = useCompanionIndicator(companion, useStatusOf());
  const profile = useProfiles((s) => s.profiles.find((p) => p.id === companion.profileId && !p.isDefault)?.name);
  const reach = reachLine(companion.projects, companion.reach, companion.folders);
  const state = panelStateLine(face, indicator.running, companion.paused);
  const byRoot = useProjects((s) => s.projects);
  const projects = companion.projects ? companion.projects.map((root) => byRoot.get(root)?.name ?? basename(root)).join(', ') : 'all projects';
  const actions = useCompanionActions(companion);
  const menu = useCompanionMenu(companion, actions);
  return (
    <>
      <CompanionHeading avatar={<CompanionAvatar companion={companion} state={face} size={64} loop moments moment={moment} labelled={false} />}
        name={companion.name} state={simple ? `${state}${companion.projects?.length === 0 ? '' : ` · ${projects}`}` : state} reach={simple ? null : profile ? `${reach} · ${profile}` : reach}
        view={simple ? null : view} tiled={tiled} notes={actions.notes} settings={actions.settings} />
      {canvas}
      <Button variant="quiet" iconOnly icon={<MoreHorizontal size={15} />} aria-label={`${companion.name} options`} data-tooltip="More" onClick={(e) => menu.openBelow(e.currentTarget)} className="no-drag shrink-0" data-companion-menu />
      {menu.node}
    </>
  );
}
