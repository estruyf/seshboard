import { Info } from 'lucide-react';
import { usePreferences } from '../../state/preferencesStore.ts';
import { Notice } from '../ui/Notice.tsx';
import { Toggle } from '../ui/Toggle.tsx';

/** Settings › Conversation › Catch-up. */
export function CatchUpSettings() {
  const summaries = usePreferences((s) => s.prefs.catchUpSummaries);
  const folded = usePreferences((s) => s.prefs.catchUpFolded);
  const activitySummaries = usePreferences((s) => s.prefs.activitySummaries);
  const update = usePreferences((s) => s.update);
  return (
    <div className="grid gap-4" data-catchup-settings>
      <Toggle
        label="Write catch-up summaries with the helper model"
        detail="A short briefing above the conversation when a session finishes, and a plain answer to Why? on a permission. The helper model (Claude Haiku by default) reads your prompt, Claude’s last reply and the list of tool calls, never your files, diffs or memory. If Claude Code can’t run, a GitHub Copilot session’s own agent writes it instead."
        checked={summaries}
        attr="data-catchup-summaries"
        onChange={(catchUpSummaries) => update({ catchUpSummaries })}
      />
      <Toggle
        label="Show catch-ups folded"
        detail="A finished session shows the one-line strip instead of the full briefing. Press Space to open it. A turn that stopped with an error still opens in full."
        checked={folded}
        disabled={!summaries}
        attr="data-catchup-folded"
        onChange={(catchUpFolded) => update({ catchUpFolded })}
      />
      <Toggle
        label="Write the day in short with the helper model"
        detail="A few lines on what you did each day, on Activity and Home. The helper model (Claude Haiku by default) reads session titles, the catch-ups and your prompts, never your files. Off, you see the numbers and the list only."
        checked={activitySummaries}
        attr="data-activity-summaries"
        onChange={(value) => update({ activitySummaries: value })}
      />
      <Notice tone="info" icon={<Info size={13} aria-hidden />}>
        Each summary uses a few thousand tokens of the helper model (Claude Haiku by default). They count toward its plan and show in Usage as Catch-up summaries.
      </Notice>
    </div>
  );
}
