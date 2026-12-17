import { describe, expect, it } from 'vitest';
import type { SessionHostInfo, SyncComingBack, SyncIssue, SyncStatus } from '@seshboard/protocol/client';
import { changesText, comingBackLines, NO_SETTLING, settleHide, settlePrune, settleRestore, visibleIssues, deviceDetail, displayIssues, footerView, githubRepoOf, isProjectIgnored, isProjectToFix, namesText, passphraseStrength, preferencesFromSync, projectStateText, restartText, statusLine, syncedAgo, syncedPreferences, themesToApply, touchedSessions, whatSections, withLocalCompanionSlots } from './syncView.ts';

const NOW = 1_800_000_000_000;
const status = (over: Partial<SyncStatus> = {}): SyncStatus => ({
  state: 'idle',
  backend: { kind: 'git', location: 'git@github.com:me/agent-sync.git' },
  encrypted: false,
  deviceId: 'd',
  deviceName: 'MacBook Pro',
  lastSyncAt: NOW - 2 * 60_000,
  cloneDir: '/Users/me/.seshboard/sync',
  lastError: null,
  waiting: 0,
  items: 10,
  issues: [],
  profileNames: {},
  ...over,
});
const issue = (kind: SyncIssue['kind'], key: string, label = key): SyncIssue => ({ key, kind, label, detail: null, itemId: null, projectId: null });

