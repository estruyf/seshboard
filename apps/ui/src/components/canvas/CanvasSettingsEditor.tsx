import { useMemo, useState } from 'react';
import { CANVAS_ICONS, isAbsolutePath, type CanvasIconName, type CanvasSettings, type CanvasSettingsInput, type MyCanvas, menuChoices, type PermissionMode } from '@seshboard/protocol/client';
import { CanvasIcon } from './CanvasIcon.tsx';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { MODE_LABEL } from '../../lib/modes.ts';
import { useProviderChoices } from '../projects/ProjectDefaultsEditor.tsx';
import { useHosts } from '../../state/hostsStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { useMissingProfile } from '../sync/MissingProfile.tsx';
import { fieldValue, settingsFields, canvasAgent } from './canvasSettingsForm.ts';
import { companionChoices, toggleCompanion } from './canvasCompanions.ts';
import { useOrderedCompanions } from '../../state/companionOrder.ts';

type Scope = 'any' | 'none' | 'list';
const DEFAULT = '';
const MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk'] as const;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** A labelled row of the editor. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-meta text-muted">{label}</span>
      {children}
    </div>
  );
}

/**
 * One of your canvases' settings.json as a form (#384): which projects it works on, what the sessions it starts run
 * with, and its own settings from the schema it declared on its last run. Save writes it; a running canvas hears its
 * own settings at once.
 */
