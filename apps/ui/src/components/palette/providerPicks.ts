import { menuChoices, providerEffortLevels, PROVIDER_NAMES, type Effort, type ModelOption, type PermissionMode, type ProviderInfo, type SessionHostInfo } from '@seshboard/protocol/client';
import { MODE_LABEL, offeredModes } from '../../lib/modes.ts';
import { EFFORT_LABEL, EFFORTS } from '../newSession/route.ts';

/*
 * The palette's Change model, effort and permission mode for another provider's session: its own lists, as its chips
 * under the message box (`ProviderSessionControls`). Pure, with tests.
 */

type Host = Pick<SessionHostInfo, 'model' | 'effort' | 'permissionMode'>;
type Model = Pick<ModelOption, 'value' | 'displayName' | 'efforts'> & { description?: string; supportsEffort?: boolean; hidden?: true };

export interface ProviderPick {
  value: string;
  title: string;
  detail?: string;
  current: boolean;
}

/** The efforts the session's model takes, or null when it takes none (or the list isn't in yet). */
export const providerSessionEfforts = (info: Pick<ProviderInfo, 'supports'> | undefined, models: readonly Model[], model: string | null | undefined): readonly Effort[] | null =>
  info ? providerEffortLevels(info, models as Parameters<typeof providerEffortLevels>[1], model ?? null, EFFORTS) : null;

export function providerPicks(list: 'model' | 'effort' | 'mode', info: ProviderInfo | undefined, models: readonly Model[], host: Host): ProviderPick[] {
  if (list === 'model') {
    const current = host.model ?? '';
    return [
      { value: '', title: 'Default model', detail: info ? `What ${PROVIDER_NAMES[info.id]} picks` : undefined, current: current === '' },
      ...menuChoices(models, current).map((m) => ({ value: m.value, title: m.displayName, detail: m.description || undefined, current: m.value === current })),
    ];
  }
  if (list === 'effort') {
    const levels = providerSessionEfforts(info, models, host.model);
    if (!levels) return [];
    return [
      { value: '', title: 'Default', detail: 'The model’s own level', current: !host.effort },
      ...levels.map((e) => ({ value: e, title: EFFORT_LABEL[e], current: host.effort === e })),
    ];
  }
  const own = info?.modes ?? [];
  return offeredModes(own, host.permissionMode).map((value: PermissionMode) => {
    const mode = own.find((m) => m.value === value);
    return { value, title: mode?.label ?? MODE_LABEL[value], detail: mode?.description, current: value === host.permissionMode };
  });
}
