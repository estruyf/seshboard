import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { briefDays, briefRule, briefStatusLine, doingLine, effectiveAct, MAX_TOKENS, MAX_WAKES, namedApart, noLookLine, pickComputer, RULE_TOOL_LABELS, WAKE_EVENT_TEXT, WAKE_EVENTS, wakeRuleNeeds, WEEK_ORDER, WORK_MODE_TEXT, WORK_MODES, type CompanionWork, type NamedCompanion, type RuleTool, type WakeEvent, type WakeSetting, type WorkLimits } from '@seshboard/protocol/client';
import { useComputers } from '../../state/computersStore.ts';
import { useCompanionCards } from '../../state/companionCardsStore.ts';
import { openRow } from '../../state/useRemoteRows.ts';
import { CardButtons } from './CompanionCardView.tsx';
import { Select } from '../ui/Select.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { SELECT_FIELD } from './CompanionLookFields.tsx';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Radio, RadioGroup } from '../ui/Radio.tsx';
import { Row } from './CompanionSettingsRow.tsx';
import { offLine } from './companionSettingsLayout.ts';
import { limitValues, switchLimit, usedToday, type LimitKey, type LimitValues } from './companionLimits.ts';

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

/** Whether the brief and the events are off, as they are On demand. Its duties and limits work in every mode. */
export const workIsOff = (work: Pick<CompanionWork, 'mode'>) => work.mode === 'on-demand';

/** How it works for you as the page edits it: one state for its sections, so two quick changes never undo each other. */
export type WorkState = ReturnType<typeof useWork>;

/**
 * How it works for you (#424, boards 11, 12, 23): On demand, Check in or Proactive as three radio cards, then what the
 * mode switches on: the brief and the events it wakes on. Under On demand those fold to one line. Each change applies at
 * once. Its limits have a section of their own (`CompanionLimits`), since they hold its duties in every mode.
 */
export function CompanionWorkSettings({ companion, state: { work, set } }: { companion: NamedCompanion; state: WorkState }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const off = workIsOff(work);
  const [running, setRunning] = useState(false);
  const runNow = async () => {
    if (!client || running) return;
    setRunning(true);
    try {
      const { held } = await client.call('companions.lookNow', { id: companion.id }, { timeoutMs: Infinity });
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
          {noLookLine(companion.agent)}
        </p>
      )}
      {off ? (
        <div className="empty:hidden" data-companion-work-details="off">
          {companion.lookAvailable && (
            <p className="text-meta text-muted" data-companion-work-off-line>
              {offLine(work)}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4" role="group" aria-label={`What ${WORK_MODE_TEXT[work.mode].label} switches on`} data-companion-work-details="on">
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
          <WakesOnRow companion={companion} work={work} onChange={(events) => set({ ...work, events })} />
        </div>
      )}
      <DidLog companion={companion} />
    </div>
  );
}

/** A small number field that applies once you leave it or press Enter, within its bounds. */
export function NumberField({ value, min, max, label, onCommit, width = 'w-14', hook, disabled }: { value: number; min: number; max: number; label: string; onCommit(next: number): void; width?: string; hook?: string; disabled?: boolean }) {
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
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
      className={`${FIELD} h-6 ${width} px-1.5 text-center text-ui`}
      {...(hook ? { [`data-${hook}`]: value } : {})}
    />
  );
}

/**
 * Limits: quiet hours (and weekends), wake-ups a day and tokens a day, each with what today used. Each has a box: an
 * unticked one is no limit, and its field shows the value it comes back with (the last one, or the suggested one). A
 * section after Duties, never under the mode: they hold its duties On demand too.
 */
