import { findSecrets } from '../memory/secrets.ts';

/**
 * Tokens never leave the device (docs/device-sync.md, Secrets). A settings file (JSON or TOML) has each token taken
 * out and a placeholder put in its place before it is synced; this device keeps its own value (in the file, and with
 * main's `safeStorage`). On another device the placeholder is filled from that device's own value, or stays and is
 * reported as something to fix there. Text (instructions, memory) with a token in it is held back instead.
 *
 * The round trip is exact: a file synced in and read out again gives the same item, so nothing syncs back and forth.
 */

/** What stands in for a token in a synced settings file, and in the file on a device that has no value for it yet. */
export const SECRET_PLACEHOLDER = '<seshboard: token needed on this device>';

/** Names of settings that hold a credential. */
const SECRET_KEY = /(?:^|[_\-.])?(?:token|secret|password|passwd|api[_-]?key|apikey|authorization|bearer|credentials?|private[_-]?key|access[_-]?key)(?:$|[_\-.])?/i;
/** A value that points at a variable rather than holding the token: `${GITHUB_TOKEN}`, `$TOKEN`, `${env:TOKEN}`. */
const REFERENCE = /\$\{[^}]+\}|^\$[A-Za-z_][A-Za-z0-9_]*$/;

/** Whether the value of setting `key` is a token to keep here. */
export function isSecretValue(key: string, value: string): boolean {
  if (!value.trim() || value === SECRET_PLACEHOLDER) return false;
  if (findSecrets(value).length > 0) return true;
  if (REFERENCE.test(value)) return false;
  return SECRET_KEY.test(key) && value.trim().length >= 6 && !/^(true|false|null|none|\d+)$/i.test(value.trim());
}

export interface Stripped {
  text: string;
  /** Each token taken out: where it was (a JSON pointer, or `section.key` in TOML) and its value. */
  secrets: Array<{ pointer: string; value: string }>;
}

const escapePointer = (part: string) => part.replace(/~/g, '~0').replace(/\//g, '~1');

/** JSON with every token replaced by the placeholder. The text is kept as it is when it has none; null when it isn't JSON. */
export function stripJson(text: string): Stripped | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const secrets: Stripped['secrets'] = [];
  const walk = (node: unknown, pointer: string, key: string): unknown => {
    if (typeof node === 'string') {
      if (!isSecretValue(key, node)) return node;
      secrets.push({ pointer, value: node });
      return SECRET_PLACEHOLDER;
    }
    if (Array.isArray(node)) return node.map((child, i) => walk(child, `${pointer}/${i}`, key));
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, child]) => [k, walk(child, `${pointer}/${escapePointer(k)}`, k)]));
    return node;
  };
  const clean = walk(value, '', '');
  return { text: secrets.length ? `${JSON.stringify(clean, null, 2)}\n` : text, secrets };
}

/**
 * Synced JSON with its placeholders filled from this device's own values: the file here now (`current`), else what
 * this device kept (`kept`, by pointer). `missing` lists the pointers it had no value for (left as the placeholder).
 */
export function fillJson(incoming: string, current: string | null, kept: ReadonlyMap<string, string>): { text: string; missing: string[] } {
  if (!incoming.includes(SECRET_PLACEHOLDER)) return { text: incoming, missing: [] };
  const mine = new Map((current ? (stripJson(current)?.secrets ?? []) : []).map((s) => [s.pointer, s.value]));
  let value: unknown;
  try {
    value = JSON.parse(incoming);
  } catch {
    return { text: incoming, missing: [] };
  }
  const missing: string[] = [];
  const walk = (node: unknown, pointer: string): unknown => {
    if (node === SECRET_PLACEHOLDER) {
      const found = mine.get(pointer) ?? kept.get(pointer);
      if (found === undefined) missing.push(pointer);
      return found ?? node;
    }
    if (Array.isArray(node)) return node.map((child, i) => walk(child, `${pointer}/${i}`));
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, child]) => [k, walk(child, `${pointer}/${escapePointer(k)}`)]));
    return node;
  };
  return { text: `${JSON.stringify(walk(value, ''), null, 2)}\n`, missing };
}