describe('sync wording', () => {
  it('says when a device last synced', () => {
    expect(syncedAgo(NOW - 10_000, NOW)).toBe('just now');
    expect(syncedAgo(NOW - 4 * 60_000, NOW)).toBe('4 min ago');
    expect(syncedAgo(NOW - 2 * 3_600_000, NOW)).toBe('2 hours ago');
    expect(syncedAgo(NOW - 30 * 3_600_000, NOW)).toBe('yesterday');
  });

  it('puts projects not on this device in one issue, and keeps one alone as it is', () => {
    const many = displayIssues([issue('projectNotHere', 'a'), issue('missingToken', 't'), issue('projectNotHere', 'b'), issue('projectNotHere', 'c')]);
    expect(many.map((i) => i.label)).toEqual(['t', '3 projects are not on this device']);
    expect(many[1]!.key).toBe('projects-not-here');
    expect(displayIssues([issue('projectNotHere', 'a', 'infra is not on this device')]).map((i) => i.label)).toEqual(['infra is not on this device']);
  });

  it('shows the footer state: paused only when sync fails, things to fix in caution, then offline, syncing, synced', () => {
    expect(footerView(null)).toBeNull();
    expect(footerView(status({ state: 'off' }))).toBeNull();
    expect(footerView(status({ state: 'paused', lastError: 'Git asked to sign in' }), NOW)).toMatchObject({ kind: 'paused', label: 'Sync paused', tone: 'error', tooltip: 'Sync paused: Git asked to sign in' });
    expect(footerView(status({ issues: [issue('projectNotHere', 'a'), issue('projectNotHere', 'b'), issue('heldItem', 'h')] }), NOW)).toMatchObject({ kind: 'fix', label: '2 to fix', tone: 'caution' });
    expect(footerView(status({ state: 'offline', waiting: 3 }), NOW)).toMatchObject({ label: 'Offline (3 waiting)', tone: 'muted' });
    expect(footerView(status({ state: 'syncing' }), NOW)?.label).toBe('Syncing…');
    expect(footerView(status(), NOW)).toMatchObject({ label: 'Synced', tooltip: 'Synced 2 min ago' });
  });

  it('writes the status line with the repository without its scheme', () => {
    expect(statusLine(status(), NOW)).toBe('Up to date · synced 2 min ago · github.com/me/agent-sync');
    expect(statusLine(status({ state: 'offline', waiting: 1, backend: { kind: 'git', location: 'https://github.com/me/s.git' } }), NOW)).toBe('Offline, 1 change waiting · synced 2 min ago · github.com/me/s');
  });

  it('says what came in, in a few words', () => {
    expect(changesText(['settings.json', 'skills/review', 'skills/smoke-step'])).toBe('settings.json and 2 skills');
    expect(changesText(['CLAUDE.md', 'rules/a.md', 'rules/b.md', 'rules/c.md', 'agents/x.md'])).toBe('CLAUDE.md, 3 rules and an agent');
    expect(restartText({ devices: ['MacBook Air'], labels: ['settings.json', 'skills/a', 'skills/b'] })).toBe('New settings from MacBook Air: settings.json and 2 skills. Restart to use them.');
    expect(namesText(['A', 'B', 'A'])).toBe('A and B');
  });

  it('finds the running sessions a change reaches, by provider, profile and project', () => {
    const host = (sessionId: string, over: Partial<SessionHostInfo>): SessionHostInfo => ({ sessionId, cwd: '/w/app', state: 'idle', profileId: 'p1', ...over }) as SessionHostInfo;
    const hosts = [
      host('a', {}),
      host('b', { profileId: 'p2' }),
      host('c', { state: 'closed' }),
      host('d', { provider: 'copilot' }),
      host('e', { cwd: '/w/other' }),
      host('f', { cwd: '/w/app/.claude/worktrees/x', state: 'running' }),
    ];
    const touched = touchedSessions(
      {
        devices: ['Air'],
        items: [],
        restart: [
          { provider: 'claude', profileId: 'p1', projectRoot: null, labels: ['settings.json'] },
          { provider: 'claude', profileId: null, projectRoot: '/w/app', labels: ['skills/x'] },
        ],
      },
      hosts,
    );
    expect([...touched]).toEqual([
      ['a', ['settings.json', 'skills/x']],
      ['b', ['skills/x']],
      ['e', ['settings.json']],
      ['f', ['settings.json', 'skills/x']],
    ]);
  });

  it('describes a device, and when it needs an update', () => {
    expect(deviceDetail({ id: 'x', name: 'PC', os: 'windows', appVersion: '1.5.2', lastSyncedAt: 0, profiles: 2, thisDevice: false, needsUpdate: true })).toBe('Windows · 2 profiles · needs a Seshboard update to get the newest settings');
    expect(deviceDetail({ id: 'x', name: 'Mac', os: 'macos', appVersion: '1.6.0', lastSyncedAt: 0, profiles: null, thisDevice: true, needsUpdate: false })).toBe('macOS');
  });

  it('rates passphrases, with the minimum length as the only rule', () => {
    expect(passphraseStrength('short').ok).toBe(false);
    expect(passphraseStrength('correct horse battery').label).toBe('Strong');
    expect(passphraseStrength('abcdefgh').label).toMatch(/^Weak/);
  });

  it('keeps the left rail’s companions on this device: not synced, and kept where they are when a sync comes in', () => {
    expect(syncedPreferences({ navRailOrder: ['home', '@a', '@b', 'sessions', 'browser'] }).navRailOrder).toEqual(['home', 'sessions', 'browser']);
    // Dragged above Sessions here; the other device's order (moved Browser up) has none of them.
    expect(withLocalCompanionSlots(['home', 'browser', 'sessions'], ['home', '@a', '@b', 'sessions', 'browser'])).toEqual(['home', '@a', '@b', 'browser', 'sessions']);
    // At the very top, under Sessions, and after an item the other device no longer has.
    expect(withLocalCompanionSlots(['home', 'sessions'], ['@a', 'home', 'sessions', '@b'])).toEqual(['@a', 'home', 'sessions', '@b']);
    expect(withLocalCompanionSlots(['home', 'sessions'], ['home', 'sessions', 'running', '@a'])).toEqual(['home', 'sessions', '@a']);
    // Another device's companions never come in.
    expect(withLocalCompanionSlots(['home', '@other', 'sessions'], ['home', 'sessions'])).toEqual(['home', 'sessions']);
    expect(preferencesFromSync({ theme: 'dark', navRailOrder: ['home', 'sessions'] }, { navRailOrder: ['home', '@a', 'sessions'] })).toEqual({ navRailOrder: ['home', '@a', 'sessions'], theme: 'dark' });
    expect(preferencesFromSync({ theme: 'dark' }, { navRailOrder: ['home', '@a', 'sessions'] })).toEqual({ theme: 'dark' });
  });

  it('keeps other computers’ companions on the rail on this device: their pins and places, mixed with local ones', () => {
    const pins = [{ computerId: 'pc-1', id: 'c-1', name: 'Innie', computerName: 'involv-elio', appearance: 'face', body: 'blob', color: 'violet' }];
    const synced = syncedPreferences({ navRailRemoteCompanions: pins, navRailOrder: ['home', 'sessions', '@pc-1:c-1', '@a', 'browser'] });
    expect(synced.navRailRemoteCompanions).toBeUndefined();
    expect(synced.navRailOrder).toEqual(['home', 'sessions', 'browser']);
    expect(withLocalCompanionSlots(['home', 'browser', 'sessions'], ['home', 'sessions', '@pc-1:c-1', '@a', 'browser'])).toEqual(['home', 'browser', 'sessions', '@pc-1:c-1', '@a']);
    expect(preferencesFromSync({ navRailRemoteCompanions: [], navRailOrder: ['home', 'sessions'] }, { navRailOrder: ['home', '@pc-1:c-1', 'sessions'] })).toEqual({ navRailOrder: ['home', '@pc-1:c-1', 'sessions'] });
  });

  it('leaves this device’s own preferences out, and adds or replaces only themes that differ', () => {
    expect(Object.keys(syncedPreferences({ theme: 'dark', notificationsPausedUntil: 5, fileLinkClickRevision: 2, sidebarStyle: 'large' }))).toEqual(['sidebarStyle', 'theme']);
    const mine = { name: 'Ocean', colors: { bg: '#000' } };
    expect(themesToApply([mine, { name: 'ocean', colors: { bg: '#111' } }, { name: 'Forest' }], [mine])).toEqual([
      { raw: { name: 'ocean', colors: { bg: '#111' } }, how: 'replace' },
      { raw: { name: 'Forest' }, how: 'add' },
    ]);
  });

  it('clones only GitHub repositories from here', () => {
    expect(githubRepoOf('github.com/acme/infra')).toBe('acme/infra');
    expect(githubRepoOf('github.com/acme/app#apps/web')).toBe('acme/app');
    expect(githubRepoOf('gitlab.com/acme/app')).toBeNull();
  });
});

