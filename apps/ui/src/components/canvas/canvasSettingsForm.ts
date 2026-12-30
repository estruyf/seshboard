/*
 * The form for one of your canvases' own settings (#384): what Seshboard can draw from the JSON Schema a canvas
 * declares (`settings` in its definition). Pure, for its tests.
 */

/** A field the form draws. */
export type SettingsField =
  | { key: string; kind: 'text'; title: string; description: string | null }
  | { key: string; kind: 'number'; title: string; description: string | null }
  | { key: string; kind: 'switch'; title: string; description: string | null }
  | { key: string; kind: 'choice'; title: string; description: string | null; choices: string[] };

/** The fields of a canvas's settings schema: strings, numbers, booleans and string enums. Anything else is left out. */
export function settingsFields(schema: unknown): SettingsField[] {
  const properties = (schema as { properties?: unknown } | null)?.properties;
  if (!properties || typeof properties !== 'object') return [];
  const fields: SettingsField[] = [];
  for (const [key, raw] of Object.entries(properties as Record<string, unknown>).slice(0, 40)) {
    const prop = (raw ?? {}) as { type?: unknown; title?: unknown; description?: unknown; enum?: unknown };
    const title = typeof prop.title === 'string' && prop.title ? prop.title : key;
    const description = typeof prop.description === 'string' && prop.description ? prop.description : null;
    if (Array.isArray(prop.enum) && prop.enum.every((v) => typeof v === 'string') && prop.enum.length) fields.push({ key, kind: 'choice', title, description, choices: prop.enum as string[] });
    else if (prop.type === 'string') fields.push({ key, kind: 'text', title, description });
    else if (prop.type === 'number' || prop.type === 'integer') fields.push({ key, kind: 'number', title, description });
    else if (prop.type === 'boolean') fields.push({ key, kind: 'switch', title, description });
  }
  return fields;
}

/** A typed value as the field keeps it: a number field's text as a number (empty: left out). */
export function fieldValue(field: SettingsField, input: string | boolean): unknown {
  if (field.kind === 'switch') return input === true;
  if (field.kind === 'number') {
    const n = Number(input);
    return String(input).trim() === '' || Number.isNaN(n) ? undefined : n;
  }
  return input;
}

/**
 * The profile "The project's default" stands for, for the form's models and modes: the one of the projects the canvas
 * can run its sessions in (`projectProfiles`, null where a project has none). Null when they run different tools, or the
 * profile isn't here: the form then keeps Claude Code's.
 */
export function canvasAgent<P extends { id: string; provider: string }>(picked: string | null, projectProfiles: readonly (string | null)[], profiles: readonly P[], defaultId: string): P | null {
  const of = (id: string | null) => profiles.find((p) => p.id === id);
  if (picked) return of(picked) ?? null;
  const found = (projectProfiles.length ? projectProfiles : [null]).map((id) => of(id) ?? of(defaultId));
  const first = found[0];
  return first && found.every((p) => p?.provider === first.provider) ? first : null;
}

/**
 * What a change of Agent takes with it: another tool has other models, efforts and modes, so the ones picked go. `from`
 * is null for "The project's default" (`picked` null) or for an agent that isn't here, which could be any tool's.
 */
export function agentChange(picked: string | null, from: { provider: string } | null, to: { provider: string } | null): { model?: null; effort?: null; permissionMode?: null } {
  const same = !(picked && !from) && (from?.provider ?? 'claude') === (to?.provider ?? 'claude');
  return same ? {} : { model: null, effort: null, permissionMode: null };
}

/** A saved mode the agent doesn't offer is neither listed nor saved again. `offered` is empty until its modes are in. */
export const offeredMode = <M extends string>(saved: M | null | undefined, offered: readonly string[]): M | null =>
  saved && (!offered.length || offered.includes(saved)) ? saved : null;
