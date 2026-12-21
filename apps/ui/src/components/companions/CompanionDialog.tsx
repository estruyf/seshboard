import { useId, useMemo, useRef, useState } from 'react';
import { briefDays, briefRule, DEFAULT_BRIEF, NEW_COMPANION_MODE, newCompanionWork, WEEK_ORDER, WORK_MODE_TEXT, WORK_MODES, type BriefRule, type WorkMode, firstUnusedBody, firstUnusedColor, BUILTIN_PROFILE_ID, MAX_COMPANION_INSTRUCTIONS, MAX_COMPANION_NAME, MAX_COMPANION_PERSONA, companionNameError, suggestCompanionName, type AutonomyPreset, type CompanionReach, type CompanionVoice } from '@seshboard/protocol/client';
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
import { CompanionReachField, reachIntro } from './CompanionReachField.tsx';
import { CANVAS_HINT, CompanionCanvasField, type CompanionPurpose, PROJECTS_HINT, PurposeCards } from './CompanionChatFields.tsx';
import { useChatFields } from './useChatFields.ts';
import { LookRadios, useOtherBodies, type LookChoice, SELECT_FIELD } from './CompanionLookFields.tsx';
import { applyPreset, AutonomyLimits, AutonomyPicker } from './AutonomyPresets.tsx';
import { toast } from '../../state/toastStore.ts';
import { lookDraft } from '../../state/companions.ts';

/** New companion, while it is open (`useCompanions.editing === 'new'`). Changes to one go through Settings › Companions. */
export function CompanionDialogHost() {
  const editing = useCompanions((s) => s.editing);
  if (editing !== 'new') return null;
  return <CompanionDialog onClose={() => useCompanions.getState().edit(null)} />;
}

/** The wizard's steps, in order: what it is for, its name, its projects, its look, how much it does on its own, and how it works for you. */
const STEPS = [
  { title: 'What for', line: 'What is it for?' },
  { title: 'Name', line: 'Its name and who it is.' },
  { title: 'Projects', line: 'The projects it works in, how far it reaches, and the agent it runs on.' },
  { title: 'Look', line: 'How it looks and how it writes.' },
  { title: 'How much on its own', line: 'What it may do without asking you on a card.' },
  { title: 'How it works for you', line: 'When it works: only when you message it, or on its own too.' },
] as const;
const LAST = STEPS.length - 1;

/**
 * New companion, in short steps with Back and Next: what it is for, who it is, where it works, and how much it does on
 * its own. Personal sets Simple chat, and leaves its projects up to you.
 * Create stores it, sets the rules of the preset picked, and starts its session with a hello, then opens it.
 */
