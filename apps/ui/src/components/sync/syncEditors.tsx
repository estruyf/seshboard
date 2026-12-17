import { KeyRound, ShieldAlert } from 'lucide-react';
import { SYNC_PASSPHRASE_MIN, type SyncGroup, type SyncLineMode, type SyncUnlock, type SyncWhatInfo } from '@seshboard/protocol/client';
import { editedMode } from '../../state/syncLines.ts';
import { sizeText, whatSections } from '../../state/syncView.ts';
import { FIELD } from '../ui/fieldStyles.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Notice } from '../ui/Notice.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ModeSelect } from './SyncLines.tsx';
import { usePathText } from './syncParts.tsx';

const TOOL_NAME = { claude: 'Claude Code', codex: 'Codex', copilot: 'GitHub Copilot', antigravity: 'Antigravity', vibe: 'Vibe' } as const;

export const GROUP_INFO: Record<SyncGroup, { name: string; note: string | null }> = {
  claude: { name: 'Claude Code', note: 'Plugins sync as a list of marketplaces. Each device installs the plugin code itself.' },
  codex: { name: 'Codex', note: 'Codex writes its own memories. Seshboard only changes them while no Codex session runs.' },
  copilot: { name: 'GitHub Copilot', note: 'Copilot Memory lives on GitHub, so it follows you already.' },
  memory: { name: 'Personal memory', note: 'Each device writes its own MEMORY.md from the files.' },
  projectMemory: { name: 'Project memory', note: 'It goes to the project’s folder on each device, matched by its Git remote.' },
  seshboard: { name: 'Seshboard settings', note: 'Shell actions need your approval again on each device, and triggers come in paused.' },
  canvases: { name: 'Your canvases', note: 'Their code and settings sync. Each device asks you to trust a canvas before it runs, and keeps its own On, Stop when idle and data.' },
};

export const NEVER_SYNCED = "Never synced: your logins, ~/.claude.json, transcripts, Codex's auth.json and databases, Copilot's accounts and trusted folders, and project trust, which is kept by path.";

/** "Sync as" per profile: the name another device matches its profiles by (a Codex profile only matches a Codex one). Null leaves it out. */
export type ProfileEdits = Record<string, string | null>;

