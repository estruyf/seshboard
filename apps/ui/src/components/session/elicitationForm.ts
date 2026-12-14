import type { ElicitationField } from '@seshboard/protocol/client';

/** What a form's fields hold while you fill them in: text as typed (numbers too), a box ticked or not. */
export type FormValues = Record<string, string | boolean>;

/** The fields as they start: the server's defaults, a box unticked, the rest empty. */
export function initialValues(fields: readonly ElicitationField[]): FormValues {
  return Object.fromEntries(fields.map((f) => [f.key, f.kind === 'boolean' ? f.default === true : f.default === null ? '' : String(f.default)]));
}

/**
 * The values to send with Accept, or why it can't go yet: the label of the first required field left empty, or of a
 * number that isn't one. Empty optional fields are left out. The engine checks them again.
 */
export function formAnswer(fields: readonly ElicitationField[], values: FormValues): { content: Record<string, string | number | boolean> } | { problem: string } {
  const content: Record<string, string | number | boolean> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (field.kind === 'boolean') {
      content[field.key] = value === true;
      continue;
    }
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) {
      if (field.required) return { problem: `Fill in ${field.label}.` };
      continue;
    }
    if (field.kind === 'number' || field.kind === 'integer') {
      const number = Number(text);
      if (!Number.isFinite(number) || (field.kind === 'integer' && !Number.isInteger(number))) return { problem: `${field.label} must be ${field.kind === 'integer' ? 'a whole number' : 'a number'}.` };
      content[field.key] = number;
    } else content[field.key] = field.kind === 'choice' ? text : (value as string);
  }
  return { content };
}
