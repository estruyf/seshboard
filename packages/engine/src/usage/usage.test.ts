import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { zstdCompressSync } from 'node:zlib';
import { join } from 'node:path';
import { canSymlink } from '../util/canSymlink.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { PlanHistoryStore } from './planHistory.ts';
import { measuredDeltas, SHARE_WEIGHTS, sharesOf, weightOf } from './shares.ts';
import { hourOf, parseUsageLine } from './transcriptUsage.ts';
import { breakdown, periodRange, sessionCost, windowCosts, type SessionLookup } from './usageQuery.ts';
import { scopeOf, UsageScanner } from './usageScanner.ts';
import { RoutingStore } from '../autoModel/router.ts';
import { createSessionSettingsStore } from '../host/sessionSettings.ts';
import { CatchUpUsageStore } from '../catchUp/catchUpStore.ts';

let dir: string;
let cache: CacheDatabase;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sb-usage-'));
  cache = openCacheDatabase(join(dir, 'cache.sqlite'));
});
afterEach(() => {
  cache.close();
  rmSync(dir, { recursive: true, force: true });
});

/** An assistant line as Claude Code writes it: one per content block, each with the message's full usage. */
function line(o: { id: string; req?: string; session: string; at: string; model?: string; input?: number; output?: number; read?: number; write?: number; write1h?: number; speed?: string; cwd?: string }): string {
  const write = o.write ?? 200;
  return (
    JSON.stringify({
      type: 'assistant',
      timestamp: o.at,
      sessionId: o.session,
      requestId: o.req ?? `req_${o.id}`,
      cwd: o.cwd ?? '/work/app',
      message: {
        id: o.id,
        model: o.model ?? 'claude-sonnet-5-5',
        usage: {
          input_tokens: o.input ?? 10,
          output_tokens: o.output ?? 100,
          cache_read_input_tokens: o.read ?? 1000,
          cache_creation_input_tokens: write,
          ...(o.write1h !== undefined ? { cache_creation: { ephemeral_5m_input_tokens: write - o.write1h, ephemeral_1h_input_tokens: o.write1h } } : {}),
          speed: o.speed ?? 'standard',
        },
      },
    }) + '\n'
  );
}

function configDir(name = 'claude'): string {
  const config = join(dir, name);
  mkdirSync(join(config, 'projects', '-work-app'), { recursive: true });
  return config;
}

const lookup: SessionLookup = {
  session: (id) => (id === 'known' ? { title: 'Known session', projectRoot: '/work/app' } : null),
  projectOf: (cwd) => cwd,
  projectName: (root) => root.split('/').pop() ?? root,
};

const totals = (scope: string) =>
  cache.db.prepare('SELECT session_id AS session, SUM(output) AS output, SUM(turns) AS turns FROM session_usage WHERE scope = ? GROUP BY session_id ORDER BY session_id').all(scope);

describe('parseUsageLine', () => {
  it('reads tokens, the session, the model and fast mode, and skips synthetic and other lines', () => {
    const parsed = parseUsageLine(line({ id: 'm1', session: 's1', at: '2026-10-12T10:15:00Z', speed: 'fast' }).trim())!;
    expect(parsed).toMatchObject({ key: 'm1|req_m1', sessionId: 's1', model: 'claude-sonnet-5-5', input: 10, output: 100, cacheRead: 1000, cacheWrite: 200, fast: true });
    expect(parseUsageLine(line({ id: 'm2', session: 's1', at: '2026-10-12T10:15:00Z', model: '<synthetic>' }).trim())).toBeNull();
    expect(parseUsageLine(JSON.stringify({ type: 'user', message: { content: 'usage' } }))).toBeNull();
    expect(parseUsageLine('{"usage": broken')).toBeNull();
  });
});

