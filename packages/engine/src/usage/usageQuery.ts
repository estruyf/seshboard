import type { DatabaseSync } from 'node:sqlite';
import { costOf, requestCostOf, tierOf, type TokenCounts, UsageBreakdown, UsageBucket, UsageGroup, type UsageLimit, UsagePeriod, UsageRow, type WindowCost } from '@seshboard/protocol';
import { hourOf } from './transcriptUsage.ts';
import { measuredDeltas, sharesOf, weightOf, type PlanSample } from './shares.ts';

const HOUR = 3_600_000;

/** The key of the Auto routing row: Haiku's calls that picked a model for new sessions. */
export const AUTO_ROUTING_KEY = 'auto-routing';
/** The key of the Side questions row: what Ask about this session used to answer. */
export const SIDE_QUESTIONS_KEY = 'side-questions';
/** The key of the Fit with AI row: the questions Duplicate to… and Sync from… asked. Stored with the side questions, under ids that start with `fit-`. */
export const FIT_WITH_AI_KEY = 'fit-with-ai';
/** The key of the Catch-up summaries row: Haiku's calls that wrote the briefings on finished turns. */
export const CATCHUP_KEY = 'catch-up-summaries';

/** `YYYY-MM-DD` of a moment in a time zone (UTC when the zone is unknown). */
export function dayKeyFormatter(timeZone: string): (at: number) => string {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  return (at) => format.format(at);
}

/**
 * Where a period starts, and whether its chart counts hours or local days. The current window starts when the plan
 * says (`windowStart`, five hours before its reset) or five hours ago; 7 and 30 days start at local midnight, so the
 * first day is whole. Days are found hour by hour, as totals are kept per UTC hour.
 */
export function periodRange(period: UsagePeriod, now: number, timeZone: string, windowStart: number | null = null): { from: number; to: number; bucket: 'hour' | 'day' } {
  if (period === 'window') return { from: windowStart ?? now - 5 * HOUR, to: now, bucket: 'hour' };
  if (period === 'day') return { from: now - 24 * HOUR, to: now, bucket: 'hour' };
  const days = period === 'week' ? 7 : 30;
  const dayOf = dayKeyFormatter(timeZone);
  let hour = hourOf(now);
  let seen = 1;
  let key = dayOf(hour);
  // Step back to the first hour of the day `days - 1` days before today.
  for (let i = 0; i < 24 * 32; i++) {
    const previous = dayOf(hour - HOUR);
    if (previous !== key) {
      if (seen === days) break;
      seen++;
      key = previous;
    }
    hour -= HOUR;
  }
  return { from: hour, to: now, bucket: 'day' };
}

const empty = (): TokenCounts => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const addTo = (into: TokenCounts, from: TokenCounts) => {
  into.input += from.input;
  into.output += from.output;
  into.cacheRead += from.cacheRead;
  into.cacheWrite += from.cacheWrite;
};

/** What the breakdown knows about sessions beyond their tokens: the session index, or the folder their transcript named. */
export interface SessionLookup {
  /** A session's title and project, when the session index has it. */
  session(id: string): { title: string; projectRoot: string } | null;
  /** The project a folder belongs to. */
  projectOf(cwd: string): string;
  /** A project's name. */
  projectName(root: string): string;
}

export interface BreakdownQuery {
  scope: string;
  period: UsagePeriod;
  from: number;
  to: number;
  bucket: 'hour' | 'day';
  groupBy: UsageGroup;
  model: string | null;
  timeZone: string;
  /**
   * For the current window: how much of it is used (plan %) and its readings, so sessions that ran alone get a
   * measured share. Left out for other periods.
   */
  measure?: { percent: number; samples: readonly PlanSample[] } | null;
}

/**
 * What an hourly row needs for its price beyond its tokens: the part from requests over the model's long-prompt size,
 * which cost more (`ModelPrice.longPrompt`), and the cost the provider gave (Copilot's AI credits), null when none.
 */
export interface PriceColumns {
  long_input: number;
  long_output: number;
  long_cache_read: number;
  long_cache_write: number;
  long_cache_write_1h: number;
  usd: number | null;
}

export const PRICE_COLUMNS = 'long_input, long_output, long_cache_read, long_cache_write, long_cache_write_1h, usd';

