/** A provider profile's model menu, as Settings › Profiles keeps it. */
export interface ModelMenuOrder {
  /** Model values in your order. Models not in it come after, in the provider's order. */
  order: string[];
  /** Model values left out of the menus. */
  hidden: string[];
}

/** Hidden models are only left out when something else is still shown: a menu of none is no menu. */
const hiddenIn = (models: readonly { value: string }[], menu: ModelMenuOrder) => {
  const hidden = new Set(menu.hidden);
  return models.some((m) => !hidden.has(m.value)) ? hidden : new Set<string>();
};

/** The models in the menu's order, hidden ones included (`hidden` says which, for `menuChoices`). */
export function markHidden<T extends { value: string }>(models: readonly T[], menu: ModelMenuOrder | null | undefined): Array<T & { hidden?: true }> {
  if (!menu) return [...models];
  const rank = new Map(menu.order.map((value, i) => [value, i]));
  const hidden = hiddenIn(models, menu);
  return models
    .map((model, i) => ({ model, at: rank.get(model.value) ?? menu.order.length + i }))
    .sort((a, b) => a.at - b.at)
    .map(({ model }) => (hidden.has(model.value) ? { ...model, hidden: true as const } : model));
}

/** What a model picker lists: the models not hidden, and `current` even when it is hidden, so the picker shows it selected. */
export function menuChoices<T extends { value: string; hidden?: boolean }>(models: readonly T[], current?: string | null): T[] {
  return models.filter((m) => !m.hidden || m.value === current);
}

/**
 * The models as a profile's menu shows them: yours in your order, then the rest (new ones among them) in the
 * provider's, without the hidden ones (unless that would leave none). No menu: the provider's list as it is.
 */
export function inMenuOrder<T extends { value: string }>(models: readonly T[], menu: ModelMenuOrder | null | undefined): T[] {
  return menuChoices(markHidden(models, menu));
}
