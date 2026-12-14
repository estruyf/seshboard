import { Cpu, Sparkles, WandSparkles, Zap, ZapOff } from 'lucide-react';
import { AUTO_MODEL } from '@seshboard/protocol/client';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { PROVIDER_NAMES, type ClaudeProfile, type Effort, type PermissionMode, type ProviderMode } from '@seshboard/protocol/client';
import { PROVIDER_ICONS } from '../providers/ProviderMark.tsx';
import type { FastModeFace } from '../../lib/fastMode.ts';
import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import { MODE_CHOICES, MODE_DOT, MODE_LABEL } from '../../lib/modes.ts';
import { useProviders, useStartableProfiles } from '../../state/providersStore.ts';
import { providerCanStart, startLabel } from '../providers/startable.ts';
import type { BoxChoiceUse } from '../../state/pipelines.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { CHOICE_PILL, ChoiceMenu, type Choice, type ChoiceAction } from '../newSession/ChoiceMenu.tsx';
import { EFFORT_LABEL, EFFORTS, MODE_DESCRIPTION } from '../newSession/route.ts';
import { PROFILE_DOT, PROFILE_TEXT } from '../profiles/ProfileBadge.tsx';
import { byTool } from '../newSession/providerSwitch.ts';
import { chipShape, effortBars, FOOTER_LEVELS, footerLevel, MODE_SHORT, modelFamily, shortModelName, type FooterLevel } from './chipFaces.ts';
import { TrayContext } from './ComposerTray.tsx';
import { composerSummary } from './minimalComposer.ts';
import { FoldedChip, type FoldedSection } from './FoldedChip.tsx';
import { foldedFace, foldedLabel } from './trayFold.ts';

/** Test hooks: each chip gets `data-<name>-select` and its menu `data-menu="<name>"`. */
export interface ChipNames {
  profile: string;
  model: string;
  effort: string;
  mode: string;
}

const NEW_SESSION_NAMES: ChipNames = { profile: 'profile', model: 'model', effort: 'effort', mode: 'mode' };

export interface ComposerChipRowProps {
  /**
   * The profile, which also says who runs it: a profile of another provider (GitHub Copilot) shows that provider's mark.
   * Without `onChange` it can't change (a running session keeps its profile): the menu shows it and links to Settings.
   */
  profile: { value: string; onChange?(id: string): void; labelFor?(profile: ClaudeProfile): string } | null;
  /**
   * `auto`: a session on the model Auto picked ("Sonnet", or "Default model" when picking failed); the chip reads
   * "Auto · Sonnet". `actions` go under the models (the session's "Why Auto picked Sonnet").
   * `fallback`: the model the last turn ran on when that was the fallback model ("Sonnet"); the chip reads "Opus → Sonnet".
   */
  model: { value: string; label: string; choices: Array<Choice<string>>; onChange(model: string): void; auto?: string | null; actions?: ChoiceAction[]; fallback?: string | null };
  /**
   * Null when the model has no effort setting. `levels`: the ones the model takes (another provider's model says);
   * every level otherwise. `defaultDescription`: what Default means, in its provider's words. `ultrathink`: a Claude Code
   * session's "Ultrathink this turn", which adds the word to the next message only; `armed` while it will.
   */
  effort: { value: Effort | ''; onChange(effort: Effort | ''): void; levels?: readonly Effort[]; defaultDescription?: string; ultrathink?: { armed: boolean; onToggle(): void } } | null;
  /** The fast mode toggle of a running session on a model that has it. Stays a chip of its own in a folded tray. */
  fast?: { face: FastModeFace; onToggle(on: boolean): void } | null;
  /**
   * The permission mode. `choices`: the modes another provider has, in its words (Copilot's); without them,
   * Claude Code's. Null when there is no mode to pick.
   */
  mode: { value: PermissionMode; onChange(mode: PermissionMode): void; choices?: readonly ProviderMode[] } | null;
  disabled?: boolean;
  names?: ChipNames;
  /**
   * New session with a pipeline picked in Run as: the model, effort and mode apply only to the steps that don't set
   * their own. A chip no step uses is dimmed (still usable); each says why in its tooltip.
   */
  pipeline?: Record<'model' | 'effort' | 'permissionMode', BoxChoiceUse> | null;
  /**
   * What goes before the chips and never shrinks or folds: a session on another computer puts that computer's chip
   * and its profile there. The levels are measured in the room it leaves.
   */
  lead?: ReactNode;
}

