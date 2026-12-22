import { useMemo, type ReactNode } from 'react';
import { AVATAR_STATES, AVATAR_STATE_WORDS, BODY_LABELS, COMPANION_BODIES, COMPANION_COLOR_NAMES, COMPANION_COLORS, COMPANION_VOICES, VOICE_LABELS, type CompanionAppearance, type CompanionBody, type CompanionColor, type CompanionVoice } from '@seshboard/protocol/client';
import { useDarkMode } from '../../lib/useMedia.ts';
import { sameBodyHint, showsBody } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { ChoiceTile } from '../ui/Choice.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Select } from '../ui/Select.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { CompanionAvatarView } from './CompanionAvatarView.tsx';
import { useCompanionMotionMode } from './useCompanionFace.ts';
import { motionClasses } from './companionMotion.ts';

/** A select in a form, boxed like Settings' other fields (`field`), as wide as its choice. */
export const SELECT_FIELD = `${FIELD} h-7 w-fit shrink-0 px-2.5 text-ui`;

/** How a companion looks, as New companion and Settings › Companions edit it. */
export interface LookChoice {
  appearance: CompanionAppearance;
  body: CompanionBody;
  color: CompanionColor;
}

/** The other companions (all of them but `selfId`), for the body hint. */
export function useOtherBodies(selfId: string | null) {
  const companions = useCompanions((s) => s.companions);
  return useMemo(() => companions.filter((c) => c.id !== selfId).map((c) => ({ name: c.name, body: c.body })), [companions, selfId]);
}

/** The colour select: each colour with a swatch, in this window's mode. */
export function ColorSelect({ value, onChange, dataAttrs }: { value: CompanionColor; onChange(color: CompanionColor): void; dataAttrs?: Record<`data-${string}`, string | boolean | undefined> }) {
  const dark = useDarkMode();
  const options = COMPANION_COLOR_NAMES.map((c) => ({ value: c, label: COMPANION_COLORS[c].label, icon: <span className="block size-3 rounded-full" style={{ background: COMPANION_COLORS[c][dark ? 'dark' : 'light'] }} aria-hidden /> }));
  return <Select label="Colour" value={value} options={options} onChange={onChange} className={SELECT_FIELD} dataAttrs={{ 'data-companion-color': value, ...dataAttrs }} />;
}

/**
 * The body picker: every body drawn in the colour picked, eight to a row, with the picked one's name under them and a
 * hint when another companion has the same body. A body added in `companionBodies.ts` shows here by itself.
 */
export function BodyPicker({ value, color, onChange, others }: { value: CompanionBody; color: CompanionColor; onChange(body: CompanionBody): void; others: ReadonlyArray<{ name: string; body: CompanionBody }> }) {
  const hint = sameBodyHint(value, others);
  const dark = useDarkMode();
  const mode = useCompanionMotionMode();
  return (
    <div className="flex min-w-0 flex-col gap-1" data-companion-body={value}>
      <RadioGroup label="Body" className="-ml-1 flex max-w-95 flex-wrap gap-1">
        {COMPANION_BODIES.map((b) => (
          <ChoiceTile key={b} value={b} current={value} label={BODY_LABELS[b]} attr="data-companion-body-option" onSelect={onChange}>
            <CompanionAvatar companion={{ name: BODY_LABELS[b], appearance: 'face', body: b, color }} state="default" size={32} labelled={false} />
          </ChoiceTile>
        ))}
      </RadioGroup>
      <p className="text-meta text-muted">
        {BODY_LABELS[value]}
        {hint && <span data-companion-body-hint> · {hint}</span>}
      </p>
      <details className="text-meta text-muted" data-companion-state-preview>
        <summary className="cursor-pointer">Preview states</summary>
        <div className="flex flex-wrap gap-3 pt-2">
          {AVATAR_STATES.map((state) => (
            <div key={state} className="flex w-20 flex-col items-center gap-1 text-center">
              <CompanionAvatarView companion={{ name: BODY_LABELS[value], appearance: 'face', body: value, color }} state={state} size={64} dark={dark} labelled={false} motion={motionClasses({ mode, hopping: false, loop: state, shake: state === 'error', size: 64 })} />
              <span>{AVATAR_STATE_WORDS[state]}</span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

export function VoiceSelect({ value, onChange }: { value: CompanionVoice; onChange(voice: CompanionVoice): void }) {
  return <Select label="Voice" value={value} options={COMPANION_VOICES.map((v) => ({ value: v, label: VOICE_LABELS[v] }))} onChange={onChange} className={SELECT_FIELD} dataAttrs={{ 'data-companion-voice': value }} />;
}

/** A field with its name above it. */
function Captioned({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-meta text-muted">{caption}</span>
      {children}
    </div>
  );
}

/**
 * New companion's Look: Playful face or Plain initial, each with a live 32px preview in the chosen colour, then the body
 * (for the face only), and one row of captioned selects: the colour and the voice.
 */
export function LookRadios({ name, look, onChange, others, voice, onVoice }: { name: string; look: LookChoice; onChange(look: LookChoice): void; others: ReadonlyArray<{ name: string; body: CompanionBody }>; voice: CompanionVoice; onVoice(voice: CompanionVoice): void }) {
  const preview = (appearance: CompanionAppearance) => ({ name: name.trim() || 'Nova', appearance, body: look.body, color: look.color });
  return (
    <div className="flex flex-col gap-3" data-companion-look-fields>
      <RadioGroup label="Look" className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Radio center checked={look.appearance === 'face'} onSelect={() => onChange({ ...look, appearance: 'face' })} dataAttrs={{ 'data-companion-appearance': 'face' }}>
          <span className="flex items-center gap-2 text-ui">
            <CompanionAvatar companion={preview('face')} state="default" size={32} labelled={false} />
            Playful face
          </span>
        </Radio>
        <Radio center checked={look.appearance === 'initial'} onSelect={() => onChange({ ...look, appearance: 'initial' })} dataAttrs={{ 'data-companion-appearance': 'initial' }}>
          <span className="flex items-center gap-2 text-ui">
            <CompanionAvatar companion={preview('initial')} state="default" size={32} labelled={false} />
            Plain initial
          </span>
        </Radio>
      </RadioGroup>
      {showsBody(look.appearance) && (
        <Captioned caption="Body">
          <BodyPicker value={look.body} color={look.color} onChange={(body) => onChange({ ...look, body })} others={others} />
        </Captioned>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <Captioned caption="Colour">
          <ColorSelect value={look.color} onChange={(color) => onChange({ ...look, color })} />
        </Captioned>
        <Captioned caption="Voice">
          <VoiceSelect value={voice} onChange={onVoice} />
        </Captioned>
      </div>
    </div>
  );
}

/** Settings' Look row: a segmented control. */
export function LookSegments({ value, onChange }: { value: CompanionAppearance; onChange(appearance: CompanionAppearance): void }) {
  return (
    <SegmentedControl
      mode="radio"
      label="Look"
      // The fields beside it are 28px high (`SELECT_FIELD`): md matches them.
      size="md"
      value={value}
      onChange={onChange}
      segments={[
        { value: 'face', label: 'Playful face', data: { 'data-companion-appearance': 'face' } },
        { value: 'initial', label: 'Plain initial', data: { 'data-companion-appearance': 'initial' } },
      ]}
      data-companion-look-segments
    />
  );
}
