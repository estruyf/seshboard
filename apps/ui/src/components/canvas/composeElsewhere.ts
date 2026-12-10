import type { ContextItem } from '@seshboard/protocol/client';
import { useClone } from '../../state/cloneStore.ts';
import { newDraftKey } from '../../state/drafts.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { useLinks } from '../../state/linksStore.ts';
import { openCompanionTarget } from '../../state/openCompanionTarget.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import type { ComposeRoute } from './canvasView.ts';

/**
 * A canvas's `host.compose` for another project (#384): New session there with the text and chips in its box, or, for
 * a repository that is none of your projects, an offer to clone it. For one of your companions, its view opens with
 * them in its chat's box. Nothing is sent.
 */
export function composeElsewhere(route: Exclude<ComposeRoute, { kind: 'here' }>, composed: { text: string; items: ContextItem[] }): void {
  if (route.kind === 'companion') {
    const companion = useCompanions.getState().companions.find((c) => c.id === route.id);
    const target = companion ? { kind: 'local' as const, companion } : { kind: 'error' as const, message: `${route.name} is not one of your companions any more.` };
    void openCompanionTarget(target, composed.text.trim() || null, composed.items).then((why) => why && toast(`Couldn't hand this to ${route.name}`, { body: why }));
    return;
  }
  if (route.kind === 'clone') {
    toast(`${route.repo} is not one of your projects`, {
      body: 'Clone it to start a session there.',
      actions: [{ label: 'Clone…', primary: true, onSelect: () => useClone.getState().cloneInNewSession(`https://github.com/${route.repo}`), data: { 'data-canvas-compose-clone': route.repo } }],
      data: { 'data-canvas-compose-elsewhere': 'clone' },
    });
    return;
  }
  const key = newDraftKey(route.folder);
  if (composed.items.length) useDrafts.getState().addContext(key, composed.items);
  void useLinks.getState().open({ action: 'new-session', cwd: route.folder, prompt: composed.text.trim() || null, project: null, repo: null, autostart: false, question: false });
}