/** Auto's wand, in the accent: always with the model chip's "Auto", since the permission mode can read "Auto" too. */
export const AutoWand = ({ size = 13 }: { size?: number }) => <WandSparkles size={size} className="shrink-0 text-accent-ink" aria-hidden />;

/** A chip's tooltip with what a picked pipeline does with it. */
const withNote = (title: string, use: BoxChoiceUse | undefined) => (use ? `${title}. ${use.note}` : title);

/** Three bars that fill with the effort level; above High they turn to the accent. */
function EffortBars({ effort }: { effort: Effort | '' }) {
  const { filled, strong, faint } = effortBars(effort);
  return (
    <span aria-hidden className={`flex h-3 shrink-0 items-end gap-[1.5px] ${strong ? 'text-accent-ink' : ''}`}>
      {[5, 8, 11].map((height, i) => (
        <span key={height} className={`w-[2.5px] rounded-[1px] ${i < filled ? 'bg-current' : faint && i === 0 ? 'bg-current/60' : 'bg-current/25'}`} style={{ height }} />
      ))}
    </span>
  );
}

const Dot = ({ className }: { className: string }) => <span aria-hidden className={`size-2 shrink-0 rounded-full ${className}`} />;

/**
 * The message box's chip row, the same in a session, in New session and in the palette's prompt step:
 * profile · model · effort · permission mode as quiet buttons that show only the value ("Personal",
 * "Opus 4.5", "Medium", "Auto"), each opening its menu below it, or above it when there is no room below. The
 * profile chip shows only with more than one profile, like the profile badges elsewhere. In a folded tray
 * (`TrayContext`), model, effort and mode are one chip (`FoldedChip`).
 *
 * When the row runs out of room it steps through fixed levels (`footerLevel`) rather than cutting words:
 * a hidden copy of the row at every level is measured against the room the footer leaves.
 */
