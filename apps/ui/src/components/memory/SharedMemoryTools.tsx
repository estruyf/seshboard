import { useEffect, useState } from 'react';
import type { SharedMemoryStatus } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { tildify } from '../../lib/format.ts';
import { levelOf } from '../../lib/levels.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Meter } from '../ui/Meter.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { DiffRows } from './DiffRows.tsx';
import { sharedMemoryOffers } from './sharedMemoryOffer.ts';

type SharedTool = Exclude<SharedMemoryStatus['tools'][number]['tool'], 'claude'>;

const TOOL_NAME = { claude: 'Claude Code', codex: 'Codex', copilot: 'GitHub Copilot', antigravity: 'Antigravity', vibe: 'Mistral Vibe' } as const;
const HOW = {
  claude: 'One import line in each profile’s CLAUDE.md.',
  codex: 'Sessions Seshboard starts get it in their instructions; in a terminal, from a block in each profile’s AGENTS.md.',
  copilot: 'Sessions Seshboard starts get it in their instructions; in a terminal, from Seshboard’s own instructions file in each profile.',
  antigravity: 'New sessions Seshboard starts get it in their instructions; in a terminal, from a block in each profile’s GEMINI.md.',
  vibe: 'Every Vibe session gets it, from a block in each profile’s AGENTS.md, and may read and write the folder without asking.',
} as const;
/** Gemini CLI reads `~/.gemini/GEMINI.md` too: said only when one of the tool's profiles has that folder. */
const GEMINI_ALSO = ' Gemini CLI reads the one in ~/.gemini too.';

/**
 * Settings › Memory's "Use your personal memory in …" (docs/device-sync.md, Shared memory for every tool): one switch
 * per tool that has a profile here, with what turning it on writes shown first; and the smallest limit on MEMORY.md
 * among the tools that read it. Claude Code's switch is the block in CLAUDE.md (`onClaude`: its own dialogs).
 */
export function SharedMemoryTools({ indexBytes, revision, onClaude }: { indexBytes: number; revision: unknown; onClaude(on: boolean): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [status, setStatus] = useState<SharedMemoryStatus | null>(null);
  const [preview, setPreview] = useState<SharedTool | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void client?.call('memory.shared', {}).then(setStatus, () => {});
  }, [client, revision]);
  if (!status) return null;
  const turnOff = async (tool: SharedTool) => {
    if (!client || busy) return;
    setBusy(tool);
    try {
      setStatus(await client.call('memory.setShared', { tool, enabled: false }));
    } catch (e) {
      toast(`Couldn't change it: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const limit = status.limit;
  return (
    <div className="grid gap-2" data-memory-shared>
      {sharedMemoryOffers(status).map((tool) => (
        <SharedMemoryOffer key={tool} tool={tool} onChanged={setStatus} />
      ))}
      {status.tools
        .filter((t) => t.available)
        .map((t) => (
          <label key={t.tool} className="flex cursor-pointer items-center gap-3" data-memory-shared-tool={t.tool}>
            <span className="min-w-0 flex-1">
              <span className="block text-ui text-text">Use your personal memory in {TOOL_NAME[t.tool]}</span>
              <span className="block text-meta text-muted">
                {HOW[t.tool]}
                {t.files.some((f) => f.alsoReadBy === 'Gemini CLI') ? GEMINI_ALSO : ''}
              </span>
            </span>
            <Switch
              checked={t.enabled}
              disabled={busy !== null}
              label={`Use your personal memory in ${TOOL_NAME[t.tool]}`}
              onChange={(on) => (t.tool === 'claude' ? onClaude(on) : on ? setPreview(t.tool) : void turnOff(t.tool))}
              dataAttrs={{ 'data-memory-shared-on': t.tool }}
            />
          </label>
        ))}
      {limit && (
        <Meter
          percent={(indexBytes / Math.max(1, limit.bytes)) * 100}
          level={levelOf((indexBytes / Math.max(1, limit.bytes)) * 100)}
          label={`MEMORY.md: ${Math.round(indexBytes / 1024)} of ${Math.round(limit.bytes / 1024)} KB, ${limit.by}'s limit${limit.lines ? ` (and ${limit.lines} lines)` : ''}`}
          data-memory-shared-limit={limit.by}
        >
          {`MEMORY.md: ${Math.round(indexBytes / 1024)} of ${Math.round(limit.bytes / 1024)} KB, the smallest limit (${limit.by})`}
        </Meter>
      )}
      {preview && (
        <SharedPreviewDialog
          tool={preview}
          onClose={() => setPreview(null)}
          onDone={(next) => {
            setStatus(next);
            toast(`${TOOL_NAME[preview]} now reads your personal memory`);
          }}
        />
      )}
    </div>
  );
}

