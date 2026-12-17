import { z } from 'zod';
import { LaterDraft } from './later.ts';
import { ruleProblem, type ScheduleRule } from './schedules.ts';

// Scheduled sessions (#173): what is stored and sent. The rules themselves (next runs, words) are in `schedules.ts`,
// without zod, for the UI.

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time');

const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

/** When a repeating schedule stops. `done` is Seshboard's count of the runs that happened: a save keeps the stored one. */
const ScheduleEndsSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('date'), date: LocalDate }),
    z.object({
      kind: z.literal('after'),
      runs: z.number().int().min(1).max(999),
      done: z.number().int().min(0).optional().describe("Seshboard's own count of the runs that started or were queued so far. Ignored on save: leave it out."),
    }),
  ])
  .optional()
  .describe('When it stops: { kind: "date", date: "YYYY-MM-DD" } runs up to and on that local date; { kind: "after", runs: 6 } stops after 6 runs have started or been queued (runs skipped, missed or run by hand do not count; changing the number keeps the runs so far). Leave out to run until deleted. Not for once.');

/** More runs during the day, after the rule's time. */
const ScheduleDuringSchema = z
  .object({ everyMinutes: z.number().int().min(15).max(360), until: Time })
  .optional()
  .describe('Runs again during the day: every everyMinutes (15 to 360) after time, up to and with until ("HH:MM", after time). { everyMinutes: 120, until: "17:00" } with time "09:00" runs at 09:00, 11:00, 13:00, 15:00 and 17:00. Not for once.');

/** On which days and at what local time a schedule runs. A week needs at least one day. */
export const ScheduleRuleSchema: z.ZodType<ScheduleRule> = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('once'), date: LocalDate, time: Time }),
    z.object({ kind: z.literal('daily'), time: Time, repeatDuring: ScheduleDuringSchema, ends: ScheduleEndsSchema }),
    z.object({ kind: z.literal('weekdays'), time: Time, repeatDuring: ScheduleDuringSchema, ends: ScheduleEndsSchema }),
    z.object({
      kind: z.literal('weekly'),
      days: z.array(z.number().int().min(0).max(6)).max(7).describe('Days of the week, 0 (Sunday) to 6 (Saturday).'),
      every: z.number().int().min(1).max(4).optional().describe('Every 1 to 4 weeks (default 1). More than 1 needs from.'),
      from: LocalDate.optional().describe('The local date (YYYY-MM-DD) it starts from: no runs before it, and every N weeks counts from its week (Monday first).'),
      time: Time,
      repeatDuring: ScheduleDuringSchema, ends: ScheduleEndsSchema,
    }),
    z.object({ kind: z.literal('monthly'), day: z.number().int().min(-1).max(31).describe('Day of the month, 1 to 31 (a short month runs on its last day), or -1 for the last day.'), time: Time, repeatDuring: ScheduleDuringSchema, ends: ScheduleEndsSchema }),
    z.object({
      kind: z.literal('monthlyNth'),
      nth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]).describe('The first to fourth (1 to 4) or the last (-1).'),
      weekday: z.union([z.number().int().min(0).max(6), z.literal('workday')]).describe('A day of the week, 0 (Sunday) to 6 (Saturday), or "workday" for Monday to Friday. The last Friday: nth -1, weekday 5. The first working day: nth 1, weekday "workday".'),
      time: Time,
      repeatDuring: ScheduleDuringSchema, ends: ScheduleEndsSchema,
    }),
  ])
  .superRefine((rule, ctx) => {
    const problem = ruleProblem(rule);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const ScheduleMissedSchema = z.enum(['run', 'skip']);
export const ScheduleRunResultSchema = z.enum(['started', 'queued', 'skipped', 'missed', 'failed']);

/** The last run of a schedule. */
export const ScheduleLastRun = z.object({
  /** When it was due (or when Run now ran it). */
  at: z.number(),
  result: ScheduleRunResultSchema,
  /** The session it started (`started`), or the one that was still busy (`skipped`). */
  sessionId: z.string().max(200).nullable().default(null),
  /** The queued item it became (`queued`), while it is in the queue. */
  itemId: z.string().max(100).nullable().default(null),
  /** Why, in a few words: "the last run was still working", "Folder not found". */
  reason: z.string().max(300).nullable().default(null),
});
export type ScheduleLastRun = z.infer<typeof ScheduleLastRun>;

/** How many runs a schedule remembers (Upcoming shows today's past runs from them). */
export const SCHEDULE_HISTORY = 20;
/** How many single runs a schedule can have skipped ahead (Skip this run). */
export const SCHEDULE_SKIPS = 100;

/** Where a schedule runs: one computer, by the id device sync knows it by (its name as it was then), or every one. */
export const ScheduleRunsOnSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('every') }), z.object({ kind: z.literal('device'), id: z.string().min(1).max(100), name: z.string().max(60) })]);