/** What an hourly `session_usage` row's tokens cost: the provider's cost when it gave one, else long-prompt requests at their price. */
export const hourlyCostOf = (row: { model: string; input: number; output: number; cache_read: number; cache_write: number; cache_write_1h: number } & Partial<PriceColumns>): number | null =>
  row.usd ?? costOf(
    {
      input: row.input,
      output: row.output,
      cacheRead: row.cache_read,
      cacheWrite: row.cache_write,
      cacheWrite1h: row.cache_write_1h,
      long: { input: row.long_input ?? 0, output: row.long_output ?? 0, cacheRead: row.long_cache_read ?? 0, cacheWrite: row.long_cache_write ?? 0, cacheWrite1h: row.long_cache_write_1h ?? 0 },
    },
    row.model,
  );

interface Hourly extends PriceColumns {
  session_id: string;
  hour: number;
  model: string;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  /** The part of `cache_write` that went to the hour-long cache, which costs more. */
  cache_write_1h: number;
  turns: number;
  fast_turns: number;
  max_context: number;
}

interface Group {
  key: string;
  tokens: TokenCounts;
  /** At API list prices, in US dollars: each hour's tokens at its model's price. */
  cost: number;
  turns: number;
  fastTurns: number;
  largestContext: number;
  sessions: Set<string>;
  /** Weight per model, for a session's main model. */
  models: Map<string, number>;
  /** Helper calls folded in (Auto routing picks, catch-up summaries). */
  picks: number;
  /** Questions about a session folded in. */
  asked: Set<string>;
}