export function CompanionLimits({ companion, state: { work, set } }: { companion: NamedCompanion; state: WorkState }) {
  const limits = work.limits;
  const onChange = (next: WorkLimits) => set({ ...work, limits: next });
  const [remembered, setRemembered] = useState<LimitValues | null>(null);
  const values = limitValues(limits, remembered);
  useEffect(() => setRemembered(values), [JSON.stringify(values)]);
  const quiet = values.quiet;
  const toggle = (key: LimitKey) => (on: boolean) => onChange(switchLimit(limits, key, on, values));
  return (
    <div className="flex flex-col gap-3" data-companion-limits data-companion-row="limits">
      <p className="text-meta text-muted" data-companion-limits-line>
        They count for its brief, its wake-ups and its duties, also for duties On demand.
      </p>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Checkbox checked={limits.quiet !== null} onChange={toggle('quiet')} dataAttrs={{ 'data-companion-limit-on': 'quiet' }}>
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
        <Checkbox checked={limits.wakes !== null} onChange={toggle('wakes')} dataAttrs={{ 'data-companion-limit-on': 'wakes' }}>
          Wake-ups: at most
        </Checkbox>
        <NumberField value={values.wakes} min={1} max={MAX_WAKES} label="Wake-ups a day" disabled={limits.wakes === null} onCommit={(wakes) => onChange({ ...limits, wakes })} hook="companion-limit-wakes" />
        <span className={limits.wakes === null ? 'text-muted' : ''}>a day</span>
        <span className="text-meta text-faint" data-companion-used-wakes>
          · {usedToday('wakes', companion.usage)}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5 text-ui text-text">
          <Checkbox checked={limits.tokens !== null} onChange={toggle('tokens')} dataAttrs={{ 'data-companion-limit-on': 'tokens' }}>
            Tokens: at most
          </Checkbox>
          <NumberField value={Math.round(values.tokens / 1000)} min={10} max={MAX_TOKENS / 1000} label="Thousands of tokens a day" disabled={limits.tokens === null} onCommit={(k) => onChange({ ...limits, tokens: k * 1000 })} hook="companion-limit-tokens" />
          <span className={limits.tokens === null ? 'text-muted' : ''}>k a day</span>
          <span className="text-meta text-faint" data-companion-used-tokens>
            · {usedToday('tokens', companion.usage)}
          </span>
        </div>
        <p className="text-meta text-muted">Tokens count the brief, wake-ups and duties together. Off means no limit. Watch what it uses today, then set a limit if you want. At the limit it waits for the next day and tells you once.</p>
      </div>
    </div>
  );
}

/**
 * Wakes on (#424, board 12): a switch, the event (its threshold inline) and "When it happens" for each. Under Check in
 * every event is a card: the select is locked to Tell me. Under Proactive, Do it shows what it does, and a hint with a
 * one-tap Allow when a rule it needs isn't on Allow.
 */