describe('UsageScanner', () => {
  it('counts a message once, however many lines and files repeat it', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    const repeated = line({ id: 'm1', session: 's1', at: '2026-10-12T10:00:00Z' });
    writeFileSync(join(config, 'projects', '-work-app', 's1.jsonl'), repeated + repeated + repeated + line({ id: 'm2', session: 's1', at: '2026-10-12T10:01:00Z' }));
    // A fork copies the history into a new file: still counted once.
    writeFileSync(join(config, 'projects', '-work-app', 's2.jsonl'), repeated);
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    expect(totals(scope)).toEqual([{ session: 's1', output: 200, turns: 2 }]);
  });

  it('keeps the part of the cache writes that went to the hour-long cache', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    const repeated = line({ id: 'm1', session: 's1', at: '2026-10-12T10:00:00Z', write: 200, write1h: 150 });
    writeFileSync(join(config, 'projects', '-work-app', 's1.jsonl'), repeated + repeated + line({ id: 'm2', session: 's1', at: '2026-10-12T10:01:00Z', write: 50 }));
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    expect(cache.db.prepare('SELECT cache_write, cache_write_1h FROM session_usage WHERE scope = ?').get(scope)).toEqual({ cache_write: 250, cache_write_1h: 150 });
  });

  it('adds the hour-long part to responses counted before it was kept, once, without counting them again', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    const repeated = line({ id: 'm1', session: 's1', at: '2026-10-12T10:00:00Z', write: 200, write1h: 150 });
    writeFileSync(join(config, 'projects', '-work-app', 's1.jsonl'), repeated + repeated);
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    // As an older build left them: no split, and schema v30 asks for every transcript to be read again.
    cache.db.exec('UPDATE session_usage SET cache_write_1h = 0; UPDATE usage_messages SET split = 0; UPDATE usage_files SET size = -1, offset = 0, tail_hash = NULL;');
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    expect(cache.db.prepare('SELECT cache_write, cache_write_1h, turns FROM session_usage WHERE scope = ?').get(scope)).toEqual({ cache_write: 200, cache_write_1h: 150, turns: 1 });
    cache.db.exec('UPDATE usage_files SET size = -1, offset = 0, tail_hash = NULL;');
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    expect(cache.db.prepare('SELECT cache_write_1h FROM session_usage WHERE scope = ?').get(scope)).toEqual({ cache_write_1h: 150 });
  });

  it("keeps apart the tokens of responses over their model's long-prompt size", async () => {
    const config = configDir();
    const scope = scopeOf(config);
    // Haiku 5.5's prompts over 100k cost more; the same size on Sonnet 5.5 doesn't matter.
    const long = { session: 's1', at: '2026-10-12T10:00:00Z', input: 5, output: 40, read: 100_000, write: 300, write1h: 100 };
    writeFileSync(
      join(config, 'projects', '-work-app', 's1.jsonl'),
      line({ id: 'm1', model: 'claude-haiku-5-5', ...long }) + line({ id: 'm2', model: 'claude-haiku-5-5', session: 's1', at: '2026-10-12T10:01:00Z' }) + line({ id: 'm3', ...long }),
    );
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    const parts = cache.db.prepare('SELECT model, long_input, long_output, long_cache_read, long_cache_write, long_cache_write_1h FROM session_usage WHERE scope = ? ORDER BY model').all(scope);
    expect(parts).toEqual([
      { model: 'claude-haiku-5-5', long_input: 5, long_output: 40, long_cache_read: 100_000, long_cache_write: 300, long_cache_write_1h: 100 },
      { model: 'claude-sonnet-5-5', long_input: 0, long_output: 0, long_cache_read: 0, long_cache_write: 0, long_cache_write_1h: 0 },
    ]);
  });

  it('adds the long-prompt part to responses counted before it was kept, once, without counting them again', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    const repeated = line({ id: 'm1', model: 'claude-haiku-5-5', session: 's1', at: '2026-10-12T10:00:00Z', read: 150_000 });
    writeFileSync(join(config, 'projects', '-work-app', 's1.jsonl'), repeated + repeated);
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    // As an older build left them, and as schema v64 asks for when Haiku 5.5 was used.
    cache.db.exec('UPDATE session_usage SET long_input = 0, long_output = 0, long_cache_read = 0, long_cache_write = 0; UPDATE usage_messages SET long = 0; UPDATE usage_files SET size = -1, offset = 0, tail_hash = NULL;');
    for (let i = 0; i < 2; i++) {
      await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
      expect(cache.db.prepare('SELECT cache_read, long_cache_read, long_output, turns FROM session_usage WHERE scope = ?').get(scope)).toEqual({ cache_read: 150_000, long_cache_read: 150_000, long_output: 100, turns: 1 });
      cache.db.exec('UPDATE usage_files SET size = -1, offset = 0, tail_hash = NULL;');
    }
  });

  it("reads Copilot's and Codex's session files from their folders, each under its own scope", async () => {
    const copilot = join(dir, 'copilot');
    mkdirSync(join(copilot, 'session-state', 'c1'), { recursive: true });
    const shutdown = (id: string, output: number, nano: number) =>
      JSON.stringify({ type: 'session.shutdown', id, timestamp: '2026-10-12T10:30:00Z', data: { modelMetrics: { 'gpt-5.4': { requests: { count: 1 }, usage: { inputTokens: 100, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0 }, totalNanoAiu: nano } } } }) + '\n';
    writeFileSync(join(copilot, 'session-state', 'c1', 'events.jsonl'), shutdown('x1', 10, 3e9));
    const codex = join(dir, 'codex');
    mkdirSync(join(codex, 'sessions', '2026', '10', '12'), { recursive: true });
    const rollout = [
      { timestamp: '2026-10-12T10:00:00Z', type: 'session_meta', payload: { id: 't1', cwd: '/work/app' } },
      { timestamp: '2026-10-12T10:00:01Z', type: 'turn_context', payload: { turn_id: 'u1', model: 'gpt-6-luna' } },
      { timestamp: '2026-10-12T10:00:02Z', type: 'token_usage_record', payload: { thread_id: 't1', turn_id: 'u1', response_id: 'r1', usage: { input_tokens: 200_000, cached_input_tokens: 0, output_tokens: 1_000_000 } } },
    ];
    writeFileSync(join(codex, 'sessions', '2026', '10', '12', 'rollout-2026-10-12T10-00-00-t1.jsonl'), rollout.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const targets = [
      { scope: scopeOf(copilot), configDir: copilot, provider: 'copilot' as const },
      { scope: scopeOf(codex), configDir: codex, provider: 'codex' as const },
    ];
    await new UsageScanner(cache.db).scan(targets);
    // Copilot's cost is its AI credits ($0.03); Codex's is OpenAI's price for gpt-6-luna ($0.10 in, $0.50 out).
    expect(sessionCost(cache.db, scopeOf(copilot), 'c1')).toEqual({ usd: 0.03, partial: false });
    expect(sessionCost(cache.db, scopeOf(codex), 't1')!.usd).toBeCloseTo(0.02 + 0.5, 9);
    // Another run appends a shutdown with the new totals: only what it added counts, and the first run once.
    appendFileSync(join(copilot, 'session-state', 'c1', 'events.jsonl'), shutdown('x2', 30, 5e9));
    await new UsageScanner(cache.db).scan(targets);
    expect(cache.db.prepare('SELECT output, turns, usd FROM session_usage WHERE scope = ?').get(scopeOf(copilot))).toEqual({ output: 30, turns: 2, usd: 0.05 });
    expect(sessionCost(cache.db, scopeOf(copilot), 'c1')!.usd).toBeCloseTo(0.05, 9);
  });

  it("reads a Codex rollout Codex compressed (.jsonl.zst), and counts it once next to the plain one", async () => {
    const codex = join(dir, 'codex');
    mkdirSync(join(codex, 'sessions', '2026', '10', '12'), { recursive: true });
    const rollout = [
      { timestamp: '2026-10-12T10:00:00Z', type: 'session_meta', payload: { id: 't1', cwd: '/work/app' } },
      { timestamp: '2026-10-12T10:00:01Z', type: 'turn_context', payload: { turn_id: 'u1', model: 'gpt-6-luna' } },
      { timestamp: '2026-10-12T10:00:02Z', type: 'token_usage_record', payload: { thread_id: 't1', turn_id: 'u1', response_id: 'r1', usage: { input_tokens: 200_000, cached_input_tokens: 0, output_tokens: 1_000_000 } } },
    ];
    // A large tool output runs over several chunks of the stream, around the usage line.
    const big = JSON.stringify({ timestamp: '2026-10-12T10:00:01Z', type: 'response_item', payload: { output: 'x'.repeat(300_000) } });
    const text = [big, ...rollout.map((l) => JSON.stringify(l)), big].join('\n') + '\n';
    const base = join(codex, 'sessions', '2026', '10', '12', 'rollout-2026-10-12T10-00-00-t1.jsonl');
    writeFileSync(base + '.zst', zstdCompressSync(Buffer.from(text)));
    const target = { scope: scopeOf(codex), configDir: codex, provider: 'codex' as const };
    await new UsageScanner(cache.db).scan([target]);
    expect(sessionCost(cache.db, scopeOf(codex), 't1')!.usd).toBeCloseTo(0.02 + 0.5, 9);
    // The same responses in the plain file (before it was compressed) are not counted again.
    writeFileSync(base, text);
    await new UsageScanner(cache.db).scan([target]);
    expect(cache.db.prepare('SELECT output, turns FROM session_usage WHERE scope = ?').get(scopeOf(codex))).toEqual({ output: 1_000_000, turns: 1 });
  });

  it('counts subagents under the session they ran in', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    writeFileSync(join(config, 'projects', '-work-app', 's1.jsonl'), line({ id: 'm1', session: 's1', at: '2026-10-12T10:00:00Z' }));
    mkdirSync(join(config, 'projects', '-work-app', 's1', 'subagents'), { recursive: true });
    writeFileSync(join(config, 'projects', '-work-app', 's1', 'subagents', 'agent-a1.jsonl'), line({ id: 'm9', session: 's1', at: '2026-10-12T10:02:00Z', output: 50 }));
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    expect(totals(scope)).toEqual([{ session: 's1', output: 150, turns: 2 }]);
  });

  it('reads only the appended lines, leaves a line without its newline for later, and rereads a rewritten file', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    const file = join(config, 'projects', '-work-app', 's1.jsonl');
    writeFileSync(file, line({ id: 'm1', session: 's1', at: '2026-10-12T10:00:00Z' }));
    const scanner = new UsageScanner(cache.db);
    await scanner.scan([{ scope, configDir: config }]);
    const offset = () => (cache.db.prepare('SELECT offset FROM usage_files WHERE path = ?').get(file) as { offset: number }).offset;
    const first = offset();

    // Half a line: not counted yet, and the offset stays at the last newline.
    const next = line({ id: 'm2', session: 's1', at: '2026-10-12T10:05:00Z' });
    appendFileSync(file, next.slice(0, 40));
    await scanner.scan([{ scope, configDir: config }]);
    expect(offset()).toBe(first);
    expect(totals(scope)).toEqual([{ session: 's1', output: 100, turns: 1 }]);

    appendFileSync(file, next.slice(40));
    await scanner.scan([{ scope, configDir: config }]);
    expect(offset()).toBeGreaterThan(first);
    expect(totals(scope)).toEqual([{ session: 's1', output: 200, turns: 2 }]);

    // Rewritten with other content: read from the start; responses counted before stay counted once.
    writeFileSync(file, line({ id: 'm1', session: 's1', at: '2026-10-12T10:00:00Z' }).replace('"cwd"', '"cwX"') + line({ id: 'm3', session: 's1', at: '2026-10-12T10:09:00Z' }));
    // Same size as before: only the time and the bytes tell it apart.
    utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    await scanner.scan([{ scope, configDir: config }]);
    expect(totals(scope)).toEqual([{ session: 's1', output: 300, turns: 3 }]);
  });

  it.skipIf(!canSymlink())('reads a config folder shared by two profiles once', async () => {
    const config = configDir();
    symlinkSync(config, join(dir, 'linked'));
    writeFileSync(join(config, 'projects', '-work-app', 's1.jsonl'), line({ id: 'm1', session: 's1', at: '2026-10-12T10:00:00Z' }));
    expect(scopeOf(join(dir, 'linked'))).toBe(scopeOf(config));
    await new UsageScanner(cache.db).scan([
      { scope: scopeOf(config), configDir: config },
      { scope: scopeOf(join(dir, 'linked')), configDir: join(dir, 'linked') },
    ]);
    expect(totals(scopeOf(config))).toEqual([{ session: 's1', output: 100, turns: 1 }]);
    expect((cache.db.prepare('SELECT COUNT(*) AS n FROM usage_files').get() as { n: number }).n).toBe(1);
  });

  it('keeps totals in UTC hours, per model', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    writeFileSync(
      join(config, 'projects', '-work-app', 's1.jsonl'),
      line({ id: 'm1', session: 's1', at: '2026-10-12T10:59:59+02:00' }) +
        line({ id: 'm2', session: 's1', at: '2026-10-12T09:00:00Z' }) +
        line({ id: 'm3', session: 's1', at: '2026-10-12T09:30:00Z', model: 'claude-opus-5-5' }),
    );
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    const rows = cache.db.prepare('SELECT hour, model, turns FROM session_usage ORDER BY hour, model').all();
    expect(rows).toEqual([
      { hour: Date.UTC(2026, 9, 12, 8), model: 'claude-sonnet-5-5', turns: 1 },
      { hour: Date.UTC(2026, 9, 12, 9), model: 'claude-opus-5-5', turns: 1 },
      { hour: Date.UTC(2026, 9, 12, 9), model: 'claude-sonnet-5-5', turns: 1 },
    ]);
    expect(hourOf(Date.UTC(2026, 9, 12, 9, 59, 59))).toBe(Date.UTC(2026, 9, 12, 9));
  });
});