/** This device's profiles: each with its folder, its "Sync as" name and whether it syncs. */
export function ProfilesEditor({ info, edits, onChange }: { info: SyncWhatInfo; edits: ProfileEdits; onChange(edits: ProfileEdits): void }) {
  const pathText = usePathText();
  const valueOf = (id: string, fallback: string | null) => (id in edits ? edits[id]! : fallback);
  return (
    <div className="grid gap-1" role="table" aria-label="Profiles to sync" data-sync-profiles>
      <div role="row" className="grid grid-cols-[minmax(0,1fr)_minmax(0,10rem)_2.5rem] gap-3 px-2 text-meta text-faint">
        <span role="columnheader">Profile on this device</span>
        <span role="columnheader">Sync as</span>
        <span role="columnheader" className="text-right">
          Sync
        </span>
      </div>
      {info.profiles.map((p) => {
        const syncAs = valueOf(p.profileId, p.syncAs);
        const on = syncAs !== null;
        const unsupported = p.provider === 'antigravity' || p.provider === 'vibe';
        return (
          <div key={p.profileId} role="row" className="grid grid-cols-[minmax(0,1fr)_minmax(0,10rem)_2.5rem] items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-border/45" data-sync-profile={p.profileId}>
            <span role="cell" className="min-w-0">
              <span className="block truncate text-ui text-text">
                {p.name} <span className="text-muted">· {TOOL_NAME[p.provider]}</span>
              </span>
              <span className="block truncate font-mono text-meta text-muted">{unsupported ? 'Nothing it keeps can sync yet' : `${p.builtIn ? 'built in, ' : ''}${p.folder ? pathText(p.folder) : ''}`}</span>
            </span>
            <span role="cell">
              {!unsupported && (
                <input
                  className={`${FIELD} h-7 w-full px-2.5 text-ui`}
                  value={syncAs ?? ''}
                  disabled={!on}
                  aria-label={`Sync ${p.name} as`}
                  onChange={(e) => onChange({ ...edits, [p.profileId]: e.target.value })}
                  onBlur={(e) => !e.target.value.trim() && onChange({ ...edits, [p.profileId]: p.name })}
                  data-sync-profile-as={p.profileId}
                />
              )}
            </span>
            <span role="cell" className="flex justify-end">
              {!unsupported && <Switch checked={on} label={`Sync ${p.name}`} onChange={(next) => onChange({ ...edits, [p.profileId]: next ? (p.syncAs ?? p.name) : null })} dataAttrs={{ 'data-sync-profile-on': p.profileId }} />}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** What to sync's choices: groups on or off, single lines (by part key) off within a group, and Seshboard's lines Shared, Own or Off. */
export interface WhatEdits {
  groups: Partial<Record<SyncGroup, boolean>>;
  parts: Record<string, boolean>;
  modes: Record<string, SyncLineMode>;
}

export const NO_EDITS: WhatEdits = { groups: {}, parts: {}, modes: {} };

type WhatGroup = SyncWhatInfo['groups'][number];

/** One of Seshboard's own groups: each line is Shared, this device's own, or off. The group's choice sets all of them. */
function ModeGroup({ group: g, edits, onChange }: { group: WhatGroup; edits: WhatEdits; onChange(edits: WhatEdits): void }) {
  const modes = new Set(g.parts.map((p) => editedMode(p, edits.modes)));
  const set = (keys: readonly string[], mode: SyncLineMode) => onChange({ ...edits, modes: { ...edits.modes, ...Object.fromEntries(keys.map((key) => [key, mode])) } });
  const name = GROUP_INFO[g.group].name;
  const only = g.parts.length === 1 ? g.parts[0]! : null;
  return (
    <div className="grid gap-1 rounded-lg bg-text/6 p-3" data-sync-group={g.group}>
      <div className="flex items-center gap-3 pr-1">
        <span className="min-w-0 flex-1">
          <span className="block text-ui font-semibold text-text">{name}</span>
          <span className="block text-meta text-muted">
            {g.items} {g.items === 1 ? 'item' : 'items'} · {sizeText(g.bytes)}
            {g.held > 0 && ` · ${g.held} held back`}
          </span>
        </span>
        <ModeSelect line={only?.key ?? `group:${g.group}`} label={only ? name : `all of ${name}`} value={modes.size === 1 ? [...modes][0]! : null} onChange={(mode) => set(g.parts.map((p) => p.key), mode)} />
      </div>
      {!only && (
        <ul className="grid">
          {g.parts.map((part) => {
            const mode = editedMode(part, edits.modes);
            return (
              <li key={part.key} className="flex items-center gap-3 rounded-md py-0.5 pr-1 hover:bg-border/45" data-sync-part={part.key}>
                <span className={`min-w-0 flex-1 truncate text-ui ${mode === 'off' ? 'text-muted' : 'text-text'}`}>{part.label}</span>
                <span className={`shrink-0 text-meta tabular-nums ${mode === 'off' ? 'text-faint' : 'text-muted'}`}>
                  {part.count} · {sizeText(part.bytes)}
                </span>
                <ModeSelect line={part.key} label={part.label} value={mode} onChange={(next) => set([part.key], next)} />
              </li>
            );
          })}
        </ul>
      )}
      {GROUP_INFO[g.group].note && <p className="pt-1 text-meta text-faint">{GROUP_INFO[g.group].note}</p>}
    </div>
  );
}

/**
 * What to sync: a group per tool with its switch, and each line in it (Skills, Triggers, Codex memories) with a switch
 * of its own, what it holds here and its size; tokens and held items above.
 */
export function WhatEditor({ info, edits, onChange }: { info: SyncWhatInfo; edits: WhatEdits; onChange(edits: WhatEdits): void }) {
  const groups = edits.groups;
  const servers = [...new Set(info.tokens.flatMap((t) => t.servers))];
  return (
    <div className="grid gap-3" data-sync-what>
      {servers.length > 0 && (
        <Notice tone="info" icon={<KeyRound size={14} aria-hidden />} data-sync-what-tokens>
          {servers.length} {servers.length === 1 ? 'token' : 'tokens'} found in settings ({servers.join(', ')}). They stay in the keychain on this device and never sync. Each device adds its own.
        </Notice>
      )}
      {info.held.length > 0 && (
        <Notice tone="caution" icon={<ShieldAlert size={14} aria-hidden />} data-sync-what-held>
          {info.held.length === 1 ? `${info.held[0]!.label} looks like it holds a token. It stays on this device until you take the token out, or include it in Settings › Sync and backup.` : `${info.held.length} files look like they hold a token: ${info.held.map((h) => h.label).join(', ')}. They stay on this device until you take the tokens out, or include them in Settings › Sync and backup.`}
        </Notice>
      )}
      {whatSections(info.groups).map((section) => (
        <section key={section.title} className="grid gap-2" data-sync-what-section={section.title}>
          <SectionHeader as="h3">{section.title}</SectionHeader>
          {section.groups.some(hasModes) && <p className="text-meta text-muted">Shared is the same on every device that shares it. Own is this device’s version, kept in the sync too. Off stays only here.</p>}
          {section.groups.map((g) => {
        if (hasModes(g)) return <ModeGroup key={g.group} group={g} edits={edits} onChange={onChange} />;
        const on = groups[g.group] ?? g.enabled;
        const partOn = (key: string, enabled: boolean) => edits.parts[key] ?? enabled;
        const offParts = g.parts.filter((p) => !partOn(p.key, p.enabled)).length;
        // The tool's box stands for its lines: part-checked while some are off. Checking it turns every line on.
        const groupChecked = !on ? false : offParts === 0 ? true : offParts === g.parts.length ? false : 'mixed';
        const setGroup = (next: boolean) =>
          onChange({ ...edits, groups: { ...groups, [g.group]: next }, parts: next ? { ...edits.parts, ...Object.fromEntries(g.parts.map((p) => [p.key, true])) } : edits.parts });
        return (
          // Check boxes, not switches: these choices are saved with the step or the dialog, not at once.
          <div key={g.group} className="grid gap-1 rounded-lg bg-text/6 p-3" data-sync-group={g.group}>
            <Checkbox checked={groupChecked} onChange={setGroup} className="w-full" dataAttrs={{ 'data-sync-group-on': g.group }}>
              <span className="block text-ui font-semibold text-text">{GROUP_INFO[g.group].name}</span>
              <span className="block text-meta text-muted">
                {g.items} {g.items === 1 ? 'item' : 'items'} · {sizeText(g.bytes)}
                {g.held > 0 && ` · ${g.held} held back`}
              </span>
            </Checkbox>
            {on && g.parts.length > 0 && (
              <ul className="ml-[22px] grid">
                {g.parts.map((part) => {
                  const lineOn = partOn(part.key, part.enabled);
                  return (
                    <li key={part.key} className="flex items-center gap-3 rounded-md py-0.5 pr-1 hover:bg-border/45" data-sync-part={part.key}>
                      <Checkbox checked={lineOn} onChange={(next) => onChange({ ...edits, parts: { ...edits.parts, [part.key]: next } })} className="min-w-0 flex-1 text-ui" dataAttrs={{ 'data-sync-part-on': part.key }}>
                        <span className={`block truncate ${lineOn ? 'text-text' : 'text-muted'}`}>{part.label}</span>
                      </Checkbox>
                      <span className={`shrink-0 text-meta tabular-nums ${lineOn ? 'text-muted' : 'text-faint'}`}>
                        {part.count} · {sizeText(part.bytes)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {on && GROUP_INFO[g.group].note && <p className="ml-[22px] pt-1 text-meta text-faint">{GROUP_INFO[g.group].note}</p>}
          </div>
        );
          })}
        </section>
      ))}
      <p className="text-meta text-muted">{NEVER_SYNCED}</p>
    </div>
  );
}

const hasModes = (g: WhatGroup) => g.parts.length > 0 && g.parts.every((p) => p.mode);

/** "174 items, 3.6 MB" for what is on (groups on, and their lines on; Seshboard's that are Shared or Own). */
export function whatTotal(info: SyncWhatInfo, edits: WhatEdits): string {
  const parts = info.groups.flatMap((g) => g.parts.filter((p) => (p.mode ? editedMode(p, edits.modes) !== 'off' : (edits.groups[g.group] ?? g.enabled) && (edits.parts[p.key] ?? p.enabled))));
  const items = parts.reduce((n, p) => n + p.count, 0);
  return `${items} ${items === 1 ? 'item' : 'items'}, ${sizeText(parts.reduce((n, p) => n + p.bytes, 0))}`;
}

/** The passphrase, or the recovery key instead: what opens an encrypted sync. */
export function UnlockFields({ value, onChange, autoFocus = false }: { value: SyncUnlock; onChange(value: SyncUnlock): void; autoFocus?: boolean }) {
  const recovery = 'recoveryKey' in value;
  return (
    <div className="grid gap-1.5">
      <label className="grid gap-1">
        <span className="text-ui text-text">{recovery ? 'Recovery key' : 'Passphrase'}</span>
        <input
          type={recovery ? 'text' : 'password'}
          autoFocus={autoFocus}
          className={`${FIELD} h-7 px-2.5 text-ui ${recovery ? 'font-mono' : ''}`}
          value={recovery ? value.recoveryKey : value.passphrase}
          placeholder={recovery ? 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX' : undefined}
          onChange={(e) => onChange(recovery ? { recoveryKey: e.target.value } : { passphrase: e.target.value })}
          data-sync-unlock-field={recovery ? 'recovery' : 'passphrase'}
        />
      </label>
      <Button size="sm" variant="quiet" className="justify-self-start" onClick={() => onChange(recovery ? { passphrase: '' } : { recoveryKey: '' })} data-sync-unlock-switch>
        {recovery ? 'Use the passphrase' : 'Use the recovery key'}
      </Button>
    </div>
  );
}

export const filled = (value: SyncUnlock) => ('passphrase' in value ? value.passphrase : value.recoveryKey).trim().length > 0;

/** Two fields for a new passphrase; null until they are long enough and the same. */
export function NewPassphrase({ value, onChange }: { value: { first: string; second: string }; onChange(value: { first: string; second: string }): void }) {
  const mismatch = value.second.length > 0 && value.first !== value.second;
  return (
    <div className="grid gap-2">
      <label className="grid gap-1">
        <span className="text-ui text-text">Passphrase</span>
        <input type="password" className={`${FIELD} h-7 px-2.5 text-ui`} value={value.first} onChange={(e) => onChange({ ...value, first: e.target.value })} data-sync-passphrase />
      </label>
      <label className="grid gap-1">
        <span className="text-ui text-text">Type it again</span>
        <input type="password" className={`${FIELD} h-7 px-2.5 text-ui`} value={value.second} onChange={(e) => onChange({ ...value, second: e.target.value })} data-sync-passphrase-again />
      </label>
      {mismatch && <p className="text-meta text-error">The two don't match.</p>}
      {value.first.length > 0 && value.first.length < SYNC_PASSPHRASE_MIN && <p className="text-meta text-muted">At least {SYNC_PASSPHRASE_MIN} characters.</p>}
    </div>
  );
}

export const passphraseReady = (value: { first: string; second: string }) => value.first.length >= SYNC_PASSPHRASE_MIN && value.first === value.second;
