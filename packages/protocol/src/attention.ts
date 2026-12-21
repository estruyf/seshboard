import type { NotificationPrefs, SoundEvent, SoundPrefs } from "./bridge.ts";
import type { ElicitationCard, HostState, PermissionRequest } from "./host.ts";
import type { LiveSession, SessionSummary } from "./sessions.ts";
import { isSnoozed } from "./retention.ts";

/**
 * Attention modes (Settings › Attention): how you hear about a session that waits. Per state, the mode decides the
 * colour in the list, the banner, the sound and the Dock count. Pure and shared: main decides with it, the engine
 * records waits with it and the renderer draws with it.
 */

/** All: everything on. Push: banners, sounds and the Dock count, no colours. Quiet: only the Dock count. Pull: only the colours. Custom: your own table. */
export type AttentionMode = "all" | "push" | "quiet" | "pull" | "custom";
export const ATTENTION_MODES: readonly Exclude<AttentionMode, "custom">[] = ["all", "push", "quiet", "pull"];

/** Why a session waits on you: it asks a question, needs your OK (a permission or a plan), is ready to review, or stopped with an error. */
export type AttentionState = "question" | "permission" | "review" | "error";
export const ATTENTION_STATES: readonly AttentionState[] = ["question", "permission", "review", "error"];

/** How one state reaches you. */
export interface AttentionChannels {
  /** The list and the session show the state's colour: the tint, the bar, the icon and the word. Off: the row as before. */
  colour: boolean;
  banner: boolean;
  sound: boolean;
  /** The session counts in the Dock's badge (the taskbar's dot, the launcher's count). */
  badge: boolean;
}
export type AttentionChannel = keyof AttentionChannels;
export const ATTENTION_CHANNELS: readonly AttentionChannel[] = ["colour", "banner", "sound", "badge"];

/** The nudge after a long wait, in minutes. */
export const NUDGE_MINUTES = [15, 30, 60, 120] as const;
export type NudgeMinutes = (typeof NUDGE_MINUTES)[number];

export interface AttentionPrefs {
  mode: AttentionMode;
  byState: Record<AttentionState, AttentionChannels>;
  /** A timer on each waiting session, the longest wait first, and the total in the group's header. */
  showWaiting: boolean;
  /** One quiet banner when a session has waited this long, whatever its banner setting. Null: off (always in Pull). */
  nudgeAfterMinutes: NudgeMinutes | null;
}

const channels = (colour: boolean, banner: boolean, sound: boolean, badge: boolean): AttentionChannels => ({ colour, banner, sound, badge });
/** The same channels for every state. */
const every = (row: AttentionChannels): Record<AttentionState, AttentionChannels> => ({ question: { ...row }, permission: { ...row }, review: { ...row }, error: { ...row } });

/** What each mode turns on, the same for every state. */
export const ATTENTION_PRESETS: Record<Exclude<AttentionMode, "custom">, Record<AttentionState, AttentionChannels>> = {
  all: every(channels(true, true, true, true)),
  push: every(channels(false, true, true, true)),
  quiet: every(channels(false, false, false, true)),
  pull: every(channels(true, false, false, false)),
};

const copyTable = (table: Record<AttentionState, AttentionChannels>): Record<AttentionState, AttentionChannels> =>
  Object.fromEntries(ATTENTION_STATES.map((state) => [state, { ...table[state] }])) as Record<AttentionState, AttentionChannels>;

export const DEFAULT_ATTENTION: AttentionPrefs = { mode: "push", byState: copyTable(ATTENTION_PRESETS.push), showWaiting: true, nudgeAfterMinutes: null };

const sameTable = (a: Record<AttentionState, AttentionChannels>, b: Record<AttentionState, AttentionChannels>) =>
  ATTENTION_STATES.every((state) => ATTENTION_CHANNELS.every((channel) => a[state][channel] === b[state][channel]));

/** The preset a table matches, else custom. */
export function presetOf(table: Record<AttentionState, AttentionChannels>): AttentionMode {
  return ATTENTION_MODES.find((mode) => sameTable(ATTENTION_PRESETS[mode], table)) ?? "custom";
}

/** A mode picked (a card, the chip, the palette, the setup): its table, and no nudge in Pull. */
export function withAttentionMode(prefs: AttentionPrefs, mode: Exclude<AttentionMode, "custom">): AttentionPrefs {
  return { ...prefs, mode, byState: copyTable(ATTENTION_PRESETS[mode]), nudgeAfterMinutes: mode === "pull" ? null : prefs.nudgeAfterMinutes };
}