describe('shares', () => {
  it('weighs cache writes 1.25×, cache reads 0.1× and output 5× against input', () => {
    expect(SHARE_WEIGHTS).toEqual({ input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 });
    expect(weightOf({ input: 100, cacheWrite: 100, cacheRead: 1000, output: 10 })).toBe(100 + 125 + 100 + 50);
    const shares = sharesOf([
      { key: 'a', weight: 300 },
      { key: 'b', weight: 100 },
    ]);
    expect(shares.get('a')).toEqual({ share: 0.75, measured: false });
  });

  it('uses a measured share and splits the rest by weight', () => {
    const shares = sharesOf(
      [
        { key: 'a', weight: 100 },
        { key: 'b', weight: 300 },
        { key: 'c', weight: 100 },
      ],
      new Map([['a', 0.6]]),
    );
    expect(shares.get('a')).toEqual({ share: 0.6, measured: true });
    expect(shares.get('b')!.share).toBeCloseTo(0.3);
    expect(shares.get('c')!.share).toBeCloseTo(0.1);
  });

  it('measures a session only while no other session ran', () => {
    const samples = [
      { at: 1000, percent: 10, resetsAt: 50_000, sessionId: null },
      { at: 2000, percent: 14, resetsAt: 50_000, sessionId: 'a' },
      { at: 3000, percent: 20, resetsAt: 50_000, sessionId: 'a' },
      { at: 4000, percent: 23, resetsAt: 50_000, sessionId: 'b' },
    ];
    const messages = [
      { at: 1500, sessionId: 'a' },
      { at: 2500, sessionId: 'a' },
      // b ran while a's second turn did: neither that step nor b's is measured.
      { at: 2800, sessionId: 'b' },
      { at: 3500, sessionId: 'b' },
    ];
    expect(measuredDeltas(samples, messages)).toEqual(new Map([['a', 4], ['b', 3]]));
    // Across a reset nothing is measured.
    expect(measuredDeltas([samples[0]!, { ...samples[1]!, resetsAt: 999_999 }], messages)).toEqual(new Map());
  });
});

