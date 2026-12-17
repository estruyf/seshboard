/**
 * The three-way merge of a JSON settings file (docs/device-sync.md, Clashes): when both devices changed Claude Code's
 * `settings.json` (or Copilot's `settings.json` or `mcp-config.json`), the two sides are merged key by key instead of
 * one whole file winning. It works on the token-stripped form, so a token never moves through it. Pure.
 *
 * - Objects merge key by key, recursively.
 * - A key changed on one side only takes that side's value; a key removed on one side only is removed.
 * - A key changed on both sides to different values takes the newer file's value.
 * - Arrays of primitives (`permissions.allow`) merge as sets: what both kept, plus what each side added since the base,
 *   minus what each side removed. Other arrays are values.
 * - Without a base (a first sync, or an item new on both sides) it is the union: keys on one side only are kept, values
 *   on both recurse, primitive arrays are joined, any other clash goes to the newer file.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/**
 * The JSON settings files a clash merges, by item id: every profile's, by its Sync as name, and Claude Code's plugin
 * marketplaces (a list each device only adds to, so a clash keeps both sides' entries). Where a schedule runs merges too:
 * a pause on one device and a move on another both count. TOML is not merged (yet).
 */
export function isMergeableJson(id: string): boolean {
  return /^claude\/[^/]+\/(?:settings\.json|plugins\/marketplaces)$/.test(id) || /^copilot\/[^/]+\/(?:settings|mcp-config)\.json$/.test(id) || id.startsWith('shared-schedule/');
}

const isObject = (value: unknown): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPrimitive = (value: unknown) => value === null || ['string', 'number', 'boolean'].includes(typeof value);
const primitiveArray = (value: unknown): value is Array<string | number | boolean | null> => Array.isArray(value) && value.every(isPrimitive);
/** A value as text with every object's keys sorted: two values that differ only in key order give the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .sort()
      .filter((key) => object[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Equal once parsed, key order ignored (a value that moved in an array still counts). */
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/** Whether two JSON texts hold the same settings, whatever their key order, spacing or final newline. False when either isn't JSON. */
export function sameJsonText(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return same(JSON.parse(a), JSON.parse(b));
  } catch {
    return false;
  }
}

/**
 * Whether two versions of an item hold the same content: the same files, each the same text, or (a `.json` file) the
 * same JSON once parsed. A settings.json that Claude Code or another device wrote in another order or spacing is then
 * not a change: nothing syncs, nothing is written, no session is asked to restart.
 */
export function sameItemFiles(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const names = Object.keys(a);
  if (names.length !== Object.keys(b).length) return false;
  return names.every((name) => name in b && (a[name] === b[name] || (name.endsWith('.json') && sameJsonText(a[name]!, b[name]!))));
}
/** A primitive's key in a set (so `1` and `"1"` stay apart). */
const keyOf = (value: unknown) => JSON.stringify(value);

function mergeArrays(base: Json[] | undefined, local: Json[], remote: Json[]): Json[] {
  const baseKeys = new Set((base ?? []).map(keyOf));
  const localKeys = new Set(local.map(keyOf));
  const remoteKeys = new Set(remote.map(keyOf));
  const out: Json[] = [];
  const seen = new Set<string>();
  const add = (value: Json) => {
    const key = keyOf(value);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(value);
  };
  // In the local order, then what only the remote side has. With a base, a value one side removed stays out.
  for (const value of [...local, ...remote]) {
    const key = keyOf(value);
    if (base) {
      const removedHere = baseKeys.has(key) && !localKeys.has(key);
      const removedThere = baseKeys.has(key) && !remoteKeys.has(key);
      if (removedHere || removedThere) continue;
    }
    add(value);
  }
  return out;
}

/** Merges two values against their base (undefined: no base, or a key the base didn't have). */
export function mergeJson(base: Json | undefined, local: Json, remote: Json, localNewer: boolean): Json {
  if (same(local, remote)) return local;
  if (base !== undefined) {
    if (same(base, local)) return remote;
    if (same(base, remote)) return local;
  }
  if (isObject(local) && isObject(remote)) {
    const baseObject = isObject(base) ? base : undefined;
    const out: { [key: string]: Json } = {};
    const keys = [...Object.keys(local), ...Object.keys(remote).filter((k) => !(k in local))];
    for (const key of keys) {
      const inLocal = key in local;
      const inRemote = key in remote;
      const inBase = baseObject !== undefined && key in baseObject;
      if (inLocal && inRemote) {
        out[key] = mergeJson(inBase ? baseObject[key] : undefined, local[key]!, remote[key]!, localNewer);
      } else if (inLocal) {
        // Only here: removed over there (when the base had it and here it is unchanged), else kept.
        if (inBase && same(baseObject[key], local[key])) continue;
        out[key] = local[key]!;
      } else {
        if (inBase && same(baseObject[key], remote[key])) continue;
        out[key] = remote[key]!;
      }
    }
    return out;
  }
  if (primitiveArray(local) && primitiveArray(remote)) return mergeArrays(primitiveArray(base) ? base : undefined, local, remote);
  return localNewer ? local : remote;
}

/**
 * The merged text of a JSON settings file (2-space JSON and a newline, as the sync writes settings with tokens), or null
 * when one side isn't JSON: then the newer file wins whole, as before.
 */
export function mergeJsonText(base: string | null, local: string, remote: string, localNewer: boolean): string | null {
  const parse = (text: string): Json | undefined => {
    try {
      return JSON.parse(text) as Json;
    } catch {
      return undefined;
    }
  };
  const l = parse(local);
  const r = parse(remote);
  if (l === undefined || r === undefined) return null;
  const b = base === null ? undefined : parse(base);
  const merged = mergeJson(b, l, r, localNewer);
  // Unchanged against one side: that side's text as it is (no reformatting, so a quiet sync stays quiet).
  if (same(merged, l)) return local;
  if (same(merged, r)) return remote;
  return `${JSON.stringify(merged, null, 2)}\n`;
}
