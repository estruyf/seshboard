import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { AgentOutbox, OUTBOX_KEEP_MS } from './agentOutbox.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-outbox-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return cache.db;
}

describe('AgentOutbox', () => {
  it('keeps messages per computer in order, and drops them after a day', () => {
    let now = 1_000;
    const outbox = new AgentOutbox(tempDb(), () => now);
    const agent = { sessionId: 'a1', title: 'Fix' };
    outbox.add('c1', 'Smoke', { sessionId: 's1', text: 'one', agent });
    outbox.add('c2', 'Other', { sessionId: 's2', text: 'elsewhere', agent });
    now += 10;
    outbox.add('c1', 'Smoke', { sessionId: 's1', text: 'two', agent });
    const pending = outbox.pending('c1');
    expect(pending.map((item) => item.params.text)).toEqual(['one', 'two']);
    expect(pending[0]).toMatchObject({ computerId: 'c1', title: 'Smoke', createdAt: 1_000, params: { sessionId: 's1', agent } });
    outbox.remove(pending[0]!.id);
    expect(outbox.pending('c1').map((item) => item.params.text)).toEqual(['two']);
    now = 1_005 + OUTBOX_KEEP_MS;
    expect(outbox.pending('c1').map((item) => item.params.text)).toEqual(['two']);
    expect(outbox.pending('c2')).toEqual([]);
  });
});
