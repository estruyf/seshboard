import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { ALL_PROJECTS_ONLY, ALWAYS_ASK, ruleChoicesFor, BUILTIN_PROFILE_ID, LOOK_HOURS, lookSkipLine, type LookSchedule, companionNameError, MAX_COMPANION_INSTRUCTIONS, MAX_COMPANION_NAME, MAX_COMPANION_PERSONA, RULE_TOOL_LABELS, RULE_TOOLS, ruleLine, type CompanionReach, type CompanionVoice, type Effort, type NamedCompanion, type RuleChoice, type RuleTool } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { shortAge } from '../../lib/format.ts';
import { pinCompanion, unpinCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ProjectMultiSelect } from '../projects/ProjectMultiSelect.tsx';
import { useCompanionAgent } from './companionAgent.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { useAvatarState } from './useCompanionFace.ts';
import { BodySelect, ColorSelect, LookSegments, useOtherBodies, VoiceSelect, type LookChoice, SELECT_FIELD } from './CompanionLookFields.tsx';
import { lookDraft, showsBody } from '../../state/companions.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import type { CompanionAnimations } from '@seshboard/protocol/bridge';
import { autonomyPresetOf } from '@seshboard/protocol/client';
import { Notice } from '../ui/Notice.tsx';
import { Pill } from '../ui/Pill.tsx';
import { CompanionReachField, reachIntro } from './CompanionReachField.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { AutonomyLimits, AutonomyPicker, usePresetApply } from './AutonomyPresets.tsx';

/** How much every companion's face moves (#424): one setting for all of them. */
const ANIMATION_CHOICES = [
  { value: 'lively', label: 'Lively', data: { 'data-companion-animations': 'lively' } },
  { value: 'calm', label: 'Calm', data: { 'data-companion-animations': 'calm' } },
  { value: 'off', label: 'Off', data: { 'data-companion-animations': 'off' } },
] as const;

/** Animations, over the list: Lively, Calm or Off, for every companion. */
function AnimationsSetting() {
  const value = usePreferences((s) => s.prefs.companionAnimations);
  const update = usePreferences((s) => s.update);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5" data-companion-animations-setting>
      <div className="min-w-0 flex-1">
        <h3 className="text-ui font-semibold text-text">Animations</h3>
        <p className="text-meta text-muted">Lively: each state has its own animation. Calm: a hop when the state changes. Off: still faces. Reduce motion in your system settings always keeps them still.</p>
      </div>
      <SegmentedControl<CompanionAnimations> mode="radio" label="Companion animations" segments={ANIMATION_CHOICES} value={value} onChange={(next) => update({ companionAnimations: next })} />
    </div>
  );
}

const CHOICES: Array<{ value: RuleChoice; label: string }> = [
  { value: 'ask', label: 'Ask' },
  { value: 'allow', label: 'Allow' },
  { value: 'block', label: 'Block' },
];
/** When a rule last decided a call, in a few words. */
const appliedLine = (at: number | null) => {
  if (at === null) return 'Not applied yet';
  const age = shortAge(at);
  return age === 'now' ? 'Applied just now' : /^\d+[mhd]$/.test(age) ? `Applied ${age} ago` : `Applied on ${age}`;
};
/** The choices a rule for `tool` offers: no Allow for deleting automation and cleaning up worktrees, which always ask. */
const choicesFor = (tool: RuleTool) => CHOICES.filter((c) => ruleChoicesFor(tool).includes(c.value));
/** "All projects" in the rule's project picker. */
const ALL = '*';

/** New companion…, on the page's header. */
export function NewCompanionButton() {
  return (
    <Button size="sm" icon={<Plus size={13} aria-hidden />} onClick={() => useCompanions.getState().edit('new')} data-companion-settings-new>
      New companion
    </Button>
  );
}

/**
 * Settings › Companions (#424): a list of companions on the left and the one picked on the right, with its fields,
 * Pause, look and rules (section 6). New companion stays a dialog; the sidebar row's Edit… opens this page on that
 * companion. On a narrow pane the list sits above the companion.
 */
