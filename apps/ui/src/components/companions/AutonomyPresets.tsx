import { AUTONOMY_PRESET_TEXT, AUTONOMY_PRESETS, presetChanges, type AutonomyPreset, type CompanionRule } from '@seshboard/protocol/client';
import { useState } from 'react';
import type { EngineClient } from '../../engine/connection.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';

/**
 * Applies a preset to a companion through `companions.setRule`, one call after another, so the rules end as the
 * preset's whatever they were before (`presetChanges`).
 */
export async function applyPreset(client: EngineClient, id: string, rules: readonly Pick<CompanionRule, 'projectRoot' | 'tool' | 'choice'>[], preset: AutonomyPreset): Promise<void> {
  for (const change of presetChanges(rules, preset)) await client.call('companions.setRule', { id, ...change });
}

/**
 * Applies a preset to a saved companion from Settings: the preset being applied (`pending`, null when none) and the
 * function that applies one. A second pick while one applies is ignored; a failure is told in a toast.
 */
export function usePresetApply(companion: { id: string; name: string; rules: readonly Pick<CompanionRule, 'projectRoot' | 'tool' | 'choice'>[] }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [pending, setPending] = useState<AutonomyPreset | null>(null);
  const apply = async (preset: AutonomyPreset) => {
    if (!client || pending) return;
    setPending(preset);
    try {
      await applyPreset(client, companion.id, companion.rules, preset);
    } catch (e) {
      toast(`Could not change ${companion.name}'s rules: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPending(null);
    }
  };
  return { pending, apply };
}

/**
 * How much on its own (New companion's last step, and over the Rules in Settings): the three presets as radio cards,
 * each with its line. `value` is `custom` when the rules match none, and then none is picked.
 */
export function AutonomyPicker({ value, onChange, disabled, hook }: { value: AutonomyPreset | 'custom'; onChange(preset: AutonomyPreset): void; disabled?: boolean; hook: string }) {
  return (
    <RadioGroup label="How much on its own" className="flex flex-col gap-1">
      {AUTONOMY_PRESETS.map((preset, i) => (
        <Radio
          key={preset}
          checked={value === preset}
          tabbable={value === 'custom' && i === 0}
          disabled={disabled}
          onSelect={() => onChange(preset)}
          className={`w-full rounded-lg px-2.5 py-2 ${value === preset ? 'bg-selected' : 'hover:bg-border/45'}`}
          dataAttrs={{ [`data-${hook}`]: preset }}
        >
          <span className="block text-ui font-medium text-text">{AUTONOMY_PRESET_TEXT[preset].label}</span>
          <span className="block text-meta text-muted">{AUTONOMY_PRESET_TEXT[preset].line}</span>
        </Radio>
      ))}
    </RadioGroup>
  );
}

/** What no preset or rule changes, under the presets. */
export function AutonomyLimits({ later }: { later?: boolean }) {
  return (
    <p className="text-meta text-muted" data-companion-autonomy-limits>
      Allowed shell commands follow its chat’s mode, which you set in its composer (Auto or Ask first). A command that reaches outside its projects, deleting automation and cleaning up worktrees always ask. It never starts a session that bypasses permission prompts.
      {later ? ' You can change this later under Rules in Settings › Companions.' : ''}
    </p>
  );
}
