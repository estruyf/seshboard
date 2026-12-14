import type { ElicitationCard, ElicitationField, PermissionDecision } from '@seshboard/protocol';

/**
 * MCP elicitations (an MCP server asks you something mid-call), for every agent: the request as Seshboard's card, and
 * the card's decision as the MCP answer. Everything the server sends is untrusted: it is clipped here and shown as text.
 */

/** What an agent passes on from the server: its name, its message, and a form (`schema`) or a page (`url`). */
export interface ElicitationAsk {
  server: string;
  message: string;
  mode?: string | null;
  url?: string | null;
  schema?: unknown;
}

/** The MCP answer: accept (with the form's values), decline, or cancel. */
// A type, not an interface: the SDK's result type wants an index signature.
export type ElicitationReply = {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, string | number | boolean>;
};

/** For helpers with nobody to answer (usage, Auto model, summaries, Ask, a companion's look): no, at once. */
export const declineElicitation = async (): Promise<ElicitationReply> => ({ action: 'decline' });

export const SECRET_REFUSED = 'This form asks for a password or another secret. Seshboard does not take secrets in a form, so decline it.';
export const FIELD_REFUSED = 'This form has a field Seshboard can’t show, so decline it.';
export const LINK_REFUSED = 'Seshboard opens only web links (http and https), so decline it.';
export const LINK_ODD = 'This link has a login in it or a name too long to show, so decline it.';
const MODE_REFUSED = 'Seshboard can’t show this kind of request, so decline it.';

/** Text into lowercase words: `userPin`, `pin_code`, `APIKey` and `one-time` read as `user pin`, `pin code`, `api key`, `one time`. */
const words = (t: string): string => t.normalize('NFKC').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[_\-.:/]+/g, ' ').toLowerCase();
// Long names match inside a word too (`mypassword`); short ones only as a word of their own, so `spinner` is no PIN.
const SECRET_IN = /pass ?(word|phrase|wd|code)|passw|wachtwoord|mot de passe|kennwort|contrase|пароль|secret|credential|api ?key|access ?key|private ?key|card ?number|one ?time|verification ?code|two ?factor|seed ?phrase|mnemonic|recovery ?(code|phrase|key)|backup ?code|security ?code/;
// `maxTokens` is a budget, not a secret; `accessToken` and `refresh_token` are.
const SECRET_WORD = /\b(pwd|pin|otp|totp|(2|two) ?fa|mfa|cvv|cvc)\b|(?<!\b(max|min|num|total|input|output) )\btokens?\b/;

