import { isSameOrInside, type CompanionDuty, type DutyOutcome, type DutyProposal, type DutySchedule, type DutyWhen } from '@seshboard/protocol/client';

/*
 * Editing a duty from its card: the form's fields from a saved duty, which field a chip opens, putting another skill in
 * place of one it can't find, and the skills to offer for that, closest first. Pure, so it is tested without the UI.
 */

/** A duty as the form edits it. */
export interface DutyDraft {
  id?: string;
  name: string;
  sentence: string;
  when: DutyWhen;
  sources: string[];
  outcome: DutyOutcome;
  on: boolean;
}

/** The part of the form a click on the card opens at. */
export type DutyField = 'name' | 'sentence' | 'when' | 'sources' | 'outcome';

/** The form's fields from a saved duty (its runs, pause and schedule stay with the duty). */
export const dutyToDraft = (duty: Pick<CompanionDuty, 'id' | 'name' | 'sentence' | 'when' | 'sources' | 'outcome' | 'on'>): DutyDraft => ({
  id: duty.id,
  name: duty.name,
  sentence: duty.sentence,
  when: duty.when,
  sources: [...duty.sources],
  outcome: duty.outcome,
  on: duty.on,
});

/** What the engine saves from the form: an empty name becomes "New duty", the sentence is trimmed. */
export const draftToInput = (draft: DutyDraft) => ({
  ...(draft.id ? { id: draft.id } : {}),
  name: draft.name.trim() || 'New duty',
  sentence: draft.sentence.trim(),
  when: draft.when,
  sources: draft.sources,
  outcome: draft.outcome,
  on: draft.on,
});

/** The form's fields from a proposal, on once it is saved. */
export const proposalToDraft = (p: Pick<DutyProposal, 'name' | 'sentence' | 'when' | 'sources' | 'outcome'>): DutyDraft => ({ name: p.name, sentence: p.sentence, when: p.when, sources: [...p.sources], outcome: p.outcome, on: true });

const sameWhen = (a: DutyWhen, b: DutyWhen) => JSON.stringify(a) === JSON.stringify(b);
const sameSources = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Whether nothing in the form differs, so it can close without asking. The order of the sources means nothing. */
export const sameDraft = (a: DutyDraft, b: DutyDraft): boolean => a.name.trim() === b.name.trim() && a.sentence.trim() === b.sentence.trim() && a.outcome === b.outcome && a.on === b.on && sameWhen(a.when, b.when) && sameSources(a.sources, b.sources);

/** A field of a proposal you can set by hand. */
export type KeptField = 'name' | 'when' | 'sources' | 'outcome';

/**
 * A new proposal for a changed sentence, with what you set by hand before kept: a field that differs from what was
 * proposed (`before`), or that you kept earlier (`already`), stays. Of the sources, the ones you added stay and the ones
 * you removed stay out; the rest follows the new sentence. `kept` names the fields that no longer are the proposal's.
 */
export function keepByHand(draft: DutyDraft, before: DutyProposal, next: DutyProposal, already: readonly KeptField[] = []): { draft: DutyDraft; kept: KeptField[] } {
  const by = (field: KeptField, same: boolean) => !same || already.includes(field);
  const name = by('name', draft.name.trim() === before.name.trim());
  const when = by('when', sameWhen(draft.when, before.when));
  const outcome = by('outcome', draft.outcome === before.outcome);
  const added = draft.sources.filter((id) => !before.sources.includes(id));
  const removed = before.sources.filter((id) => !draft.sources.includes(id));
  const sources = [...new Set([...next.sources.filter((id) => !removed.includes(id)), ...added])];
  const kept: KeptField[] = [...(name ? (['name'] as const) : []), ...(when ? (['when'] as const) : []), ...(sameSources(sources, next.sources) ? [] : (['sources'] as const)), ...(outcome ? (['outcome'] as const) : [])];
  return { draft: { ...proposalToDraft(next), name: name ? draft.name : next.name, when: when ? draft.when : next.when, outcome: outcome ? draft.outcome : next.outcome, sources, on: draft.on }, kept };
}

