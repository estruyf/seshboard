import { useId, useMemo, useRef, useState } from 'react';
import { firstUnusedBody, firstUnusedColor, BUILTIN_PROFILE_ID, MAX_COMPANION_INSTRUCTIONS, MAX_COMPANION_NAME, MAX_COMPANION_PERSONA, companionNameError, suggestCompanionName, type Effort, type NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { openCompanion, useCompanions } from '../../state/companionsStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { Button } from '../ui/Button.tsx';
import { ProjectMultiSelect } from '../projects/ProjectMultiSelect.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { useCompanionAgent } from './companionAgent.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { LookRadios, useOtherBodies, type LookChoice, SELECT_FIELD } from './CompanionLookFields.tsx';
import { lookDraft } from '../../state/companions.ts';

/** New companion and its Edit, while one is open (`useCompanions.editing`). */
export function CompanionDialogHost() {
  const editing = useCompanions((s) => s.editing);
  const companion = useCompanions((s) => (editing && editing !== 'new' ? (s.companions.find((c) => c.id === editing) ?? null) : null));
  if (!editing || (editing !== 'new' && !companion)) return null;
  return <CompanionDialog key={editing} companion={companion} onClose={() => useCompanions.getState().edit(null)} />;
}

/**
 * A companion's name, projects, profile and instructions. Create stores it and starts its session with a hello, then
 * opens it; Save changes an existing one (its session reads the change at its next start).
 */
export function CompanionDialog({ companion, onClose }: { companion: NamedCompanion | null; onClose(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const companions = useCompanions((s) => s.companions);
  const others = useMemo(() => companions.filter((c) => c.id !== companion?.id).map((c) => c.name), [companions, companion?.id]);
  const projects = useProjects((s) => s.listed);
  const [name, setName] = useState(companion?.name ?? suggestCompanionName(others));
  const [all, setAll] = useState(companion ? companion.projects === null : true);
  const [picked, setPicked] = useState<string[]>(companion?.projects ?? []);
  const [profileId, setProfileId] = useState(companion?.profileId ?? BUILTIN_PROFILE_ID);
  const [instructions, setInstructions] = useState(companion?.instructions ?? '');
  const [persona, setPersona] = useState(companion?.persona ?? '');
  const agent = useCompanionAgent(profileId, '', companion?.profileId ?? null);
  const otherBodies = useOtherBodies(companion?.id ?? null);
  // A new companion starts as a playful face with the first body and colour no other companion has.
  const [look, setLook] = useState<LookChoice>(() =>
    companion
      ? { appearance: companion.appearance, body: companion.body, color: companion.color }
      : { appearance: 'face', body: firstUnusedBody(companions.map((c) => c.body)), color: firstUnusedColor(companions.map((c) => c.color)) },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const nameError = name.trim() ? companionNameError(name, others) : null;
  const noProjects = !all && picked.length === 0;
  const canSave = !busy && !!name.trim() && !nameError && !noProjects;

  const save = async () => {
    if (!canSave) return;
    if (!client) return setError('Not connected to the engine');
    setBusy(true);
    setError(null);
    const draft = { name: name.trim(), projects: all ? null : picked, profileId: profileId === BUILTIN_PROFILE_ID ? null : profileId, ...keptChoices(companion, profileId), instructions, persona, ...lookDraft(look, companion?.voice ?? 'calm') };
    try {
      if (companion) {
        await client.call('companions.update', { id: companion.id, draft });
        onClose();
        return;
      }
      const created = await client.call('companions.create', { draft });
      onClose();
      // Its row exists from the event; open it, which starts its session again if the first start failed.
      if (created.sessionId) requestAnimationFrame(() => void openCompanion(created.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };


  return (
    <Dialog
      width="md"
      title={companion ? `Edit ${companion.name}` : 'New companion'}
      subtitle={companion ? 'Its session reads the changes when it starts next.' : 'An agent you name. It starts sessions in its projects for you and keeps notes across jobs.'}
      onClose={onClose}
      onSubmit={() => void save()}
      initialFocus={nameRef}
      data-companion-dialog
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" kbd="↵" disabled={!canSave} aria-busy={busy || undefined} data-companion-save onClick={() => void save()}>
            {companion ? (busy ? 'Saving…' : 'Save') : busy ? 'Creating…' : 'Create'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="text-ui font-medium text-text">
            Name
          </label>
          <span className="flex items-center gap-2.5">
          {/* It follows the look picked below, live. */}
          <CompanionAvatar companion={{ name: name.trim() || 'Nova', ...look }} state="default" size={32} labelled={false} />
          <input
            ref={nameRef}
            id={`${id}-name`}
            value={name}
            maxLength={MAX_COMPANION_NAME}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameError !== null}
            aria-describedby={`${id}-name-hint`}
            spellCheck={false}
            className={`${FIELD} h-7 w-full px-2.5 text-ui`}
            data-companion-name
          />
          </span>
          <p id={`${id}-name-hint`} className={`text-meta ${nameError ? 'text-error' : 'text-muted'}`}>
            {nameError ?? 'No spaces or @. You find it by this name in the sidebar and the palette.'}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="text-ui font-medium text-text">Projects</p>
          <RadioGroup label="Projects" className="flex flex-col items-start gap-1.5">
            <Radio checked={all} onSelect={() => setAll(true)} dataAttrs={{ 'data-companion-projects': 'all' }}>
              All projects, also ones you add later
            </Radio>
            <Radio checked={!all} onSelect={() => setAll(false)} dataAttrs={{ 'data-companion-projects': 'pick' }}>
              Only the ones I pick
            </Radio>
          </RadioGroup>
          {!all && (
            <div className="ml-6 flex flex-col gap-1" data-companion-project-list>
              {projects.length === 0 ? (
                <p className="text-meta text-muted">Add a project first.</p>
              ) : (
                <ProjectMultiSelect projects={projects} picked={picked} onChange={setPicked} label="Projects it reaches" search="Find a project" placeholder="Pick projects" className="w-64 max-w-full" dataAttrs={{ 'data-companion-project-picker': true }} />
              )}
              {noProjects && projects.length > 0 && <p className="text-meta text-error">Pick at least one.</p>}
            </div>
          )}
        </div>

        {agent.profiles.length > 1 && (
          <div className="flex items-center justify-between gap-3">
            <span className="flex flex-col">
              <span className="text-ui font-medium text-text">Agent</span>
              <span className="text-meta text-muted">The profile it runs on: Claude Code or another tool.</span>
            </span>
            <Select className={SELECT_FIELD} label="Agent" value={profileId} options={agent.profiles} onChange={setProfileId} dataAttrs={{ 'data-companion-profile': profileId }} />
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-ui font-medium text-text">Look</span>
          <LookRadios name={name} look={look} onChange={setLook} others={otherBodies} />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-persona`} className="text-ui font-medium text-text">
            Persona <span className="font-normal text-muted">(optional)</span>
          </label>
          <textarea
            id={`${id}-persona`}
            value={persona}
            maxLength={MAX_COMPANION_PERSONA}
            onChange={(e) => setPersona(e.target.value)}
            rows={2}
            aria-describedby={`${id}-persona-hint`}
            placeholder="A patient senior engineer who explains trade-offs and likes small steps."
            className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`}
            data-companion-persona
          />
          <p id={`${id}-persona-hint`} className="text-meta text-muted">
            Who it is: how it writes and the angle it takes, never what it may do. It reads it when its chat starts or resumes.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-instructions`} className="text-ui font-medium text-text">
            Instructions <span className="font-normal text-muted">(optional)</span>
          </label>
          <textarea
            id={`${id}-instructions`}
            value={instructions}
            maxLength={MAX_COMPANION_INSTRUCTIONS}
            onChange={(e) => setInstructions(e.target.value)}
            rows={4}
            placeholder="How it works for you, such as: branch from dev, keep pull requests small."
            className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`}
            data-companion-instructions
          />
        </div>
        {error && (
          <p className="text-ui text-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/** The model and effort to keep on save: the companion's own, unless its agent changed (another agent has other models). */
function keptChoices(companion: NamedCompanion | null | undefined, profileId: string): { model: string | null; effort: Effort | null } {
  if (!companion || (companion.profileId ?? BUILTIN_PROFILE_ID) !== profileId) return { model: null, effort: null };
  return { model: companion.model, effort: companion.effort as Effort | null };
}