/**
 * The one-time card for a tool with a profile here ("Use your personal memory in Codex too"): what turning it on
 * changes, shown before anything is written, with Turn on and Not now (which hides it for good on this device).
 */
function SharedMemoryOffer({ tool, onChanged }: { tool: SharedTool; onChanged(status: SharedMemoryStatus): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const home = useHomeFolder();
  const [files, setFiles] = useState<Array<{ profileId: string; path: string; exists: boolean; diff: string }> | null>(null);
  const [busy, setBusy] = useState<'on' | 'later' | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void client?.call('memory.sharedPreview', { tool }).then(
      (r) => setFiles(r.files),
      (e: Error) => setError(e.message),
    );
  }, [client, tool]);
  const act = async (kind: 'on' | 'later') => {
    if (!client || busy) return;
    setBusy(kind);
    setError(null);
    try {
      const next = kind === 'on' ? await client.call('memory.setShared', { tool, enabled: true }) : await client.call('memory.dismissSharedOffer', { tool });
      onChanged(next);
      if (kind === 'on') toast(`${TOOL_NAME[tool]} now reads your personal memory`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="grid gap-2 rounded-lg bg-link/10 p-3" aria-label={`Use your personal memory in ${TOOL_NAME[tool]} too`} data-memory-shared-offer={tool}>
      <div>
        <h4 className="text-ui font-semibold text-text">Use your personal memory in {TOOL_NAME[tool]} too</h4>
        <p className="text-meta text-muted">{HOW[tool]} Nothing changes until you turn it on.</p>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!files && !error && <p className="text-meta text-muted">Reading what would change…</p>}
      {files?.map((f) => (
        <div key={f.profileId} className="grid gap-1">
          <p className="font-mono text-meta text-muted">
            {tildify(f.path, home)}
            {!f.exists && ' (new file)'}
          </p>
          <div className="max-h-48 overflow-auto rounded-lg border border-edge bg-code font-mono text-ui select-text">
            <DiffRows diff={f.diff} />
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" disabled={!files || busy !== null} aria-busy={busy === 'on'} onClick={() => void act('on')} data-memory-shared-offer-on={tool}>
          {busy === 'on' ? 'Turning on…' : 'Turn on'}
        </Button>
        <Button size="sm" disabled={busy !== null} onClick={() => void act('later')} data-memory-shared-offer-later={tool}>
          Not now
        </Button>
      </div>
    </section>
  );
}

/** What turning Codex or Copilot on writes in each profile, before anything is written. */
function SharedPreviewDialog({ tool, onClose, onDone }: { tool: SharedTool; onClose(): void; onDone(status: SharedMemoryStatus): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const profiles = useProfiles((s) => s.profiles);
  const home = useHomeFolder();
  const [files, setFiles] = useState<Array<{ profileId: string; path: string; exists: boolean; diff: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void client?.call('memory.sharedPreview', { tool }).then(
      (r) => setFiles(r.files),
      (e: Error) => setError(e.message),
    );
  }, [client, tool]);
  const apply = async () => {
    if (!client || busy) return;
    setBusy(true);
    try {
      onDone(await client.call('memory.setShared', { tool, enabled: true }));
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={`Use your personal memory in ${TOOL_NAME[tool]}`}
      subtitle={tool === 'codex' || tool === 'antigravity' ? `A block Seshboard owns in each profile’s ${tool === 'codex' ? 'AGENTS.md' : 'GEMINI.md'}, with your memory’s index. The rest of the file stays as it is.${tool === 'antigravity' ? ' Gemini CLI also reads ~/.gemini/GEMINI.md.' : ''}` : 'Seshboard’s own instructions file in each profile, with your memory’s index.'}
      width="lg"
      placement="top"
      onClose={onClose}
      onSubmit={() => void apply()}
      data-memory-shared-dialog={tool}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="mod+enter" disabled={!files || busy} aria-busy={busy} onClick={() => void apply()} data-memory-shared-apply>
            {busy ? 'Writing…' : `Use it in ${TOOL_NAME[tool]}`}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        {error && <Notice tone="error">{error}</Notice>}
        {!files && !error && <p className="text-ui text-muted">Reading…</p>}
        {files?.map((f) => (
          <div key={f.profileId} className="grid gap-1.5">
            <p className="text-meta text-muted">
              {profiles.find((p) => p.id === f.profileId)?.name ?? f.profileId} · <span className="font-mono">{tildify(f.path, home)}</span>
              {!f.exists && ' (new file)'}
            </p>
            <div className="max-h-80 overflow-auto rounded-lg border border-edge bg-code font-mono text-ui select-text">
              <DiffRows diff={f.diff} />
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
