import { useState } from 'react';
import type { CanvasSending } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useOrderedCompanions } from '../../state/companionOrder.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { CanvasSendList } from './CanvasSendList.tsx';

/**
 * What you choose for a project's canvas: its companions, and whom it messages without asking. Kept on this computer,
 * not in the project: a repository names no companions of yours, and never gives itself a permission.
 */
export function ProjectCanvasSettings({ cwd, canvasId, name, sending, onDone }: { cwd: string; canvasId: string; name: string; sending: CanvasSending; onDone(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const companions = useOrderedCompanions();
  const [picks, setPicks] = useState(sending.picked);
  const [ids, setIds] = useState<string[]>(sending.companions ?? []);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!client || busy) return;
    setBusy(true);
    try {
      await client.call('canvases.setCompanions', { cwd, id: canvasId, companions: picks ? ids : null });
      onDone();
    } catch (e) {
      toast(`Couldn't save ${name}'s settings: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-4" data-project-canvas-settings={canvasId}>
      <div className="grid gap-1">
        <span className="text-meta text-muted">Companions</span>
        <RadioGroup label={`Companions of ${name}`} className="grid gap-1.5">
          <Radio checked={!picks} onSelect={() => setPicks(false)} dataAttrs={{ 'data-canvas-companions-scope': 'project' }}>
            <span className="text-ui">The ones that work in this project</span>
          </Radio>
          <Radio checked={picks} onSelect={() => setPicks(true)} dataAttrs={{ 'data-canvas-companions-scope': 'picked' }}>
            <span className="text-ui">These companions</span>
          </Radio>
        </RadioGroup>
        {picks && (
          <div className="ml-5.5 grid max-h-40 gap-1 overflow-y-auto" data-canvas-companions>
            {companions.length === 0 && <span className="text-meta text-muted">You have no companions yet. Create one with New companion… in the command palette.</span>}
            {companions.map((c) => (
              <Checkbox key={c.id} checked={ids.includes(c.id)} onChange={(on) => setIds((now) => (on ? [...now, c.id] : now.filter((id) => id !== c.id)))} dataAttrs={{ 'data-canvas-companion': c.name }}>
                <span className="text-ui">{c.name}</span>
              </Checkbox>
            ))}
          </div>
        )}
        <span className="text-meta text-muted">The canvas can hand them work and send them messages. It asks you before the first message.</span>
      </div>
      <CanvasSendList cwd={cwd} canvasId={canvasId} sending={sending} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="primary" onClick={() => void save()} disabled={!client || busy} aria-busy={busy} data-canvas-settings-save>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}
