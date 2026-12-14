import { useEffect, useMemo, useState } from 'react';
import { FIELD } from '../ui/fieldStyles.ts';
import { Select } from '../ui/Select.tsx';
import { helperModelOf, helperModelOptions, helperModelValue } from '../../lib/helperModel.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { loadFitProfiles, useTriggersCopy } from '../../state/triggersCopyStore.ts';

/** Settings › Conversation › Helper model. */
export function HelperModelSettings() {
  const choice = usePreferences((s) => s.prefs.helperModel);
  const update = usePreferences((s) => s.update);
  const profiles = useTriggersCopy((s) => s.fitProfiles);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadFitProfiles(true).catch(() => setFailed(true));
  }, []);
  const options = useMemo(() => helperModelOptions(profiles ?? [], choice), [profiles, choice]);
  return (
    <div className="flex items-center justify-between gap-4" data-setting-row data-helper-model-setting>
      <span>
        <span className="block text-ui">Model for helper answers</span>
        <span className="block text-meta text-muted">
          {failed
            ? 'The models of your other profiles could not be read.'
            : !profiles
              ? 'Loading the models of your other profiles…'
              : options.length === 1
                ? profiles.some((p) => p.provider !== 'claude' && !p.unavailable)
                  ? 'The models of your other profiles could not be read. Try again in a moment.'
                  : 'Add a GitHub Copilot profile in Settings › Profiles to pick one of its models here.'
                : 'Catch-ups, commit messages, the day in short and Auto model. What they read, such as your prompt and parts of the transcript, goes to the picked provider instead of Claude, and its tokens count there. If it fails, Haiku writes them.'}
        </span>
      </span>
      <Select<string>
        label="Model for helper answers"
        className={`${FIELD} h-7 px-2 text-ui`}
        value={helperModelValue(choice)}
        onChange={(value) => update({ helperModel: helperModelOf(value) })}
        options={options}
        disabled={!profiles && !failed && !choice}
        dataAttrs={{ 'data-helper-model': true }}
      />
    </div>
  );
}