describe('breakdown', () => {
  async function seeded() {
    const config = configDir();
    const scope = scopeOf(config);
    writeFileSync(
      join(config, 'projects', '-work-app', 'known.jsonl'),
      line({ id: 'k1', session: 'known', at: '2026-10-12T08:10:00Z', output: 1000, speed: 'fast' }) + line({ id: 'k2', session: 'known', at: '2026-10-11T08:10:00Z', output: 500, model: 'claude-opus-5-5' }),
    );
    writeFileSync(join(config, 'projects', '-work-app', 'other.jsonl'), line({ id: 'o1', session: 'other', at: '2026-10-12T09:10:00Z', output: 10, cwd: '/work/lib' }));
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    return scope;
  }
  const now = Date.UTC(2026, 9, 12, 10);

  it('groups by session, project, model and day, with shares that add up to one', async () => {
    const scope = await seeded();
    const range = periodRange('week', now, 'UTC');
    const query = { scope, period: 'week' as const, ...range, model: null, timeZone: 'UTC' };
    const bySession = breakdown(cache.db, { ...query, groupBy: 'session' }, lookup);
    expect(bySession.totals).toMatchObject({ sessions: 2, turns: 3, fastTurns: 1 });
    expect(bySession.rows.map((r) => [r.label, r.projectRoot, r.fastTurns])).toEqual([
      ['Known session', '/work/app', 1],
      ['Session', '/work/lib', 0],
    ]);
    expect(bySession.rows.reduce((sum, r) => sum + r.share, 0)).toBeCloseTo(1);
    expect(breakdown(cache.db, { ...query, groupBy: 'project' }, lookup).rows.map((r) => r.label)).toEqual(['app', 'lib']);
    expect(breakdown(cache.db, { ...query, groupBy: 'model' }, lookup).rows.map((r) => [r.label, r.sessions])).toEqual([
      ['claude-sonnet-5-5', 2],
      ['claude-opus-5-5', 1],
    ]);
    expect(breakdown(cache.db, { ...query, groupBy: 'day' }, lookup).rows.map((r) => r.label)).toEqual(['2026-10-12', '2026-10-11']);
    expect(bySession.buckets).toHaveLength(7);
    expect(bySession.bucket).toBe('day');
  });

  it('keeps local days in the time zone asked for', async () => {
    const scope = await seeded();
    // In Honolulu (UTC-10) 08:10 and 09:10 UTC are the evening before.
    const range = periodRange('week', now, 'Pacific/Honolulu');
    const days = breakdown(cache.db, { scope, period: 'week', ...range, groupBy: 'day', model: null, timeZone: 'Pacific/Honolulu' }, lookup);
    expect(days.rows.map((r) => r.label)).toEqual(['2026-10-11', '2026-10-10']);
  });

  it('shows Auto model routing as its own row, in totals and shares, and counts the sessions Auto picked per model', async () => {
    const scope = await seeded();
    const routing = new RoutingStore(cache.db);
    const tokens = { input: 1_000, output: 40, cacheRead: 0, cacheWrite: 0 };
    routing.record({ id: 'r1', scope, at: Date.UTC(2026, 9, 12, 8), model: 'claude-haiku-5-5', picked: 'sonnet', tokens });
    routing.record({ id: 'r2', scope, at: Date.UTC(2026, 9, 12, 9), model: 'claude-haiku-5-5', picked: 'opus', tokens });
    // Another login's routing call stays out.
    routing.record({ id: 'r3', scope: 'elsewhere', at: Date.UTC(2026, 9, 12, 9), model: 'claude-haiku-5-5', picked: 'haiku', tokens });
    routing.attach('r1', 'known');
    const range = periodRange('week', now, 'UTC');
    const query = { scope, period: 'week' as const, ...range, model: null, timeZone: 'UTC' };
    const byModel = breakdown(cache.db, { ...query, groupBy: 'model' }, lookup);
    expect(byModel.rows.map((r) => [r.label, r.sessions, r.byAuto ?? 0, r.autoRouting?.picks ?? null])).toEqual([
      ['claude-sonnet-5-5', 2, 1, null],
      ['claude-opus-5-5', 1, 0, null],
      ['Auto routing', 0, 0, 2],
    ]);
    expect(byModel.rows[0]!.autoChanged).toBeUndefined();
    // Once you move a session off Auto's pick, its model row says so: the clearest sign Auto picked wrong.
    createSessionSettingsStore(cache.db).set('known', { autoPick: { model: 'sonnet', reason: 'Small.', at: 1, tokens: 1, allowed: ['sonnet', 'opus'], left: true } });
    expect(breakdown(cache.db, { ...query, groupBy: 'model' }, lookup).rows[0]).toMatchObject({ byAuto: 1, autoChanged: 1 });
    expect(byModel.rows.reduce((sum, r) => sum + r.share, 0)).toBeCloseTo(1);
    expect(byModel.totals.turns).toBe(5);
    expect(byModel.totals.sessions).toBe(2);
    // In Day, the calls count inside their day.
    expect(breakdown(cache.db, { ...query, groupBy: 'day' }, lookup).rows.map((r) => [r.label, r.turns])).toEqual([
      ['2026-10-12', 4],
      ['2026-10-11', 1],
    ]);
  });

  it('shows catch-up summaries as their own row, next to Auto routing', async () => {
    const scope = await seeded();
    const tokens = { input: 900, output: 120, cacheRead: 0, cacheWrite: 0 };
    const summaries = new CatchUpUsageStore(cache.db);
    summaries.record({ id: 'c1', scope, at: Date.UTC(2026, 9, 12, 8), model: 'claude-haiku-5-5', sessionId: 'known', tokens });
    summaries.record({ id: 'c2', scope, at: Date.UTC(2026, 9, 12, 9), model: 'claude-haiku-5-5', sessionId: 'known', tokens });
    summaries.record({ id: 'c3', scope: 'elsewhere', at: Date.UTC(2026, 9, 12, 9), model: 'claude-haiku-5-5', sessionId: 'known', tokens });
    new RoutingStore(cache.db).record({ id: 'r1', scope, at: Date.UTC(2026, 9, 12, 8), model: 'claude-haiku-5-5', picked: 'sonnet', tokens });
    const range = periodRange('week', now, 'UTC');
    const result = breakdown(cache.db, { scope, period: 'week', ...range, groupBy: 'session', model: null, timeZone: 'UTC' }, lookup);
    const row = result.rows.find((r) => r.catchUpSummaries);
    expect(row).toMatchObject({ key: 'catch-up-summaries', label: 'Catch-up summaries', sessionId: null, turns: 2, catchUpSummaries: { calls: 2 }, tokens: { input: 1_800, output: 240 } });
    expect(result.rows.find((r) => r.autoRouting)?.autoRouting).toEqual({ picks: 1 });
    expect(result.rows.reduce((sum, r) => sum + r.share, 0)).toBeCloseTo(1);
  });

  it('narrows to one model, and counts hours for the 24-hour period', async () => {
    const scope = await seeded();
    const range = periodRange('day', now, 'UTC');
    const result = breakdown(cache.db, { scope, period: 'day', ...range, groupBy: 'session', model: 'claude-sonnet-5-5', timeZone: 'UTC' }, lookup);
    expect(result.bucket).toBe('hour');
    expect(result.buckets).toHaveLength(25);
    expect(result.totals.turns).toBe(2);
  });
});