/** Whether a name, label or message asks for a password or another secret. The MCP spec says servers must ask for those on a page (URL mode). */
export function looksSecret(text: string): boolean {
  const w = words(text);
  return SECRET_IN.test(w) || SECRET_WORD.test(w);
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** A field of the schema as the card shows it; 'secret' or 'unsupported' when Seshboard won't show the form. */
function fieldOf(key: string, raw: unknown, required: boolean): ElicitationField | 'secret' | 'unsupported' {
  const s = obj(raw);
  const title = text(s.title, 200);
  // A bare `pass` (`db_pass`, `smtpPass`) only in the key: in a sentence it is "did the tests pass?".
  if (s.writeOnly === true || /\bpass\b/.test(words(key)) || [key, title, s.description, s.format].some((v) => typeof v === 'string' && looksSecret(v))) return 'secret';
  const base = { key: key.slice(0, 200), label: title ?? key.slice(0, 200), description: text(s.description, 1000), required };
  const scalar = (v: unknown) => (typeof v === 'string' ? v.slice(0, 2000) : typeof v === 'number' || typeof v === 'boolean' ? v : null);
  if (s.type === 'string' && (Array.isArray(s.enum) || Array.isArray(s.oneOf))) {
    const names = Array.isArray(s.enumNames) ? s.enumNames : [];
    const options = Array.isArray(s.enum)
      ? s.enum.map((value, i) => ({ value: String(value).slice(0, 500), label: (text(names[i], 200) ?? String(value)).slice(0, 200) }))
      : (s.oneOf as unknown[]).map(obj).flatMap((o) => (typeof o.const === 'string' ? [{ value: o.const.slice(0, 500), label: text(o.title, 200) ?? o.const.slice(0, 200) }] : []));
    if (!options.length || options.length > 100) return 'unsupported';
    return { ...base, kind: 'choice', options, default: typeof s.default === 'string' && options.some((o) => o.value === s.default) ? s.default : null };
  }
  if (s.type === 'string') return { ...base, kind: 'text', default: scalar(typeof s.default === 'string' ? s.default : null) };
  if (s.type === 'number' || s.type === 'integer') return { ...base, kind: s.type, default: typeof s.default === 'number' && Number.isFinite(s.default) ? s.default : null };
  if (s.type === 'boolean') return { ...base, kind: 'boolean', default: typeof s.default === 'boolean' ? s.default : null };
  // Multi-select arrays and anything nested: not shown.
  return 'unsupported';
}

/** The card for an MCP server's request. A secret, a field it can't show or a link that isn't a web page: shown refused. */
export function elicitationCard(ask: ElicitationAsk): ElicitationCard {
  const card: ElicitationCard = { server: text(ask.server, 200) ?? 'An MCP server', message: text(ask.message, 4000) ?? '', mode: 'form', fields: [], url: null, host: null, refused: null };
  if (ask.mode === 'url') {
    card.mode = 'url';
    let url: URL | null = null;
    try {
      url = new URL(String(ask.url ?? ''));
    } catch {
      url = null;
    }
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.href.length > 4096) return { ...card, refused: LINK_REFUSED };
    // `https://good.com@evil.com` goes to evil.com; a name over DNS's limits wouldn't fit the card's host either.
    if (url.username || url.password || url.hostname.length > 253 || url.hostname.split('.').some((label) => label.length > 63)) return { ...card, refused: LINK_ODD };
    // `host` is punycode for a name in another script, so a look-alike can't pass for the real one.
    return { ...card, url: url.href, host: url.host };
  }
  if (ask.mode && ask.mode !== 'form') return { ...card, refused: MODE_REFUSED };
  // "Enter your GitHub password" over a field called `value` is a secret too.
  if (looksSecret(card.message)) return { ...card, refused: SECRET_REFUSED };
  const schema = obj(ask.schema);
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === 'string') : []);
  const entries = Object.entries(obj(schema.properties));
  if (entries.length > 30) return { ...card, refused: FIELD_REFUSED };
  const fields = entries.map(([key, raw]) => fieldOf(key, raw, required.has(key)));
  if (fields.includes('secret')) return { ...card, refused: SECRET_REFUSED };
  if (fields.includes('unsupported')) return { ...card, refused: FIELD_REFUSED };
  return { ...card, fields: fields as ElicitationField[] };
}

/** The form's values from the card's answer, checked against its fields; null when one is missing or of the wrong kind. */
export function elicitationContent(fields: readonly ElicitationField[], given: Record<string, unknown>): Record<string, string | number | boolean> | null {
  const content: Record<string, string | number | boolean> = {};
  for (const field of fields) {
    const value = given[field.key];
    if (value === undefined || value === null || value === '') {
      if (field.required) return null;
      continue;
    }
    const ok =
      field.kind === 'boolean'
        ? typeof value === 'boolean'
        : field.kind === 'number' || field.kind === 'integer'
          ? typeof value === 'number' && Number.isFinite(value) && (field.kind === 'number' || Number.isInteger(value))
          : field.kind === 'choice'
            ? typeof value === 'string' && !!field.options?.some((o) => o.value === value)
            : typeof value === 'string' && value.length <= 10_000;
    if (!ok) return null;
    content[field.key] = value as string | number | boolean;
  }
  return content;
}

/**
 * The MCP answer to the card's decision. Allow accepts (a page: you opened it; a form: with its values), Deny declines,
 * and a Deny that stops the turn cancels. A refused card, or a form whose values don't fit it, is declined: never accepted.
 */
export function elicitationReply(card: ElicitationCard, decision: Pick<Extract<PermissionDecision, { behavior: 'allow' }>, 'behavior'> & { updatedInput?: Record<string, unknown> | undefined } | { behavior: 'deny'; interrupt?: boolean | undefined }): ElicitationReply {
  if (decision.behavior === 'deny') return { action: decision.interrupt ? 'cancel' : 'decline' };
  if (card.refused) return { action: 'decline' };
  if (card.mode === 'url') return { action: 'accept' };
  const content = elicitationContent(card.fields, decision.updatedInput ?? {});
  return content ? { action: 'accept', content } : { action: 'decline' };
}

/** The card's heading and line under it. `agent`: who runs the call (Claude Code, Codex). */
export function elicitationText(agent: string, card: ElicitationCard): { title: string; description: string } {
  const title = card.mode === 'url' ? `${card.server} wants you to open a page` : `${card.server} asks for some details`;
  return { title, description: `The MCP server asks through ${agent}.` };
}