/** One `key = "value"` in a TOML line (basic or literal string), with where its value starts and ends. */
const TOML_PAIR = /([A-Za-z0-9_.-]+|"[^"]*"|'[^']*')\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/g;

/** The string pairs of a TOML file, each with its `section.key` pointer (inline tables add their key: `env.TOKEN`). */
function tomlPairs(text: string): Array<{ line: number; start: number; end: number; pointer: string; key: string; value: string; quote: string }> {
  const out: ReturnType<typeof tomlPairs> = [];
  let section = '';
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
    if (header) {
      section = header[1]!.replace(/["']/g, '');
      return;
    }
    if (/^\s*#/.test(line)) return;
    const outer = /^\s*([A-Za-z0-9_.-]+|"[^"]*")\s*=\s*\{/.exec(line)?.[1]?.replace(/"/g, '') ?? null;
    for (const match of line.matchAll(TOML_PAIR)) {
      const key = match[1]!.replace(/^["']|["']$/g, '');
      const raw = match[2]!;
      const start = match.index! + match[0].length - raw.length;
      const inner = raw.slice(1, -1);
      const value = raw.startsWith('"') ? inner.replace(/\\(["\\])/g, '$1') : inner;
      const path = [section, outer && outer !== key ? outer : null, key].filter(Boolean).join('.');
      out.push({ line: index, start, end: start + raw.length, pointer: path, key, value, quote: raw[0]! });
    }
  });
  return out;
}

const quoted = (value: string, quote: string) => (quote === "'" && !value.includes("'") ? `'${value}'` : `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);

function replaceTomlValues(text: string, pick: (pair: ReturnType<typeof tomlPairs>[number]) => string | null): string {
  const lines = text.split('\n');
  const byLine = new Map<number, ReturnType<typeof tomlPairs>>();
  for (const pair of tomlPairs(text)) byLine.set(pair.line, [...(byLine.get(pair.line) ?? []), pair]);
  for (const [index, pairs] of byLine) {
    let line = lines[index]!;
    // From the end, so earlier offsets stay right.
    for (const pair of [...pairs].reverse()) {
      const next = pick(pair);
      if (next !== null) line = line.slice(0, pair.start) + quoted(next, pair.quote) + line.slice(pair.end);
    }
    lines[index] = line;
  }
  return lines.join('\n');
}

/** TOML (Codex's `config.toml`) with every token replaced by the placeholder, line by line; everything else as it is. */
export function stripToml(text: string): Stripped {
  const secrets: Stripped['secrets'] = [];
  const out = replaceTomlValues(text, (pair) => {
    if (!isSecretValue(pair.key, pair.value)) return null;
    secrets.push({ pointer: pair.pointer, value: pair.value });
    return SECRET_PLACEHOLDER;
  });
  return { text: out, secrets };
}

/** Synced TOML with its placeholders filled from this device's values (as `fillJson`). */
export function fillToml(incoming: string, current: string | null, kept: ReadonlyMap<string, string>): { text: string; missing: string[] } {
  if (!incoming.includes(SECRET_PLACEHOLDER)) return { text: incoming, missing: [] };
  const mine = new Map((current ? stripToml(current).secrets : []).map((s) => [s.pointer, s.value]));
  const missing: string[] = [];
  const text = replaceTomlValues(incoming, (pair) => {
    if (pair.value !== SECRET_PLACEHOLDER) return null;
    const found = mine.get(pair.pointer) ?? kept.get(pair.pointer);
    if (found === undefined) missing.push(pair.pointer);
    return found ?? null;
  });
  return { text, missing };
}

/** The MCP server a pointer is in (`/mcpServers/github/env/TOKEN` → `github`), for "github needs its token here". */
export function serverOf(pointer: string): string | null {
  const parts = pointer.split(/[/.]/).filter(Boolean);
  const at = parts.findIndex((p) => /^(mcpServers|mcp_servers|servers)$/.test(p));
  return at >= 0 && parts[at + 1] ? parts[at + 1]!.replace(/~1/g, '/').replace(/~0/g, '~') : null;
}
