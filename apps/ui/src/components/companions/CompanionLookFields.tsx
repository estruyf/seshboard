import { useMemo, type ReactNode } from 'react';
import { BODY_LABELS, COMPANION_BODIES, COMPANION_COLOR_NAMES, COMPANION_COLORS, COMPANION_VOICES, VOICE_LABELS, type CompanionAppearance, type CompanionBody, type CompanionColor, type CompanionVoice } from '@seshboard/protocol/client';
import { useDarkMode } from '../../lib/useMedia.ts';
import { sameBodyHint, showsBody } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Select } from '../ui/Select.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';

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

/** The body select, with its hint when another companion has the same body. */
export function BodySelect({ value, onChange, others }: { value: CompanionBody; onChange(body: CompanionBody): void; others: ReadonlyArray<{ name: string; body: CompanionBody }> }) {
  const hint = sameBodyHint(value, others);
  return (
    <span className="flex items-center gap-2">
      <Select label="Body" value={value} options={COMPANION_BODIES.map((b) => ({ value: b, label: BODY_LABELS[b] }))} onChange={onChange} className={SELECT_FIELD} dataAttrs={{ 'data-companion-body': value }} />
      {hint && (
        <span className="text-meta text-muted" data-companion-body-hint>
          {hint}
        </span>
      )}
    </span>
  );
}

export function VoiceSelect({ value, onChange }: { value: CompanionVoice; onChange(voice: CompanionVoice): void }) {
  return <Select label="Voice" value={value} options={COMPANION_VOICES.map((v) => ({ value: v, label: VOICE_LABELS[v] }))} onChange={onChange} className={SELECT_FIELD} dataAttrs={{ 'data-companion-voice': value }} />;
}

/** A select with its name above it, for a row of them. */
function Captioned({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-meta text-muted">{caption}</span>
      {children}
    </div>
  );
}

/**
 * New companion's Look: Playful face or Plain initial, each with a live 32px preview in the chosen colour, then one row of
 * captioned selects: the body (for the face only), the colour and the voice.
 */
export function LookRadios({ name, look, onChange, others, voice, onVoice }: { name: string; look: LookChoice; onChange(look: LookChoice): void; others: ReadonlyArray<{ name: string; body: CompanionBody }>; voice: CompanionVoice; onVoice(voice: CompanionVoice): void }) {
  const preview = (appearance: CompanionAppearance) => ({ name: name.trim() || 'Nova', appearance, body: look.body, color: look.color });
  const hint = showsBody(look.appearance) ? sameBodyHint(look.body, others) : null;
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
      <div className="flex flex-wrap items-end gap-3">
        {showsBody(look.appearance) && (
          <Captioned caption="Body">
            <Select label="Body" value={look.body} options={COMPANION_BODIES.map((b) => ({ value: b, label: BODY_LABELS[b] }))} onChange={(body) => onChange({ ...look, body })} className={SELECT_FIELD} dataAttrs={{ 'data-companion-body': look.body }} />
          </Captioned>
        )}
        <Captioned caption="Colour">
          <ColorSelect value={look.color} onChange={(color) => onChange({ ...look, color })} />
        </Captioned>
        <Captioned caption="Voice">
          <VoiceSelect value={voice} onChange={onVoice} />
        </Captioned>
      </div>
      {hint && (
        <p className="-mt-1.5 text-meta text-muted" data-companion-body-hint>
          {hint}
        </p>
      )}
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