interface Routed {
  id: string;
  at: number;
  model: string;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

/** Where the scope's tokens went in a period: totals, a row per group with its estimated share, and the chart's buckets. */
export function breakdown(db: DatabaseSync, query: BreakdownQuery, lookup: SessionLookup): Omit<UsageBreakdown, 'scan'> {
  const { scope, from, to, groupBy, model, bucket } = query;
  const rows = db
    .prepare(
      `SELECT session_id, hour, model, input, output, cache_read, cache_write, cache_write_1h, turns, fast_turns, max_context, ${PRICE_COLUMNS}
       FROM session_usage WHERE scope = ? AND hour >= ? AND hour <= ? ${model ? 'AND model = ?' : ''}`,
    )
    .all(...([scope, hourOf(from), to, ...(model ? [model] : [])] as Array<string | number>)) as unknown as Hourly[];

  const dayOf = dayKeyFormatter(query.timeZone);
  const cwds = new Map<string, string | null>();
  const cwdOf = db.prepare('SELECT cwd FROM usage_sessions WHERE scope = ? AND session_id = ?');
  const sessionCwd = (id: string) => {
    if (!cwds.has(id)) cwds.set(id, ((cwdOf.get(scope, id) as { cwd: string | null } | undefined)?.cwd) ?? null);
    return cwds.get(id) ?? null;
  };
  const projectOf = (id: string): string | null => {
    const known = lookup.session(id);
    if (known) return known.projectRoot;
    const cwd = sessionCwd(id);
    return cwd ? lookup.projectOf(cwd) : null;
  };

  const keyOf = (row: Hourly): string => {
    if (groupBy === 'session') return row.session_id;
    if (groupBy === 'model') return row.model;
    if (groupBy === 'day') return dayOf(row.hour);
    return projectOf(row.session_id) ?? '';
  };

  const groups = new Map<string, Group>();
  const newGroup = (key: string): Group => ({ key, tokens: empty(), cost: 0, turns: 0, fastTurns: 0, largestContext: 0, sessions: new Set(), models: new Map(), picks: 0, asked: new Set() });
  const totals = { tokens: empty(), cost: 0, sessions: new Set<string>(), turns: 0, fastTurns: 0, largestContext: 0 };
  const buckets = new Map<string, UsageBucket>();
  const bucketKey = (hour: number) => (bucket === 'hour' ? String(hour) : dayOf(hour));
  // Every bucket of the period, also empty ones, in order.
  for (let hour = hourOf(from); hour <= to; hour += HOUR) {
    const key = bucketKey(hour);
    if (!buckets.has(key)) buckets.set(key, { start: hour, tokens: empty(), turns: 0, cost: 0 });
  }

  for (const row of rows) {
    const tokens: TokenCounts = { input: row.input, output: row.output, cacheRead: row.cache_read, cacheWrite: row.cache_write };
    const cost = hourlyCostOf(row) ?? 0;
    const key = keyOf(row);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = newGroup(key)));
    addTo(group.tokens, tokens);
    group.cost += cost;
    totals.cost += cost;
    group.turns += row.turns;
    group.fastTurns += row.fast_turns;
    group.largestContext = Math.max(group.largestContext, row.max_context);
    group.sessions.add(row.session_id);
    group.models.set(row.model, (group.models.get(row.model) ?? 0) + weightOf(tokens));
    addTo(totals.tokens, tokens);
    totals.turns += row.turns;
    totals.fastTurns += row.fast_turns;
    totals.largestContext = Math.max(totals.largestContext, row.max_context);
    totals.sessions.add(row.session_id);
    const b = buckets.get(bucketKey(row.hour));
    if (b) {
      addTo(b.tokens, tokens);
      b.turns += row.turns;
      b.cost = (b.cost ?? 0) + cost;
    }
  }

  // Auto model's routing calls and the catch-up summaries leave no transcript, so the scanner never sees them: they
  // are kept apart and shown as a row each (in Day, inside their day), so their tokens are never hidden.
  const routed = db
    .prepare(`SELECT id, at, model, input, output, cache_read, cache_write FROM auto_routing WHERE scope = ? AND at >= ? AND at <= ? ${model ? 'AND model = ?' : ''}`)
    .all(...([scope, hourOf(from), to, ...(model ? [model] : [])] as Array<string | number>)) as unknown as Routed[];
  // Ask about this session answers from a short-lived fork that leaves no transcript either: the same, as Side questions.
  const asked = db
    .prepare(`SELECT id, at, model, input, output, cache_read, cache_write FROM side_question_usage WHERE scope = ? AND at >= ? AND at <= ? ${model ? 'AND model = ?' : ''}`)
    .all(...([scope, hourOf(from), to, ...(model ? [model] : [])] as Array<string | number>)) as unknown as Routed[];
  const spoken = db
    .prepare(`SELECT id, at, model, input, output, cache_read, cache_write FROM catchup_usage WHERE scope = ? AND at >= ? AND at <= ? ${model ? 'AND model = ?' : ''}`)
    .all(...([scope, hourOf(from), to, ...(model ? [model] : [])] as Array<string | number>)) as unknown as Routed[];
  const addApart = (row: Routed, rowKey: string, count: (group: Group) => void) => {
    const tokens: TokenCounts = { input: row.input, output: row.output, cacheRead: row.cache_read, cacheWrite: row.cache_write };
    // Each row is one call (a question's per model), priced by its own prompt size.
    const cost = requestCostOf(tokens, row.model) ?? 0;
    const hour = hourOf(row.at);
    const key = groupBy === 'day' ? dayOf(hour) : rowKey;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = newGroup(key)));
    addTo(group.tokens, tokens);
    group.cost += cost;
    totals.cost += cost;
    group.turns += 1;
    count(group);
    group.models.set(row.model, (group.models.get(row.model) ?? 0) + weightOf(tokens));
    addTo(totals.tokens, tokens);
    totals.turns += 1;
    const b = buckets.get(bucketKey(hour));
    if (b) {
      addTo(b.tokens, tokens);
      b.turns += 1;
      b.cost = (b.cost ?? 0) + cost;
    }
  };
  for (const route of routed) addApart(route, AUTO_ROUTING_KEY, (group) => (group.picks += 1));
  // One question can use more than one model: a row per model, `<question id>:<model>`.
  // Fit with AI records into the same table under `fit-<uuid>:<model>` ids (nothing else starts with `fit-`), so its rows are told apart by that.
  for (const row of asked) {
    if (row.id.startsWith('fit-')) addApart(row, FIT_WITH_AI_KEY, (group) => (group.picks += 1));
    else addApart(row, SIDE_QUESTIONS_KEY, (group) => group.asked.add(row.id.slice(0, row.id.lastIndexOf(':'))));
  }
  for (const row of spoken) addApart(row, CATCHUP_KEY, (group) => (group.picks += 1));
  /**
   * The model Auto picked for each session, for "· 4 by Auto" on the model rows, and whether you changed it since
   * ("1 changed"): a pick you moved away from is the clearest sign Auto picked wrong.
   */
  const autoRows =
    groupBy === 'model'
      ? (db
          .prepare(
            `SELECT r.session_id AS sessionId, r.picked, s.auto_pick_json AS pickJson FROM auto_routing r LEFT JOIN session_settings s ON s.id = r.session_id
             WHERE r.scope = ? AND r.session_id IS NOT NULL AND r.picked IS NOT NULL`,
          )
          .all(scope) as Array<{ sessionId: string; picked: string; pickJson: string | null }>)
      : [];
  const autoPicked = new Map(autoRows.map((r) => [r.sessionId, r.picked]));
  const autoLeft = new Set(autoRows.filter((r) => pickWasLeft(r.pickJson)).map((r) => r.sessionId));

  // Measured shares only mean something per session, in the current window, for everything that ran in it.
  let measured = new Map<string, number>();
  if (groupBy === 'session' && !model && query.measure && query.measure.percent > 0) {
    const messages = db
      .prepare('SELECT at, session_id AS sessionId FROM usage_messages WHERE scope = ? AND at >= ? AND at <= ? ORDER BY at')
      .all(scope, from, to) as Array<{ at: number; sessionId: string }>;
    const points = measuredDeltas(query.measure.samples, messages);
    measured = new Map([...points].filter(([id]) => groups.has(id)).map(([id, delta]) => [id, delta / query.measure!.percent]));
  }
  const shares = sharesOf(
    [...groups.values()].map((g) => ({ key: g.key, weight: weightOf(g.tokens) })),
    measured,
  );

  const result: UsageRow[] = [...groups.values()].map((g) => {
    const share = shares.get(g.key) ?? { share: 0, measured: false };
    const mainModel = [...g.models].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    if (g.key === AUTO_ROUTING_KEY && groupBy !== 'day') {
      return { key: g.key, label: 'Auto routing', sessionId: null, projectRoot: null, model: mainModel, sessions: 0, turns: g.turns, fastTurns: 0, tokens: g.tokens, cost: g.cost, largestContext: 0, share: share.share, measured: false, autoRouting: { picks: g.picks } };
    }
    if (g.key === SIDE_QUESTIONS_KEY && groupBy !== 'day') {
      return { key: g.key, label: 'Side questions', sessionId: null, projectRoot: null, model: mainModel, sessions: 0, turns: g.turns, fastTurns: 0, tokens: g.tokens, cost: g.cost, largestContext: 0, share: share.share, measured: false, sideQuestions: { asked: g.asked.size } };
    }
    if (g.key === FIT_WITH_AI_KEY && groupBy !== 'day') {
      return { key: g.key, label: 'Fit with AI', sessionId: null, projectRoot: null, model: mainModel, sessions: 0, turns: g.turns, fastTurns: 0, tokens: g.tokens, cost: g.cost, largestContext: 0, share: share.share, measured: false, fitWithAi: { calls: g.picks } };
    }
    if (g.key === CATCHUP_KEY && groupBy !== 'day') {
      return { key: g.key, label: 'Catch-up summaries', sessionId: null, projectRoot: null, model: mainModel, sessions: 0, turns: g.turns, fastTurns: 0, tokens: g.tokens, cost: g.cost, largestContext: 0, share: share.share, measured: false, catchUpSummaries: { calls: g.picks } };
    }
    const base = { key: g.key, sessions: g.sessions.size, turns: g.turns, fastTurns: g.fastTurns, tokens: g.tokens, cost: g.cost, largestContext: g.largestContext, share: share.share, measured: share.measured };
    if (groupBy === 'session') {
      const known = lookup.session(g.key);
      const root = known?.projectRoot ?? projectOf(g.key);
      return { ...base, label: known?.title ?? 'Session', sessionId: g.key, projectRoot: root, model: mainModel };
    }
    if (groupBy === 'project') return { ...base, label: g.key ? lookup.projectName(g.key) : 'Unknown folder', sessionId: null, projectRoot: g.key || null, model: mainModel };
    if (groupBy === 'model') {
      const tier = tierOf(g.key);
      const picked = tier ? [...g.sessions].filter((id) => autoPicked.get(id) === tier) : [];
      const changed = picked.filter((id) => autoLeft.has(id)).length;
      return { ...base, label: g.key, sessionId: null, projectRoot: null, model: g.key, ...(picked.length ? { byAuto: picked.length } : {}), ...(changed ? { autoChanged: changed } : {}) };
    }
    return { ...base, label: g.key, sessionId: null, projectRoot: null, model: mainModel };
  });
  // Days in order, newest first; everything else by share.
  result.sort((a, b) => (groupBy === 'day' ? b.label.localeCompare(a.label) : b.share - a.share || b.turns - a.turns));

  return {
    period: query.period,
    from,
    to,
    bucket,
    totals: { tokens: totals.tokens, cost: totals.cost, sessions: totals.sessions.size, turns: totals.turns, fastTurns: totals.fastTurns, largestContext: totals.largestContext },
    rows: result,
    buckets: [...buckets.values()],
  };
}