/** The schedules a duty can wait for: those in the companion's projects (null: all), by name, and the one it has when that is gone. */
export function dutySchedules(schedules: ReadonlyArray<{ id: string; name: string; draft: { cwd: string } }>, projects: readonly string[] | null, picked: DutySchedule | null): DutySchedule[] {
  const own = schedules.filter((s) => !projects || projects.some((root) => isSameOrInside(s.draft.cwd, root))).map((s) => ({ id: s.id, name: s.name }));
  if (picked && !own.some((s) => s.id === picked.id)) own.push(picked);
  return own.sort((a, b) => a.name.localeCompare(b.name));
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Another skill in place of one: its source id swapped in the duty's sources (once), and its `/name` in the sentence
 * swapped too, as a whole word, so the sentence says what runs. A sentence without the old name keeps its words.
 */
export function swapSkill(draft: DutyDraft, from: { id: string; name: string }, to: { id: string; name: string }): DutyDraft {
  const sources = [...new Set(draft.sources.map((id) => (id === from.id ? to.id : id)))];
  if (!sources.includes(to.id)) sources.push(to.id);
  const word = new RegExp(`(^|[\\s(“"'])${escape(from.name)}(?![\\w:-])`, 'g');
  return { ...draft, sources, sentence: draft.sentence.replace(word, (_, before: string) => `${before}${to.name}`) };
}

const bare = (name: string) => {
  const n = name.replace(/^[/@]/, '');
  return n.slice(n.lastIndexOf(':') + 1).toLowerCase();
};

/**
 * How close a skill's name is to one it can't find, lower is closer; null when it isn't close. The same name under
 * another prefix is closest (`productive-api` for `anthropic-skills:productive-api`), then one name inside the other
 * (`productive-api` for `productive-api-personal`), then names that share their first word.
 */
export function skillCloseness(missing: string, candidate: string): number | null {
  const a = bare(missing);
  const b = bare(candidate);
  if (!a || !b) return null;
  if (a === b) return 0;
  if (a.startsWith(b) || b.startsWith(a)) return 1 + Math.abs(a.length - b.length) / 100;
  const first = (s: string) => s.split(/[-_.]/)[0]!;
  if (first(a).length >= 3 && first(a) === first(b)) return 2;
  return null;
}

/** The skills to offer in place of a missing one: the close ones first (closest first), then the rest by name. */
export function skillChoices<O extends { kind: string; name: string }>(options: readonly O[], missing: string): Array<O & { close: boolean }> {
  const skills = options.filter((o) => o.kind === 'skill');
  const scored = skills.map((o) => ({ o, d: skillCloseness(missing, o.name) }));
  const close = scored.filter((s) => s.d !== null).sort((x, y) => x.d! - y.d! || x.o.name.localeCompare(y.o.name));
  const rest = scored.filter((s) => s.d === null).sort((x, y) => x.o.name.localeCompare(y.o.name));
  return [...close.map((s) => ({ ...s.o, close: true })), ...rest.map((s) => ({ ...s.o, close: false }))];
}

/**
 * Why a skill isn't found, in a line, from the skills the companion's profile has: one of the same name under another
 * prefix, more than one of that name, a close one, or none at all.
 */
export function missingSkillWhy(missing: string, options: readonly { kind: string; name: string }[], profile: string | null): string {
  const skills = options.filter((o) => o.kind === 'skill');
  const where = profile ? `the ${profile} profile` : 'its profile';
  const same = skills.filter((o) => skillCloseness(missing, o.name) === 0);
  if (same.length > 1) return `More than one skill is called that in ${where}: ${same.map((o) => o.name).join(', ')}. Pick one.`;
  if (same.length === 1) return `It is installed as ${same[0]!.name}.`;
  const near = skillChoices(skills, missing).find((o) => o.close);
  return near ? `It is not installed in ${where}. The closest there is ${near.name}.` : `It is not installed in ${where} or in its projects.`;
}
