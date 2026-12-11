import { useEffect, useState, type ReactNode } from 'react';
import { briefDays, briefRule, briefStatusLine, tokenWords, WEEK_ORDER, WORK_MODE_TEXT, WORK_MODES, type CompanionWork, type NamedCompanion, type WorkLimits } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Row } from './CompanionSettingsRow.tsx';

/** The day buttons' letters and names, Monday first. */
const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * How it works for you, saved as you change it: what you just picked shows until the engine sends it back, so a second
 * click builds on the first (quick clicks on the days never undo each other).
 */
export function useWork(companion: NamedCompanion): { work: CompanionWork; set(next: CompanionWork): void } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [picked, setPicked] = useState<CompanionWork | null>(null);
  const stored = JSON.stringify(companion.work);
  useEffect(() => setPicked(null), [stored]);
  const set = (next: CompanionWork) => {
    if (!client) return;
    setPicked(next);
    void client.call('companions.setWork', { id: companion.id, work: next }).catch((e: Error) => {
      setPicked(null);
      toast(`Could not change how ${companion.name} works: ${e.message}`);
    });
  };
  return { work: picked ?? companion.work, set };
}

/** Whether what is below the three choices is off: On demand greys it out (Brief, Wakes on, Limits and Duties). */
export const workIsOff = (work: Pick<CompanionWork, 'mode'>) => work.mode === 'on-demand';

/** The greyed-out frame under On demand: not interactive, read by nobody's keys. */
export function OffWhileOnDemand({ off, children, hook }: { off: boolean; children: ReactNode; hook: string }) {
  return (
    <div inert={off} aria-disabled={off || undefined} className={`flex flex-col gap-4 ${off ? 'opacity-45' : ''}`} {...{ [`data-${hook}`]: off ? 'off' : 'on' }}>
      {children}
    </div>
  );
}

/**
 * How it works for you (#424, boards 11, 12, 23): On demand, Check in or Proactive as three radio cards, then the brief,
 * the events it wakes on and its limits. Under On demand everything below is greyed out. Each change applies at once.
 */
export function CompanionWorkSettings({ companion, wakesOn }: { companion: NamedCompanion; wakesOn?: ReactNode }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const { work, set } = useWork(companion);
  const off = workIsOff(work);
  const [running, setRunning] = useState(false);
  const runNow = async () => {
    if (!client || running) return;
    setRunning(true);
    try {
      const { held } = await client.call('companions.lookNow', { id: companion.id });
      if (held) toast(`The brief did not run: ${held}`);
    } catch (e) {
      toast(`The brief did not run: ${(e as Error).message}`);
    } finally {
      setRunning(false);
    }
  };
  const days = briefDays(work.brief);
  const toggleDay = (day: number) => {
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
    // At least one day: the last one stays on.
    if (next.length) set({ ...work, brief: briefRule(next, work.brief.time) });
  };
  const last = companion.looks[0] ?? null;
  const status = briefStatusLine({ last: last ? { at: last.at, cards: last.cards, tokens: last.tokens, error: last.error } : null, skip: companion.lookSkip ?? null }, Date.now());
  const skipped = !!companion.lookSkip && (!last || companion.lookSkip.at > last.at);
  return (
    <div className="flex flex-col gap-4" data-companion-work={work.mode}>
      <RadioGroup label="How it works for you" className="grid grid-cols-3 gap-2 @max-[560px]:grid-cols-1">
        {WORK_MODES.map((mode) => (
          <Radio
            key={mode}
            checked={work.mode === mode}
            disabled={mode !== 'on-demand' && !companion.lookAvailable}
            onSelect={() => work.mode !== mode && set({ ...work, mode })}
            className={`h-full w-full rounded-xl p-3 ${work.mode === mode ? 'bg-selected ring-1 ring-accent-ink/60' : 'bg-text/5 hover:bg-border/45'}`}
            dataAttrs={{ 'data-companion-work-mode': mode }}
          >
            <span className="block text-ui font-semibold text-text">{WORK_MODE_TEXT[mode].label}</span>
            <span className="block text-meta text-muted">{WORK_MODE_TEXT[mode].line}</span>
          </Radio>
        ))}
      </RadioGroup>
      {!companion.lookAvailable && (
        <p className="text-meta text-muted" data-companion-work-unavailable>
          Check in and Proactive are not available with {companion.agent} yet.
        </p>
      )}
      {off && (
        <p className="text-meta text-muted" data-companion-work-off-line>
          Brief, wake-ups, limits and duties are off while it works on demand.
        </p>
      )}
      <OffWhileOnDemand off={off} hook="companion-work-details">
        <Row label="Brief" help="A short message with cards for what needs you today." hook="brief">
          <div className="flex flex-wrap items-center gap-1.5" data-companion-brief>
            <span className="text-ui text-muted">Every</span>
            {WEEK_ORDER.map((day) => (
              <Button key={day} variant="quiet" size="sm" selected={days.includes(day)} aria-pressed={days.includes(day)} aria-label={DAY_NAME[day]} data-tooltip={DAY_NAME[day]} onClick={() => toggleDay(day)} className="w-7 justify-center" data-companion-brief-day={day}>
                {DAY_LETTER[day]}
              </Button>
            ))}
            <span className="ml-1 text-ui text-muted">at</span>
            <input type="time" value={work.brief.time} aria-label="Brief at" onChange={(e) => e.target.value && set({ ...work, brief: briefRule(days, e.target.value) })} className={`${FIELD} h-7 px-2 text-ui`} data-companion-brief-time />
          </div>
          <p className={`flex flex-wrap items-center gap-x-2 text-meta ${skipped ? 'text-muted' : 'text-faint'}`} data-companion-brief-status>
            <span>{status}</span>
            <Button variant="quiet" size="sm" disabled={running || companion.looking || !client} aria-busy={running || companion.looking || undefined} onClick={() => void runNow()} data-companion-brief-run>
              {running || companion.looking ? 'Running…' : 'Run it now'}
            </Button>
          </p>
        </Row>
        {wakesOn}
        <LimitsRow companion={companion} limits={work.limits} onChange={(limits) => set({ ...work, limits })} />
      </OffWhileOnDemand>
    </div>
  );
}