export function ComposerChipRow({ profile, model, effort, fast, mode, disabled, names = NEW_SESSION_NAMES, pipeline, lead }: ComposerChipRowProps) {
  // Only profiles that can start a session (not a read-only provider's), and the one it has.
  const profiles = useStartableProfiles(profile?.value);
  const catalog = useProviders((s) => s.providers);
  const current = profile ? profiles.find((p) => p.id === profile.value) : undefined;
  const fixed = !profile?.onChange;
  // A mode set elsewhere (bypass, say) is listed too, so the checked one is always there.
  const modes = mode ? [...new Set([...(mode.choices ? mode.choices.map((c) => c.value) : MODE_CHOICES), mode.value])] : [];
  const modeChoice = (m: PermissionMode) => mode?.choices?.find((c) => c.value === m);
  const modeShort = mode ? (modeChoice(mode.value)?.label ?? MODE_SHORT[mode.value]) : '';
  const [level, setLevel] = useState<FooterLevel>(0);
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const leadRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const copies = measureRef.current;
    if (!row || !copies) return;
    // The lead and the gap after it are taken out of the room the chips have.
    const leadWidth = () => (leadRef.current ? leadRef.current.getBoundingClientRect().width + 2 : 0);
    const measure = () => setLevel(footerLevel(row.getBoundingClientRect().width - leadWidth(), [...copies.children].map((copy) => copy.getBoundingClientRect().width)));
    measure();
    // The row follows the window; each copy follows its own content (another model, a font that loaded).
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    if (leadRef.current) observer.observe(leadRef.current);
    for (const copy of copies.children) observer.observe(copy);
    return () => observer.disconnect();
  }, []);

  const modelName = shortModelName(model.label);
  const effortLabel = effort ? (effort.value ? EFFORT_LABEL[effort.value] : 'Default effort') : '';
  const ultrathink = effort?.ultrathink;
  /** The effort menu's one-turn option: it says what it does now, so it reads the same as the chip's state. */
  const ultrathinkAction: ChoiceAction[] | undefined = ultrathink
    ? [
        {
          label: 'Ultrathink this turn',
          checked: ultrathink.armed,
          data: { 'data-ultrathink-toggle': ultrathink.armed ? 'on' : 'off', 'data-tooltip': 'The next message runs at xhigh effort, then it goes back' },
          onSelect: ultrathink.onToggle,
        },
      ]
    : undefined;
  const modeDot = mode ? (MODE_DOT[mode.value] ?? 'bg-faint') : 'bg-faint';
  const effortChoices: Array<Choice<Effort | ''>> = effort ? [{ value: '', label: 'Default', description: effort.defaultDescription ?? 'What Claude Code would pick' }, ...(effort.levels ?? EFFORTS).map((e) => ({ value: e, label: EFFORT_LABEL[e] }))] : [];
  const modeChoices: Array<Choice<PermissionMode>> = modes.map((m) => ({ value: m, label: modeChoice(m)?.label ?? MODE_LABEL[m], description: modeChoice(m)?.description ?? MODE_DESCRIPTION[m], dot: MODE_DOT[m] ?? 'bg-faint' }));
  // In a tray too narrow for every chip, model, effort and mode are one chip (the profile keeps its own).
  const tray = useContext(TrayContext);
  // Minimal mode: the box shows these chips as one line ("Sonnet 5.5 · Auto · Work"). The profile only counts with several.
  const summary = composerSummary({ model: modelName, mode: modeShort, profile: profile && profiles.length > 1 ? (current?.name ?? null) : null });
  const onSummary = tray.onSummary;
  useEffect(() => onSummary?.(summary), [onSummary, summary]);

  /** Each chip's face at a level: what the real chip shows, and what the hidden copies measure. */
  const chips: Array<{ key: string; face(level: FooterLevel): ReactNode; menu(face: ReactNode): ReactNode }> = [];
  if (profile && profiles.length > 1) {
    const profileName = current?.name ?? 'Profile';
    const mixed = new Set(profiles.map((p) => p.provider)).size > 1;
    chips.push({
      key: 'profile',
      face: (l) => {
        const Icon = current ? PROVIDER_ICONS[current.provider] : null;
        return (
          <>
            {/* The tool's mark in the profile's colour says both whose it is and which profile, so it needs no dot. */}
            {Icon ? <Icon size={13} aria-hidden className={`shrink-0 ${PROFILE_TEXT[current!.color]}`} data-chip-provider={current!.provider} /> : <Dot className="bg-faint" />}
            {chipShape(l).profileName && <span>{profileName}</span>}
          </>
        );
      },
      menu: (face) => (
        <ChoiceMenu
          name={names.profile}
          value={profile.value}
          onChange={(id) => profile.onChange?.(id)}
          disabled={disabled && !fixed}
          label={`Profile: ${profileName}${current && current.provider !== 'claude' ? ` (${PROVIDER_NAMES[current.provider]})` : ''}`}
          title={`Profile: ${profileName}${current && current.provider !== 'claude' ? `, runs with ${PROVIDER_NAMES[current.provider]}` : ''}${current?.account?.email ? ` · signed in as ${current.account.email}` : ''}${fixed ? '. A session keeps its profile; a new one can use another.' : ''}`}
          heading="Profile"
          placement="auto"
          choices={byTool(profiles).map((p) => ({
            value: p.id,
            // One that can't start (a stale project default) stays listed while picked, marked read-only.
            label: providerCanStart(p.provider, catalog) ? (profile.labelFor?.(p) ?? p.name) : startLabel(p, catalog),
            // Another provider's profile says who runs it; a Claude Code one, its account.
            description: p.provider !== 'claude' ? PROVIDER_NAMES[p.provider] : (p.account?.email ?? undefined),
            dot: PROFILE_DOT[p.color],
            disabled: fixed && p.id !== profile.value,
            // Headers by tool, only once profiles use more than one.
            ...(mixed ? { group: PROVIDER_NAMES[p.provider] } : {}),
          }))}
          actions={[
            fixed
              ? { label: 'Manage profiles…', onSelect: () => useSessions.getState().openSettings('profiles'), data: { 'data-manage-profiles': true } }
              : { label: 'Add profile…', onSelect: () => useSessions.getState().openSettings('profiles'), data: { 'data-add-profile-from-menu': true } },
          ]}
          width={260}
        >
          {face}
        </ChoiceMenu>
      ),
    });
  }
  const autoPicked = model.auto ?? null;
  const isAuto = autoPicked !== null || model.value === AUTO_MODEL;
  const ranOn = model.fallback ?? null;
  const modelTitle = autoPicked !== null ? `Model: Auto picked ${autoPicked}` : ranOn !== null ? `Model: ${model.label}. The last turn ran on ${ranOn}: ${model.label} was busy or unavailable` : `Model: ${model.label}`;
  chips.push({
    key: 'model',
    face: (l) =>
      isAuto ? (
        <>
          <AutoWand />
          {chipShape(l).autoWord && <span>Auto</span>}
          {autoPicked !== null && (
            <>
              {chipShape(l).autoWord && (
                <span aria-hidden className="text-faint">
                  ·
                </span>
              )}
              <span className="font-semibold text-text">{chipShape(l).modelVersion ? shortModelName(autoPicked) : modelFamily(autoPicked)}</span>
            </>
          )}
        </>
      ) : (
        <>
          <Cpu size={13} className="shrink-0" aria-hidden />
          <span>{chipShape(l).modelVersion ? modelName : modelFamily(model.label)}</span>
          {ranOn !== null && (
            <>
              <span aria-hidden className="text-faint" data-model-fallback-arrow>
                →
              </span>
              <span className="font-semibold text-text" data-model-fallback={ranOn}>
                {chipShape(l).modelVersion ? shortModelName(ranOn) : modelFamily(ranOn)}
              </span>
            </>
          )}
        </>
      ),
    menu: (face) => (
      <ChoiceMenu
        name={names.model}
        value={model.value}
        onChange={model.onChange}
        disabled={disabled}
        label={modelTitle}
        title={withNote(modelTitle, pipeline?.model)}
        heading="Model"
        placement="auto"
        choices={model.choices}
        actions={model.actions}
        width={isAuto || model.choices.some((c) => c.value === AUTO_MODEL) ? 300 : 260}
      >
        {face}
      </ChoiceMenu>
    ),
  });
  if (fast) {
    const { look, label, next, tooltip } = fast.face;
    chips.push({
      key: 'fast',
      // On: filled in the accent. Paused: filled but gray. Off is the quiet chip, and it can't serve when struck through.
      face: () => (look === 'blocked' ? <ZapOff size={13} className="shrink-0" aria-hidden /> : <Zap size={13} className={`shrink-0 ${look === 'on' ? 'fill-current text-accent-ink' : look === 'cooldown' ? 'fill-current text-faint' : ''}`} aria-hidden />),
      menu: (face) => (
        <button type="button" className={CHOICE_PILL} disabled={disabled} aria-label={label} aria-pressed={!next} data-tooltip={tooltip} data-fast-toggle={look} onClick={() => fast.onToggle(next)}>
          {face}
        </button>
      ),
    });
  }
  if (effort) {
    chips.push({
      key: 'effort',
      face: (l) => (
        <>
          {ultrathink?.armed ? <Sparkles size={13} className="shrink-0 text-accent-ink" aria-hidden data-ultrathink-armed /> : <EffortBars effort={effort.value} />}
          {chipShape(l).effortLabel && (ultrathink?.armed ? <span className="ultrathink-word font-semibold">Ultrathink</span> : <span>{effortLabel}</span>)}
        </>
      ),
      menu: (face) => (
        <ChoiceMenu
          name={names.effort}
          value={effort.value}
          onChange={effort.onChange}
          disabled={disabled}
          label={`Effort: ${effortLabel}${ultrathink?.armed ? ', ultrathink for the next message' : ''}`}
          title={withNote(`Effort: ${effortLabel}${ultrathink?.armed ? '. The next message runs at xhigh with ultrathink.' : ''}`, pipeline?.effort)}
          heading="Effort"
          placement="auto"
          choices={effortChoices}
          actions={ultrathinkAction}
          width={ultrathink ? 230 : 200}
        >
          {face}
        </ChoiceMenu>
      ),
    });
  }
  if (mode) chips.push({
    key: 'mode',
    face: (l) => (
      <>
        <Dot className={modeDot} />
        {chipShape(l).modeLabel && <span>{modeShort}</span>}
      </>
    ),
    menu: (face) => (
      <ChoiceMenu
        name={names.mode}
        value={mode.value}
        onChange={mode.onChange}
        disabled={disabled}
        label={`Permission mode: ${modeShort}`}
        title={withNote(`Permission mode: ${modeShort} (${formatKeys(keysFor('mode.cycle'))} in the message box)`, pipeline?.permissionMode)}
        heading="Permissions"
        placement="auto"
        choices={modeChoices}
        width={280}
      >
        {face}
      </ChoiceMenu>
    ),
  });

  const dimmed = (key: string) => {
    const use = key === 'model' ? pipeline?.model : key === 'effort' ? pipeline?.effort : key === 'mode' ? pipeline?.permissionMode : undefined;
    return use?.dim ?? false;
  };

  const modelShown = autoPicked !== null ? `Auto · ${shortModelName(autoPicked)}` : isAuto ? 'Auto' : ranOn !== null ? `${modelName} → ${shortModelName(ranOn)}` : modelName;
  const sections: FoldedSection[] = [
    { key: 'model', heading: 'Model', shown: modelShown, value: model.value, choices: model.choices, onChange: model.onChange, actions: model.actions, name: names.model },
    ...(effort ? [{ key: 'effort' as const, heading: 'Effort', shown: ultrathink?.armed ? `${effortLabel} + ultrathink` : effortLabel, value: effort.value, choices: effortChoices, onChange: (v: string) => effort.onChange(v as Effort | ''), actions: ultrathinkAction, name: names.effort }] : []),
    ...(mode ? [{ key: 'mode' as const, heading: 'Mode', shown: modeShort, value: mode.value, choices: modeChoices, onChange: (v: string) => mode.onChange(v as PermissionMode), name: names.mode }] : []),
  ];
  const shownChips = tray.folded ? chips.filter((chip) => chip.key === 'profile' || chip.key === 'fast') : chips;

  return (
    <div ref={rowRef} className="relative flex min-w-0 flex-1 items-center gap-0.5" data-composer-chips data-chip-level={level}>
      {lead && (
        <div ref={leadRef} className="flex shrink-0 items-center gap-0.5" data-composer-chips-lead>
          {lead}
        </div>
      )}
      {shownChips.map((chip) => (
        <div
          key={chip.key}
          className={`shrink-0 transition-opacity ${dimmed(chip.key) ? 'opacity-50 hover:opacity-100 focus-within:opacity-100' : ''}`}
          data-chip={chip.key}
          data-chip-dimmed={dimmed(chip.key) || undefined}
          {...(chip.key === 'model' ? { 'data-model-chip': isAuto ? 'auto' : model.value || 'default' } : {})}
        >
          {chip.menu(chip.face(level))}
        </div>
      ))}
      {tray.folded && (
        <div className="min-w-0" data-chip="folded" {...{ 'data-model-chip': isAuto ? 'auto' : model.value || 'default' }}>
          <FoldedChip
            sections={sections}
            face={foldedFace(sections.map((s) => s.shown))}
            label={foldedLabel({ model: modelShown, effort: sections.find((s) => s.key === 'effort')?.shown, mode: sections.find((s) => s.key === 'mode')?.shown })}
            disabled={disabled}
            tools={tray.tools}
            usage={tray.usage}
          />
        </div>
      )}
      {/* The row at every level, out of sight and out of the way of clicks, screen readers and the layout around it. */}
      <div ref={measureRef} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 size-0 overflow-hidden">
        {FOOTER_LEVELS.map((l) => (
          <div key={l} className="flex w-max gap-0.5">
            {chips.map((chip) => (
              <span key={chip.key} className={CHOICE_PILL}>
                {chip.face(l)}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