export function CanvasSettingsEditor({ canvas, onDone, inDialog = false }: { canvas: MyCanvas; onDone(): void; /** In the canvas's Configure dialog: no line above it. */ inDialog?: boolean }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const listed = useProjects((s) => s.listed);
  const profiles = useProfiles((s) => s.profiles);
  const models = useHosts((s) => s.models);
  const saved = canvas.settings;
  const [scope, setScope] = useState<Scope>(saved.projects === undefined ? 'any' : saved.projects === 'none' ? 'none' : 'list');
  const [folders, setFolders] = useState<string[]>(Array.isArray(saved.projects) ? saved.projects.map((p) => p.folder) : []);
  const [session, setSession] = useState<CanvasSettings['session']>(saved.session);
  const missingProfile = useMissingProfile(session.profileId) !== null;
  const defaultProfile = useProfiles((s) => s.defaultId);
  const [values, setValues] = useState<Record<string, unknown>>(saved.values);
  const [icon, setIcon] = useState<CanvasIconName | undefined>(saved.icon);
  const [companionNames, setCompanionNames] = useState<string[]>(saved.companions);
  const companions = useOrderedCompanions();
  const companionRows = useMemo(() => companionChoices(companionNames, companions), [companionNames, companions]);
  const [busy, setBusy] = useState(false);
  const fields = useMemo(() => settingsFields(canvas.schema), [canvas.schema]);
  const projects = useMemo(() => {
    const added = listed.filter((p) => p.added).map((p) => ({ root: p.root, name: p.name }));
    // A project the canvas has that is not added here (another computer's path, or removed) stays listed.
    for (const folder of folders) {
      if (added.some((p) => p.root === folder)) continue;
      // A project synced from another computer that is not on this one yet: its remote, and that it is not here.
      const remote = Array.isArray(saved.projects) ? saved.projects.find((p) => p.folder === folder)?.remote : null;
      added.push({ root: folder, name: isAbsolutePath(folder) ? folder : `${remote ?? folder.replace(/^seshboard-project:/, '')} (not on this computer)` });
    }
    return added;
  }, [listed, folders, saved.projects]);
  const set = (patch: Partial<CanvasSettings['session']>) => setSession((s) => ({ ...s, ...patch }));
  // Another provider's agent has its own models, efforts and modes. Never Bypass permissions, as for Claude Code.
  const agentOf = (picked: string | null) =>
    canvasAgent(picked, listed.filter((p) => p.added && (scope !== 'list' || folders.includes(p.root))).map((p) => p.profileId ?? null), profiles, defaultProfile);
  const agent = agentOf(session.profileId);
  const own = useProviderChoices(agent);
  const ownModes = own?.modes.filter((m) => m.value !== 'bypassPermissions') ?? null;
  const modeValues: readonly PermissionMode[] = ownModes ? ownModes.map((m) => m.value) : MODES;
  // A mode saved for another tool isn't offered or saved again (once this one's modes are in).
  const mode = session.permissionMode && modeValues.length && !modeValues.includes(session.permissionMode) ? null : session.permissionMode;
  const efforts = own?.models.find((m) => m.value === session.model)?.efforts ?? EFFORTS;

  const save = async () => {
    if (!client || busy) return;
    if (scope === 'list' && folders.length === 0) return toast('Pick at least one project, or choose No project.');
    setBusy(true);
    const settings: CanvasSettingsInput = {
      version: 1,
      ...(scope === 'none' ? { projects: 'none' as const } : scope === 'list' ? { projects: folders.map((folder) => ({ folder, remote: Array.isArray(saved.projects) ? (saved.projects.find((p) => p.folder === folder)?.remote ?? null) : null })) } : {}),
      session: { ...session, permissionMode: mode as CanvasSettings['session']['permissionMode'] },
      companions: companionNames,
      ...(icon ? { icon } : {}),
      values,
    };
    try {
      await client.call('canvases.saveSettings', { id: canvas.id, settings });
      onDone();
    } catch (e) {
      toast(`Couldn't save ${canvas.name}'s settings: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={inDialog ? 'grid gap-3' : 'grid gap-3 border-t border-border pt-3'} data-canvas-settings-editor={canvas.id}>
      <Row label="Works on">
        <RadioGroup label={`What ${canvas.name} works on`} className="grid gap-1.5">
          <Radio checked={scope === 'any'} onSelect={() => setScope('any')} dataAttrs={{ 'data-canvas-scope': 'any' }}>
            <span className="text-ui">Whichever project you open it on</span>
          </Radio>
          <Radio checked={scope === 'none'} onSelect={() => setScope('none')} dataAttrs={{ 'data-canvas-scope': 'none' }}>
            <span className="text-ui">No project: it runs in its own folder</span>
          </Radio>
          <Radio checked={scope === 'list'} onSelect={() => setScope('list')} dataAttrs={{ 'data-canvas-scope': 'list' }}>
            <span className="text-ui">These projects</span>
          </Radio>
        </RadioGroup>
        {scope === 'list' && (
          <div className="ml-5.5 grid max-h-40 gap-1 overflow-y-auto" data-canvas-scope-projects>
            {projects.length === 0 && <span className="text-meta text-muted">Add a project in Projects first.</span>}
            {projects.map((p) => (
              <Checkbox key={p.root} checked={folders.includes(p.root)} onChange={(on) => setFolders((f) => (on ? [...f, p.root] : f.filter((x) => x !== p.root)))} dataAttrs={{ 'data-canvas-scope-project': p.root }}>
                <span className="text-ui">{p.name}</span>
              </Checkbox>
            ))}
          </div>
        )}
      </Row>
      <Row label="Companions">
        <div className="grid max-h-40 gap-1 overflow-y-auto" data-canvas-companions>
          {companionRows.length === 0 && <span className="text-meta text-muted">You have no companions yet. Create one with New companion… in the command palette.</span>}
          {companionRows.map((c) => (
            <Checkbox key={c.id ?? `name:${c.name}`} checked={c.attached} onChange={(on) => setCompanionNames((names) => toggleCompanion(names, c, on))} dataAttrs={{ 'data-canvas-companion': c.name }}>
              <span className="text-ui">{c.id ? c.name : `${c.name} (not on this computer)`}</span>
            </Checkbox>
          ))}
        </div>
        {companionRows.length > 0 && <span className="text-meta text-faint">Their chats show in the message box beside it, and it can hand them work.</span>}
      </Row>
      <div className="grid gap-3 sm:grid-cols-2">
        <Row label="Agent">
          <Select<string>
            label="Agent for its sessions"
            value={session.profileId ?? DEFAULT}
            // Another tool has other models, efforts and modes: they start from the project's defaults.
            onChange={(id) => set({ profileId: id || null, ...((agentOf(id || null)?.provider ?? 'claude') !== (agent?.provider ?? 'claude') ? { model: null, effort: null, permissionMode: null } : {}) })}
            options={[{ value: DEFAULT, label: "The project's default" }, ...profiles.map((p) => ({ value: p.id, label: p.name })), ...(missingProfile ? [{ value: session.profileId!, label: 'Not on this computer', disabled: true }] : [])]}
            menuWidth={220}
            className={`${FIELD} h-7 px-2.5 text-ui`}
            dataAttrs={{ 'data-canvas-setting-agent': true }}
          />
        </Row>
        <Row label="Model">
          <Select<string>
            label="Model for its sessions"
            dataAttrs={{ 'data-canvas-setting-model': true }}
            value={session.model ?? DEFAULT}
            onChange={(model) => set({ model: model || null })}
            options={[{ value: DEFAULT, label: "The project's default" }, ...(own ? menuChoices(own.models, session.model) : models).map((m) => ({ value: m.value, label: m.displayName })), ...(own && session.model && !own.models.some((m) => m.value === session.model) ? [{ value: session.model, label: session.model }] : [])]}
            menuWidth={240}
            className={`${FIELD} h-7 px-2.5 text-ui`}
          />
        </Row>
        <Row label="Effort">
          <Select<string>
            label="Effort for its sessions"
            value={session.effort ?? DEFAULT}
            onChange={(effort) => set({ effort: (effort || null) as CanvasSettings['session']['effort'] })}
            options={[{ value: DEFAULT, label: "The project's default" }, ...[...new Set([...efforts, ...(session.effort ? [session.effort] : [])])].map((e) => ({ value: e, label: e }))]}
            menuWidth={200}
            className={`${FIELD} h-7 px-2.5 text-ui`}
          />
        </Row>
        <Row label="Works in">
          <Select<string>
            label="Where its sessions work"
            value={session.workspace ?? DEFAULT}
            onChange={(workspace) => set({ workspace: (workspace || null) as CanvasSettings['session']['workspace'] })}
            options={[
              { value: DEFAULT, label: "The project's default" },
              { value: 'current', label: "The project's folder" },
              { value: 'worktree', label: 'A new worktree' },
            ]}
            menuWidth={200}
            className={`${FIELD} h-7 px-2.5 text-ui`}
          />
        </Row>
        <Row label="Icon">
          {canvas.icon?.kind === 'svg' ? (
            <span className="flex h-7 items-center gap-2 text-ui text-muted" data-canvas-setting-icon-svg>
              <CanvasIcon name={canvas.name} icon={canvas.icon} />
              Its own icon.svg
            </span>
          ) : (
            <Select<string>
              label="Icon"
              value={icon ?? DEFAULT}
              onChange={(name) => setIcon((name || undefined) as CanvasIconName | undefined)}
              options={[{ value: DEFAULT, label: 'Its own, or its letter' }, ...CANVAS_ICONS.map((name) => ({ value: name, label: name, icon: <CanvasIcon name="" icon={{ kind: 'lucide', name }} size={15} /> }))]}
              menuWidth={220}
              className={`${FIELD} h-7 px-2.5 text-ui`}
              dataAttrs={{ 'data-canvas-setting-icon': true }}
            />
          )}
        </Row>
        <Row label="Permission mode">
          <Select<string>
            label="Permission mode for its sessions"
            value={mode ?? DEFAULT}
            onChange={(mode) => set({ permissionMode: (mode || null) as CanvasSettings['session']['permissionMode'] })}
            options={[{ value: DEFAULT, label: "The project's default" }, ...modeValues.map((m) => ({ value: m, label: ownModes?.find((o) => o.value === m)?.label ?? MODE_LABEL[m] }))]}
            dataAttrs={{ 'data-canvas-setting-mode': true }}
            menuWidth={200}
            className={`${FIELD} h-7 px-2.5 text-ui`}
          />
        </Row>
      </div>
      <Row label="Instructions for its sessions">
        <textarea
          value={session.instructions}
          onChange={(e) => set({ instructions: e.target.value })}
          maxLength={4000}
          rows={3}
          placeholder="Posts go in src/content/posts. Write in my voice."
          className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`}
          aria-label="Instructions for its sessions"
          data-canvas-setting-instructions
        />
      </Row>
      {fields.length > 0 && (
        <div className="grid gap-2" data-canvas-own-settings>
          <span className="text-meta text-muted">{`${canvas.name}'s own settings`}</span>
          {fields.map((field) => (
            <label key={field.key} className="grid gap-1">
              <span className="text-ui">{field.title}</span>
              {field.description && <span className="text-meta text-muted">{field.description}</span>}
              {field.kind === 'switch' ? (
                <Switch checked={values[field.key] === true} onChange={(on) => setValues((v) => ({ ...v, [field.key]: fieldValue(field, on) }))} label={field.title} />
              ) : field.kind === 'choice' ? (
                <Select<string> label={field.title} value={String(values[field.key] ?? '')} onChange={(choice) => setValues((v) => ({ ...v, [field.key]: choice }))} options={field.choices.map((c) => ({ value: c, label: c }))} menuWidth={200} className={`${FIELD} h-7 px-2.5 text-ui`} />
              ) : (
                <input
                  type={field.kind === 'number' ? 'number' : 'text'}
                  value={values[field.key] === undefined ? '' : String(values[field.key])}
                  onChange={(e) => setValues((v) => ({ ...v, [field.key]: fieldValue(field, e.target.value) }))}
                  className={`${FIELD} h-7 px-2.5 text-ui`}
                  data-canvas-own-setting={field.key}
                />
              )}
            </label>
          ))}
        </div>
      )}
      {canvas.schema === null && <span className="text-meta text-faint">Its own settings show here once it has run.</span>}
      <div className="flex justify-end gap-2">
        <Button size="md" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" size="md" onClick={() => void save()} disabled={!client || busy} aria-busy={busy || undefined} data-canvas-settings-save>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}
