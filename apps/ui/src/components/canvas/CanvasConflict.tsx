import { GitCompareArrows } from 'lucide-react';
import { useState } from 'react';
import type { ContextItem } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useSync } from '../../state/syncStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { mergeText } from './canvasChange.ts';
import { canvasConflictOf, conflictDevice } from './canvasSync.ts';

type Choice = 'mine' | 'theirs' | 'both' | 'aside';

const BUSY: Record<Choice, string> = { mine: 'Keeping…', theirs: 'Taking it…', both: 'Keeping both…', aside: 'Getting it…' };

/**
 * One of your canvases changed here and on another device (#384): which version to keep. It runs this device's version
 * until you choose. Ask the agent to merge puts the other version in a folder and hands it to `onMerge` with the words
 * for the message box; the clash stays until you keep the merged canvas with Keep this one.
 */
export function CanvasConflict({ canvasId, name, onMerge, className = '' }: { canvasId: string; name: string; onMerge(items: ContextItem[], text: string): void; className?: string }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const issue = useSync((s) => canvasConflictOf(s.status?.issues ?? [], canvasId));
  const [busy, setBusy] = useState<Choice | null>(null);
  if (!issue?.itemId) return null;
  const itemId = issue.itemId;
  const device = conflictDevice(issue.label);

  const choose = async (choice: Choice) => {
    if (!client || busy) return;
    setBusy(choice);
    try {
      const done = await client.call('sync.resolveCanvas', { itemId, choice });
      if (choice === 'aside' && done.folder) onMerge([{ kind: 'file', path: done.folder, directory: true }], mergeText(name, device));
      if (choice === 'both') toast(`The version from ${device} is a canvas of its own now. It asks for trust before it runs.`);
    } catch (e) {
      toast(`Couldn't settle ${name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const button = (choice: Choice, label: string, primary = false) => (
    <Button size="sm" variant={primary ? 'primary' : 'secondary'} onClick={() => void choose(choice)} disabled={!client || busy !== null} aria-busy={busy === choice} data-canvas-conflict-choice={choice}>
      {busy === choice ? BUSY[choice] : label}
    </Button>
  );
  return (
    <Notice tone="warn" icon={<GitCompareArrows size={14} aria-hidden />} className={className} data-canvas-conflict={itemId}>
      <div className="grid gap-2">
        <p>{`${name} changed on ${device} and here. This computer runs its own version until you choose.`}</p>
        <div className="flex flex-wrap gap-1.5">
          {button('mine', 'Keep this one', true)}
          {button('theirs', 'Use the other one')}
          {button('both', 'Keep both')}
          {button('aside', 'Ask the agent to merge')}
        </div>
      </div>
    </Notice>
  );
}