describe('PlanHistoryStore', () => {
  it('records /usage results and rate-limit updates, and lists each window with its resets', () => {
    const store = new PlanHistoryStore(cache.db);
    const reset = Date.UTC(2026, 9, 12, 12);
    store.recordSnapshot('scope', {
      fetchedAt: Date.UTC(2026, 9, 12, 9),
      limits: [{ kind: 'session', group: 'session', percent: 20, resetsAt: reset, scope: null, severity: 'normal', isActive: true }],
      extraUsage: null,
    });
    store.recordEvent('scope', 's1', { rateLimitType: 'five_hour', utilization: 0.25, resetsAt: reset / 1000 }, Date.UTC(2026, 9, 12, 10));
    store.recordEvent('scope', 's1', { rateLimitType: 'seven_day_opus', utilization: 0.5 }, Date.UTC(2026, 9, 12, 10));
    const history = store.history('scope', Date.UTC(2026, 9, 12, 0), Date.UTC(2026, 9, 12, 23));
    expect(history.since).toBe(Date.UTC(2026, 9, 12, 9));
    expect(history.series).toEqual([{ kind: 'session', scope: null, points: [{ at: Date.UTC(2026, 9, 12, 9), percent: 20 }, { at: Date.UTC(2026, 9, 12, 10), percent: 25 }], resets: [reset] }]);
    expect(store.samples('scope', 'session', 0, Date.UTC(2026, 9, 13)).map((s) => s.sessionId)).toEqual([null, 's1']);
  });
});