/** A small number field that applies once you leave it or press Enter, within its bounds. */
export function NumberField({ value, min, max, label, onCommit, width = 'w-14', hook }: { value: number; min: number; max: number; label: string; onCommit(next: number): void; width?: string; hook?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(text));
    if (!Number.isFinite(n) || text.trim() === '') return setText(String(value));
    const next = Math.min(max, Math.max(min, n));
    setText(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={text}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
      className={`${FIELD} h-6 ${width} px-1.5 text-center text-ui`}
      {...(hook ? { [`data-${hook}`]: value } : {})}
    />
  );
}

/** Limits: quiet hours (and weekends), wake-ups a day and tokens a day, each with what today used. */
function LimitsRow({ companion, limits, onChange }: { companion: NamedCompanion; limits: WorkLimits; onChange(next: WorkLimits): void }) {
  const quiet = limits.quiet ?? { from: '20:00', to: '07:00', weekends: false };
  return (
    <Row label="Limits" hook="limits">
      <div className="flex flex-col gap-3" data-companion-limits>
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Checkbox checked={limits.quiet !== null} onChange={(on) => onChange({ ...limits, quiet: on ? quiet : null })}>
              Quiet hours from
            </Checkbox>
            <input type="time" value={quiet.from} disabled={!limits.quiet} aria-label="Quiet hours from" onChange={(e) => e.target.value && onChange({ ...limits, quiet: { ...quiet, from: e.target.value } })} className={`${FIELD} h-7 px-2 text-ui`} data-companion-quiet-from />
            <span className="text-ui text-muted">to</span>
            <input type="time" value={quiet.to} disabled={!limits.quiet} aria-label="Quiet hours to" onChange={(e) => e.target.value && onChange({ ...limits, quiet: { ...quiet, to: e.target.value } })} className={`${FIELD} h-7 px-2 text-ui`} data-companion-quiet-to />
            <Checkbox checked={quiet.weekends} disabled={!limits.quiet} onChange={(weekends) => onChange({ ...limits, quiet: { ...quiet, weekends } })}>
              And weekends
            </Checkbox>
          </div>
          <p className="text-meta text-muted">Nothing wakes it then. The brief waits for the next allowed time.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-ui text-text">
          <span>Wake-ups: at most</span>
          <NumberField value={limits.wakes} min={1} max={24} label="Wake-ups a day" onCommit={(wakes) => onChange({ ...limits, wakes })} hook="companion-limit-wakes" />
          <span>a day</span>
          <span className="text-meta text-faint" data-companion-used-wakes>
            · used today: {companion.usage.wakes}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5 text-ui text-text">
            <span>Tokens: at most</span>
            <NumberField value={Math.round(limits.tokens / 1000)} min={10} max={2000} label="Thousands of tokens a day" onCommit={(k) => onChange({ ...limits, tokens: k * 1000 })} hook="companion-limit-tokens" />
            <span>k a day</span>
            <span className="text-meta text-faint" data-companion-used-tokens>
              · used today: {tokenWords(companion.usage.tokens).replace(' tokens', '')}
            </span>
          </div>
          <p className="text-meta text-muted">For the brief, wake-ups and duties together. At the limit it waits for the next day and tells you once.</p>
        </div>
      </div>
    </Row>
  );
}
