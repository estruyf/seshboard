import { useEffect, useMemo, useState } from 'react';
import { ATTENTION_LABEL, ATTENTION_STATES, waitedText, waitedWords, type AttentionState, type AttentionWait } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { STATE_FILL } from '../attention/AttentionLook.tsx';
import { ChartCard, ChartTable } from '../usage/charts.tsx';
import { plural } from './activityModel.ts';
import { checkInRhythm, hoursSummary, longestWaits, waitingStats, waitsPerHour } from './waitingModel.ts';

/** The legend's words: "Review" is short for To review here. */
const LEGEND: Record<AttentionState, string> = { question: 'Question', permission: 'Needs OK', review: 'Review', error: 'Error' };
/** The chart's height in px. */
const CHART_HEIGHT = 200;

/** The waits and check-ins in `from`–`to` (ms), read again on a check-in and once a minute. */
function useWaits(from: number, to: number, now: number): { waits: AttentionWait[]; checkIns: number[]; loading: boolean } {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [data, setData] = useState<{ key: string; waits: AttentionWait[]; checkIns: number[] } | null>(null);
  const key = `${from}|${to}`;
  useEffect(() => {
    if (!client) return;
    let alive = true;
    const load = () =>
      client.call('attention.waits', { from, to }).then(
        ({ waits, checkIns }) => alive && setData({ key, waits, checkIns }),
        () => alive && setData((d) => (d?.key === key ? d : { key, waits: [], checkIns: [] })),
      );
    void load();
    const off = client.on('attention.checkedIn', () => void load());
    return () => {
      alive = false;
      off();
    };
    // `now` reloads once a minute, so a wait that goes on keeps up.
  }, [client, from, to, key, now]);
  return data?.key === key ? { waits: data.waits, checkIns: data.checkIns, loading: false } : { waits: [], checkIns: [], loading: true };
}

function Stat({ label, value, detail, hook }: { label: string; value: string; detail: string; hook: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1 rounded-xl border border-border bg-card px-4 py-3.5" data-waiting-stat={hook}>
      <span className="text-ui text-muted">{label}</span>
      <span className="text-display leading-none font-semibold tabular-nums">{value}</span>
      <span className="truncate text-ui text-muted">{detail}</span>
    </div>
  );
}

/**
 * Activity › Waiting: how long agents waited for you in the span the picker shows, and when you checked in. Four
 * numbers, the waiting per hour, your rhythm and the longest waits. Neutral words only: it is a mirror, not a score.
 */