describe('windowCosts', () => {
  const now = Date.UTC(2026, 9, 12, 10);
  const limit = (kind: string, resetsAt: number | null, scope: string | null = null) => ({ kind, group: kind.startsWith('weekly') ? 'weekly' : kind, percent: 10, resetsAt, scope, severity: 'normal', isActive: true });

  it('prices each running window from its start at API list prices, per model and helper call', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    writeFileSync(
      join(config, 'projects', '-work-app', 'known.jsonl'),
      line({ id: 'k1', session: 'known', at: '2026-10-12T08:10:00Z', output: 1000 }) + line({ id: 'k2', session: 'known', at: '2026-10-11T08:10:00Z', output: 500, model: 'claude-opus-5-5' }),
    );
    writeFileSync(join(config, 'projects', '-work-app', 'other.jsonl'), line({ id: 'o1', session: 'other', at: '2026-10-12T09:10:00Z', output: 10 }));
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    new CatchUpUsageStore(cache.db).record({ id: 'c1', scope, at: Date.UTC(2026, 9, 12, 9), model: 'claude-haiku-5-5', sessionId: 'known', tokens: { input: 900, output: 120, cacheRead: 0, cacheWrite: 0 } });

    const costs = windowCosts(
      cache.db,
      scope,
      [limit('session', Date.UTC(2026, 9, 12, 12, 30)), limit('weekly_all', Date.UTC(2026, 9, 15)), limit('weekly_scoped', Date.UTC(2026, 9, 15), 'Opus'), limit('weekly_old', now - 1), limit('weekly_unknown', null)],
      now,
    );
    // Sonnet 5.5 ($2 in, $10 out, $0.10 cache read, $2.50 cache write) for k1 and o1, Haiku 5.5 for the summary.
    const sonnet = (20 * 2 + 1010 * 10 + 2000 * 0.1 + 400 * 2.5) / 1e6;
    const haiku = (900 * 0.1 + 120 * 0.5) / 1e6;
    const opus = (10 * 4 + 500 * 20 + 1000 * 0.2 + 200 * 5) / 1e6;
    expect(costs.map((c) => c.kind)).toEqual(['session', 'weekly_all', 'weekly_scoped']);
    expect(costs[0]).toMatchObject({ from: Date.UTC(2026, 9, 12, 7, 30), partial: false });
    expect(costs[0]!.usd).toBeCloseTo(sonnet + haiku, 9);
    expect(costs[1]!.usd).toBeCloseTo(sonnet + haiku + opus, 9);
    expect(costs[2]).toMatchObject({ scope: 'Opus' });
    expect(costs[2]!.usd).toBeCloseTo(opus, 9);
  });

  it('says when tokens of a model without a price were left out', () => {
    new RoutingStore(cache.db).record({ id: 'r1', scope: 's', at: now - 60_000, model: 'some-other-model', picked: 'sonnet', tokens: { input: 1_000, output: 40, cacheRead: 0, cacheWrite: 0 } });
    expect(windowCosts(cache.db, 's', [limit('session', now + 3_600_000)], now)).toEqual([{ kind: 'session', scope: null, from: now - 4 * 3_600_000, usd: 0, partial: true }]);
  });
});

