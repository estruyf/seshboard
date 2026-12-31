import { panelStateLine, WAKE_EVENTS, whenLine, type AvatarState, type CompanionWork } from '@seshboard/protocol/client';

/*
 * Settings › Companions › <name> (#424, boards 11, 12, 16): the page's sections and its sticky index, and the status
 * line under its name. Pure, so the tests run without a window.
 */

/** The page's sections, in order: their index pill and the `data-companion-section` hook. */
export const SETTINGS_SECTIONS = [
  { id: 'who', pill: 'Profile', title: 'Who it is' },
  { id: 'where', pill: 'Reach', title: 'Where it works' },
  { id: 'may', pill: 'Rules', title: 'What it may do' },
  { id: 'how', pill: 'How it works', title: 'How it works for you' },
  { id: 'duties', pill: 'Duties', title: 'Duties' },
  { id: 'limits', pill: 'Limits', title: 'Limits' },
] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

/**
 * The section whose pill is filled: the last one whose top has passed `line` (the index's bottom, plus a little), or
 * the last section once the page is scrolled to its end (a short last section never reaches the line). `tops` are the
 * sections' tops in the scroller's own coordinates, in order. `jumped` is the section whose pill you clicked last: at the
 * end of the page, the short sections there can't reach the line, so the one you picked stays filled.
 */
export function activeSectionOf(tops: readonly number[], line: number, atEnd: boolean, jumped = -1): number {
  if (!tops.length) return -1;
  let active = 0;
  tops.forEach((top, i) => {
    if (top <= line) active = i;
  });
  if (!atEnd) return active;
  return jumped >= active && jumped < tops.length ? jumped : tops.length - 1;
}

/**
 * What the mode leaves off under On demand, in one line, with what turns it on again: "The brief and events are off.
 * Check in or Proactive turns them on: a brief weekdays at 08:30 and 4 events."
 */
export function offLine(work: Pick<CompanionWork, 'brief' | 'events'>): string {
  const when = whenLine({ kind: 'at', rule: work.brief }, work.brief);
  const events = WAKE_EVENTS.filter((e) => work.events[e].on).length;
  return `The brief and events are off. Check in or Proactive turns them on: a brief ${when[0]!.toLowerCase()}${when.slice(1)} and ${events === 0 ? 'no events' : events === 1 ? '1 event' : `${events} events`}.`;
}

/**
 * The line under its name: "Working · 3 jobs · Proactive · next brief tomorrow 08:30". Paused says so first; no jobs
 * and no mode leave their part out.
 */
export function companionStatusLine(input: { state: AvatarState; paused: boolean; jobs: number; mode?: string | null; next?: string | null }): string {
  const parts = [panelStateLine(input.state, 0, input.paused)];
  if (input.jobs > 0) parts.push(input.jobs === 1 ? '1 job' : `${input.jobs} jobs`);
  if (input.mode) parts.push(input.mode);
  if (input.next) parts.push(input.next);
  return parts.join(' · ');
}

/** "1,240 characters · updated Monday", or "No instructions yet". `day` words the time the reader's way. */
export function instructionsLine(text: string, at: number | null, day: (at: number) => string): string {
  const length = text.trim().length;
  if (!length) return 'No instructions yet';
  const count = `${length.toLocaleString('en-US')} ${length === 1 ? 'character' : 'characters'}`;
  return at === null ? count : `${count} · updated ${day(at)}`;
}

/** "today", "yesterday", "Monday" within the week, else "3 Dec": when something happened, in a word or two. */
export function dayWord(at: number, now: number = Date.now()): string {
  const start = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = Math.round((start(now) - start(at)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return new Date(at).toLocaleDateString('en-GB', { weekday: 'long' });
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