export function CompanionsSettings() {
  const companions = useCompanions((s) => s.companions);
  const focus = useCompanions((s) => s.focus);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Edit… from a row: that companion picked and in view, once.
  useEffect(() => {
    if (!focus) return;
    setSelectedId(focus);
    requestAnimationFrame(() => document.querySelector(`[data-companion-settings="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'nearest' }));
    useCompanions.getState().setFocus(null);
  }, [focus]);
  // Animations shows without companions too: Settings search finds it, and it lands on its row.
  if (!companions.length) {
    return (
      <div className="flex flex-col gap-4">
        <AnimationsSetting />
        <p className="text-ui text-muted" data-companion-settings-empty>No companions yet. A companion is an agent you name: it starts sessions in its projects for you and keeps notes across jobs.</p>
      </div>
    );
  }
  // The one picked, or the first when it was deleted or none is picked yet.
  const selected = companions.find((c) => c.id === selectedId) ?? companions[0]!;
  return (
    // `@container`: the list and the form stack when the page is narrow.
    <div className="@container flex flex-col gap-4">
      <AnimationsSetting />
      <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] items-start gap-3 @max-[560px]:grid-cols-1" data-companions-settings>
        <ul role="list" aria-label="Companions" className="sticky top-0 flex flex-col gap-0.5 @max-[560px]:static" data-companion-settings-list>
          {companions.map((c) => (
            <li key={c.id}>
              <CompanionListRow companion={c} selected={c.id === selected.id} onSelect={() => setSelectedId(c.id)} />
            </li>
          ))}
        </ul>
        {/* Keyed: another companion starts from its own saved fields. */}
        <CompanionCard key={selected.id} companion={selected} />
      </div>
    </div>
  );
}

/** A companion in the list: its face, its name, and whether it is paused. */
function CompanionListRow({ companion, selected, onSelect }: { companion: NamedCompanion; selected: boolean; onSelect: () => void }) {
  const face = useAvatarState(companion);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={`flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}
      data-companion-settings-row={companion.id}
    >
      <CompanionAvatar companion={companion} state={face} size={32} labelled={false} />
      <span className="min-w-0 flex-1 truncate text-ui text-text">{companion.name}</span>
      {companion.paused && <span className="shrink-0 text-meta text-faint">Paused</span>}
    </button>
  );
}

function CompanionCard({ companion }: { companion: NamedCompanion }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const others = useCompanions((s) => s.companions);
  const projects = useProjects((s) => s.listed);
  const id = useId();
  const [name, setName] = useState(companion.name);
  const [all, setAll] = useState(companion.projects === null);
  const [picked, setPicked] = useState<string[]>(companion.projects ?? []);
  const [profileId, setProfileId] = useState(companion.profileId ?? BUILTIN_PROFILE_ID);
  const [model, setModel] = useState(companion.model ?? '');
  const [effort, setEffort] = useState<string>(companion.effort ?? '');
  const [instructions, setInstructions] = useState(companion.instructions);
  const [look, setLook] = useState<LookChoice>({ appearance: companion.appearance, body: companion.body, color: companion.color });
  const [voice, setVoice] = useState<CompanionVoice>(companion.voice);
  const [persona, setPersona] = useState(companion.persona);
  const otherBodies = useOtherBodies(companion.id);
  // Its face as it is now, with its sign, in the look picked below.
  const face = useAvatarState(companion);
  const agent = useCompanionAgent(profileId, model, companion.profileId);
  // Another agent has other models and levels: a new pick starts from its defaults.
  const pickAgent = (next: string) => {
    setProfileId(next);
    setModel('');
    setEffort('');
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const takenNames = others.filter((c) => c.id !== companion.id).map((c) => c.name);
  const nameError = name.trim() ? companionNameError(name, takenNames) : 'Give it a name.';
  const changed =
    name.trim() !== companion.name ||
    all !== (companion.projects === null) ||
    (!all && picked.join('\n') !== (companion.projects ?? []).join('\n')) ||
    (profileId === BUILTIN_PROFILE_ID ? null : profileId) !== companion.profileId ||
    (model || null) !== companion.model ||
    (effort || null) !== companion.effort ||
    instructions.trim() !== companion.instructions ||
    look.appearance !== companion.appearance ||
    look.body !== companion.body ||
    look.color !== companion.color ||
    voice !== companion.voice ||
    persona.trim() !== companion.persona;
  const canSave = changed && !busy && !nameError && (all || picked.length > 0);

  const save = async () => {
    if (!client || !canSave) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('companions.update', { id: companion.id, draft: { name: name.trim(), projects: all ? null : picked, profileId: profileId === BUILTIN_PROFILE_ID ? null : profileId, model: model || null, effort: (effort || null) as Effort | null, instructions, persona, ...lookDraft(look, voice) } });
      toast(`Saved ${name.trim()}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  /** Discard: every field back to what is saved. */
  const discard = () => {
    setName(companion.name);
    setAll(companion.projects === null);
    setPicked(companion.projects ?? []);
    setProfileId(companion.profileId ?? BUILTIN_PROFILE_ID);
    setModel(companion.model ?? '');
    setEffort(companion.effort ?? '');
    setInstructions(companion.instructions);
    setLook({ appearance: companion.appearance, body: companion.body, color: companion.color });
    setVoice(companion.voice);
    setPersona(companion.persona);
    setError(null);
  };
  const nameOf = (root: string) => projects.find((p) => p.root === root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root;

  return (
    <section className="flex flex-col gap-4 rounded-xl bg-text/5 p-4" aria-labelledby={`${id}-title`} data-companion-settings={companion.id}>
      <div className="flex items-center gap-3">
        {/* Follows the look picked below, live. */}
        <CompanionAvatar companion={{ name: name.trim() || companion.name, ...look }} state={face} size={64} labelled={false} />
        <h3 id={`${id}-title`} className="min-w-0 flex-1 truncate text-title font-semibold text-text">
          {companion.name}
        </h3>
        {/* Its saved reach, in view at the top: Anywhere lifts the folder limit. */}
        {companion.reach === 'anywhere' && (
          <Pill tone="caution" data-tooltip="Reaches any folder on this computer, within its rules" data-companion-settings-reach-badge>
            Anywhere
          </Pill>
        )}
        <span className="text-meta text-muted">{companion.paused ? 'Paused' : 'On'}</span>
        <Switch checked={!companion.paused} label={`${companion.name} starts sessions`} onChange={(on) => void client?.call('companions.setPaused', { id: companion.id, paused: !on }).catch((e: Error) => toast(`Could not change ${companion.name}: ${e.message}`))} dataAttrs={{ 'data-companion-settings-pause': true }} />
      </div>

      <NoRulesHint companion={companion} />

      <SettingsSection title="General" intro="Its name, projects, look and model. Changes here wait for Save, in the bar at the bottom." hook="general">
      <div className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] items-start gap-x-4 gap-y-3 @max-[560px]:grid-cols-1">
        <label htmlFor={`${id}-name`} className="pt-1 text-ui text-text">
          Name
        </label>
        <div className="flex flex-col gap-1">
          <input id={`${id}-name`} value={name} maxLength={MAX_COMPANION_NAME} onChange={(e) => setName(e.target.value)} spellCheck={false} aria-invalid={!!nameError} className={`${FIELD} h-7 w-full max-w-60 px-2.5 text-ui`} data-companion-settings-name />
          {nameError && name !== companion.name && <p className="text-meta text-error">{nameError}</p>}
        </div>

        {/* No Basics card here: Show on the rail sits with its main fields. It applies at once, as Pause does. */}
        <span className="pt-1 text-ui text-text">Rail</span>
        <div className="flex flex-col gap-1" data-companion-settings-rail>
          <span className="flex items-center gap-2">
            <Switch checked={companion.pinnedToRail} label="Show on the rail" onChange={(on) => (on ? pinCompanion(companion.id) : unpinCompanion(companion.id))} dataAttrs={{ 'data-companion-settings-rail-switch': companion.pinnedToRail ? 'on' : 'off' }} />
            <span className="text-ui text-text">Show on the rail</span>
          </span>
          <p className="text-meta text-muted">Its face stays in view on the rail, under Sessions. Drag it to move it.</p>
        </div>

        <span className="pt-1 text-ui text-text">Projects</span>
        <div className="flex flex-col gap-1.5">
          <RadioGroup label="Projects" className="flex flex-col items-start gap-1.5">
            <Radio checked={all} onSelect={() => setAll(true)} dataAttrs={{ 'data-companion-settings-projects': 'all' }}>
              All projects
            </Radio>
            <Radio checked={!all} onSelect={() => setAll(false)} dataAttrs={{ 'data-companion-settings-projects': 'pick' }}>
              Only the ones I pick
            </Radio>
          </RadioGroup>
          {!all && (
            <div className="ml-6">
              <ProjectMultiSelect projects={projects} picked={picked} onChange={setPicked} label="Projects it reaches" search="Find a project" placeholder="Pick projects" className="w-64 max-w-full" dataAttrs={{ 'data-companion-settings-project-picker': true }} />
            </div>
          )}
        </div>

        {agent.profiles.length > 1 && (
          <>
            <span className="pt-1 text-ui text-text">Agent</span>
            <div className="flex flex-col gap-1">
              <Select label="Agent" value={profileId} options={agent.profiles} onChange={pickAgent} className={SELECT_FIELD} dataAttrs={{ 'data-companion-settings-profile': profileId }} />
              {(profileId === BUILTIN_PROFILE_ID ? null : profileId) !== companion.profileId && <p className="text-meta text-muted">Its next message starts a new chat on this agent, with its notes and a brief of this one.</p>}
            </div>
          </>
        )}

        <span className="pt-1 text-ui text-text">Look</span>
        <div className="flex flex-wrap items-center gap-2">
          <LookSegments value={look.appearance} onChange={(appearance) => setLook({ ...look, appearance })} />
          <ColorSelect value={look.color} onChange={(color) => setLook({ ...look, color })} />
        </div>

        <span className="pt-1 text-ui text-text">{showsBody(look.appearance) ? 'Body, voice' : 'Voice'}</span>
        <div className="flex flex-wrap items-center gap-2" data-companion-settings-body-voice>
          {showsBody(look.appearance) && <BodySelect value={look.body} onChange={(body) => setLook({ ...look, body })} others={otherBodies} />}
          <VoiceSelect value={voice} onChange={setVoice} />
        </div>

        <span className="pt-1 text-ui text-text">Model</span>
        <Select label="Model" value={model} options={[{ value: '', label: 'Default' }, ...agent.models.map((m) => ({ value: m.value, label: m.displayName }))]} onChange={setModel} className={SELECT_FIELD} dataAttrs={{ 'data-companion-settings-model': true }} />

        {agent.efforts.length > 0 && <span className="pt-1 text-ui text-text">Effort</span>}
        {agent.efforts.length > 0 && <Select label="Effort" value={effort} options={[{ value: '', label: 'Default' }, ...agent.efforts.map((e) => ({ value: e, label: e === 'xhigh' ? 'Extra high' : e[0]!.toUpperCase() + e.slice(1) }))]} onChange={setEffort} className={SELECT_FIELD} />}

        {/* Persona and Instructions take the card's full width: they hold sentences, not a value. */}
        <label htmlFor={`${id}-persona`} className="col-span-full -mb-2 text-ui text-text">
          Persona
        </label>
        <div className="col-span-full flex flex-col gap-1">
          <textarea id={`${id}-persona`} value={persona} maxLength={MAX_COMPANION_PERSONA} onChange={(e) => setPersona(e.target.value)} rows={2} aria-describedby={`${id}-persona-hint`} placeholder="A patient senior engineer who explains trade-offs and likes small steps." className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`} data-companion-settings-persona />
          <p id={`${id}-persona-hint`} className="text-meta text-muted">
            How it writes and the angle it takes, never what it may do. Its chat reads it when it starts or resumes.
          </p>
        </div>

        <label htmlFor={`${id}-instructions`} className="col-span-full -mb-2 text-ui text-text">
          Instructions
        </label>
        <textarea id={`${id}-instructions`} value={instructions} maxLength={MAX_COMPANION_INSTRUCTIONS} onChange={(e) => setInstructions(e.target.value)} rows={4} placeholder="How it works for you." className={`${FIELD} col-span-full w-full resize-y px-2.5 py-1.5 text-ui`} data-companion-settings-instructions />
      </div>
      </SettingsSection>

      <LookSettings companion={companion} />

      <ReachSettings companion={companion} />

      {/* Anywhere: its tools take every project, so a rule can be for any of them. */}
      <Rules companion={companion} nameOf={nameOf} projects={companion.projects === null || companion.reach === 'anywhere' ? projects.map((p) => p.root) : companion.projects} />

      {/* Its General fields save together: while one differs, a bar stays in view at the bottom of the pane with Save,
          wherever you scrolled to in this companion's card. Reach, Background look and Rules apply at once. */}
      {(changed || error) && (
        <div className="overlay sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2" role="region" aria-label={`Unsaved changes to ${companion.name}`} data-companion-settings-unsaved>
          {error ? (
            <p role="alert" className="mr-auto min-w-0 text-ui text-error">
              {error}
            </p>
          ) : (
            <p className="mr-auto min-w-0 text-ui text-text">
              Unsaved changes to {companion.name}
              {nameError && <span className="text-muted">: {nameError}</span>}
              {!nameError && !all && picked.length === 0 && <span className="text-muted">: pick at least one project</span>}
            </p>
          )}
          <Button disabled={busy} onClick={discard} data-companion-settings-discard>
            Discard
          </Button>
          <Button variant="primary" disabled={!canSave} aria-busy={busy || undefined} onClick={() => void save()} data-companion-settings-save>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}
    </section>
  );
}

/** One section of a companion's card: a heading you can spot while scrolling, what it is, then its settings. */
function SettingsSection({ title, intro, hook, children }: { title: string; intro?: ReactNode; hook: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section className="flex flex-col gap-3 pt-2" aria-labelledby={headingId} {...{ [`data-companion-section`]: hook }}>
      <div className="flex flex-col gap-0.5">
        <h4 id={headingId} className="text-body font-semibold text-text">
          {title}
        </h4>
        {intro && <p className="max-w-[44rem] text-meta text-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Its Reach (Settings › Companions): where it reads files and runs commands itself. Applies at once, as its look and
 * rules do; Anywhere asks first, with what it lets the companion do.
 */
function ReachSettings({ companion }: { companion: NamedCompanion }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const apply = async (reach: CompanionReach, folders: readonly string[]) => {
    if (!client) return;
    setBusy(true);
    try {
      await client.call('companions.setReach', { id: companion.id, reach, folders: [...folders] });
    } catch (e) {
      toast(`Could not change ${companion.name}’s reach: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const pick = (reach: CompanionReach) => {
    if (reach === companion.reach) return;
    if (reach === 'anywhere') setConfirming(true);
    else void apply(reach, companion.folders);
  };
  return (
    <SettingsSection title="Reach" intro={reachIntro(companion.name)} hook="reach">
      <CompanionReachField name={companion.name} value={companion.reach} onChange={pick} folders={companion.folders} onFolders={(folders) => void apply('folders', folders)} hook="companion-settings" disabled={busy} />
      {confirming && (
        <ConfirmDialog
          title={`Let ${companion.name} reach anywhere?`}
          body={`${companion.name} can then read and change any file and run any command on this computer. Its rules and its chat’s mode still decide what asks you first.`}
          confirmLabel="Reach anywhere"
          danger
          data={{ 'data-companion-reach-confirm': true }}
          onConfirm={() => apply('anywhere', companion.folders)}
          onClose={() => setConfirming(false)}
        />
      )}
    </SettingsSection>
  );
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The days and time of an `at` schedule, as a schedule's rule: every day, weekdays, or the days picked. */
function ruleOf(days: readonly number[], time: string): LookSchedule {
  const sorted = [...new Set(days)].sort();
  const kind = sorted.length === 7 ? { kind: 'daily' as const } : sorted.join() === '1,2,3,4,5' ? { kind: 'weekdays' as const } : { kind: 'weekly' as const, days: sorted };
  return { kind: 'at', rule: { ...kind, time } };
}

/**
 * Its background look (#424, section 5): off by default, every few hours, or at a time on the days you pick. It never
 * runs while the companion is paused, under Do not disturb, or at a usage limit. Each change applies at once.
 */
function LookSettings({ companion }: { companion: NamedCompanion }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  // What you just picked, until the engine sends it back: a second click before then builds on the first instead of
  // on the schedule the window had, so quick clicks on the days never undo each other.
  const [picked, setPicked] = useState<LookSchedule | null>(null);
  const stored = JSON.stringify(companion.look);
  useEffect(() => setPicked(null), [stored]);
  const look = picked ?? companion.look;
  const days = look.kind === 'at' ? (look.rule.kind === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : look.rule.kind === 'weekdays' ? [1, 2, 3, 4, 5] : look.rule.kind === 'weekly' ? look.rule.days : [1, 2, 3, 4, 5]) : [1, 2, 3, 4, 5];
  const time = look.kind === 'at' ? look.rule.time : '08:00';
  const set = (next: LookSchedule) => {
    if (!client) return;
    setPicked(next);
    void client.call('companions.setLook', { id: companion.id, look: next }).catch((e: Error) => {
      setPicked(null);
      toast(`Could not change the look: ${e.message}`);
    });
  };
  const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const last = companion.looks[0];
  return (
    <div className="flex flex-col gap-2 pt-2" data-companion-look>
      <div className="flex flex-col gap-0.5">
        <h4 className="text-body font-semibold text-text">Background look</h4>
        <p className="max-w-[44rem] text-meta text-muted">While you are away, {companion.name} reads its projects (sessions, git, pull requests, triggers) and leaves suggestions on its Activity. It only reads and suggests. It never looks while paused, under Do not disturb, or at a usage limit; each look costs one turn.</p>
      </div>
      {!companion.lookAvailable && (
        <p className="text-meta text-muted" data-companion-look-unavailable>
          Background look is not available with {companion.agent} yet.
        </p>
      )}
      {companion.lookAvailable && (
      <div className="flex flex-wrap items-center gap-2">
        <Select
          className={SELECT_FIELD}
          label="When it looks"
          value={look.kind}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'every', label: 'Every few hours' },
            { value: 'at', label: 'At a time' },
          ]}
          onChange={(kind) => set(kind === 'off' ? { kind: 'off' } : kind === 'every' ? { kind: 'every', hours: 4 } : ruleOf(days, time))}
          dataAttrs={{ 'data-companion-look-kind': look.kind }}
        />
        {look.kind === 'every' && <Select className={SELECT_FIELD} label="How often" value={String(look.hours)} options={LOOK_HOURS.map((h) => ({ value: String(h), label: h === 1 ? 'Every hour' : `Every ${h} hours` }))} onChange={(h) => set({ kind: 'every', hours: Number(h) })} dataAttrs={{ 'data-companion-look-hours': true }} />}
        {look.kind === 'at' && (
          <>
            <input type="time" value={time} aria-label="At" onChange={(e) => e.target.value && set(ruleOf(days, e.target.value))} className={`${FIELD} h-7 px-2 text-ui`} data-companion-look-time />
            <span className="flex flex-wrap gap-2">
              {DAY_NAMES.map((day, i) => (
                <Checkbox key={day} checked={days.includes(i)} onChange={(on) => set(ruleOf(on ? [...days, i] : days.filter((d) => d !== i).length ? days.filter((d) => d !== i) : days, time))}>
                  {day}
                </Checkbox>
              ))}
            </span>
          </>
        )}
      </div>
      )}
      {companion.lookAvailable && look.kind !== 'off' && (
        <div className="flex flex-col gap-0.5 text-meta">
          {companion.nextLookAt && (
            <p className="text-faint" data-companion-look-next>
              Next look {when(companion.nextLookAt)}
              {companion.paused ? ', once you resume it' : ''}
            </p>
          )}
          <p className="text-faint" data-companion-look-last>
            {last ? `Last look ${when(last.at)}${last.error ? `, failed: ${last.error}` : ''}` : 'No look yet'}
          </p>
          {companion.lookSkip && (
            <p className="text-muted" data-companion-look-skip>
              {lookSkipLine(companion.lookSkip, when)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Its rules, as one list (#424, section 6): Ask (the default), Allow or Block a tool in a project or all of them, with
 * when each last decided a call. The built-in limits stay whatever the rules say.
 */
function Rules({ companion, projects, nameOf }: { companion: NamedCompanion; projects: readonly string[]; nameOf: (root: string) => string }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [tool, setTool] = useState<RuleTool>('start_session');
  const [project, setProject] = useState<string>(ALL);
  const [choice, setChoice] = useState<RuleChoice>('allow');
  const set = (projectRoot: string | null, t: RuleTool, c: RuleChoice | null) => void client?.call('companions.setRule', { id: companion.id, projectRoot, tool: t, choice: c }).catch((e: Error) => toast(`Could not change the rule: ${e.message}`));
  return (
    <div className="flex flex-col gap-2 pt-2" data-companion-rules>
      <div className="flex flex-col gap-0.5">
        <h4 className="text-body font-semibold text-text">Rules</h4>
        <p className="max-w-[44rem] text-meta text-muted">
          What it may do without asking you. Each start, message, shell command and automation change asks you on a card, unless a rule here allows or blocks it. Once Run shell commands is allowed, its commands follow its chat’s mode, which you set in its composer (Auto or Ask first).{' '}
          {companion.reach === 'anywhere' ? 'Its reach is Anywhere, so a command outside its projects asks only when its chat’s mode does.' : 'A command outside its reach (see Reach above) still asks.'}
        </p>
      </div>
      <AutonomySetting companion={companion} />
      {companion.rules.length > 0 && (
        <ul role="list" className="flex flex-col">
          {companion.rules.map((rule) => (
            <li key={`${rule.projectRoot ?? ALL}\n${rule.tool}`} className="flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-border/45" data-companion-rule={`${rule.tool}:${rule.projectRoot ?? 'all'}`}>
              <span className="min-w-0 flex-1 truncate text-ui text-text">
                {RULE_TOOL_LABELS[rule.tool]} <span className="text-muted">in {rule.projectRoot === null ? 'all projects' : nameOf(rule.projectRoot)}</span>
              </span>
              <span className="shrink-0 text-meta text-faint" data-companion-rule-applied>
                {appliedLine(rule.lastAppliedAt)}
              </span>
              <Select className={SELECT_FIELD} label={ruleLine(rule, nameOf)} value={rule.choice} options={choicesFor(rule.tool)} onChange={(c) => set(rule.projectRoot, rule.tool, c)} dataAttrs={{ 'data-companion-rule-choice': rule.choice }} />
              <Button variant="quiet" size="sm" iconOnly icon={<X size={13} aria-hidden />} aria-label={`Remove: ${ruleLine(rule, nameOf)}`} data-tooltip="Remove: it asks again" onClick={() => set(rule.projectRoot, rule.tool, null)} data-companion-rule-remove />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2" data-companion-rule-new>
        <Select
          className={SELECT_FIELD}
          label="Tool"
          value={tool}
          options={RULE_TOOLS.map((t) => ({ value: t, label: RULE_TOOL_LABELS[t], ...(ALWAYS_ASK.includes(t) ? { hint: 'Always asks' } : {}) }))}
          onChange={(v) => {
            setTool(v as RuleTool);
            // Its own shell is no project's: that rule is for all projects.
            if (ALL_PROJECTS_ONLY.includes(v as RuleTool)) setProject(ALL);
            // No Allow for what always asks: Block is the rule left to set.
            if (!ruleChoicesFor(v as RuleTool).includes(choice)) setChoice('block');
          }}
          menuWidth={260}
          dataAttrs={{ 'data-companion-rule-tool': tool }}
        />
        <span className="text-meta text-muted">in</span>
        <Select className={SELECT_FIELD} label="Project" value={project} disabled={ALL_PROJECTS_ONLY.includes(tool)} tooltip={ALL_PROJECTS_ONLY.includes(tool) ? 'A rule for all projects' : undefined} options={[{ value: ALL, label: 'All projects' }, ...projects.map((root) => ({ value: root, label: nameOf(root) }))]} onChange={setProject} dataAttrs={{ 'data-companion-rule-project': true }} />
        <Select className={SELECT_FIELD} label="Choice" value={choice} options={choicesFor(tool)} onChange={(v) => setChoice(v as RuleChoice)} dataAttrs={{ 'data-companion-rule-new-choice': choice }} />
        <Button size="sm" icon={<Plus size={13} aria-hidden />} onClick={() => set(project === ALL ? null : project, tool, choice)} data-companion-rule-add>
          Add rule
        </Button>
      </div>
    </div>
  );
}

/**
 * How much on its own, over the Rules: the three presets, the one the rules match picked, or none and "Custom" when
 * they match none. Picking one replaces the rules with the preset's; each rule stays editable below.
 */
function AutonomySetting({ companion }: { companion: NamedCompanion }) {
  const { pending, apply } = usePresetApply(companion);
  const current = autonomyPresetOf(companion.rules);
  const value = pending ?? current;
  return (
    <div className="flex flex-col gap-1.5" aria-busy={pending ? true : undefined} data-companion-autonomy={value}>
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-ui font-medium text-text">How much on its own</span>
        {value === 'custom' && (
          <span className="text-meta text-muted" data-companion-autonomy-custom>
            Custom: set by the rules below.
          </span>
        )}
        {pending && <span className="text-meta text-muted">Saving…</span>}
      </span>
      <AutonomyPicker value={value} onChange={(preset) => void apply(preset)} hook="companion-settings-preset" />
      <AutonomyLimits />
    </div>
  );
}

/**
 * Near the top of a companion with no rules: it asks before every start and message, with one button that lets it
 * start and steer sessions on its own. Dismiss puts it away for that companion.
 */
function NoRulesHint({ companion }: { companion: NamedCompanion }) {
  const dismissed = usePreferences((s) => s.prefs.companionRulesHintDismissed);
  const update = usePreferences((s) => s.update);
  const { pending, apply } = usePresetApply(companion);
  if (companion.rules.length > 0 || dismissed.includes(companion.id)) return null;
  return (
    <Notice
      tone="info"
      onDismiss={() => update({ companionRulesHintDismissed: [...dismissed, companion.id] })}
      actions={
        <Button size="sm" disabled={!!pending} aria-busy={pending ? true : undefined} onClick={() => void apply('sessions')} data-companion-rules-hint-apply>
          {pending ? 'Saving…' : 'Let it start and steer sessions'}
        </Button>
      }
      data-companion-rules-hint
    >
      {companion.name} asks you before every start, message and shell command. Let it act on its own?
    </Notice>
  );
}