/**
 * Whether a mode needs Settings › Attention's Notifications switch on: a mode with banners does, or picking All would show none.
 * A mode without banners leaves the switch as it is.
 */
export function attentionModeNeedsNotifications(mode: Exclude<AttentionMode, "custom">): boolean {
  return ATTENTION_STATES.some((state) => ATTENTION_PRESETS[mode][state].banner);
}

/**
 * Which states play each sound. The Sound column is the only switch over a session's sounds: a sound plays when one of
 * its states has Sound ticked. A project action that ended is no session's state: its own switch decides
 * (`SoundPrefs.projectActions`), and no mode changes it.
 */
export const SOUND_STATES: Record<Exclude<SoundEvent, "actionEnded">, readonly AttentionState[]> = {
  question: ["question"],
  needsYou: ["permission"],
  finished: ["review"],
  error: ["error"],
};

/** Whether a sound can play: one of its states has Sound ticked, or, for a project action, its own switch is on. */
export function soundEventOn(event: SoundEvent, attention: Pick<AttentionPrefs, "byState">, sounds: Pick<SoundPrefs, "projectActions">): boolean {
  if (event === "actionEnded") return sounds.projectActions;
  return SOUND_STATES[event].some((state) => attention.byState[state].sound);
}

/** Whether any state plays a sound: the title bar chip's and the palette's Sounds. */
export const soundsOn = (prefs: Pick<AttentionPrefs, "byState">): boolean => ATTENTION_STATES.some((state) => prefs.byState[state].sound);

/** The whole Sound column ticked or cleared (the chip's and the palette's Sounds): the mode is the preset it now matches, else Custom. */
export function withSoundColumn(prefs: AttentionPrefs, on: boolean): AttentionPrefs {
  const byState = copyTable(prefs.byState);
  for (const state of ATTENTION_STATES) byState[state].sound = on;
  const mode = presetOf(byState);
  return { ...prefs, mode, byState, nudgeAfterMinutes: mode === "pull" ? null : prefs.nudgeAfterMinutes };
}

/** One box in the table ticked or cleared: the mode is Custom from then on. */
export function withAttentionChannel(prefs: AttentionPrefs, state: AttentionState, channel: AttentionChannel, on: boolean): AttentionPrefs {
  const byState = copyTable(prefs.byState);
  byState[state][channel] = on;
  return { ...prefs, mode: "custom", byState };
}

/**
 * Today's behaviour, for preferences saved before attention modes: no colours, Show notifications gives the banners for every
 * state, each sound that is on gives that state's sound (Needs you for a question and an OK, Finished for a review, an
 * error for an error), and every state counts in the badge. Push if that is Push's table, else Custom.
 */
export function deriveAttention(notifications: Pick<NotificationPrefs, "enabled">, sounds: Pick<SoundPrefs, "enabled" | "byEvent">): AttentionPrefs {
  const sound = (event: keyof SoundPrefs["byEvent"]) => sounds.enabled && sounds.byEvent[event] !== "none";
  const banner = notifications.enabled;
  const byState: Record<AttentionState, AttentionChannels> = {
    question: channels(false, banner, sound("needsYou"), true),
    permission: channels(false, banner, sound("needsYou"), true),
    review: channels(false, banner, sound("finished"), true),
    error: channels(false, banner, sound("error"), true),
  };
  return { mode: presetOf(byState) === "push" ? "push" : "custom", byState, showWaiting: true, nudgeAfterMinutes: null };
}

/**
 * The attention settings from what is saved. Nothing saved: `deriveAttention` from the notifications and sounds. A
 * field that is wrong keeps its default; a mode that no longer matches its table is Custom; Pull never nudges.
 */
