/*
 * The companions one of your canvases works with (#424): its settings.json names them, so the file means the same on
 * every computer. Which of them are here, what the settings offer, and the pane's value for a companion's chat. Pure,
 * for its tests.
 */

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** Whether a name (or id) in settings.json means this companion. */
export const namesCompanion = (name: string, companion: { id: string; name: string }): boolean => name === companion.id || same(name, companion.name);

/** The companions on this computer that the canvas's settings.json names, in the order it names them. */
export function attachedCompanions<C extends { id: string; name: string }>(names: readonly string[], companions: readonly C[]): C[] {
  const found: C[] = [];
  for (const name of names) {
    const companion = companions.find((c) => namesCompanion(name, c));
    if (companion && !found.includes(companion)) found.push(companion);
  }
  return found;
}

/** A row of the settings' Companions list: one here (with its id), or a name it keeps that is not on this computer. */
export interface CompanionChoice {
  name: string;
  id: string | null;
  attached: boolean;
}

/** The settings' Companions list: every companion here, then the names it keeps that none of them is. */
export function companionChoices(names: readonly string[], companions: ReadonlyArray<{ id: string; name: string }>): CompanionChoice[] {
  const here = companions.map((c) => ({ name: c.name, id: c.id, attached: names.some((n) => namesCompanion(n, c)) }));
  const elsewhere = names.filter((n) => !companions.some((c) => namesCompanion(n, c))).map((name) => ({ name, id: null, attached: true }));
  return [...here, ...elsewhere];
}

/** The names after ticking a companion on or off: it is kept by its name, and any other way it was named goes. */
export function toggleCompanion(names: readonly string[], companion: { id: string | null; name: string }, on: boolean): string[] {
  const rest = names.filter((n) => !(n === companion.id || same(n, companion.name)));
  return on ? [...rest, companion.name] : rest;
}

/** The value of the pane's picker for a companion's chat, apart from a project's folder. */
const PANE_COMPANION = 'companion:';
export const paneCompanion = (id: string): string => `${PANE_COMPANION}${id}`;
/** The companion the pane shows (its id), or null for a project. */
export const paneCompanionId = (value: string | null | undefined): string | null => (value?.startsWith(PANE_COMPANION) ? value.slice(PANE_COMPANION.length) : null);
