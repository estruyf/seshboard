import { Bell, BellDot, BellOff, BellRing, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { ATTENTION_CHANNELS, ATTENTION_LABEL, ATTENTION_MODE_LABEL, ATTENTION_MODES, ATTENTION_STATES, NUDGE_MINUTES, withAttentionChannel, type AttentionChannel, type AttentionMode, type AttentionState, type NudgeMinutes } from '@seshboard/protocol/client';
import { setAttentionMode } from '../../state/attentionNav.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { Checkbox } from '../ui/Checkbox.tsx';
import { RadioGroup } from '../ui/Radio.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { StateSquare } from './AttentionLook.tsx';

/** Each mode's card: its icon and its line, as the design says them. */
export const MODE_CARDS: Record<Exclude<AttentionMode, 'custom'>, { icon: LucideIcon; line: string }> = {
  all: { icon: BellRing, line: 'Colours in the list, banners, sounds and the Dock count.' },
  push: { icon: Bell, line: 'Banners, sounds and the Dock count the moment a session waits. No colours in the list.' },
  quiet: { icon: BellDot, line: 'No banners or sounds. Only the Dock count.' },
  pull: { icon: BellOff, line: 'Nothing moves or makes a sound. Colours in the list. You look when you choose.' },
};

/** Custom's icon: no card of its own, but the line under the cards and the title bar's menu show it. */
export const CUSTOM_ICON: LucideIcon = SlidersHorizontal;

/** The line beside "Per state", by mode. */
const HELP: Record<AttentionMode, string> = {
  all: 'All turns on everything for every state.',
  push: 'Push lets every state through, without colours.',
  quiet: 'Quiet keeps only the Dock count.',
  pull: 'Pull keeps everything in the list, in colour.',
  custom: 'Your own choice per state.',
};

/** What each row says after "When a session…". */
const STATE_WORDS: Record<AttentionState, string> = { question: 'asks a question', permission: 'needs your OK', review: 'is ready to review', error: 'stops with an error' };
const CHANNEL_LABEL: Record<AttentionChannel, string> = { colour: 'colour in the list', banner: 'banner', sound: 'sound', badge: 'Dock count' };
const NUDGE_LABEL: Record<NudgeMinutes, string> = { 15: '15 minutes', 30: '30 minutes', 60: '1 hour', 120: '2 hours' };
/** The nudge's time when it is turned on without one picked. */
const DEFAULT_NUDGE: NudgeMinutes = 60;

/**
 * Settings › Attention: the mode (four cards), the table per state, the waiting time and the nudge. Picking a card
 * writes its table; changing a box after that makes the mode Custom. The waiting time shows in every mode.
 */
export function AttentionSettings() {
  const attention = usePreferences((s) => s.prefs.attention);
  const notificationsOn = usePreferences((s) => s.prefs.notifications.enabled);
  const update = usePreferences((s) => s.update);
  const pull = attention.mode === 'pull';
  const setChannel = (state: AttentionState, channel: AttentionChannel, on: boolean) => update({ attention: withAttentionChannel(attention, state, channel, on) });
  const off = [!notificationsOn && 'Notifications are off below, so no banner shows.'].filter(Boolean);

  return (
    <div className="@container grid gap-6" data-attention-settings={attention.mode}>
      <div className="grid gap-2.5">
        <RadioGroup label="Mode" className="grid grid-cols-2 gap-3 @min-[760px]:grid-cols-4">
          {ATTENTION_MODES.map((mode) => {
            const { icon: Icon, line } = MODE_CARDS[mode];
            const on = attention.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on || (attention.mode === 'custom' && mode === ATTENTION_MODES[0]) ? 0 : -1}
                onClick={() => setAttentionMode(mode)}
                className={`grid content-start gap-1.5 rounded-xl border bg-card px-4 py-3.5 text-left ${on ? 'border-text ring-1 ring-text ring-inset' : 'border-border hover:border-faint'}`}
                data-attention-mode-card={mode}
              >
                <span className="flex items-center gap-2 text-title font-semibold">
                  <Icon size={16} aria-hidden />
                  {ATTENTION_MODE_LABEL[mode]}
                </span>
                <span className="text-ui leading-relaxed text-muted">{line}</span>
              </button>
            );
          })}
        </RadioGroup>
        {/* Custom is not a card to pick: it shows as the chosen one, under the four, only while the table is your own. */}
        {attention.mode === 'custom' && (
          <div className="flex items-start gap-3 rounded-xl border border-text bg-card px-4 py-3.5 ring-1 ring-text ring-inset" role="status" data-attention-custom>
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-text/8">
              <CUSTOM_ICON size={15} aria-hidden />
            </span>
            <span className="grid min-w-0 gap-0.5">
              <span className="text-title font-semibold text-text">{ATTENTION_MODE_LABEL.custom}</span>
              <span className="text-ui leading-relaxed text-muted">Your own choice per state, in the table below. Pick a mode above to start again from it.</span>
            </span>
          </div>
        )}
        <p className="text-ui text-muted">Without colours, a waiting session looks as it always did. The waiting time shows in every mode.</p>
      </div>

      <section className="grid gap-2.5" aria-labelledby="attention-per-state">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 id="attention-per-state" className="text-title font-semibold">
            Per state
          </h2>
          <span className="text-ui text-muted" data-attention-help>
            {HELP[attention.mode]}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-body" data-attention-table>
            <thead>
              <tr className="text-meta text-muted">
                <th scope="col" className="border-b border-border px-2 py-2.5 text-left font-semibold">
                  When a session…
                </th>
                {['Colour in the list', 'Banner', 'Sound', 'Dock count'].map((head) => (
                  <th key={head} scope="col" className="border-b border-border px-2 py-2.5 text-center font-semibold">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ATTENTION_STATES.map((state) => (
                <tr key={state} data-attention-row={state}>
                  <th scope="row" className="border-b border-border px-2 py-2.5 text-left font-semibold">
                    <span className="flex items-center gap-2">
                      <StateSquare state={state} size={22} />
                      {STATE_WORDS[state]}
                    </span>
                  </th>
                  {ATTENTION_CHANNELS.map((channel) => (
                    <td key={channel} className="border-b border-border px-2 py-2.5 text-center">
                      <Checkbox checked={attention.byState[state][channel]} onChange={(on) => setChannel(state, channel, on)} label={`${ATTENTION_LABEL[state]}: ${CHANNEL_LABEL[channel]}`} dataAttrs={{ 'data-attention-box': `${state}:${channel}` }} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {off.length > 0 && <p className="text-meta text-muted">{off.join(' ')}</p>}
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label="Waiting time" data-attention-waiting>
        <div className="flex items-center gap-4 px-4 py-3.5" data-setting-row>
          <span className="min-w-0 flex-1">
            <span className="block text-ui font-semibold text-text">Show how long each session waited</span>
            <span className="block text-meta text-muted">A timer on waiting sessions, and the longest wait first in the list.</span>
          </span>
          <Switch checked={attention.showWaiting} onChange={(showWaiting) => update({ attention: { ...attention, showWaiting } })} label="Show how long each session waited" dataAttrs={{ 'data-attention-show-waiting': true }} />
        </div>
        <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-3.5 ${pull ? 'opacity-60' : ''}`} aria-disabled={pull || undefined} data-setting-row data-attention-nudge-row>
          <span className="min-w-0 flex-1">
            <span className="block text-ui font-semibold text-text">A gentle nudge after a long wait</span>
            <span className="block text-meta text-muted">{pull ? 'Off in Pull.' : 'One quiet banner when a session has waited longer than you set.'}</span>
          </span>
          <span className="text-ui text-muted">after</span>
          <Select<string>
            label="Nudge after"
            value={String(attention.nudgeAfterMinutes ?? DEFAULT_NUDGE)}
            disabled={pull || attention.nudgeAfterMinutes === null}
            options={NUDGE_MINUTES.map((m) => ({ value: String(m), label: NUDGE_LABEL[m] }))}
            onChange={(value) => update({ attention: { ...attention, nudgeAfterMinutes: Number(value) as NudgeMinutes } })}
            className="field h-7 w-30 shrink-0 px-2.5 text-ui outline-none"
            dataAttrs={{ 'data-attention-nudge-after': true }}
          />
          <Switch
            checked={!pull && attention.nudgeAfterMinutes !== null}
            disabled={pull}
            onChange={(on) => update({ attention: { ...attention, nudgeAfterMinutes: on ? DEFAULT_NUDGE : null } })}
            label="A gentle nudge after a long wait"
            dataAttrs={{ 'data-attention-nudge': true }}
          />
        </div>
      </section>
    </div>
  );
}