export function sanitizeAttention(raw: unknown, notifications: Pick<NotificationPrefs, "enabled">, sounds: Pick<SoundPrefs, "enabled" | "byEvent">): AttentionPrefs {
  if (typeof raw !== "object" || raw === null) return deriveAttention(notifications, sounds);
  const r = raw as Record<string, unknown>;
  const savedMode = (["all", "push", "quiet", "pull", "custom"] as const).find((mode) => mode === r.mode);
  const savedTable = (typeof r.byState === "object" && r.byState !== null ? r.byState : {}) as Record<string, unknown>;
  const byState = Object.fromEntries(
    ATTENTION_STATES.map((state) => {
      const saved = (typeof savedTable[state] === "object" && savedTable[state] !== null ? savedTable[state] : {}) as Record<string, unknown>;
      // A channel missing from what is saved (the colour, added later) takes the saved mode's value, else the default's.
      const fallback = (savedMode && savedMode !== "custom" ? ATTENTION_PRESETS[savedMode] : DEFAULT_ATTENTION.byState)[state];
      return [state, Object.fromEntries(ATTENTION_CHANNELS.map((channel) => [channel, typeof saved[channel] === "boolean" ? saved[channel] : fallback[channel]]))];
    }),
  ) as unknown as Record<AttentionState, AttentionChannels>;
  const preset = presetOf(byState);
  // A preset's name only while its table is the preset's; a table that is a preset's but was saved as Custom stays Custom.
  const mode: AttentionMode = savedMode && savedMode !== "custom" && savedMode === preset ? savedMode : savedMode === "custom" ? "custom" : preset;
  const nudge = NUDGE_MINUTES.find((minutes) => minutes === r.nudgeAfterMinutes) ?? null;
  return {
    mode,
    byState,
    showWaiting: typeof r.showWaiting === "boolean" ? r.showWaiting : DEFAULT_ATTENTION.showWaiting,
    nudgeAfterMinutes: mode === "pull" ? null : nudge,
  };
}

/** The word for each state, as the list, the chips and Settings show it. */
export const ATTENTION_LABEL: Record<AttentionState, string> = { question: "Question", permission: "Needs OK", review: "To review", error: "Error" };

/** The mode's name. */
export const ATTENTION_MODE_LABEL: Record<AttentionMode, string> = { all: "All", push: "Push", quiet: "Quiet", pull: "Pull", custom: "Custom" };

/** The tool name of an MCP server's question (an elicitation, `ElicitationCard`) on the permission card it rides on. */
export const ELICITATION_TOOL = "McpElicitation";

/**
 * What an MCP server's card asks, in a few words for a notification, the phone, the list and the catch-up. Never the
 * server's own text: it is untrusted, and could pass for Seshboard's.
 */
export function elicitationWords(card: Pick<ElicitationCard, "mode" | "source"> & { fields?: readonly unknown[] } | null | undefined): string {
  // A command's prompt is never in the words either: a confirm has no field, an answer has one.
  if (card?.source === "command") return card.fields?.length ? "A command asks for an answer" : "A command asks you to confirm";
  return card?.mode === "url" ? "An MCP server asks you to open a page" : "An MCP server has a question";
}

/** A waiting request's state: a question (AskUserQuestion, an MCP server's), else an OK (a permission, or a plan to approve). */
export const requestAttention = (toolName: string | null | undefined): "question" | "permission" => (toolName === "AskUserQuestion" || toolName === ELICITATION_TOOL ? "question" : "permission");

/**
 * The state of a session with open requests: the oldest decides. No request (a Terminal session waiting, say): an OK.
 * `since`: when the oldest asked, else `fallback`.
 */
export function waitingAttention(requests: Iterable<Pick<PermissionRequest, "toolName" | "createdAt">>, fallback: number): { state: "question" | "permission"; since: number } {
  let oldest: Pick<PermissionRequest, "toolName" | "createdAt"> | null = null;
  for (const request of requests) if (!oldest || request.createdAt < oldest.createdAt) oldest = request;
  return oldest ? { state: requestAttention(oldest.toolName), since: oldest.createdAt } : { state: "permission", since: fallback };
}

