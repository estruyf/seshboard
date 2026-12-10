import { describe, expect, it } from 'vitest';
import type { Trigger, TriggerGhHealth } from '@seshboard/protocol/client';
import { ghBanner, ghPausedKey, healthLine } from './ghHealth.ts';

const NOW = new Date(2026, 5, 1, 13, 0).getTime();
const at = (h: number, m: number) => new Date(2026, 5, 1, h, m).getTime();
const health = (over: Partial<TriggerGhHealth> = {}): TriggerGhHealth => ({ state: 'ok', login: 'mara-k', rateLimit: { limit: 5000, remaining: 4800, resetsAt: at(14, 20) }, message: null, at: NOW, ...over });
const trigger = (over: Partial<Trigger>): Trigger => ({ id: 'x', paused: false, pausedReason: null, blockedUntil: null, ...over }) as Trigger;

describe('healthLine', () => {
  it('is quiet when all is well', () => {
    expect(healthLine(health(), NOW)).toEqual({ text: 'gh signed in as mara-k · rate limit fine', tone: 'muted' });
    expect(healthLine(health({ rateLimit: null, login: null }), NOW).text).toBe('gh signed in · rate limit fine');
  });
  it('says when the limit is low or used up, and forgets one that has reset', () => {
    expect(healthLine(health({ rateLimit: { limit: 5000, remaining: 420, resetsAt: at(14, 20) } }), NOW)).toEqual({ text: 'gh signed in as mara-k · rate limit low: 420 left, resets 14:20', tone: 'caution' });
    expect(healthLine(health({ rateLimit: { limit: 5000, remaining: 0, resetsAt: at(14, 20) } }), NOW).tone).toBe('error');
    expect(healthLine(health({ rateLimit: { limit: 5000, remaining: 0, resetsAt: at(12, 0) } }), NOW).tone).toBe('muted');
  });
  it('says what is wrong with gh', () => {
    expect(healthLine(health({ state: 'signed-out', login: null, rateLimit: null }), NOW)).toEqual({ text: 'gh is signed out. Run gh auth login in a terminal.', tone: 'error' });
    expect(healthLine(health({ state: 'missing' }), NOW).tone).toBe('error');
    expect(healthLine(health({ state: 'failed', message: 'Something broke.' }), NOW)).toEqual({ text: "gh didn't answer: Something broke", tone: 'caution' });
  });
});

describe('ghBanner', () => {
  const signedOut = (id: string) => trigger({ id, paused: true, pausedReason: 'gh is signed out' });
  it('needs two triggers held back by the same problem', () => {
    expect(ghBanner([signedOut('a')], null, NOW)).toBeNull();
    expect(ghBanner([signedOut('a'), trigger({ id: 'b', paused: true, pausedReason: 'Repository not found' })], null, NOW)).toBeNull();
    expect(ghBanner([signedOut('a'), signedOut('b')], null, NOW)).toMatchObject({ problem: 'signed-out', title: 'gh is signed out', body: '2 triggers are paused because gh can\'t reach GitHub. Run gh auth login in a terminal, then resume them.' });
  });
  it('says to resume once gh is signed in again', () => {
    expect(ghBanner([signedOut('a'), signedOut('b')], health(), NOW)?.body).toBe('gh is signed in again. Resume the 2 triggers it paused.');
  });
  it('does not call an answer older than the last failed check "signed in again"', () => {
    const checked = (id: string) => trigger({ id, paused: true, pausedReason: 'gh is signed out', lastCheckedAt: NOW + 1_000 });
    const stale = ghBanner([checked('a'), checked('b')], health({ at: NOW }), NOW + 2_000);
    expect(stale?.body).toContain('Run gh auth login');
    expect(stale?.fixed).toBe(false);
    expect(ghBanner([checked('a'), checked('b')], health({ at: NOW + 5_000 }), NOW + 6_000)?.body).toContain('signed in again');
  });
  it('keys the set of triggers gh paused', () => {
    expect(ghPausedKey([trigger({ id: 'b', paused: true, pausedReason: 'gh is signed out' }), trigger({ id: 'a', paused: true, pausedReason: 'gh is signed out' }), trigger({ id: 'c' })], NOW)).toBe('a,b');
  });
  it('counts triggers waiting out a rate limit, and names when they look again', () => {
    const waiting = (id: string, h: number) => trigger({ id, blockedUntil: at(h, 0) });
    const banner = ghBanner([waiting('a', 13 + 1), waiting('b', 15), trigger({ id: 'old', blockedUntil: at(12, 0) })], null, NOW);
    expect(banner).toMatchObject({ problem: 'rate-limited', body: '2 triggers wait for the rate limit. They look again by 15:00.' });
    expect(banner?.triggers).toHaveLength(2);
  });
  it('knows gh missing', () => {
    const gone = (id: string) => trigger({ id, paused: true, pausedReason: "GitHub CLI (gh) isn't installed" });
    expect(ghBanner([gone('a'), gone('b')], null, NOW)?.problem).toBe('missing');
  });
});
