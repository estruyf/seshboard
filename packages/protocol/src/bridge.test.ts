import { describe, expect, it } from 'vitest';
import { sanitizeHelperModel } from './autoModel.ts';
import { asksSkimMarks, DEFAULT_PREFERENCES, NAV_RAIL_ITEMS, NEW_USER_PREFERENCES, DEFAULT_SOUNDS, FILE_LINK_CLICK_REVISION, mergePreferences, preferencesFromDisk, resolveSound, sanitizePreferences, type Preferences, type SoundList, type SoundPrefs } from './bridge.ts';

describe('contextWarning preference', () => {
  it('warns about a large context from 60%, and asks on quitting only once until turned on', () => {
    expect(DEFAULT_PREFERENCES.contextWarning).toEqual({ enabled: true, percent: 60, notifyExpiry: true, onQuit: false, quitTipShown: false });
  });

  it('keeps the percentage to 40–95 in steps of 5, and fills in what is missing', () => {
    expect(sanitizePreferences({ contextWarning: { percent: 72 } })).toEqual({ contextWarning: { ...DEFAULT_PREFERENCES.contextWarning, percent: 70 } });
    expect(sanitizePreferences({ contextWarning: { percent: 5, onQuit: true } }).contextWarning).toMatchObject({ percent: 40, onQuit: true });
    expect(sanitizePreferences({ contextWarning: { percent: 120 } }).contextWarning?.percent).toBe(95);
    expect(sanitizePreferences({ contextWarning: 'on' })).toEqual({});
  });

  it('merges a change field by field', () => {
    const merged = sanitizePreferences(mergePreferences({ ...DEFAULT_PREFERENCES, contextWarning: { ...DEFAULT_PREFERENCES.contextWarning, percent: 80 } }, { contextWarning: { quitTipShown: true } }));
    expect(merged.contextWarning).toMatchObject({ percent: 80, quitTipShown: true, enabled: true });
  });
});

describe('updateChannel preference', () => {
  it('is Stable or Beta, and Nightly (which Beta replaced) becomes Beta', () => {
    expect(DEFAULT_PREFERENCES.updateChannel).toBe('stable');
    expect(sanitizePreferences({ updateChannel: 'beta' })).toEqual({ updateChannel: 'beta' });
    expect(sanitizePreferences({ updateChannel: 'nightly' })).toEqual({ updateChannel: 'beta' });
    expect(sanitizePreferences({ updateChannel: 'alpha' })).toEqual({});
  });
});

describe('dockActivity preference', () => {
  it('is Light by default, and keeps Off, Light and Smooth', () => {
    expect(DEFAULT_PREFERENCES.dockActivity).toBe('light');
    for (const mode of ['off', 'light', 'smooth'] as const) expect(sanitizePreferences({ dockActivity: mode })).toEqual({ dockActivity: mode });
    expect(sanitizePreferences({ dockActivity: 'fast' })).toEqual({});
  });

  it('turns the old switch into a mode: on is Light, off is Off', () => {
    expect(sanitizePreferences({ dockActivity: true })).toEqual({ dockActivity: 'light' });
    expect(sanitizePreferences({ dockActivity: false })).toEqual({ dockActivity: 'off' });
  });
});

describe('sidebarCollapsed preference (removed)', () => {
  it('is gone: an old file with it still loads, without the key', () => {
    expect('sidebarCollapsed' in DEFAULT_PREFERENCES).toBe(false);
    expect(sanitizePreferences({ sidebarCollapsed: 'minimal', sidebarStyle: 'compact' })).toEqual({ sidebarStyle: 'compact' });
    expect(sanitizePreferences({ sidebarCollapsed: 'closed' })).toEqual({});
  });
});

