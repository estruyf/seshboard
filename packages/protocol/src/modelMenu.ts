/** A provider profile's model menu, as Settings › Profiles keeps it. */
export interface ModelMenuOrder {
  /** Model values in your order. Models not in it come after, in the provider's order. */
  order: string[];
  /** Model values left out of the menus. */
  hidden: string[];
}

/**
 * The models as a profile's menu shows them: yours in your order, then the rest (new ones among them) in the
 * provider's, without the hidden ones. No menu: the provider's list as it is.
 */
export function inMenuOrder<T extends { value: string }>(models: readonly T[], menu: ModelMenuOrder | null | undefined): T[] {
  if (!menu) return [...models];
  const rank = new Map(menu.order.map((value, i) => [value, i]));
  const hidden = new Set(menu.hidden);
  const at = (value: string, i: number) => rank.get(value) ?? menu.order.length + i;
  return models
    .map((model, i) => ({ model, at: at(model.value, i) }))
    .filter(({ model }) => !hidden.has(model.value))
    .sort((a, b) => a.at - b.at)
    .map(({ model }) => model);
}