describe('costs in the breakdown and per session', () => {
  // At list prices: Sonnet 5.5 $2 in, $10 out, $0.10 cache read, $2.50 cache write; Opus 5.5 $4, $20, $0.20, $5.
  const sonnet = (output: number) => (10 * 2 + output * 10 + 1000 * 0.1 + 200 * 2.5) / 1e6;
  const opus = (output: number) => (10 * 4 + output * 20 + 1000 * 0.2 + 200 * 5) / 1e6;

  async function seeded() {
    const config = configDir();
    const scope = scopeOf(config);
    writeFileSync(
      join(config, 'projects', '-work-app', 'known.jsonl'),
      line({ id: 'k1', session: 'known', at: '2026-10-12T08:10:00Z', output: 1000 }) + line({ id: 'k2', session: 'known', at: '2026-10-11T08:10:00Z', output: 500, model: 'claude-opus-5-5' }),
    );
    writeFileSync(join(config, 'projects', '-work-app', 'other.jsonl'), line({ id: 'o1', session: 'other', at: '2026-10-12T09:10:00Z', output: 10 }));
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    return scope;
  }

  it('prices every row, bucket and the totals per model', async () => {
    const scope = await seeded();
    const now = Date.UTC(2026, 9, 12, 10);
    const range = periodRange('week', now, 'UTC');
    const query = { scope, period: 'week' as const, ...range, model: null, timeZone: 'UTC' };
    const bySession = breakdown(cache.db, { ...query, groupBy: 'session' }, lookup);
    const cost = (key: string) => bySession.rows.find((r) => r.key === key)!.cost!;
    // A session that used two models is priced per model, not at its main model's price.
    expect(cost('known')).toBeCloseTo(sonnet(1000) + opus(500), 9);
    expect(cost('other')).toBeCloseTo(sonnet(10), 9);
    expect(bySession.totals.cost).toBeCloseTo(sonnet(1000) + opus(500) + sonnet(10), 9);
    expect(bySession.buckets.reduce((sum, b) => sum + (b.cost ?? 0), 0)).toBeCloseTo(bySession.totals.cost!, 9);
    const byModel = breakdown(cache.db, { ...query, groupBy: 'model' }, lookup);
    expect(byModel.rows.find((r) => r.key === 'claude-opus-5-5')!.cost).toBeCloseTo(opus(500), 9);
  });

  it('adds up one session since it started, with the helper calls made for it', async () => {
    const scope = await seeded();
    new CatchUpUsageStore(cache.db).record({ id: 'c1', scope, at: Date.UTC(2026, 9, 12, 9), model: 'claude-haiku-5-5', sessionId: 'known', tokens: { input: 900, output: 120, cacheRead: 0, cacheWrite: 0 } });
    expect(sessionCost(cache.db, scope, 'known')!.usd).toBeCloseTo(sonnet(1000) + opus(500) + (900 * 0.1 + 120 * 0.5) / 1e6, 9);
    expect(sessionCost(cache.db, scope, 'known')!.partial).toBe(false);
    expect(sessionCost(cache.db, scope, 'nothing-yet')).toBeNull();
  });

  it('prices writes to the hour-long cache at twice the input price', async () => {
    const config = configDir();
    const scope = scopeOf(config);
    writeFileSync(join(config, 'projects', '-work-app', 'known.jsonl'), line({ id: 'h1', session: 'known', at: '2026-10-12T08:10:00Z', output: 1000, write: 200, write1h: 200 }));
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    // Sonnet 5.5's hour-long cache write is $4 per million, against $2.50 for the 5-minute one.
    const hourLong = sonnet(1000) + (200 * 4 - 200 * 2.5) / 1e6;
    expect(sessionCost(cache.db, scope, 'known')!.usd).toBeCloseTo(hourLong, 9);
    const now = Date.UTC(2026, 9, 12, 10);
    const range = periodRange('week', now, 'UTC');
    expect(breakdown(cache.db, { scope, period: 'week', ...range, model: null, timeZone: 'UTC', groupBy: 'session' }, lookup).totals.cost).toBeCloseTo(hourLong, 9);
  });

  it("prices Haiku 5.5's requests over 100k prompt tokens at the higher price, each request on its own", async () => {
    const config = configDir();
    const scope = scopeOf(config);
    writeFileSync(
      join(config, 'projects', '-work-app', 'known.jsonl'),
      line({ id: 'l1', model: 'claude-haiku-5-5', session: 'known', at: '2026-10-12T08:10:00Z', read: 120_000 }) + line({ id: 's1', model: 'claude-haiku-5-5', session: 'known', at: '2026-10-12T08:20:00Z', read: 90_000 }),
    );
    await new UsageScanner(cache.db).scan([{ scope, configDir: config }]);
    // Up to 100k: $0.10 in, $0.50 out, $0.01 cache read, $0.125 cache write. Over it, five times that.
    const short = (10 * 0.1 + 100 * 0.5 + 90_000 * 0.01 + 200 * 0.125) / 1e6;
    const long = (10 * 0.5 + 100 * 2.5 + 120_000 * 0.05 + 200 * 0.625) / 1e6;
    expect(sessionCost(cache.db, scope, 'known')!.usd).toBeCloseTo(short + long, 12);
    const now = Date.UTC(2026, 9, 12, 10);
    const range = periodRange('week', now, 'UTC');
    expect(breakdown(cache.db, { scope, period: 'week', ...range, model: null, timeZone: 'UTC', groupBy: 'session' }, lookup).totals.cost).toBeCloseTo(short + long, 12);
    // A helper call is one request: its own prompt size picks its price.
    new CatchUpUsageStore(cache.db).record({ id: 'c1', scope, at: Date.UTC(2026, 9, 12, 9), model: 'claude-haiku-5-5', sessionId: 'known', tokens: { input: 101_000, output: 100, cacheRead: 0, cacheWrite: 0 } });
    expect(sessionCost(cache.db, scope, 'known')!.usd).toBeCloseTo(short + long + (101_000 * 0.5 + 100 * 2.5) / 1e6, 12);
  });
});
