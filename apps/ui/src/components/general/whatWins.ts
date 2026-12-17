import { AUTO_MODEL, inheritedDefault, type ModelOption, type Preferences, type ProfileDefaults, type ProjectDefaults } from '@seshboard/protocol/client';
import { effectiveModel, modelLabel } from '../../lib/autoModel.ts';
import { globalModeLabel, MODE_LABEL } from '../../lib/modes.ts';
import { EFFORT_LABEL } from '../newSession/route.ts';

/** Settings › New sessions › What wins: which level decides what a new session starts on. Pure, see the test. */

type Field = 'model' | 'effort' | 'permissionMode' | 'fallbackModel';

/** Where a session's value comes from; `agent` is Claude Code's (or the provider's) own default, as no level sets one. */
export type WinningLevel = 'project' | 'profile' | 'seshboard' | 'agent';

export interface WinsRow {
  field: Field;
  label: string;
  /** What each level sets, in words; null where it sets nothing. */
  seshboard: string | null;
  profile: string | null;
  project: string | null;
  /** What the session starts on, and the level that says so. */
  result: string;
  from: WinningLevel;
}

const LABEL: Record<Field, string> = { model: 'Model', effort: 'Effort', permissionMode: 'Permission mode', fallbackModel: 'Fallback model' };

const NOTHING = { model: null, effort: null, permissionMode: null, fallbackModel: null };

/** The project's flag per field that follows Seshboard's value instead of the profile's. */
const SKIPS = { model: 'globalModel', effort: 'globalEffort', permissionMode: 'globalPermissionMode', fallbackModel: 'globalFallbackModel' } as const;

export interface WinsInput {
  prefs: Pick<Preferences, 'newSessionModel' | 'newSessionEffort' | 'newSessionMode' | 'newSessionFallbackModel' | 'autoModel'>;
  project: Partial<ProjectDefaults> | null;
  profile: Partial<ProfileDefaults> | null;
  models: readonly ModelOption[];
  /** The profile's provider when it isn't Claude Code: its short name and its own models (empty until it has said). */
  provider: { name: string; models: readonly Pick<ModelOption, 'value' | 'displayName'>[] } | null;
}

export function whatWins({ prefs, project, profile, models, provider }: WinsInput): WinsRow[] {
  const auto = prefs.autoModel.enabled;
  const model = (value: string) => {
    if (provider) return provider.models.find((m) => m.value === value)?.displayName ?? value;
    return value === AUTO_MODEL && !auto ? 'Auto (off)' : modelLabel(models, value);
  };
  const words: Record<Field, (value: string) => string> = {
    model,
    effort: (value) => EFFORT_LABEL[value as keyof typeof EFFORT_LABEL] ?? value,
    permissionMode: (value) => MODE_LABEL[value as keyof typeof MODE_LABEL] ?? value,
    fallbackModel: model,
  };
  // The global model, effort and fallback are Claude Code's: another provider never gets them.
  const global: Record<Field, string | null> = {
    model: provider ? null : prefs.newSessionModel || null,
    effort: provider ? null : prefs.newSessionEffort || null,
    permissionMode: prefs.newSessionMode,
    fallbackModel: provider ? null : prefs.newSessionFallbackModel || null,
  };
  const agentDefault = `${provider ? provider.name : 'Claude Code'}'s default`;
  // A provider has no fallback model.
  const fields: Field[] = provider ? ['model', 'effort', 'permissionMode'] : ['model', 'effort', 'permissionMode', 'fallbackModel'];

  return fields.map((field): WinsRow => {
    const own = project?.[field] ?? null;
    const ofProfile = profile?.[field] ?? null;
    let value: string | null = inheritedDefault(field, own ? { ...NOTHING, [field]: own } : { ...NOTHING, [SKIPS[field]]: project?.[SKIPS[field]] }, { ...NOTHING, [field]: ofProfile }) ?? null;
    let from: WinningLevel = value === null ? 'seshboard' : own ? 'project' : 'profile';
    // A model the provider doesn't list (a Claude model saved before the profile changed) is left out when it starts.
    if (field === 'model' && value && provider?.models.length && !provider.models.some((m) => m.value === value)) value = null;
    value ??= global[field];
    // Auto turned off: the session starts on the default model, whoever asked for Auto.
    if (field === 'model' && value && !provider) value = effectiveModel(value, auto) || null;
    if (value === null) from = 'agent';
    const globalWords = field === 'permissionMode' ? globalModeLabel(prefs.newSessionMode) : global[field] ? words[field](global[field]) : null;
    const none = field === 'fallbackModel' ? 'Off' : agentDefault;
    return {
      field,
      label: LABEL[field],
      seshboard: globalWords,
      profile: ofProfile && words[field](ofProfile),
      project: own ? words[field](own) : project?.[SKIPS[field]] ? 'Skips the profile' : null,
      result: value === null ? none : from === 'seshboard' ? globalWords! : words[field](value),
      from,
    };
  });
}

/** Whether a project or a profile sets any of these itself. */
export const setsItsOwn = (defaults: Partial<ProjectDefaults> | Partial<ProfileDefaults> | null | undefined): boolean =>
  !!defaults && (Object.keys(LABEL) as Field[]).some((field) => !!defaults[field]);
