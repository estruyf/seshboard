import { FolderOpen, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { CANVAS_IDLE_CHOICES, CANVAS_IDLE_MINUTES, withCanvasPref, type CanvasIdle, type CanvasIdleMinutes, type MyCanvas } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { fileManagerName } from '../../lib/platform.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { useMyCanvases } from './useMyCanvases.ts';
import { offerCanvas } from './canvasNav.ts';
import { CanvasSettingsEditor } from './CanvasSettingsEditor.tsx';
import { useProjects } from '../../state/projectsStore.ts';
import { idleLabel } from './canvasPanel.ts';

const minutes = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;

/** One of your canvases: trust, On, Offer on the activity bar and Stop when idle. */
function CanvasRow({ canvas }: { canvas: MyCanvas }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const prefs = usePreferences((s) => s.prefs);
  const update = usePreferences((s) => s.update);
  const pref = prefs.canvasPrefs[canvas.id] ?? {};
  const on = pref.on !== false;
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const listed = useProjects((s) => s.listed);
  const scope = canvas.settings.projects;
  const scopeText = scope === undefined ? 'Whichever project you open it on' : scope === 'none' ? 'No project' : scope.map((p) => listed.find((l) => l.root === p.folder)?.name ?? p.folder).join(', ');
  const set = (change: Parameters<typeof withCanvasPref>[2]) => update({ canvasPrefs: withCanvasPref(prefs.canvasPrefs, canvas.id, change) });
  const trust = async () => {
    if (!client || busy) return;
    setBusy(true);
    try {
      await client.call('canvases.trust', { cwd: null, id: canvas.id, hash: canvas.hash });
    } catch (e) {
      toast(`Couldn't trust ${canvas.name}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="grid gap-2 rounded-lg bg-text/4 px-3 py-2.5" data-my-canvas={canvas.id}>
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-ui font-semibold text-text">{canvas.name}</p>
          {canvas.description && <p className="text-meta text-muted">{canvas.description}</p>}
          <p className="truncate font-mono text-meta text-faint" data-tooltip={canvas.dir}>
            {canvas.dir}
          </p>
        </div>
        <Switch checked={on} onChange={(value) => set({ on: value })} label={`${canvas.name} on`} dataAttrs={{ 'data-my-canvas-on': true }} />
      </div>
      {canvas.settingsError && (
        <Notice tone="error" inline>
          {canvas.settingsError}
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-ui">
        {canvas.trusted ? (
          <span className="text-meta text-muted" data-my-canvas-trusted>
            Trusted
          </span>
        ) : (
          <Button size="sm" onClick={() => void trust()} disabled={!client || busy} aria-busy={busy || undefined} data-tooltip="It runs only after you trust this exact canvas.mjs" data-my-canvas-trust>
            {busy ? 'Trusting…' : 'Trust'}
          </Button>
        )}
        <label className="flex items-center gap-2">
          <Switch checked={pref.offered === true} onChange={(offered) => update(offerCanvas(prefs.canvasPrefs, prefs.navCanvases, canvas.id, offered))} disabled={!on} label={`Offer ${canvas.name} on the activity bar`} dataAttrs={{ 'data-my-canvas-offer': true }} />
          <span className="text-meta text-muted" data-tooltip="Then right-click the activity bar to show it there">Offer on the activity bar</span>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-meta text-muted">Stop when idle</span>
          <Select<string>
            label={`Stop ${canvas.name} when idle`}
            value={String(pref.idle ?? 'default')}
            onChange={(value) => set({ idle: (value === 'default' || value === 'never' ? value : Number(value)) as CanvasIdle })}
            options={CANVAS_IDLE_CHOICES.map((choice) => ({ value: String(choice), label: idleLabel(choice, prefs.canvasIdleMinutes) }))}
            menuWidth={200}
            disabled={!on}
            className="field h-7 px-2.5 text-ui outline-none"
            dataAttrs={{ 'data-my-canvas-idle': true }}
          />
        </label>
        <span className="min-w-0 flex-1 truncate text-meta text-muted" data-canvas-scope-summary>
          {`Works on: ${scopeText}`}
        </span>
        {!editing && (
          <Button size="sm" onClick={() => setEditing(true)} data-my-canvas-settings>
            Settings…
          </Button>
        )}
      </div>
      {editing && <CanvasSettingsEditor canvas={canvas} onDone={() => setEditing(false)} />}
    </li>
  );
}

/**
 * Settings › Canvases (docs/canvases.md, #384): your canvases folder, how long a canvas runs with nobody using it, and
 * each of your canvases with its trust, On and Stop when idle.
 */
export function CanvasesSettings() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const prefs = usePreferences((s) => s.prefs);
  const update = usePreferences((s) => s.update);
  const { folder, canvases, loaded } = useMyCanvases();
  const editors = useHosts((s) => s.editors);
  const finder = editors.find((editor) => editor.kind === 'finder');

  const change = async () => {
    if (!client) return;
    const picked = await window.seshboard?.pickFolder(folder ?? undefined);
    if (!picked) return;
    const { problem } = await client.call('canvases.checkFolder', { folder: picked });
    if (problem) return toast(`Couldn't use that folder: ${problem}`);
    update({ canvasesFolder: picked });
  };
  const reveal = async () => {
    if (!client) return;
    const made = await client.call('canvases.mine', { create: true });
    if (made.folder && finder) await client.call('editors.open', { path: made.folder, editorId: finder.id, keepDefault: true });
  };

  return (
    <div className="grid gap-5" data-canvases-settings>
      <div className="grid gap-1.5" data-setting-row>
        <span className="text-ui">Your canvases folder</span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate font-mono text-meta text-muted" data-canvases-folder>
            {folder ?? '…'}
          </code>
          <Button size="sm" onClick={() => void change()} disabled={!client} data-canvases-folder-change>
            Change…
          </Button>
          {prefs.canvasesFolder && (
            <Button variant="quiet" size="sm" icon={<RotateCcw size={13} aria-hidden />} onClick={() => update({ canvasesFolder: '' })} data-canvases-folder-reset>
              Use the default
            </Button>
          )}
          {finder && (
            <Button variant="quiet" size="sm" icon={<FolderOpen size={13} aria-hidden />} onClick={() => void reveal()} data-canvases-folder-open>
              {`Show in ${fileManagerName()}`}
            </Button>
          )}
        </div>
        <span className="text-meta text-muted">Canvases here are yours: they show in every project, and you can pin them to the activity bar. A project's own canvases live in its .seshboard/canvases folder.</span>
      </div>
      <label className="flex items-center justify-between gap-4" data-setting-row>
        <span>
          <span className="block text-ui">Stop a canvas after it is idle for</span>
          <span className="block text-meta text-muted">A canvas nobody has open stops after this long. A canvas can set its own time below.</span>
        </span>
        <Select<string>
          label="Stop a canvas after it is idle for"
          value={String(prefs.canvasIdleMinutes)}
          onChange={(value) => update({ canvasIdleMinutes: Number(value) as CanvasIdleMinutes })}
          options={CANVAS_IDLE_MINUTES.map((n) => ({ value: String(n), label: minutes(n) }))}
          menuWidth={160}
          className="field h-7 shrink-0 px-2.5 text-ui outline-none"
          dataAttrs={{ 'data-canvas-idle-default': true }}
        />
      </label>
      {!loaded ? (
        <p className="text-ui text-muted">Reading…</p>
      ) : canvases.length === 0 ? (
        <p className="text-ui text-muted" data-my-canvases-empty>
          No canvases yet. Ask the agent in a session to build one for all your projects.
        </p>
      ) : (
        <ul className="grid gap-2" aria-label="Your canvases" data-my-canvases>
          {canvases.map((canvas) => (
            <CanvasRow key={canvas.id} canvas={canvas} />
          ))}
        </ul>
      )}
    </div>
  );
}
