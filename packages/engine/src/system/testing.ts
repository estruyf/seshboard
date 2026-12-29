import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import type { AppStateStore, JsonValue } from '../db/appState.ts';

/** A fresh git repository with git's own config only, removed after the test: a folder where git reads are read-only. */
export function plainRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-repo-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', dir]);
  return dir;
}

/** The same with a config that makes git status run a program: git reads there are refused. */
export function riskyRepo(): string {
  const dir = plainRepo();
  execFileSync('git', ['config', 'core.fsmonitor', './watch'], { cwd: dir });
  return dir;
}

/**
 * Lets every promise that can go on do so, without a turn of the event loop: a git process under way can't end
 * meanwhile, however slow the machine is. A timer of 0 ms gives no such promise.
 */
export const promisesSettled = () => new Promise<void>((resolve) => process.nextTick(resolve));

/** In-memory AppStateStore for tests. */
export function appStateFake(initial: Record<string, JsonValue> = {}): AppStateStore & { dump(): Record<string, JsonValue> } {
  const data = new Map(Object.entries(initial));
  return {
    get: (key) => data.get(key) ?? null,
    set: (key, value) => void data.set(key, value),
    dump: () => Object.fromEntries(data),
  };
}
