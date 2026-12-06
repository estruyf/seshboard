import { basename } from 'node:path';
import { pausedByImport, quietUntil, type AutomationSwitch, type ProjectTriggerSwitch, type RemoteAutomation, type Trigger, type TriggerSettings } from '@seshboard/protocol';

// What the phone is told about triggers and the switches (`automation.get`, `automation.changed`): built in one place, so
// both always fit the contract (names and the list cut to its limits) and neither carries a folder.

/** The limits of `RemoteTrigger` and `RemoteAutomation` (packages/protocol/src/remote.ts). */
const NAME_MAX = 200;
const REASON_MAX = 300;
const TRIGGERS_MAX = 500;

/** A text cut to `max`, ending in … when it was longer. */
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const PLACEHOLDER = '<path>';
/**
 * A path in running text stops at a space, a quote or a bracket; a drive letter, a UNC share, `~/` and `/` start one. A
 * `~` alone is a word ("retry in ~60s"), so the home folder's short form needs a slash after it.
 */
const WINDOWS_PATH = /(?<![\w])[A-Za-z]:[\\/](?![\\/])[^\s'"`<>|,;()[\]{}]*/g;
const UNC_PATH = /\\\\[^\s'"`<>|,;()[\]{}]+/g;
const HOME_PATH = /(?<![\w])~[\\/][^\s'"`<>|,;()[\]{}]*/g;
const POSIX_PATH = /(?<![\w.:/\\-])\/[^\s'"`<>|,;()[\]{}/]+(?:\/[^\s'"`<>|,;()[\]{}/]*)*/g;
/** In a name, only a path of two folders or more: one, such as "/deploy", is more likely a command than a folder. */
const DEEP_POSIX_PATH = /(?<![\w.:/\\-])\/[^\s'"`<>|,;()[\]{}/]+(?:\/[^\s'"`<>|,;()[\]{}/]*)+/g;

/**
 * Takes folders out of a text that goes to the phone (a failed check's message, a pause's reason): the home folder, then
 * every absolute path (POSIX, drive letters, UNC shares, `~/…`), each as `<path>`. A path with a space in it that is not
 * under the home folder is cut at the space: what is left of it is a name, never a folder. With `name` (a trigger's or a
 * project's name, which you typed), only full paths go: a POSIX one needs two folders, so "/deploy" stays.
 */
export function scrubPaths(text: string, home: string, { name = false }: { name?: boolean } = {}): string {
  let out = text;
  if (home.length > 1) {
    // The home folder as typed, in either direction of slash, on any platform's case rules (a drive letter's case differs).
    const forms = new Set([home, home.replaceAll('\\', '/'), home.replaceAll('/', '\\')]);
    for (const form of forms) out = out.replace(new RegExp(`${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'gi'), '~');
  }
  // A full stop or colon after a path ends the sentence, not the path.
  const hide = (path: string) => `${PLACEHOLDER}${/[.:!?]+$/.exec(path)?.[0] ?? ''}`;
  return out.replace(WINDOWS_PATH, hide).replace(UNC_PATH, hide).replace(HOME_PATH, hide).replace(name ? DEEP_POSIX_PATH : POSIX_PATH, hide);
}

/** A trigger the phone may resume: not one that arrived from an import or device sync, which is checked on the computer first. */
export const phoneMayResume = (trigger: Pick<Trigger, 'paused' | 'pausedReason'>): boolean => !pausedByImport(trigger);

export interface AutomationInput {
  triggers: readonly Trigger[];
  settings: Pick<TriggerSettings, 'switch'> & Partial<Pick<TriggerSettings, 'activeHours'>>;
  /** For when a trigger outside its active hours checks again; left out, the phone isn't told. */
  now?: number;
  projectSwitches: readonly ProjectTriggerSwitch[];
  schedulesSwitch: AutomationSwitch;
  schedules: number;
  /** A project's name for its folder (its own, else the folder's). */
  projectName(root: string): string;
  home: string;
}

/** The phone's view: every trigger (at most `TRIGGERS_MAX`) with its project by name, what holds it, and no folder. */
export function remoteAutomation(input: AutomationInput): RemoteAutomation {
  const off = new Set(input.projectSwitches.filter((p) => !p.switch.on).map((p) => p.root));
  const say = (text: string | null, max: number) => (text === null ? null : cut(scrubPaths(text, input.home), max));
  return {
    triggers: input.triggers.slice(0, TRIGGERS_MAX).map((trigger) => ({
      id: trigger.id,
      name: cut(scrubPaths(trigger.name, input.home, { name: true }), NAME_MAX),
      project: cut(scrubPaths(input.projectName(trigger.projectRoot) || basename(trigger.projectRoot), input.home, { name: true }), NAME_MAX),
      source: trigger.source.kind,
      paused: trigger.paused,
      pausedReason: say(trigger.pausedReason, REASON_MAX),
      failures: trigger.failures,
      lastError: say(trigger.lastError, REASON_MAX),
      blockedUntil: trigger.blockedUntil,
      held: !input.settings.switch.on ? ('all' as const) : off.has(trigger.projectRoot) ? ('project' as const) : null,
      quietUntil: input.now === undefined ? null : quietUntil(trigger, input.settings.activeHours ?? null, input.now),
      activeHours: trigger.activeHours ?? null,
    })),
    triggersSwitch: input.settings.switch,
    schedulesSwitch: input.schedulesSwitch,
    schedules: input.schedules,
  };
}