function WakesOnRow({ companion, work, onChange }: { companion: NamedCompanion; work: CompanionWork; onChange(events: CompanionWork['events']): void }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const computers = useComputers((s) => s.status?.computers ?? []);
  const locked = work.mode !== 'proactive';
  const set = (event: WakeEvent, patch: Partial<WakeSetting>) => onChange({ ...work.events, [event]: { ...work.events[event], ...patch } });
  const allow = (tools: readonly string[]) => {
    if (!client) return;
    void (async () => {
      for (const tool of tools) await client.call('companions.setRule', { id: companion.id, projectRoot: null, tool: tool as RuleTool, choice: 'allow' });
    })().catch((e: Error) => toast(`Could not change the rule: ${e.message}`));
  };
  return (
    <Row label="Wakes on" hook="wakes-on">
      <div className="flex flex-col rounded-xl bg-text/5 p-1.5" role="table" aria-label="Events it wakes on" data-companion-wakes-on>
        <div role="row" className="grid grid-cols-[auto_minmax(0,1fr)_9rem] items-center gap-x-3 px-1.5 pb-1 text-meta text-muted @max-[560px]:grid-cols-[auto_minmax(0,1fr)]">
          <span role="columnheader" className="sr-only">On</span>
          <span role="columnheader">Event</span>
          <span role="columnheader" className="@max-[560px]:hidden">When it happens</span>
        </div>
        {WAKE_EVENTS.map((event) => {
          const setting = work.events[event];
          const text = WAKE_EVENT_TEXT[event];
          const act = effectiveAct(work.mode, setting);
          const needs = wakeRuleNeeds(event, act, companion.rules);
          const releaseOn = setting.computer ? pickComputer(computers, setting.computer) : null;
          const doing = act === 'do' ? doingLine(event, setting.computer ? (releaseOn?.name ?? 'a computer') : null) : null;
          return (
            <div key={event} role="row" className="grid grid-cols-[auto_minmax(0,1fr)_9rem] items-start gap-x-3 rounded-lg px-1.5 py-1.5 hover:bg-border/45 @max-[560px]:grid-cols-[auto_minmax(0,1fr)]" data-companion-wake={event} data-companion-wake-act={act}>
              <span role="cell" className="pt-0.5">
                <Switch checked={setting.on} label={text.before} onChange={(on) => set(event, { on })} dataAttrs={{ 'data-companion-wake-switch': setting.on ? 'on' : 'off' }} />
              </span>
              <div role="cell" className={`flex min-w-0 flex-col gap-0.5 ${setting.on ? '' : 'opacity-60'}`}>
                <span className="flex flex-wrap items-center gap-1.5 text-ui text-text">
                  {text.before}
                  {text.unit && <NumberField value={setting.threshold ?? 1} min={1} max={text.unit === 'hours' ? 168 : 500} label={`${text.before} (${text.unit})`} onCommit={(threshold) => set(event, { threshold })} width="w-12" hook="companion-wake-threshold" />}
                  {text.after}
                </span>
                {event === 'question-unanswered' && <span className="text-meta text-muted">Remind once</span>}
                {doing && (
                  <span className="flex flex-wrap items-center gap-1.5 text-meta text-muted" data-companion-wake-doing>
                    {doing}
                    {event === 'beta-commits' && (
                      <Select
                        className={SELECT_FIELD}
                        label="Release on"
                        value={releaseOn?.id ?? setting.computer ?? ''}
                        // The computer it was set to isn't paired any more, or more than one has its name.
                        placeholder="Pick a computer"
                        options={[{ value: '', label: 'This computer' }, ...namedApart(computers).map((c) => ({ value: c.id, label: c.name }))]}
                        onChange={(computer) => set(event, { computer: computer || null })}
                      />
                    )}
                  </span>
                )}
                {needs.length > 0 && setting.on && (
                  <span className="flex flex-wrap items-center gap-1.5 text-meta text-warn" data-companion-wake-hint={needs.join(',')}>
                    Needs {needs.map((t) => `“${RULE_TOOL_LABELS[t as RuleTool]}”`).join(' and ')} on Allow
                    <Button variant="quiet" size="sm" onClick={() => allow(needs)} data-companion-wake-allow>
                      Allow
                    </Button>
                  </span>
                )}
              </div>
              <div role="cell" className="@max-[560px]:col-start-2">
                {locked || !text.doing ? (
                  <span className="flex h-7 items-center gap-1.5 px-1 text-ui text-muted" data-tooltip={locked ? 'Under Check in, every event is a card' : 'This event only tells you'} data-companion-wake-locked>
                    {locked && <Lock size={12} aria-hidden />}
                    Tell me
                  </span>
                ) : (
                  <Select
                    className={SELECT_FIELD}
                    label="When it happens"
                    value={setting.act}
                    options={[
                      { value: 'tell', label: 'Tell me' },
                      { value: 'do', label: 'Do it' },
                    ]}
                    onChange={(value) => set(event, { act: value === 'do' ? 'do' : 'tell' })}
                    dataAttrs={{ 'data-companion-wake-select': setting.act }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {locked && (
        <p className="text-meta text-muted" data-companion-wake-lock-line>
          Under Check in, every event is a card. Switch to Proactive to let it act.
        </p>
      )}
    </Row>
  );
}

/** How many of its actions the log shows before More. */
const LOG_ROWS = 8;

/**
 * What it did on its own (#424, board 22): every action it took without you asking, newest first, with when, what and
 * why, and Undo, Open or View. Shown under every mode: what it did stays readable after you switch to On demand.
 */
function DidLog({ companion }: { companion: NamedCompanion }) {
  const cards = useCompanionCards(companion.id).filter((c) => c.kind === 'did');
  const [all, setAll] = useState(false);
  if (!cards.length) return null;
  return (
    <Row label={`What ${companion.name} did on its own`} hook="did-log">
      <ul role="list" className="flex flex-col gap-1" data-companion-did-log={cards.length}>
        {(all ? cards : cards.slice(0, LOG_ROWS)).map((card) => (
          <li key={card.id} className="flex flex-col gap-1 rounded-lg px-1.5 py-1.5 hover:bg-border/45" data-companion-did-entry={card.state}>
            <span className="flex items-baseline gap-2">
              <span className="shrink-0 text-meta text-faint tabular-nums">{new Date(card.at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              <span className={`min-w-0 flex-1 text-ui ${card.state === 'undone' ? 'text-muted line-through' : 'text-text'}`}>{card.title}</span>
            </span>
            <span className="text-meta text-muted">{card.line}</span>
            <span className="flex flex-wrap items-center gap-1.5">
              {card.state === 'open' && <CardButtons companion={companion} card={card} actions={card.actions.filter((a) => a.kind === 'undo' || a.kind === 'open-session')} />}
              {companion.sessionId && (
                <Button variant="quiet" size="sm" onClick={() => openRow(companion.sessionId!)} data-companion-did-view>
                  View
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {cards.length > LOG_ROWS && (
        <Button variant="quiet" size="sm" onClick={() => setAll(!all)} className="self-start">
          {all ? 'Fewer' : `${cards.length - LOG_ROWS} more`}
        </Button>
      )}
    </Row>
  );
}