/** Whether a stored pick (`session_settings.auto_pick_json`) says you changed the model since. */
export function pickWasLeft(json: string | null): boolean {
  if (!json) return false;
  try {
    return (JSON.parse(json) as { left?: unknown }).left === true;
  } catch {
    return false;
  }
}

/** How long each plan window runs, by its meter's kind: the 5-hour session and the weekly ones. */
const WINDOW_MS: Record<string, number> = { session: 5 * HOUR };
const windowLength = (kind: string) => WINDOW_MS[kind] ?? (kind.startsWith('weekly') ? 7 * 24 * HOUR : null);

/**
 * What each running plan window's tokens would cost at API list prices: every model's tokens since the window began
 * (its reset minus its length; totals are per hour, so the first hour counts whole, as in the Usage view's This
 * window), the helper calls Seshboard made included. A scoped window ("Opus") counts only that model's tokens.
 * Windows without a reset ahead are left out.
 */
export function windowCosts(db: DatabaseSync, scope: string, limits: readonly UsageLimit[], now: number): WindowCost[] {
  const windows: PlanWindow[] = [];
  for (const limit of limits) {
    const length = windowLength(limit.kind);
    if (length === null || limit.resetsAt === null || limit.resetsAt <= now) continue;
    windows.push({ kind: limit.kind, scope: limit.scope, from: limit.resetsAt - length });
  }
  return windowCostsFrom(db, scope, windows, now);
}