export function WaitingView({ from, to, now }: { from: number; to: number; now: number }) {
  const { waits, checkIns, loading } = useWaits(from, to, now);
  const stats = useMemo(() => waitingStats(waits, checkIns, from, to, now), [waits, checkIns, from, to, now]);
  const hours = useMemo(() => waitsPerHour(waits, checkIns, from, to, now), [waits, checkIns, from, to, now]);
  const rhythm = useMemo(() => checkInRhythm(checkIns.filter((at) => at >= from && at < to)), [checkIns, from, to]);
  const longest = useMemo(() => longestWaits(waits, from, to, now), [waits, from, to, now]);
  const tallest = Math.max(1, ...hours.map((h) => h.totalMs));

  if (loading) return null;
  if (stats.waits === 0 && stats.checkIns === 0) {
    return (
      <p className="text-ui text-muted" data-waiting-empty>
        No session waited for you in this span.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 @min-[1100px]:grid-cols-[minmax(0,1fr)_340px]" data-waiting>
      <div className="grid grid-cols-2 gap-3 @min-[760px]:grid-cols-4 @min-[1100px]:col-span-2">
        <Stat hook="total" label="Agents waited for you" value={waitedText(stats.totalMs)} detail={`across ${plural(stats.waits, 'wait')}`} />
        <Stat hook="check-ins" label="You checked in" value={`${stats.checkIns}×`} detail={stats.checkInEveryMs === null ? 'in this span' : `about every ${waitedText(stats.checkInEveryMs)}`} />
        <Stat hook="typical" label="Typical wait" value={stats.medianMs === null ? '–' : waitedText(stats.medianMs)} detail="half the waits were shorter" />
        <Stat hook="longest" label="Longest wait" value={stats.longest ? waitedText(stats.longest.ms) : '–'} detail={stats.longest?.title ?? 'Untitled session'} />
      </div>
      <div className="grid min-w-0 content-start gap-5">
        <ChartCard
          title="Waiting per hour"
          data-waiting-chart
          legend={
            <span className="flex flex-wrap items-center gap-3">
              {ATTENTION_STATES.map((state) => (
                <span key={state} className="flex items-center gap-1.5 text-muted">
                  <span className={`size-2.5 rounded-[3px] ${STATE_FILL[state]}`} aria-hidden />
                  {LEGEND[state]}
                </span>
              ))}
            </span>
          }
          table={
            <ChartTable
              caption="Waiting per hour, in minutes per state, and check-ins"
              head={['Hour', ...ATTENTION_STATES.map((s) => ATTENTION_LABEL[s]), 'Check-ins']}
              rows={hours.map((h) => [`${h.hour}:00`, ...ATTENTION_STATES.map((s) => Math.round(h.byState[s] / 60_000)), h.checkIns])}
            />
          }
        >
          <div className="grid gap-1.5">
            <div role="img" aria-label={hoursSummary(hours)} className="flex items-end gap-1.5 border-b border-border" style={{ height: CHART_HEIGHT }} data-waiting-bars>
              {hours.map((h) => (
                <div
                  key={h.hour}
                  className="flex min-w-0 flex-1 flex-col-reverse items-center"
                  data-tooltip={`${h.hour}:00 · ${h.totalMs ? waitedWords(h.totalMs) : 'no waiting'}${h.checkIns ? ` · ${plural(h.checkIns, 'check-in')}` : ''}`}
                  data-waiting-hour={h.hour}
                  data-waiting-hour-ms={h.totalMs}
                >
                  {ATTENTION_STATES.filter((s) => h.byState[s] > 0).map((s, i, shown) => (
                    <span
                      key={s}
                      className={`w-full max-w-7 ${STATE_FILL[s]} ${i === shown.length - 1 ? 'rounded-t-[4px]' : ''} ${i > 0 ? 'border-b-2 border-card' : ''}`}
                      style={{ height: Math.max(2, Math.round((h.byState[s] / tallest) * (CHART_HEIGHT - 8))) }}
                      data-waiting-segment={s}
                    />
                  ))}
                </div>
              ))}
            </div>
            <div className="flex gap-1.5" aria-hidden>
              {hours.map((h) => (
                <span key={h.hour} className="min-w-0 flex-1 text-center text-meta text-muted tabular-nums">
                  {h.hour}
                </span>
              ))}
            </div>
            <div className="flex gap-1.5" aria-hidden data-waiting-check-ins>
              {hours.map((h) => (
                <span key={h.hour} className="min-w-0 flex-1 truncate text-center text-meta text-text" data-waiting-check-in-hour={h.checkIns}>
                  {h.checkIns > 3 ? `●×${h.checkIns}` : '●'.repeat(h.checkIns)}
                </span>
              ))}
            </div>
            <p className="text-meta text-muted">● a check-in: you opened the list and answered at least one session.</p>
            {/* The same numbers for a screen reader, without opening the table. */}
            <table className="sr-only">
              <caption>Waiting per hour, and check-ins</caption>
              <tbody>
                {hours.map((h) => (
                  <tr key={h.hour}>
                    <th scope="row">{h.hour}:00</th>
                    <td>{h.totalMs ? waitedWords(h.totalMs) : 'no waiting'}</td>
                    <td>{plural(h.checkIns, 'check-in')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ChartCard>
      </div>

      <aside className="grid min-w-0 content-start gap-4">
        <section className="grid gap-1.5 rounded-xl bg-text/6 px-4 py-3.5" aria-labelledby="waiting-rhythm" data-waiting-rhythm>
          <h2 id="waiting-rhythm" className="text-title font-semibold">
            Your rhythm
          </h2>
          <p className="text-body leading-relaxed text-muted">
            {rhythm.length === 0 ? (
              'No check-ins in this span yet.'
            ) : (
              <>
                You check in most around{' '}
                {rhythm.map((time, i) => (
                  <span key={time}>
                    {i > 0 && (i === rhythm.length - 1 ? ' and ' : ', ')}
                    <span className="font-semibold text-text">{time}</span>
                  </span>
                ))}
                .
              </>
            )}
          </p>
        </section>
        <section className="grid rounded-xl border border-border bg-card px-4 pt-3 pb-1" aria-labelledby="waiting-longest" data-waiting-longest>
          <h2 id="waiting-longest" className="mb-1.5 text-title font-semibold">
            Longest waits
          </h2>
          <ul className="grid">
            {longest.map(({ wait, ms }, i) => (
              <li key={wait.id} className={`flex h-10 items-center gap-3 text-body ${i > 0 ? 'border-t border-border' : ''}`} data-waiting-longest-row={wait.state}>
                <span className={`size-2.5 shrink-0 rounded-[3px] ${STATE_FILL[wait.state]}`} role="img" aria-label={ATTENTION_LABEL[wait.state]} />
                <span className="min-w-0 flex-1 truncate">{wait.title || 'Untitled session'}</span>
                <span className="shrink-0 font-semibold tabular-nums" data-waiting-longest-ms={ms}>
                  {waitedText(ms)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