describe('whatSections', () => {
  it('puts Seshboard first, then memory, then the AI tools, and leaves out empty sections', () => {
    const groups = [{ group: 'claude' as const }, { group: 'memory' as const }, { group: 'copilot' as const }, { group: 'seshboard' as const }, { group: 'projectMemory' as const }];
    expect(whatSections(groups).map((s) => [s.title, s.groups.map((g) => g.group)])).toEqual([
      ['Seshboard', ['seshboard']],
      ['Memory', ['memory', 'projectMemory']],
      ['AI tools', ['claude', 'copilot']],
    ]);
    expect(whatSections([{ group: 'codex' as const }]).map((s) => s.title)).toEqual(['AI tools']);
  });
});

describe('synced projects on this device', () => {
  it('tells an ignored project from one nobody decided on', () => {
    expect(isProjectIgnored({ state: 'notHere', how: 'manual' })).toBe(true);
    expect(isProjectIgnored({ state: 'notHere', how: null })).toBe(false);
    expect(projectStateText({ state: 'notHere', how: 'manual' })).toBe('ignored on this device');
    expect(projectStateText({ state: 'notHere', how: null })).toBe('not on this device');
    expect(projectStateText({ state: 'linked', how: 'auto' })).toBeNull();
  });

  it('leaves an ignored project out of the ones to fix', () => {
    expect(isProjectToFix({ state: 'notHere', how: null })).toBe(true);
    expect(isProjectToFix({ state: 'notHere', how: 'manual' })).toBe(false);
    expect(isProjectToFix({ state: 'moved', how: 'manual' })).toBe(true);
    expect(isProjectToFix({ state: 'choose', how: null })).toBe(true);
    expect(isProjectToFix({ state: 'localOnly', how: 'local-only' })).toBe(false);
  });
});

describe('ignoring projects in the Overview', () => {
  const notHere = (id: string): SyncIssue => ({ ...issue('projectNotHere', `missing:${id}`, `${id} isn’t on this device`), projectId: id });
  const engine = [issue('heldItem', 'held:x'), notHere('a'), notHere('b'), notHere('c'), notHere('d')];
  const ids = (list: SyncIssue[]) => list.map((i) => i.projectId ?? i.key);

  it('takes each one out at once, several in a row, before the engine says so', () => {
    let settling = NO_SETTLING;
    settling = settleHide(settling, 'a');
    expect(ids(visibleIssues(engine, settling))).toEqual(['held:x', 'b', 'c', 'd']);
    settling = settleHide(settling, 'b');
    settling = settleHide(settling, 'c');
    expect(ids(visibleIssues(engine, settling))).toEqual(['held:x', 'd']);
    // A status from before the Ignores keeps them hidden.
    expect(settlePrune(settling, engine)).toBe(settling);
    // The engine's status catches up: forgotten, so a project that needs fixing again comes back.
    const later = [issue('heldItem', 'held:x'), notHere('c'), notHere('d')];
    settling = settlePrune(settling, later);
    expect([...settling.hidden]).toEqual(['c']);
    expect(ids(visibleIssues([...later, notHere('a')], settling))).toEqual(['held:x', 'd', 'a']);
  });

  it('brings one back with why when the engine refuses, and leaves the others hidden', () => {
    let settling = settleHide(settleHide(NO_SETTLING, 'a'), 'b');
    settling = settleRestore(settling, 'a', 'The sync is off.');
    expect(ids(visibleIssues(engine, settling))).toEqual(['held:x', 'a', 'c', 'd']);
    expect(settling.errors.get('a')).toBe('The sync is off.');
    // Trying again clears the error.
    settling = settleHide(settling, 'a');
    expect(settling.errors.has('a')).toBe(false);
    expect(ids(visibleIssues(engine, settling))).toEqual(['held:x', 'c', 'd']);
  });
});

describe('Schedules ticked again', () => {
  const change = (over: Partial<SyncComingBack> = {}): SyncComingBack => ({ reached: true, replaced: [], removed: [], added: [], sent: [], ...over });
  const s = (name: string) => ({ id: name, name });

  it('asks only when something here is replaced or removed, or the sync does not answer', () => {
    expect(comingBackLines(change({ added: [s('A')], sent: [s('B')] }))).toEqual([]);
    expect(comingBackLines(change({ reached: false })).map((l) => l.kind)).toEqual(['offline']);
    expect(comingBackLines(change({ replaced: [{ ...s('A'), pause: 'resumed' }, { ...s('B'), pause: null }], removed: [s('C')], added: [s('D')], sent: [s('E')] }))).toEqual([
      { kind: 'replaced', title: '2 schedules take their synced version', names: 'A (paused here, on in the sync), B' },
      { kind: 'removed', title: '1 schedule leaves this device: deleted on another one', names: 'C' },
      { kind: 'added', title: '1 schedule comes here from the sync', names: 'D' },
      { kind: 'sent', title: '1 schedule goes to your other devices', names: 'E' },
    ]);
  });
});