export function CompanionDialog({ onClose }: { onClose(): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const companions = useCompanions((s) => s.companions);
  const others = useMemo(() => companions.map((c) => c.name), [companions]);
  const projects = useProjects((s) => s.listed);
  const [step, setStep] = useState(0);
  const [purpose, setPurpose] = useState<CompanionPurpose>('projects');
  const personal = purpose === 'personal';
  const chat = useChatFields(null);
  const [name, setName] = useState(() => suggestCompanionName(others));
  const [all, setAll] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  // Its projects unless you choose otherwise: Anywhere is a choice made with its warning in view.
  const [reach, setReach] = useState<CompanionReach>('projects');
  const [folders, setFolders] = useState<string[]>([]);
  const [profileId, setProfileId] = useState(BUILTIN_PROFILE_ID);
  const [instructions, setInstructions] = useState('');
  const [persona, setPersona] = useState('');
  const [voice, setVoice] = useState<CompanionVoice>('calm');
  const [preset, setPreset] = useState<AutonomyPreset>('ask');
  const [mode, setMode] = useState<WorkMode>(NEW_COMPANION_MODE);
  const [brief, setBrief] = useState<BriefRule>(() => ({ ...DEFAULT_BRIEF }));
  const agent = useCompanionAgent(profileId, '', null);
  const otherBodies = useOtherBodies(null);
  // A new companion starts as a playful face with the first body and colour no other companion has.
  const [look, setLook] = useState<LookChoice>(() => ({ appearance: 'face', body: firstUnusedBody(companions.map((c) => c.body)), color: firstUnusedColor(companions.map((c) => c.color)) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const purposeRef = useRef<HTMLElement | null>(null);
  const pickPurpose = (next: CompanionPurpose) => {
    setPurpose(next);
    chat.setChatStyle(next === 'personal' ? 'simple' : 'detailed');
    if (next === 'projects') chat.setCanvas(null);
    // Personal starts without projects, and work on your projects with all of them; what you picked stays picked.
    if (!picked.length) setAll(next === 'projects');
  };
  const id = useId();
  const nameError = name.trim() ? companionNameError(name, others) : null;
  const noProjects = !all && picked.length === 0;
  // Each step's own fields hold up Next; Create needs them all.
  const stepDone = [true, !!name.trim() && !nameError, personal || !noProjects, true, true, true];
  const canNext = !busy && stepDone[step]!;
  const canSave = !busy && stepDone.every(Boolean);

  const save = async () => {
    if (!canSave) return;
    if (!client) return setError('Not connected to the engine');
    setBusy(true);
    setError(null);
    // An agent that can't run the brief works On demand: the engine sees to that.
    const draft = { name: name.trim(), projects: all ? null : picked, reach, folders, profileId: profileId === BUILTIN_PROFILE_ID ? null : profileId, model: null, effort: null, instructions, persona, ...lookDraft(look, voice), ...chat.draft, work: newCompanionWork(mode, brief) };
    let created: { id: string; sessionId: string | null };
    try {
      created = await client.call('companions.create', { draft });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
      return;
    }
    // The companion exists now: a rule that fails to save is told, and Settings › Companions › Rules can add it.
    await applyPreset(client, created.id, [], preset).catch((e: Error) => toast(`Created ${draft.name}, but could not save its rules: ${e.message}`));
    onClose();
    // Its row exists from the event; open it, which starts its session again if the first start failed.
    if (created.sessionId) requestAnimationFrame(() => void openCompanion(created.id));
  };
  const next = () => {
    if (step === LAST) return void save();
    if (canNext) setStep(step + 1);
  };

  return (
    <Dialog
      width="md"
      placement="top"
      title="New companion"
      subtitle={
        <span data-companion-step-line>
          Step {step + 1} of {STEPS.length}: {STEPS[step]!.line}
        </span>
      }
      onClose={onClose}
      onSubmit={next}
      initialFocus={purposeRef}
      data-companion-dialog
      data-companion-step={step + 1}
      footerStart={
        step > 0 && (
          <span className="flex items-center gap-3">
            <Button onClick={() => setStep(step - 1)} disabled={busy} data-companion-back>
              Back
            </Button>
            {step === LAST && <span className="text-meta text-muted">Events and duties: set them later in Settings</span>}
          </span>
        )
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {step < LAST ? (
            <Button variant="primary" kbd="↵" disabled={!canNext} onClick={next} data-companion-next>
              Next
            </Button>
          ) : (
            <Button variant="primary" kbd="↵" disabled={!canSave} aria-busy={busy || undefined} data-companion-save onClick={() => void save()}>
              {busy ? 'Creating…' : `Create ${name.trim() || 'it'}`}
            </Button>
          )}
        </>
      }
    >
      <form
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        <ol aria-label="Steps" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta" data-companion-steps>
          {STEPS.map((s, i) => (
            <li key={s.title} aria-current={i === step ? 'step' : undefined} className={`flex items-center gap-1.5 ${i === step ? 'font-semibold text-text' : i < step ? 'text-muted' : 'text-faint'}`}>
              <span aria-hidden className={`flex size-4 items-center justify-center rounded-full text-[10px] ${i === step ? 'bg-accent text-on-accent' : 'bg-text/8'}`}>
                {i + 1}
              </span>
              {s.title}
              {i < LAST && <span aria-hidden className="text-faint">›</span>}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div ref={(el) => void (purposeRef.current ??= el?.querySelector<HTMLElement>('[role=radio][aria-checked=true]') ?? null)} className="flex flex-col gap-1.5">
            <p className="text-ui font-medium text-text">What is it for?</p>
            <PurposeCards value={purpose} onChange={pickPurpose} />
            <p className="text-meta text-muted">You can change its chat style and its projects any time.</p>
          </div>
        )}

        {step === 1 && (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-name`} className="text-ui font-medium text-text">
                Name
              </label>
              <span className="flex items-center gap-2.5">
                {/* It follows the look picked below, live. */}
                <CompanionAvatar companion={{ name: name.trim() || 'Nova', ...look }} state="default" size={32} labelled={false} />
                <input
                  autoFocus
                  id={`${id}-name`}
                  value={name}
                  maxLength={MAX_COMPANION_NAME}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={nameError !== null}
                  aria-describedby={`${id}-name-hint`}
                  spellCheck={false}
                  className={`${FIELD} h-7 w-full min-w-0 px-2.5 text-ui`}
                  data-companion-name
                />
              </span>
              <p id={`${id}-name-hint`} className={`text-meta ${nameError ? 'text-error' : 'text-muted'}`}>
                {nameError ?? 'No spaces or @. You find it by this name in the sidebar and the palette.'}
              </p>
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
                Who it is: how it writes and the angle it takes, never what it may do.
              </p>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="flex flex-col gap-1.5">
              <p className="text-ui font-medium text-text">
                Projects {personal && <span className="font-normal text-muted">(optional)</span>}
              </p>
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
                  {noProjects && projects.length > 0 && (personal ? <p className="text-meta text-muted">{PROJECTS_HINT}</p> : <p className="text-meta text-error">Pick at least one.</p>)}
                </div>
              )}
            </div>

            {personal && (
              <div className="flex flex-col gap-1.5" data-companion-wizard-canvas>
                <p className="text-ui font-medium text-text">
                  Its canvas <span className="font-normal text-muted">(optional)</span>
                </p>
                <CompanionCanvasField projects={all ? null : picked} value={chat.canvas} open={chat.canvasOpen} onChange={chat.setCanvas} onOpen={chat.setCanvasOpen} />
                <p className="text-meta text-muted">{CANVAS_HINT}</p>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <p className="text-ui font-medium text-text">Reach</p>
              <p className="text-meta text-muted">{reachIntro(name.trim() || 'It')}</p>
              <CompanionReachField name={name.trim() || 'It'} value={reach} onChange={setReach} folders={folders} onFolders={setFolders} hook="companion" />
            </div>

            {agent.profiles.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex min-w-0 flex-col">
                  <span className="text-ui font-medium text-text">Agent</span>
                  <span className="text-meta text-muted">The profile it runs on: Claude Code or another tool.</span>
                </span>
                <Select className={SELECT_FIELD} label="Agent" value={profileId} options={agent.profiles} onChange={setProfileId} dataAttrs={{ 'data-companion-profile': profileId }} />
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-instructions`} className="text-ui font-medium text-text">
                Instructions <span className="font-normal text-muted">(optional)</span>
              </label>
              <textarea
                id={`${id}-instructions`}
                value={instructions}
                maxLength={MAX_COMPANION_INSTRUCTIONS}
                onChange={(e) => setInstructions(e.target.value)}
                rows={3}
                placeholder="How it works for you, such as: branch from dev, keep pull requests small."
                className={`${FIELD} w-full resize-y px-2.5 py-1.5 text-ui`}
                data-companion-instructions
              />
            </div>
          </>
        )}

        {step === 3 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-ui font-medium text-text">Look</span>
            <LookRadios name={name} look={look} onChange={setLook} others={otherBodies} voice={voice} onVoice={setVoice} />
          </div>
        )}

        {step === 4 && (
          <div className="flex flex-col gap-2">
            <AutonomyPicker value={preset} onChange={setPreset} hook="companion-preset" />
            <AutonomyLimits later />
          </div>
        )}

        {step === 5 && (
          <div className="flex flex-col gap-3" data-companion-wizard-work={mode}>
            <div>
              <p className="text-ui font-medium text-text">How should {name.trim() || 'it'} work for you?</p>
              <p className="text-meta text-muted">You can change this any time in its settings.</p>
            </div>
            <RadioGroup label="How it works for you" className="flex flex-col gap-1">
              {WORK_MODES.map((m) => (
                <Radio
                  key={m}
                  checked={mode === m}
                  onSelect={() => setMode(m)}
                  className={`w-full rounded-lg px-2.5 py-2 ${mode === m ? 'bg-selected' : 'hover:bg-border/45'}`}
                  dataAttrs={{ 'data-companion-wizard-mode': m }}
                >
                  <span className="block text-ui font-medium text-text">{WORK_MODE_TEXT[m].label}</span>
                  <span className="block text-meta text-muted">{WORK_MODE_TEXT[m].line}</span>
                </Radio>
              ))}
            </RadioGroup>
            {agent.provider && <p className="text-meta text-muted">If {agent.provider} can’t write the brief yet, it works On demand.</p>}
            {mode !== 'on-demand' && <BriefRow brief={brief} onChange={setBrief} />}
          </div>
        )}

        {error && (
          <p className="text-ui text-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The brief's days and time, as in Settings: "Every" the day buttons "at" the time. */
function BriefRow({ brief, onChange }: { brief: BriefRule; onChange(next: BriefRule): void }) {
  const days = briefDays(brief);
  return (
    <div className="flex flex-col gap-1" data-companion-wizard-brief>
      <span className="text-ui font-medium text-text">Brief</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-ui text-muted">Every</span>
        {WEEK_ORDER.map((day) => (
          <Button
            key={day}
            variant="quiet"
            size="sm"
            selected={days.includes(day)}
            aria-pressed={days.includes(day)}
            aria-label={DAY_NAME[day]}
            data-tooltip={DAY_NAME[day]}
            className="w-7 justify-center"
            onClick={() => {
              const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
              if (next.length) onChange(briefRule(next, brief.time));
            }}
            data-companion-wizard-day={day}
          >
            {DAY_LETTER[day]}
          </Button>
        ))}
        <span className="ml-1 text-ui text-muted">at</span>
        <input type="time" value={brief.time} aria-label="Brief at" onChange={(e) => e.target.value && onChange(briefRule(days, e.target.value))} className={`${FIELD} h-7 px-2 text-ui`} data-companion-wizard-brief-time />
      </div>
      <p className="text-meta text-muted">A short message with cards for what needs you today.</p>
    </div>
  );
}
