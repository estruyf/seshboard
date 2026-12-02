import type { DatabaseSync } from 'node:sqlite';
import { AutomationSwitch, TriggerSettings, type ProjectTriggerSwitch, type TriggerSettingsChange } from '@seshboard/protocol';

const TRIGGERS_KEY = 'triggers';
const SCHEDULES_SWITCH_KEY = 'schedules.switch';
const LAST_OFF_KEY = 'triggers.lastOff';

/** When a triggers switch was last off, kept after it went on: from (null: not known) until. */
export interface OffPeriod {
  since: number | null;
  until: number;
}

/**
 * The switches of the Triggers view and Triggers settings, in `automation_settings` and `trigger_project_switches`:
 * the switch for all triggers (inside Triggers settings), each project's triggers switch (a row only while it is off),
 * and the switch for all schedules. They belong to this computer, where the watcher and the scheduler run: a settings
 * file carries them, device sync never does.
 */
export class AutomationSettingsStore {
  private readonly statements;

  constructor(
    db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      get: db.prepare('SELECT value FROM automation_settings WHERE key = ?'),
      set: db.prepare('INSERT INTO automation_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
      projects: db.prepare('SELECT root, switch_json FROM trigger_project_switches ORDER BY root'),
      project: db.prepare('SELECT switch_json FROM trigger_project_switches WHERE root = ?'),
      setProject: db.prepare('INSERT INTO trigger_project_switches (root, switch_json) VALUES (?, ?) ON CONFLICT (root) DO UPDATE SET switch_json = excluded.switch_json'),
      removeProject: db.prepare('DELETE FROM trigger_project_switches WHERE root = ?'),
    };
  }

  /** Triggers settings with the switch for all triggers; the defaults where nothing (or something unreadable) is stored. */
  triggerSettings(): TriggerSettings {
    const parsed = TriggerSettings.safeParse(this.read(TRIGGERS_KEY) ?? {});
    return parsed.success ? parsed.data : TriggerSettings.parse({});
  }

  /**
   * Changes Triggers settings; what the change leaves out stays, also inside `newTriggers`. The switch is never
   * changed here.
   */
  saveTriggerSettings(change: TriggerSettingsChange): TriggerSettings {
    const before = this.triggerSettings();
    const { newTriggers, ...rest } = change;
    const next = TriggerSettings.parse({ ...before, ...stripUndefined(rest), newTriggers: { ...before.newTriggers, ...stripUndefined(newTriggers ?? {}) }, switch: before.switch });
    this.write(TRIGGERS_KEY, next);
    return next;
  }

  /** Replaces Triggers settings as a whole, switch and all (an import). */
  replaceTriggerSettings(settings: TriggerSettings): TriggerSettings {
    const next = TriggerSettings.parse(settings);
    this.write(TRIGGERS_KEY, next);
    return next;
  }

  /** The switch for all triggers. */
  globalSwitch(): AutomationSwitch {
    return this.triggerSettings().switch;
  }

  /** Turns all triggers on or off; returns the switch as it is now. */
  setGlobalSwitch(on: boolean, offUntil: number | null = null): AutomationSwitch {
    const settings = this.triggerSettings();
    const next = flip(settings.switch, on, offUntil, this.now());
    this.write(TRIGGERS_KEY, { ...settings, switch: next });
    return next;
  }

  /** A project's triggers switch: on unless one is stored. */
  projectSwitch(root: string): AutomationSwitch {
    const row = this.statements.project.get(root) as { switch_json: string } | undefined;
    return readSwitch(row?.switch_json);
  }

  /** The projects whose triggers are off. */
  projectSwitches(): ProjectTriggerSwitch[] {
    return (this.statements.projects.all() as Array<{ root: string; switch_json: string }>).flatMap((row) => {
      const value = readSwitch(row.switch_json);
      return value.on ? [] : [{ root: row.root, switch: value }];
    });
  }