/** How long a wait lasted, as a list shows it: "now", "31m", "1h 05m", "2d 3h". */
export function waitedText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** The same in words, for a screen reader: "31 minutes", "1 hour 5 minutes". */
export function waitedWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "less than a minute";
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${plural(hours, "hour")} ${plural(rest, "minute")}` : plural(hours, "hour");
}

/** A session's attention: why it waits and since when. */
export interface SessionAttention {
  state: AttentionState;
  since: number;
}

/** A session Seshboard runs, as far as its attention goes. */
export interface AttentionHost {
  sessionId: string;
  state: HostState;
  startedAt: number;
}

export interface AttentionInput {
  hosts: Iterable<AttentionHost>;
  /** Open permission prompts and questions. */
  permissions: Iterable<Pick<PermissionRequest, "sessionId" | "toolName" | "createdAt">>;
  /** Read, archived and snoozed state, and the last activity. */
  sessions: ReadonlyMap<string, Pick<SessionSummary, "unread" | "unreadCardOnly" | "updatedAt" | "archivedAt" | "remindAt" | "remindedAt">>;
  /** Claude Code processes from other apps (the Terminal, an IDE): counted only with `external`. */
  live?: Iterable<Pick<LiveSession, "sessionId" | "status" | "origin" | "updatedAt" | "startedAt">>;
  external?: boolean;
}

/** Archived by hand with nothing new since, or snoozed: off your mind. */
function settled(summary: Pick<SessionSummary, "archivedAt" | "updatedAt" | "remindAt" | "remindedAt"> | undefined): boolean {
  if (!summary) return false;
  if (isSnoozed(summary)) return true;
  return summary.archivedAt !== null && summary.archivedAt >= summary.updatedAt;
}

/**
 * Every session that waits on you now, from what main and the engine know: sessions Seshboard runs (a question or an
 * OK open, a failed run, a finished turn not read yet) and, with `external`, those other apps run. The same rules as
 * the list's `attentionOf`. A review or an error waits since the session's last activity.
 */
export function sessionAttentions(input: AttentionInput): Map<string, SessionAttention> {
  const requests = new Map<string, Pick<PermissionRequest, "toolName" | "createdAt">[]>();
  for (const request of input.permissions) {
    const list = requests.get(request.sessionId);
    if (list) list.push(request);
    else requests.set(request.sessionId, [request]);
  }
  const out = new Map<string, SessionAttention>();
  const consider = (id: string, status: "needs-you" | "running" | "idle" | "error" | null, at: number) => {
    const summary = input.sessions.get(id);
    const since = Math.max(summary?.updatedAt ?? 0, at);
    if (status === "needs-you" || requests.has(id)) out.set(id, waitingAttention(requests.get(id) ?? [], since));
    // Marked done after it failed: off your mind, as a review is.
    else if (status === "error") {
      if (!settled(summary)) out.set(id, { state: "error", since });
    }
    // A companion's card (its brief, say) marks the companion, not a turn that waits for a review.
    else if (status === "idle" && summary?.unread && !summary.unreadCardOnly && !settled(summary)) out.set(id, { state: "review", since });
  };
  const seen = new Set<string>();
  for (const host of input.hosts) {
    seen.add(host.sessionId);
    if (host.state === "closed") continue;
    const status = host.state === "needs-you" ? "needs-you" : host.state === "error" ? "error" : host.state === "idle" ? "idle" : "running";
    consider(host.sessionId, status, host.startedAt);
  }
  // A prompt open for a session not listed above (its host's state came later) still waits.
  for (const [id, list] of requests) if (!seen.has(id)) (seen.add(id), out.set(id, waitingAttention(list, input.sessions.get(id)?.updatedAt ?? 0)));
  if (input.external) {
    for (const entry of input.live ?? []) {
      if (seen.has(entry.sessionId) || entry.origin === "sdk" || entry.origin === "app") continue;
      seen.add(entry.sessionId);
      consider(entry.sessionId, entry.status === "needs-you" ? "needs-you" : entry.status === "running" ? "running" : entry.status === "idle" ? "idle" : null, entry.updatedAt ?? entry.startedAt ?? 0);
    }
  }
  return out;
}

/** What the badge counts: the waiting sessions whose state counts in it. */
export function badgeCount(attentions: ReadonlyMap<string, SessionAttention>, prefs: Pick<AttentionPrefs, "byState">): number {
  let count = 0;
  for (const { state } of attentions.values()) if (prefs.byState[state].badge) count++;
  return count;
}

/** A check-in counts once in five minutes: answering three sessions in a row is one look at the list. */
export const CHECK_IN_GAP_MS = 5 * 60_000;
export const isCheckIn = (lastCheckIn: number | null, now: number): boolean => lastCheckIn === null || now - lastCheckIn >= CHECK_IN_GAP_MS;

/** Waits and check-ins are kept this long. */
export const ATTENTION_KEEP_DAYS = 90;

/** One recorded wait: a session in one attention state, from when it got it to when it lost it (null: still waiting). */
export interface AttentionWait {
  id: number;
  sessionId: string;
  state: AttentionState;
  startedAt: number;
  endedAt: number | null;
  /** The session's title when it was read back, for the longest waits. */
  title: string | null;
}