describe('nav rail preferences', () => {
  it('shows every item in the default order by default', () => {
    expect(DEFAULT_PREFERENCES.navRailOrder).toEqual(['home', 'sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'browser', 'projects', 'computers', 'running']);
    expect(DEFAULT_PREFERENCES.navRailHidden).toEqual([]);
  });

  it('keeps the known items hidden from the rail, once each, in the default order', () => {
    expect(sanitizePreferences({ navRailHidden: ['activity', 'home', 'activity', 'settings', 'nope', 3] })).toEqual({ navRailHidden: ['home', 'activity'] });
    expect(sanitizePreferences({ navRailHidden: 'home' })).toEqual({});
  });

  it("keeps the rail's order with every item once, a missing one at its own place", () => {
    expect(sanitizePreferences({ navRailOrder: ['browser', 'home', 'sessions', 'upcoming', 'activity', 'projects', 'computers', 'running'] })).toEqual({
      // Triggers and Canvases, which came later, go right after Upcoming and Activity.
      navRailOrder: ['browser', 'home', 'sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'projects', 'computers', 'running'],
    });
    expect(sanitizePreferences({ navRailOrder: ['activity', 'home', 'new', 'settings', 'activity'] })).toEqual({
      navRailOrder: ['activity', 'canvases', 'sessions', 'upcoming', 'triggers', 'home', 'browser', 'projects', 'computers', 'running'],
    });
    expect(sanitizePreferences({ navRailOrder: 'home' })).toEqual({});
    // A canvas of yours keeps its place among the items; anything else that is not an item is left out.
    expect(sanitizePreferences({ navRailOrder: ['~fm', 'home', 'sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'browser', 'projects', 'computers', 'running', 'fm', '~fm', '~BAD'] }).navRailOrder).toEqual(['~fm', 'home', 'sessions', 'upcoming', 'triggers', 'activity', 'canvases', 'browser', 'projects', 'computers', 'running']);
    // Triggers, which came later, goes right after Upcoming, wherever you moved that.
    expect(sanitizePreferences({ navRailOrder: ['upcoming', 'home', 'sessions', 'activity', 'canvases', 'browser', 'projects', 'computers', 'running'] }).navRailOrder).toEqual(['upcoming', 'triggers', 'home', 'sessions', 'activity', 'canvases', 'browser', 'projects', 'computers', 'running']);
  });
});

describe('sidebar view and rail preferences', () => {
  it('groups by state, shows Done and keeps every tool on the rail by default', () => {
    expect(DEFAULT_PREFERENCES.sidebarGroup).toBe('state');
    expect(DEFAULT_PREFERENCES.sidebarShowDone).toBe(true);
    expect(DEFAULT_PREFERENCES.railHidden).toEqual([]);
  });

  it('keeps state and project, and drops anything else', () => {
    expect(sanitizePreferences({ sidebarGroup: 'project' })).toEqual({ sidebarGroup: 'project' });
    expect(sanitizePreferences({ sidebarGroup: 'state' })).toEqual({ sidebarGroup: 'state' });
    expect(sanitizePreferences({ sidebarGroup: 'day' })).toEqual({});
  });

  it('keeps Show Done only as a boolean', () => {
    expect(sanitizePreferences({ sidebarShowDone: false })).toEqual({ sidebarShowDone: false });
    expect(sanitizePreferences({ sidebarShowDone: 'no' })).toEqual({});
  });

  it('groups sub-sessions by state with every group open, and keeps only known groups closed', () => {
    expect(DEFAULT_PREFERENCES).toMatchObject({ subSessionGroups: true, subSessionGroupsClosed: [] });
    expect(sanitizePreferences({ subSessionGroups: false, subSessionGroupsClosed: ['open', 'needs-you', 'gone', 'working'] })).toEqual({ subSessionGroups: false, subSessionGroupsClosed: ['working', 'open'] });
    expect(sanitizePreferences({ subSessionGroups: 1, subSessionGroupsClosed: 'open' })).toEqual({});
  });

  it('keeps the known tools hidden from the rail, once each, in the rail order', () => {
    expect(sanitizePreferences({ railHidden: ['ask', 'changes', 'ask', 'nope', 3] })).toEqual({ railHidden: ['changes', 'ask'] });
    expect(sanitizePreferences({ railHidden: 'ask' })).toEqual({});
  });

  it("keeps the rail's order with every tool once, a missing one at its own place", () => {
    expect(DEFAULT_PREFERENCES.railOrder).toEqual(['files', 'changes', 'terminal', 'web', 'ask', 'agents', 'commands', 'access', 'note']);
    expect(sanitizePreferences({ railOrder: ['web', 'changes', 'terminal', 'preview', 'commands', 'agents', 'ask'] })).toEqual({ railOrder: ['files', 'web', 'changes', 'terminal', 'commands', 'agents', 'ask', 'access', 'note'] });
    expect(sanitizePreferences({ railOrder: ['terminal', 'changes', 'mods', 'nope', 'terminal'] })).toEqual({ railOrder: ['files', 'terminal', 'changes', 'web', 'ask', 'agents', 'commands', 'access', 'note'] });
    expect(sanitizePreferences({ railOrder: 'web' })).toEqual({});
  });

  it('keeps the apps pinned to the rail as editor ids, once each, in their order', () => {
    expect(DEFAULT_PREFERENCES.railApps).toEqual([]);
    expect(sanitizePreferences({ railApps: ['finder', 'vscode', 'finder', 'Bad Id', 3, '../x'] })).toEqual({ railApps: ['finder', 'vscode'] });
    expect(sanitizePreferences({ railApps: 'finder' })).toEqual({});
  });
});

describe('fileLinkClick preference', () => {
  const REV = FILE_LINK_CLICK_REVISION;

  it('opens files in Seshboard by default, on the current revision', () => {
    expect(DEFAULT_PREFERENCES.fileLinkClick).toBe('switchboard');
    expect(DEFAULT_PREFERENCES.fileLinkClickRevision).toBe(REV);
  });

  it('keeps the editor and Seshboard, whatever the revision, and drops anything else', () => {
    expect(sanitizePreferences({ fileLinkClick: 'editor' })).toEqual({ fileLinkClick: 'editor' });
    expect(sanitizePreferences({ fileLinkClick: 'editor', fileLinkClickRevision: 1 })).toEqual({ fileLinkClick: 'editor' });
    expect(sanitizePreferences({ fileLinkClick: 'switchboard' })).toEqual({ fileLinkClick: 'switchboard' });
    expect(sanitizePreferences({ fileLinkClick: 'finder', fileLinkClickRevision: REV })).toEqual({});
    expect(sanitizePreferences({ fileLinkClick: true })).toEqual({});
    expect(sanitizePreferences({ fileLinkClick: null })).toEqual({});
  });

  it('reads a saved "file-manager" without the revision as the old default, not a choice', () => {
    expect(sanitizePreferences({ fileLinkClick: 'file-manager' })).toEqual({});
    expect(sanitizePreferences({ fileLinkClick: 'file-manager', fileLinkClickRevision: 1 })).toEqual({});
    expect({ ...DEFAULT_PREFERENCES, ...sanitizePreferences({ fileLinkClick: 'file-manager' }) }.fileLinkClick).toBe('switchboard');
  });

  it('keeps "file-manager" once it was picked on the current revision', () => {
    expect(sanitizePreferences({ fileLinkClick: 'file-manager', fileLinkClickRevision: REV })).toEqual({ fileLinkClick: 'file-manager' });
  });

  it('keeps a pick from Settings: the change merges onto the current revision', () => {
    const merged = sanitizePreferences(mergePreferences(DEFAULT_PREFERENCES, { fileLinkClick: 'file-manager' }));
    expect(merged.fileLinkClick).toBe('file-manager');
  });

  it('falls back to the default for an unknown saved value, and to the last good one for an unknown change', () => {
    expect({ ...DEFAULT_PREFERENCES, ...sanitizePreferences({ fileLinkClick: 'reveal' }) }.fileLinkClick).toBe('switchboard');
    const editor = { ...DEFAULT_PREFERENCES, fileLinkClick: 'editor' as const };
    expect({ ...editor, ...sanitizePreferences(mergePreferences(editor, { fileLinkClick: 'reveal' })) }.fileLinkClick).toBe('editor');
  });
});

describe('minimal mode, code highlighting and project colours', () => {
  it('default to everything shown, in colour', () => {
    expect(DEFAULT_PREFERENCES.minimalMode).toBe(false);
    expect(DEFAULT_PREFERENCES.codeHighlighting).toBe(true);
    expect(DEFAULT_PREFERENCES.projectColors).toBe(true);
  });

  it('keep on and off, and drop anything else', () => {
    for (const key of ['minimalMode', 'codeHighlighting', 'projectColors'] as const) {
      expect(sanitizePreferences({ [key]: true })).toEqual({ [key]: true });
      expect(sanitizePreferences({ [key]: false })).toEqual({ [key]: false });
      expect(sanitizePreferences({ [key]: 'on' })).toEqual({});
      expect(sanitizePreferences({ [key]: 1 })).toEqual({});
    }
  });

  it('keeps the last colour theme as a theme id', () => {
    expect(DEFAULT_PREFERENCES.colorThemeId).toBe('demo-time');
    expect(sanitizePreferences({ colorThemeId: 'nord' })).toEqual({ colorThemeId: 'nord' });
    expect(sanitizePreferences({ colorThemeId: 3 })).toEqual({});
  });

  it('take their defaults in a file saved before they existed', () => {
    const old = { colorScheme: 'dark', themeId: 'nord' };
    const prefs = { ...DEFAULT_PREFERENCES, ...sanitizePreferences(old) };
    expect([prefs.minimalMode, prefs.codeHighlighting, prefs.projectColors]).toEqual([false, true, true]);
  });
});

describe('companions on the nav rail', () => {
  it('keeps the place of a pinned companion and drops anything that is not one', () => {
    const order = sanitizePreferences({ navRailOrder: ['home', '@0b6f4c1e-2f3a-4c55-9d1e-7a8b9c0d1e2f', ...NAV_RAIL_ITEMS.slice(1), '@bad id', '@'] }).navRailOrder!;
    expect(order.slice(0, 3)).toEqual(['home', '@0b6f4c1e-2f3a-4c55-9d1e-7a8b9c0d1e2f', 'sessions']);
    expect(order).not.toContain('@bad id');
    expect(order).not.toContain('@');
  });
});

describe('companion animations', () => {
  it('are Lively by default, also in a file saved before they existed', () => {
    expect(DEFAULT_PREFERENCES.companionAnimations).toBe('lively');
    expect({ ...DEFAULT_PREFERENCES, ...sanitizePreferences({ colorScheme: 'dark' }) }.companionAnimations).toBe('lively');
  });

  it('keep Lively, Calm and Off, and drop anything else', () => {
    for (const value of ['lively', 'calm', 'off'] as const) expect(sanitizePreferences({ companionAnimations: value })).toEqual({ companionAnimations: value });
    expect(sanitizePreferences({ companionAnimations: 'wild' })).toEqual({});
    expect(sanitizePreferences({ companionAnimations: true })).toEqual({});
  });
});

describe('the size of a companion’s thread', () => {
  it('is Side until you pick Half, and keeps only those two', () => {
    expect(DEFAULT_PREFERENCES.companionThreadSizing).toBe('side');
    expect(sanitizePreferences({ companionThreadSizing: 'half' })).toEqual({ companionThreadSizing: 'half' });
    expect(sanitizePreferences({ companionThreadSizing: 'full' })).toEqual({});
  });
});

describe('fadeInactivePanes preference', () => {
  it('fades the inactive panes by default', () => {
    expect(DEFAULT_PREFERENCES.fadeInactivePanes).toBe(true);
  });

  it('keeps on and off, and drops anything else', () => {
    expect(sanitizePreferences({ fadeInactivePanes: false })).toEqual({ fadeInactivePanes: false });
    expect(sanitizePreferences({ fadeInactivePanes: true })).toEqual({ fadeInactivePanes: true });
    expect(sanitizePreferences({ fadeInactivePanes: 'off' })).toEqual({});
    expect(sanitizePreferences({ fadeInactivePanes: 0 })).toEqual({});
  });
});

describe('keepAwake preference', () => {
  it('lets the computer sleep by default', () => {
    expect(DEFAULT_PREFERENCES.keepAwake).toBe(false);
  });

  it('keeps on and off, and drops anything else', () => {
    expect(sanitizePreferences({ keepAwake: true })).toEqual({ keepAwake: true });
    expect(sanitizePreferences({ keepAwake: false })).toEqual({ keepAwake: false });
    expect(sanitizePreferences({ keepAwake: 'yes' })).toEqual({});
    expect(sanitizePreferences({ keepAwake: 1 })).toEqual({});
  });
});

describe('newSessionMode preference', () => {
  it('starts new sessions in Ask before edits by default', () => {
    expect(DEFAULT_PREFERENCES.newSessionMode).toBe('default');
  });

  it('keeps the offered modes, and drops bypass and anything else', () => {
    for (const mode of ['remember', 'default', 'acceptEdits', 'plan', 'auto']) expect(sanitizePreferences({ newSessionMode: mode })).toEqual({ newSessionMode: mode });
    expect(sanitizePreferences({ newSessionMode: 'bypassPermissions' })).toEqual({});
    expect(sanitizePreferences({ newSessionMode: 'dontAsk' })).toEqual({});
    expect(sanitizePreferences({ newSessionMode: null })).toEqual({});
  });

  it("drops the old 'project' and 'last', so they become Ask before edits", () => {
    expect(sanitizePreferences({ newSessionMode: 'project' })).toEqual({});
    expect(sanitizePreferences({ newSessionMode: 'last' })).toEqual({});
  });
});

describe('global model and effort preferences', () => {
  it("leaves both to Claude Code by default", () => {
    expect(DEFAULT_PREFERENCES.newSessionModel).toBe('');
    expect(DEFAULT_PREFERENCES.newSessionEffort).toBe('');
  });

  it('keeps any short model id, trimmed, and drops the rest', () => {
    for (const model of ['', 'opus', 'auto', 'claude-sonnet-5-5[1m]']) expect(sanitizePreferences({ newSessionModel: model })).toEqual({ newSessionModel: model });
    expect(sanitizePreferences({ newSessionModel: ' opus ' })).toEqual({ newSessionModel: 'opus' });
    expect(sanitizePreferences({ newSessionModel: 'x'.repeat(201) })).toEqual({});
    expect(sanitizePreferences({ newSessionModel: null })).toEqual({});
  });

  it('keeps the global fallback model off by default, trimmed when set, and drops what is no model', () => {
    expect(DEFAULT_PREFERENCES.newSessionFallbackModel).toBe('');
    for (const model of ['', 'sonnet', 'claude-sonnet-5-5[1m]']) expect(sanitizePreferences({ newSessionFallbackModel: model })).toEqual({ newSessionFallbackModel: model });
    expect(sanitizePreferences({ newSessionFallbackModel: ' sonnet ' })).toEqual({ newSessionFallbackModel: 'sonnet' });
    expect(sanitizePreferences({ newSessionFallbackModel: 'x'.repeat(201) })).toEqual({});
    expect(sanitizePreferences({ newSessionFallbackModel: null })).toEqual({});
  });

  it('keeps the effort levels and empty, and drops anything else', () => {
    for (const effort of ['', 'low', 'medium', 'high', 'xhigh', 'max']) expect(sanitizePreferences({ newSessionEffort: effort })).toEqual({ newSessionEffort: effort });
    expect(sanitizePreferences({ newSessionEffort: 'extreme' })).toEqual({});
    expect(sanitizePreferences({ newSessionEffort: 3 })).toEqual({});
  });
});

describe('mark as read preference', () => {
  it('marks an opened session read after 3 seconds by default', () => {
    expect(DEFAULT_PREFERENCES.markReadAfter).toEqual({ enabled: true, seconds: 3 });
  });

  it('takes it only as a whole: a switch and seconds between 1 and 60', () => {
    expect(sanitizePreferences({ markReadAfter: { enabled: false, seconds: 10 } })).toEqual({ markReadAfter: { enabled: false, seconds: 10 } });
    expect(sanitizePreferences({ markReadAfter: { enabled: true, seconds: 0 } })).toEqual({ markReadAfter: { enabled: true, seconds: 1 } });
    expect(sanitizePreferences({ markReadAfter: { enabled: true, seconds: 600 } })).toEqual({ markReadAfter: { enabled: true, seconds: 60 } });
    expect(sanitizePreferences({ markReadAfter: { enabled: true } })).toEqual({});
    expect(sanitizePreferences({ markReadAfter: 5 })).toEqual({});
  });
});

describe('archive and delete preferences', () => {
  it('archives after 3 days and leaves deleting off by default', () => {
    expect(DEFAULT_PREFERENCES.archiveAfterDays).toBe(3);
    expect(DEFAULT_PREFERENCES.deleteArchived).toEqual({ enabled: false, afterDays: 30 });
  });

  it('keeps archive days between 1 and 365, rounded', () => {
    expect(sanitizePreferences({ archiveAfterDays: 7 })).toEqual({ archiveAfterDays: 7 });
    expect(sanitizePreferences({ archiveAfterDays: 0 })).toEqual({ archiveAfterDays: 1 });
    expect(sanitizePreferences({ archiveAfterDays: 900 })).toEqual({ archiveAfterDays: 365 });
    expect(sanitizePreferences({ archiveAfterDays: 2.6 })).toEqual({ archiveAfterDays: 3 });
    expect(sanitizePreferences({ archiveAfterDays: '7' })).toEqual({});
    expect(sanitizePreferences({ archiveAfterDays: Number.NaN })).toEqual({});
  });

  it('takes deleting only as a whole: a switch and days between 1 and 3650', () => {
    expect(sanitizePreferences({ deleteArchived: { enabled: true, afterDays: 60 } })).toEqual({ deleteArchived: { enabled: true, afterDays: 60 } });
    expect(sanitizePreferences({ deleteArchived: { enabled: false, afterDays: 99999 } })).toEqual({ deleteArchived: { enabled: false, afterDays: 3650 } });
    expect(sanitizePreferences({ deleteArchived: { enabled: true, afterDays: -4 } })).toEqual({ deleteArchived: { enabled: true, afterDays: 1 } });
    expect(sanitizePreferences({ deleteArchived: { enabled: true } })).toEqual({});
    expect(sanitizePreferences({ deleteArchived: { afterDays: 10 } })).toEqual({});
    expect(sanitizePreferences({ deleteArchived: 'yes' })).toEqual({});
    expect(sanitizePreferences({ deleteArchived: null })).toEqual({});
  });
});

describe('githubStar preference', () => {
  it('asks by default, and keeps only ask and done', () => {
    expect(DEFAULT_PREFERENCES.githubStar).toBe('ask');
    expect(sanitizePreferences({ githubStar: 'done' })).toEqual({ githubStar: 'done' });
    expect(sanitizePreferences({ githubStar: 'starred' })).toEqual({});
    expect(sanitizePreferences({ githubStar: true })).toEqual({});
  });
});

describe('notification and sound preferences', () => {
  const sounds = (extra: Partial<SoundPrefs> = {}): SoundPrefs => ({ ...DEFAULT_SOUNDS, ...extra });

  it('notifies and plays sounds on a fresh install, a question with a needed OK\'s sound and a different one for each other moment', () => {
    const fresh = { ...DEFAULT_PREFERENCES, ...sanitizePreferences(undefined) };
    expect(fresh.notifications).toEqual({ enabled: true, reminders: true, badgeReminders: false });
    expect(fresh.sounds).toEqual({ enabled: true, byEvent: { question: 'Ping', needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' }, volume: 0.5, projectActions: true, revision: 2 });
    expect(new Set(Object.values(fresh.sounds.byEvent)).size).toBe(4);
  });

  describe('sounds saved before the current defaults', () => {
    const saved = (byEvent: Record<string, string>, extra: Record<string, unknown> = {}) => sanitizePreferences({ sounds: { enabled: true, byEvent, volume: 0.3, ...extra } }).sounds;

    it('take the current defaults when nobody picked them: Glass from Session complete, or the first defaults', () => {
      expect(saved({ needsYou: 'Ping', finished: 'Glass', error: 'Glass', actionEnded: 'Glass' })).toEqual(sounds({ enabled: true, volume: 0.3 }));
      expect(saved({ needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'none' })).toEqual(sounds({ enabled: true, volume: 0.3 }));
    });

    it('keep sounds someone picked', () => {
      const picked = { needsYou: 'Ping', finished: 'Hero', error: 'Glass', actionEnded: 'Glass' };
      // A question keeps the sound it played with them: Needs you's.
      expect(saved(picked)?.byEvent).toEqual({ question: 'Ping', ...picked });
      expect(saved({ ...picked, question: 'Hero' })?.byEvent.question).toBe('Hero');
    });

    it('happens once: the same sounds picked after it stay', () => {
      const glass = { needsYou: 'Ping', finished: 'Glass', error: 'Glass', actionEnded: 'Glass' };
      expect(saved(glass, { revision: 2 })?.byEvent).toEqual({ question: 'Ping', ...glass });
    });
  });

  describe('moving the settings from before a sound per moment', () => {
    const old = (extra: Record<string, unknown>) => sanitizePreferences({ notifications: true, sounds: false, soundComplete: 'Glass', soundNeedsInput: 'Ping', soundVolume: 0.5, ...extra });

    it('keeps both switches, in every combination', () => {
      for (const notifications of [true, false]) {
        for (const on of [true, false]) {
          const moved = old({ notifications, sounds: on });
          expect(moved.notifications).toEqual({ enabled: notifications, reminders: true, badgeReminders: false });
          expect(moved.sounds?.enabled).toBe(on);
        }
      }
    });

    it('plays Needs input for Needs you, and Session complete for the three other moments', () => {
      expect(old({ sounds: true, soundComplete: 'Hero', soundNeedsInput: 'Tink' }).sounds).toEqual(
        sounds({ enabled: true, byEvent: { question: 'Tink', needsYou: 'Tink', finished: 'Hero', error: 'Hero', actionEnded: 'Hero' } }),
      );
    });

    it('gives each moment its own sound when the old ones were never changed', () => {
      expect(old({}).sounds?.byEvent).toEqual({ question: 'Ping', needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' });
    });

    it('keeps None (null) as none for every moment it played for, in every combination', () => {
      expect(old({ soundComplete: null, soundNeedsInput: null }).sounds?.byEvent).toEqual({ question: 'none', needsYou: 'none', finished: 'none', error: 'none', actionEnded: 'none' });
      expect(old({ soundComplete: null }).sounds?.byEvent).toEqual({ question: 'Ping', needsYou: 'Ping', finished: 'none', error: 'none', actionEnded: 'none' });
      expect(old({ soundNeedsInput: null }).sounds?.byEvent).toEqual({ ...{ needsYou: 'Ping', finished: 'Glass', error: 'Basso', actionEnded: 'Pop' }, question: 'none', needsYou: 'none' });
    });

    it('keeps the volume', () => {
      expect(old({ soundVolume: 0.25 }).sounds?.volume).toBe(0.25);
      expect(old({ soundVolume: 4 }).sounds?.volume).toBe(1);
      expect(old({ soundVolume: 'loud' }).sounds?.volume).toBe(0.5);
    });

    it('moves a file that has only some of the old settings', () => {
      expect(sanitizePreferences({ sounds: true }).sounds).toEqual(sounds({ enabled: true }));
      expect(sanitizePreferences({ soundVolume: 0.8 }).sounds).toEqual(sounds({ volume: 0.8, enabled: false }));
    });
  });

  it('keeps sound names and none, and drops paths and anything else', () => {
    const byEvent = (value: unknown) => sanitizePreferences({ sounds: { ...DEFAULT_SOUNDS, byEvent: { ...DEFAULT_SOUNDS.byEvent, finished: value } } }).sounds?.byEvent.finished;
    expect(byEvent('Hero')).toBe('Hero');
    expect(byEvent('Windows Notify Messaging')).toBe('Windows Notify Messaging');
    expect(byEvent('none')).toBe('none');
    expect(byEvent(null)).toBe('none');
    for (const bad of ['../../etc/passwd', 'C:\\Windows\\Media\\ding', '', 3]) expect(byEvent(bad)).toBe('Glass');
  });

  it('keeps the volume between 0 and 1', () => {
    const volume = (value: unknown) => sanitizePreferences({ sounds: { ...DEFAULT_SOUNDS, volume: value } }).sounds?.volume;
    expect(volume(0.25)).toBe(0.25);
    expect(volume(4)).toBe(1);
    expect(volume(-1)).toBe(0);
    expect(volume('1')).toBe(0.5);
    expect(volume(Number.NaN)).toBe(0.5);
  });

  it('drops switches that are not on or off', () => {
    expect(sanitizePreferences({ notifications: 'yes' })).toEqual({});
    expect(sanitizePreferences({ notifications: { enabled: 1 } })).toEqual({});
    expect(sanitizePreferences({ sounds: 'on' })).toEqual({});
  });

  it('merges a change field by field, so turning sounds off keeps every sound', () => {
    const current = { ...DEFAULT_PREFERENCES, sounds: sounds({ enabled: true, byEvent: { ...DEFAULT_SOUNDS.byEvent, finished: 'Hero' } }) };
    const off = { ...current, ...sanitizePreferences(mergePreferences(current, { sounds: { enabled: false } })) };
    expect(off.sounds).toEqual({ ...current.sounds, enabled: false });
    const on = { ...off, ...sanitizePreferences(mergePreferences(off, { sounds: { enabled: true } })) };
    expect(on.sounds).toEqual(current.sounds);
    const picked = sanitizePreferences(mergePreferences(current, { sounds: { byEvent: { error: 'none' } } }));
    expect(picked.sounds?.byEvent).toEqual({ ...current.sounds.byEvent, error: 'none' });
    expect(sanitizePreferences(mergePreferences(current, { notifications: { enabled: false } })).notifications).toEqual({ enabled: false, reminders: true, badgeReminders: false });
  });

  it('plays a missing sound as the fallback, and none as none', () => {
    const list: SoundList = { sounds: ['chimes', 'Windows Ding'], fallback: { question: 'chimes', needsYou: 'Windows Ding', finished: 'chimes', error: 'chimes', actionEnded: 'chimes' } };
    expect(resolveSound('Windows Ding', list, 'finished')).toBe('Windows Ding');
    expect(resolveSound('Glass', list, 'finished')).toBe('chimes');
    expect(resolveSound('Ping', list, 'needsYou')).toBe('Windows Ding');
    expect(resolveSound('none', list, 'finished')).toBeNull();
    expect(resolveSound('Glass', { sounds: [], fallback: { question: null, needsYou: null, finished: null, error: null, actionEnded: null } }, 'finished')).toBeNull();
  });
});

describe('setupCompletedAt preference', () => {
  it('is null on a fresh install, so the first launch setup opens', () => {
    expect(preferencesFromDisk(undefined).setupCompletedAt).toBeUndefined();
    expect(preferencesFromDisk({}).setupCompletedAt).toBeUndefined();
    expect({ ...DEFAULT_PREFERENCES, ...preferencesFromDisk(null) }.setupCompletedAt).toBeNull();
  });

  it('is 0 for preferences saved before the setup existed, so they never see it uninvited', () => {
    expect(preferencesFromDisk({ minimalMode: false }).setupCompletedAt).toBe(0);
  });

  it('keeps a time, and null while the setup is not finished', () => {
    expect(preferencesFromDisk({ minimalMode: true, setupCompletedAt: 1_700_000_000_000 }).setupCompletedAt).toBe(1_700_000_000_000);
    expect(preferencesFromDisk({ minimalMode: true, setupCompletedAt: null }).setupCompletedAt).toBeNull();
    expect(preferencesFromDisk({ setupCompletedAt: 0 }).setupCompletedAt).toBe(0);
  });

  it('falls back by the same rule for a wrong value', () => {
    expect(preferencesFromDisk({ minimalMode: true, setupCompletedAt: 'soon' }).setupCompletedAt).toBe(0);
    expect(preferencesFromDisk({ minimalMode: true, setupCompletedAt: -5 }).setupCompletedAt).toBe(0);
    expect(preferencesFromDisk({ setupCompletedAt: 'soon' }).setupCompletedAt).toBeUndefined();
  });

  it('a change leaves it alone', () => {
    expect(sanitizePreferences({ minimalMode: true })).toEqual({ minimalMode: true });
    expect(sanitizePreferences(mergePreferences({ ...DEFAULT_PREFERENCES }, { minimalMode: true })).setupCompletedAt).toBeNull();
    expect(sanitizePreferences({ setupCompletedAt: 'soon' })).toEqual({});
  });
});

describe('the helper model preference', () => {
  const picked = { profileId: 'copilot-1', model: 'gpt-6-luna' };
  it('sanitizeHelperModel keeps a profile and a model, and turns anything else into Haiku (null)', () => {
    expect(sanitizeHelperModel(picked)).toEqual(picked);
    expect(sanitizeHelperModel({ ...picked, extra: 1 })).toEqual(picked);
    for (const bad of [null, undefined, 'copilot', 3, [], {}, { profileId: '', model: 'm' }, { profileId: 'p', model: '' }, { profileId: 'p' }, { profileId: 1, model: 'm' }]) expect(sanitizeHelperModel(bad)).toBeNull();
  });
  it('sanitizePreferences keeps a saved choice, resets a broken one to null and leaves an absent one out', () => {
    expect(sanitizePreferences({ helperModel: picked })).toEqual({ helperModel: picked });
    expect(sanitizePreferences({ helperModel: { profileId: 'p' } })).toEqual({ helperModel: null });
    expect(sanitizePreferences({})).toEqual({});
    expect(DEFAULT_PREFERENCES.helperModel).toBeNull();
  });
});

describe('catch-up and Skim, off by default', () => {
  it('a fresh install has no catch-up summaries and the conversation in full', () => {
    const fresh = { ...DEFAULT_PREFERENCES, ...NEW_USER_PREFERENCES, ...preferencesFromDisk(undefined) };
    expect(fresh).toMatchObject({ catchUpSummaries: false, conversationView: 'full', skimMarks: true });
  });

  it('what was saved stays, on as well as off', () => {
    for (const saved of [{ catchUpSummaries: true, conversationView: 'skim' }, { catchUpSummaries: false, conversationView: 'full' }]) {
      expect({ ...DEFAULT_PREFERENCES, ...preferencesFromDisk({ minimalMode: false, ...saved }) }).toMatchObject(saved);
    }
  });

  it('asks for the keep line only in Skim, with the switch on', () => {
    expect(asksSkimMarks({ conversationView: 'skim', skimMarks: true })).toBe(true);
    expect(asksSkimMarks({ conversationView: 'skim', skimMarks: false })).toBe(false);
    expect(asksSkimMarks({ conversationView: 'full', skimMarks: true })).toBe(false);
  });
});

describe('Highlights in replies, on by default', () => {
  const oldDefault = { enabled: false, cap: 2, overrides: [], own: [] };
  const start = (disk: unknown): Preferences => ({ ...DEFAULT_PREFERENCES, ...preferencesFromDisk(disk) });
  const update = (prefs: Preferences, patch: unknown): Preferences => ({ ...prefs, ...sanitizePreferences(mergePreferences(prefs, patch)) });

  it('is on for a new install and for saved preferences nobody touched it in', () => {
    expect(start(undefined).replyHighlights.enabled).toBe(true);
    expect(start({ minimalMode: true }).replyHighlights.enabled).toBe(true);
    // Preferences are saved whole, so the old default is in the file.
    expect(start({ minimalMode: true, replyHighlights: oldDefault, replyHighlightProfiles: null }).replyHighlights).toEqual(DEFAULT_PREFERENCES.replyHighlights);
  });

  it('keeps an off that was chosen, across restarts', () => {
    const off = update(start(undefined), { replyHighlights: { ...oldDefault, chosen: true } });
    expect(off.replyHighlights.enabled).toBe(false);
    expect(start(JSON.parse(JSON.stringify(off))).replyHighlights.enabled).toBe(false);
    // Changed in an earlier version, then off: the cap, or the profiles it was for.
    expect(start({ replyHighlights: { ...oldDefault, cap: 4 } }).replyHighlights).toMatchObject({ enabled: false, cap: 4 });
    expect(start({ replyHighlights: oldDefault, replyHighlightProfiles: ['work'] }).replyHighlights.enabled).toBe(false);
  });

  it('an old default off coming in changes nothing here, on or off', () => {
    const on = start(undefined);
    expect(update(on, { replyHighlights: oldDefault }).replyHighlights.enabled).toBe(true);
    expect(update({ ...on, replyHighlightProfiles: ['work'] }, { replyHighlights: oldDefault }).replyHighlights.enabled).toBe(true);
    const off = update(on, { replyHighlights: { ...oldDefault, chosen: true } });
    expect(update(off, { replyHighlights: oldDefault }).replyHighlights).toEqual(off.replyHighlights);
    // A choice made there does come in.
    expect(update(on, { replyHighlights: { ...oldDefault, chosen: true } }).replyHighlights.enabled).toBe(false);
  });
});