  /** Turns a project's triggers on (its row goes) or off. */
  setProjectSwitch(root: string, on: boolean, offUntil: number | null = null): AutomationSwitch {
    const next = flip(this.projectSwitch(root), on, offUntil, this.now());
    if (next.on) this.statements.removeProject.run(root);
    else this.statements.setProject.run(root, JSON.stringify(next));
    return next;
  }

  /**
   * When the switch for all triggers, or a project's, was last off, once it went on again. A trigger two switches held
   * off goes on with the second: its Skip covers the first one's time too (`TriggerWatcher`).
   */
  lastOff(scope: { kind: 'all' } | { kind: 'project'; root: string }): OffPeriod | null {
    const all = this.lastOffs();
    return (scope.kind === 'all' ? all.all : all.projects[scope.root]) ?? null;
  }

  /** Keeps when a triggers switch that just went on was off. */
  recordOff(scope: { kind: 'all' } | { kind: 'project'; root: string }, period: OffPeriod): void {
    const all = this.lastOffs();
    if (scope.kind === 'all') all.all = period;
    else all.projects[scope.root] = period;
    this.write(LAST_OFF_KEY, all);
  }

  /** A project was removed: when its triggers were last off is no longer kept. */
  forgetProject(root: string): void {
    const all = this.lastOffs();
    if (!(root in all.projects)) return;
    delete all.projects[root];
    this.write(LAST_OFF_KEY, all);
  }

  private lastOffs(): { all?: OffPeriod; projects: Record<string, OffPeriod> } {
    const raw = this.read(LAST_OFF_KEY) as { all?: OffPeriod; projects?: Record<string, OffPeriod> } | null;
    return { ...(raw?.all ? { all: raw.all } : {}), projects: raw?.projects && typeof raw.projects === 'object' ? raw.projects : {} };
  }

  /** The switch for all schedules. */
  schedulesSwitch(): AutomationSwitch {
    return readSwitch(this.read(SCHEDULES_SWITCH_KEY));
  }

  /** Turns all schedules on or off; returns the switch as it is now. */
  setSchedulesSwitch(on: boolean, offUntil: number | null = null): AutomationSwitch {
    const next = flip(this.schedulesSwitch(), on, offUntil, this.now());
    this.write(SCHEDULES_SWITCH_KEY, next);
    return next;
  }

  /** Puts a switch back as a settings file has it (an import): its state, not when it went off here. */
  restoreSwitch(scope: { kind: 'schedules' } | { kind: 'all' } | { kind: 'project'; root: string }, value: AutomationSwitch): AutomationSwitch {
    if (scope.kind === 'schedules') return this.setSchedulesSwitch(value.on, value.offUntil);
    if (scope.kind === 'all') return this.setGlobalSwitch(value.on, value.offUntil);
    return this.setProjectSwitch(scope.root, value.on, value.offUntil);
  }

  private read(key: string): unknown {
    const row = this.statements.get.get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      return null;
    }
  }

  private write(key: string, value: unknown): void {
    this.statements.set.run(key, JSON.stringify(value));
  }
}

/**
 * A switch turned on or off. Off keeps when it first went off (`offSince`), so turning it off again for a while
 * doesn't shorten "were off for 3 hours"; on clears both times. `offUntil` only holds while off.
 */
export function flip(before: AutomationSwitch, on: boolean, offUntil: number | null, now: number): AutomationSwitch {
  if (on) return { on: true, offSince: null, offUntil: null };
  return { on: false, offSince: before.on ? now : (before.offSince ?? now), offUntil: offUntil ?? null };
}

/** Whether a switch that is off for a while should be on again at `now`. */
export const switchEnded = (value: AutomationSwitch, now: number) => !value.on && value.offUntil !== null && value.offUntil <= now;

function readSwitch(raw: unknown): AutomationSwitch {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      value = null;
    }
  }
  const parsed = AutomationSwitch.safeParse(value ?? {});
  return parsed.success ? parsed.data : AutomationSwitch.parse({});
}

const stripUndefined = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