/** A plan window by when it began: its meter's kind and scope, as in `UsageLimit`. */
export interface PlanWindow {
  kind: string;
  scope: string | null;
  from: number;
}

/**
 * `windowCosts` for windows whose start is given: another computer asks with the starts its plan reported, since the
 * windows are the account's and this computer may not have checked its plan lately.
 */
export function windowCostsFrom(db: DatabaseSync, scope: string, windows: readonly PlanWindow[], now: number): WindowCost[] {
  const result: WindowCost[] = [];
  for (const { kind, scope: windowScope, from } of windows) {
    const family = windowScope?.split(/\s+/)[0]?.toLowerCase() ?? null;
    const rows = pricedRows(db, 'scope = ? AND hour >= ? AND hour <= ?', 'scope = ? AND at >= ? AND at <= ?', [scope, hourOf(from), now]);
    result.push({ kind, scope: windowScope, from, ...costOfRows(family ? rows.filter((r) => r.model.toLowerCase().includes(family)) : rows) });
  }
  return result;
}

/** A row to price: an hour of a session's transcript tokens (`call` 0) or one of Seshboard's helper calls (`call` 1). */
type PricedRow = { model: string; input: number; output: number; cache_read: number; cache_write: number; cache_write_1h: number; call: number } & PriceColumns;

/**
 * The transcript's hourly rows and the helper calls (Auto model's picks, catch-up summaries, side questions) that match
 * `hourly` and `calls`, each a condition with the same `params`. Priced row by row, as a long prompt is a request's.
 */
function pricedRows(db: DatabaseSync, hourly: string, calls: string, params: Array<string | number>): PricedRow[] {
  const call = (table: string) => `UNION ALL SELECT model, input, output, cache_read, cache_write, 0, 0, 0, 0, 0, 0, NULL, 1 FROM ${table} WHERE ${calls}`;
  return db
    .prepare(
      `SELECT model, input, output, cache_read, cache_write, cache_write_1h, ${PRICE_COLUMNS}, 0 AS call FROM session_usage WHERE ${hourly}
       ${call('auto_routing')} ${call('side_question_usage')} ${call('catchup_usage')}`,
    )
    .all(...params, ...params, ...params, ...params) as unknown as PricedRow[];
}

/** What rows cost at list prices; `partial` when some had a model without a known price. */
function costOfRows(rows: readonly PricedRow[]): { usd: number; partial: boolean } {
  let usd = 0;
  let partial = false;
  for (const row of rows) {
    const cost = row.call ? requestCostOf({ input: row.input, output: row.output, cacheRead: row.cache_read, cacheWrite: row.cache_write }, row.model) : hourlyCostOf(row);
    if (cost === null) partial ||= row.input + row.output + row.cache_read + row.cache_write > 0;
    else usd += cost;
  }
  return { usd, partial };
}

/**
 * What one session's tokens would cost at API list prices, in US dollars, since it started: its transcript (its
 * subagents included) and the helper calls made for it (Auto model's pick, its catch-up summaries, the questions asked
 * about it). `partial`: tokens of a model without a known price were left out. Null when no tokens were counted.
 */
export function sessionCost(db: DatabaseSync, scope: string, sessionId: string): { usd: number; partial: boolean } | null {
  const rows = pricedRows(db, 'scope = ? AND session_id = ?', 'scope = ? AND session_id = ?', [scope, sessionId]);
  return rows.length ? costOfRows(rows) : null;
}
