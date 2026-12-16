import { useMemo } from 'react';
import type { Trigger } from '@seshboard/protocol/client';
import { useProjects } from '../../state/projectsStore.ts';
import { basename } from '../../lib/format.ts';
import { copyParts, type CopyPart } from '../../state/triggersDuplicate.ts';
import { useTriggers } from '../../state/triggersStore.ts';

/** What a trigger's row and card say about its copies, or the original it was copied from ("3 copies", "2 are behind"). */
export function useCopyParts(trigger: Trigger): CopyPart[] {
  const all = useTriggers((s) => s.triggers);
  const projects = useProjects((s) => s.projects);
  return useMemo(() => copyParts(trigger, all, (root) => projects.get(root)?.name ?? basename(root)), [trigger, all, projects]);
}