/** The synced computers as schedules see them (`schedules.list`). */
export const ScheduleComputersSchema = z.object({
  self: z.object({ id: z.string(), name: z.string() }),
  /** Device sync is on here. */
  synced: z.boolean(),
  /** When this computer last read the sync; null before its first sync since Seshboard started. */
  pulledAt: z.number().nullable(),
  /** The others in the sync. `old`: its Seshboard doesn't know where a schedule runs, and runs every one that isn't paused. */
  others: z.array(z.object({ id: z.string(), name: z.string(), lastSyncedAt: z.number(), old: z.boolean() })),
  /** The folders of the projects that sync here: a schedule of any other folder is only on this computer. */
  folders: z.array(z.string()),
  /** The schedules that don't run here now. */
  elsewhere: z.array(z.string()),
  /** The schedules whose move isn't in the sync yet: until then they run where they did. */
  moving: z.array(z.string()),
  /** Schedules from before they had a computer, where it isn't clear which should run them; `twice`: how often they ran on two. */
  ask: z.object({ ids: z.array(z.string()), twice: z.number().int() }).nullable(),
});

/** A schedule: a prompt with its choices (a queued item's draft) that starts a new session at set times. */
export const Schedule = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  /** The prompt and New session's choices, kept like a queued item's (images included). */
  draft: LaterDraft,
  rule: ScheduleRuleSchema,
  /** What to do with runs that were due while Seshboard was closed: run once at the next start, or skip them. */
  missed: ScheduleMissedSchema.default('run'),
  paused: z.boolean().default(false),
  /** Why it was paused by Seshboard rather than by you ("Folder not found"); null when you paused it. */
  pausedReason: z.string().max(200).nullable().default(null),
  lastRun: ScheduleLastRun.nullable().default(null),
  /** Its last runs, newest first (at most `SCHEDULE_HISTORY`). */
  runs: z.array(ScheduleLastRun).max(SCHEDULE_HISTORY).default([]),
  /** Single runs you skipped (Skip this run), as ISO times. The timer treats them as done; past ones are cleaned up. */
  skippedRuns: z.array(z.iso.datetime()).max(SCHEDULE_SKIPS).default([]),
  /** Where it runs; null for one from before schedules had a computer, while it isn't decided (it runs on every one). */
  runsOn: ScheduleRunsOnSchema.nullable().default(null),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Schedule = z.infer<typeof Schedule>;
export type ScheduleInput = z.input<typeof Schedule>;

/** What `schedules.save` takes: a schedule without its times, runs and skipped runs (kept from the stored one). */
export const ScheduleSave = Schedule.omit({ createdAt: true, updatedAt: true, lastRun: true, runs: true, skippedRuns: true, pausedReason: true, runsOn: true }).extend({
  id: z.string().min(1).max(100).optional(),
  /** Where it runs. Left out (or null): as it is, or this computer for a new one. */
  runsOn: ScheduleRunsOnSchema.nullish(),
});
export type ScheduleSave = z.input<typeof ScheduleSave>;

/** A session a schedule started: the list shows the repeat icon on it. */
export const ScheduleSession = z.object({ sessionId: z.string(), scheduleId: z.string() });
export type ScheduleSession = z.infer<typeof ScheduleSession>;

/** One run, as main's notifier hears it. */
export const ScheduleRunEvent = z.object({
  scheduleId: z.string(),
  name: z.string(),
  result: ScheduleRunResultSchema,
  /** The session it started, or the busy last run's (`skipped`). */
  sessionId: z.string().nullable(),
  /** The new session's title ("Review open pull requests · Mon 19 Oct"). */
  title: z.string().nullable(),
  projectName: z.string(),
  reason: z.string().nullable(),
  /** It was due while Seshboard was closed or the computer slept. */
  missed: z.boolean(),
});
export type ScheduleRunEvent = z.infer<typeof ScheduleRunEvent>;
