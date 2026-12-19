import { useId, useRef, useState } from 'react';
import { MAX_PERSONA_NAME, MAX_PERSONA_TAGLINE, MAX_PERSONA_TEXT, MAX_PERSONA_TRAITS, PERSONA_KIND_TEXT, PERSONA_KINDS, personaProblem, readTraits, resetPersona, samePersona, type PersonaFields, type PersonaKind } from '@seshboard/protocol/client';
import { useCompanions } from '../../state/companionsStore.ts';
import { savePersona, usePersonas, type PersonaEdit } from '../../state/personasStore.ts';
import { toast } from '../../state/toastStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Markdown } from '../transcript/Markdown.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { differsFromBuiltIn, nameList, resetTarget, startFields, usedBy } from './personaModel.ts';
import { PersonaIntroduction } from './PersonaPicker.tsx';

const KINDS = PERSONA_KINDS.map((value) => ({ value, label: PERSONA_KIND_TEXT[value].label, tooltip: PERSONA_KIND_TEXT[value].line, data: { 'data-persona-kind': value } as const }));
const VIEWS = [
  { value: 'write', label: 'Write', data: { 'data-persona-view': 'write' } },
  { value: 'preview', label: 'Preview', data: { 'data-persona-view': 'preview' } },
] as const;

/**
 * Write or change a persona (#560), with room for its text. A built-in one is never changed: saving makes your own copy,
 * and Reset to built-in fills the fields with the built-in's again. Nothing is saved before Save.
 */
