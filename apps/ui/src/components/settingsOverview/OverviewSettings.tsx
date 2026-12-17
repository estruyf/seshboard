import { useMemo, useState } from 'react';
import { modelLabel } from '../../lib/autoModel.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { themeById, useThemes } from '../../state/themeStore.ts';
import { toast } from '../../state/toastStore.ts';
import { setsItsOwn } from '../general/whatWins.ts';
import { openSetting } from '../settingsSearch/openSetting.ts';
import { settingsIndex } from '../settingsSearch/settingsIndex.ts';
import { SETTINGS_GROUP_LABEL, SETTINGS_SECTIONS } from '../settingsSections.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { changedSettings, previewPatch, resetPatch, undoPatch, type SettingNames } from './changedSettings.ts';
import { PRESETS, type SettingsPreset } from './presets.ts';

/** Where a setting is, as the menu says it: "Agents › New sessions". */
function placeOf(entryId: string): { label: string; place: string } {
  const entry = settingsIndex().find((e) => e.id === entryId);
  const page = SETTINGS_SECTIONS.find((s) => s.id === entry?.page);
  return { label: entry?.label ?? entryId, place: page ? `${SETTINGS_GROUP_LABEL[page.group]} › ${page.label}` : '' };
}

/** The names a value needs the app for, read from the stores. */
function useSettingNames(): SettingNames {
  const models = useHosts((s) => s.models);
  const themes = useThemes((s) => s.themes);
  return useMemo(() => ({ model: (value) => modelLabel(models, value), theme: (id) => themeById(themes, id).file.name }), [models, themes]);
}

/** Changes settings at once and says so, with a way back. */
function apply(patch: ReturnType<typeof resetPatch>, message: string): void {
  const { prefs, update } = usePreferences.getState();
  const back = undoPatch(prefs, patch);
  update(patch);
  toast(message, { undo: () => usePreferences.getState().update(back) });
}

/** Settings › Overview › Presets: a few settings at once, after a look at what would change. */
export function PresetsSettings() {
  const [open, setOpen] = useState<SettingsPreset | null>(null);
  return (
    <>
      <ul role="list" className="grid grid-cols-3 gap-3 max-[900px]:grid-cols-1" data-settings-presets>
        {PRESETS.map((preset) => (
          <li key={preset.id} className="flex flex-col gap-1 rounded-xl bg-text/6 p-4 forced-colors:border">
            <span className="text-ui font-semibold">{preset.label}</span>
            <span className="text-ui text-muted">{preset.detail}</span>
            <span className="text-meta text-muted">{preset.changes}</span>
            <span className="mt-auto" aria-hidden />
            <Button className="mt-2 self-start" aria-label={`Preview changes of ${preset.label}`} onClick={() => setOpen(preset)} data-settings-preset={preset.id}>
              Preview changes
            </Button>
          </li>
        ))}
      </ul>
      {open && <PresetDialog preset={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PresetDialog({ preset, onClose }: { preset: SettingsPreset; onClose(): void }) {
  const prefs = usePreferences((s) => s.prefs);
  const names = useSettingNames();
  const patch = preset.patch(prefs);
  const rows = previewPatch(prefs, patch, names);
  const use = () => {
    if (rows.length) apply(patch, `${preset.label} is on: ${rows.length} ${rows.length === 1 ? 'setting' : 'settings'} changed`);
    onClose();
  };
  return (
    <Dialog
      title={`${preset.label} preset`}
      subtitle={rows.length ? 'These settings change. Everything else stays as it is.' : undefined}
      onClose={onClose}
      onSubmit={use}
      footer={
        rows.length ? (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" kbd="⌘↵" onClick={use} data-settings-preset-apply>
              Change {rows.length} {rows.length === 1 ? 'setting' : 'settings'}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
      data-settings-preset-dialog={preset.id}
    >
      {rows.length === 0 ? (
        <p className="text-ui text-muted">Your settings already match this preset.</p>
      ) : (
        <ul role="list" className="grid gap-3">
          {rows.map((row) => {
            const { label, place } = placeOf(row.entry);
            return (
              <li key={row.entry} className="flex items-start justify-between gap-6" data-settings-preset-change={row.entry}>
                <span className="min-w-0">
                  <span className="block text-ui">{label}</span>
                  <span className="block text-meta text-muted">{place}</span>
                </span>
                <span className="shrink-0 text-right text-ui">
                  <span className="text-muted">{row.now}</span>
                  <span aria-hidden> → </span>
                  <span className="sr-only"> becomes </span>
                  <span className="font-semibold">{row.then}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

/** Settings › Overview › Changed by you: what isn't as Seshboard ships it, with a way to each setting and back to its default. */
export function ChangedSettings() {
  const prefs = usePreferences((s) => s.prefs);
  const names = useSettingNames();
  const changed = useMemo(() => changedSettings(prefs, names), [prefs, names]);
  if (changed.length === 0) {
    return (
      <p className="text-ui text-muted" data-settings-changed="0">
        Nothing yet. Every setting is on its default.
      </p>
    );
  }
  return (
    <div className="grid gap-1" data-settings-changed={changed.length}>
      <div className="flex items-center justify-between gap-4">
        <span className="text-ui text-muted">
          {changed.length} {changed.length === 1 ? 'setting differs' : 'settings differ'} from the default
        </span>
        <Button variant="quiet" onClick={() => apply(resetPatch(prefs, changed.map((c) => c.entry)), changed.length === 1 ? '1 setting is back to its default' : `${changed.length} settings are back to their defaults`)} data-settings-reset-all>
          Reset all
        </Button>
      </div>
      <ul role="list" className="-mx-2 grid">
        {changed.map((row) => {
          const { label, place } = placeOf(row.entry);
          return (
            <li key={row.entry} className="flex items-center gap-4 rounded-md px-2 py-1.5 hover:bg-border/45" data-settings-changed-row={row.entry}>
              <button type="button" onClick={() => openSetting(row.entry)} className="min-w-0 flex-1 rounded-md text-left" data-tooltip="Open this setting">
                <span className="block truncate text-ui">{label}</span>
                <span className="block truncate text-meta text-muted">
                  {place} · default: {row.byDefault}
                </span>
              </button>
              <span className="max-w-[40%] truncate text-ui font-semibold" data-settings-changed-value>
                {row.value}
              </span>
              <Button variant="quiet" size="sm" aria-label={`Reset ${label}`} onClick={() => apply(resetPatch(prefs, [row.entry]), `${label} is back to ${row.byDefault}`)} data-settings-reset={row.entry}>
                Reset
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Settings › Overview: that projects and profiles set their own model, effort or mode, with a way to what wins. */
export function OwnDefaultsNote() {
  const projects = useProjects((s) => s.listed.filter((p) => setsItsOwn(p.defaults)).length);
  const profiles = useProfiles((s) => s.profiles.filter((p) => setsItsOwn(p.defaults)).length);
  const who = [projects > 0 && count(projects, 'project'), profiles > 0 && count(profiles, 'profile')].filter(Boolean).join(' and ');
  return (
    <div className="flex items-center justify-between gap-4" data-setting-row data-settings-own-defaults>
      <span>
        <span className="block text-ui">{who ? `${who} ${projects + profiles === 1 ? 'sets its' : 'set their'} own defaults` : 'No project or profile sets its own defaults'}</span>
        <span className="block text-meta text-muted">For the model, effort and permission mode, a project beats its profile, and a profile beats Settings.</span>
      </span>
      <Button className="shrink-0" onClick={() => openSetting('what-wins')} data-settings-what-wins-open>
        See what wins
      </Button>
    </div>
  );
}