export function PersonaEditor({ edit }: { edit: PersonaEdit }) {
  const personas = usePersonas((s) => s.personas);
  const companions = useCompanions((s) => s.companions);
  const { persona } = edit;
  const adapting = !!persona?.builtIn;
  const [start] = useState(() => startFields(edit));
  const [name, setName] = useState(start.name);
  const [tagline, setTagline] = useState(start.tagline);
  const [traits, setTraits] = useState(start.traits.join(', '));
  const [kind, setKind] = useState<PersonaKind>(start.kind);
  const [text, setText] = useState(start.text);
  const [view, setView] = useState<'write' | 'preview'>('write');
  // Opened for one companion, the others keep the built-in unless you say so; from the gallery, your copy takes its place.
  const [relink, setRelink] = useState(!edit.companion);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  const fields: PersonaFields = { name, tagline, traits: readTraits(traits), kind, text };
  const changed = !samePersona(fields, start);
  const problem = personaProblem(fields);
  const builtIn = resetTarget(edit, personas);
  const users = persona ? usedBy(companions, persona.id) : [];
  const others = users.filter((n) => n !== edit.companion);
  // A text that came along (Save as persona) is worth saving as it is.
  const canSave = !busy && !problem && (changed || !persona);

  const close = () => usePersonas.getState().edit(null);
  const leave = () => (changed && !busy ? setLeaving(true) : close());
  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await savePersona({ ...fields, ...(persona && !adapting ? { id: persona.id } : {}), ...(adapting ? { basedOn: persona!.id } : {}) }, adapting && others.length > 0 && relink);
      toast(adapting ? `Saved your copy, ${saved.name}` : `Saved ${saved.name}`);
      close();
      edit.onSaved?.(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const reset = () => {
    if (!builtIn) return;
    const next = resetPersona(fields, builtIn);
    setTagline(next.tagline);
    setTraits(next.traits.join(', '));
    setKind(next.kind);
    setText(next.text);
  };

  return (
    <Dialog
      width="lg"
      title={adapting ? `Adapt ${persona!.name}` : persona ? `Edit ${persona.name}` : 'New persona'}
      subtitle="How a companion writes and what it looks for. It never changes its rules, its tools or its reach."
      onClose={leave}
      onSubmit={() => void save()}
      dismissable={!changed}
      initialFocus={persona ? textRef : nameRef}
      data-persona-editor={persona?.id ?? 'new'}
      footerStart={
        builtIn && (
          <Button onClick={reset} disabled={busy || !differsFromBuiltIn(fields, builtIn)} data-tooltip={`The text, tagline, traits and kind of ${builtIn.name} again. Save to keep them.`} data-persona-reset>
            Reset to built-in
          </Button>
        )
      }
      footer={
        <>
          <Button onClick={leave}>Cancel</Button>
          <Button variant="primary" kbd="⌘↵" disabled={!canSave} aria-busy={busy || undefined} onClick={() => void save()} data-persona-save>
            {busy ? 'Saving…' : adapting ? 'Save my copy' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="@container flex min-w-0 flex-col gap-4">
        {adapting && (
          <Notice tone="info" data-persona-copy-notice>
            {persona!.name} is built in and stays as it is. Saving makes a copy of your own.
            {others.length > 0 && (
              <Checkbox checked={relink} onChange={setRelink} className="mt-1.5" dataAttrs={{ 'data-persona-relink': relink ? 'on' : 'off' }}>
                Use my copy for {nameList(others)} too
              </Checkbox>
            )}
          </Notice>
        )}
        <div className="grid grid-cols-2 gap-4 @max-[560px]:grid-cols-1">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-name`} className="text-ui font-medium text-text">
              Name
            </label>
            <input ref={nameRef} id={`${id}-name`} value={name} maxLength={MAX_PERSONA_NAME} onChange={(e) => setName(e.target.value)} placeholder="Careful reviewer" className={`${FIELD} h-7 w-full px-2.5 text-ui`} data-persona-name />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-ui font-medium text-text">Kind</span>
            <span className="flex flex-wrap items-center gap-2">
              <SegmentedControl<PersonaKind> mode="radio" label="Kind of persona" segments={KINDS} value={kind} onChange={setKind} />
              <span className="text-meta text-muted">{PERSONA_KIND_TEXT[kind].line}</span>
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-tagline`} className="text-ui font-medium text-text">
              Tagline <span className="font-normal text-muted">(optional)</span>
            </label>
            <input id={`${id}-tagline`} value={tagline} maxLength={MAX_PERSONA_TAGLINE} onChange={(e) => setTagline(e.target.value)} placeholder="One short line about it" className={`${FIELD} h-7 w-full px-2.5 text-ui`} data-persona-tagline />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-traits`} className="text-ui font-medium text-text">
              Traits <span className="font-normal text-muted">(optional)</span>
            </label>
            <input id={`${id}-traits`} value={traits} onChange={(e) => setTraits(e.target.value)} aria-describedby={`${id}-traits-hint`} placeholder="curious, small steps" className={`${FIELD} h-7 w-full px-2.5 text-ui`} data-persona-traits />
            <p id={`${id}-traits-hint`} className="text-meta text-muted">
              A few words each, with commas. At most {MAX_PERSONA_TRAITS}.
            </p>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${id}-text`} className="flex-1 text-ui font-medium text-text">
              Persona
            </label>
            <SegmentedControl<'write' | 'preview'> mode="radio" size="sm" label="Write or preview" segments={VIEWS} value={view} onChange={setView} />
          </div>
          {view === 'write' ? (
            <textarea
              ref={textRef}
              id={`${id}-text`}
              value={text}
              maxLength={MAX_PERSONA_TEXT}
              onChange={(e) => setText(e.target.value)}
              rows={14}
              aria-describedby={`${id}-text-hint`}
              placeholder={'You are a patient senior engineer.\n\n- Explain the trade-off before the answer.\n- Suggest the smallest step that helps.'}
              className={`${FIELD} w-full resize-y px-3 py-2 text-body leading-relaxed`}
              data-persona-text
            />
          ) : (
            <div className="flex min-h-72 flex-col gap-3 rounded-lg bg-text/4 px-3 py-2" data-persona-rendered>
              <PersonaIntroduction companion={edit.companion ?? users[0] ?? companions[0]?.name ?? 'Nova'} tagline={tagline} />
              {text.trim() ? <Markdown text={text} /> : <p className="text-ui text-muted">Nothing written yet.</p>}
            </div>
          )}
          <p id={`${id}-text-hint`} className="flex gap-3 text-meta text-muted">
            <span className="flex-1">Markdown. Write to the companion: “You are…”. What it may do stays in its rules.</span>
            <span className="tabular-nums" data-persona-count>
              {text.length.toLocaleString('en-US')} of {MAX_PERSONA_TEXT.toLocaleString('en-US')}
            </span>
          </p>
        </div>

        {persona && !adapting && users.length > 0 && (
          <p className="text-meta text-muted" data-persona-users>
            {nameList(users)} {users.length === 1 ? 'uses' : 'use'} it and {users.length === 1 ? 'reads' : 'read'} the change with the next message.
          </p>
        )}
        {error && (
          <p className="text-ui text-error" role="alert">
            {error}
          </p>
        )}
        {leaving && <ConfirmDialog title="Discard your changes?" body="What you changed in this persona is not saved." confirmLabel="Discard" danger data={{ 'data-persona-discard': true }} onConfirm={async () => close()} onClose={() => setLeaving(false)} />}
      </div>
    </Dialog>
  );
}
