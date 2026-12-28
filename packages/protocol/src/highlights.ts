/**
 * Highlights in replies (Settings › Conversation › Highlights in replies): a few blocks agents are taught to write as
 * GitHub alerts (`> [!DELETED]`, `> [!DECISION]`, …), which Seshboard renders with an icon and a colour and can act on.
 * In a terminal or VS Code they still read as quotes.
 *
 * Plain helpers, without zod, for the app, the engine and the phone: the blocks Seshboard knows, the settings and how
 * they resolve, the text the agent gets, and how a reply's blocks are read (outside code, where nothing renders).
 */

/** The theme colours a block can take: one token each, so a block reads in light and dark and in every theme. */
export const HIGHLIGHT_COLOURS = ['link', 'ok', 'caution', 'warn', 'error', 'decision', 'muted'] as const;
export type HighlightColour = (typeof HIGHLIGHT_COLOURS)[number];

/** The icons a block can take (lucide's, picked by name in the app and on the phone). */
export const HIGHLIGHT_ICONS = ['info', 'lightbulb', 'message', 'triangle', 'octagon', 'trash', 'split', 'file', 'arrow', 'lock', 'dollar', 'pull', 'terminal', 'check', 'flag', 'bell', 'eye', 'star'] as const;
export type HighlightIcon = (typeof HIGHLIGHT_ICONS)[number];

/** What Seshboard does when a reply ends a turn with the block. */
export const HIGHLIGHT_ACTIONS = ['needsYou', 'notify', 'collect'] as const;
export type HighlightAction = (typeof HIGHLIGHT_ACTIONS)[number];

/** Who made a block: GitHub's alerts, Seshboard's starter set, or the user's own. */
export type HighlightSource = 'github' | 'seshboard' | 'own';

export interface HighlightBlock {
  /** What the agent writes, upper case without the brackets: `DELETED` for `> [!DELETED]`. */
  token: string;
  name: string;
  icon: HighlightIcon;
  colour: HighlightColour;
  /** One sentence on when to use it: it goes into the agent's instructions word for word. */
  when: string;
  /** An example of the block, as the agent would write it; optional. */
  example?: string;
  actions: HighlightAction[];
  /** Whether the agent is told about it. A block that is off still renders. */
  enabled: boolean;
  source: HighlightSource;
}

/**
 * The blocks Seshboard knows, in the order Settings lists them. Only Warning of GitHub's is on at first: the others
 * invite boxes, and the starter set keeps the instructions near 190 tokens.
 */
export const BUILT_IN_HIGHLIGHTS: readonly HighlightBlock[] = [
  { token: 'NOTE', name: 'Note', icon: 'info', colour: 'link', when: 'Background worth knowing, not needed to act.', actions: [], enabled: false, source: 'github' },
  { token: 'TIP', name: 'Tip', icon: 'lightbulb', colour: 'ok', when: 'A better way to do what you asked.', actions: [], enabled: false, source: 'github' },
  { token: 'IMPORTANT', name: 'Important', icon: 'message', colour: 'caution', when: 'Something you must read before going on.', actions: [], enabled: false, source: 'github' },
  { token: 'WARNING', name: 'Warning', icon: 'triangle', colour: 'warn', when: 'A risk: something might break or cost more.', actions: [], enabled: true, source: 'github' },
  { token: 'CAUTION', name: 'Caution', icon: 'octagon', colour: 'error', when: "Something already went wrong or can't be undone.", actions: [], enabled: false, source: 'github' },
  { token: 'DELETED', name: 'Deleted', icon: 'trash', colour: 'error', when: 'I removed or overwrote files, branches or data, even when asked to.', actions: ['collect'], enabled: true, source: 'seshboard' },
  { token: 'DECISION', name: 'Decision', icon: 'split', colour: 'decision', when: 'I need you to choose before I go on.', actions: ['needsYou'], enabled: true, source: 'seshboard' },
  { token: 'CHANGED', name: 'What I changed', icon: 'file', colour: 'muted', when: 'At the end of a turn that edited files.', actions: [], enabled: true, source: 'seshboard' },
  { token: 'NEXT', name: 'Next step', icon: 'arrow', colour: 'link', when: "One line: what I'll do next.", actions: [], enabled: true, source: 'seshboard' },
];

/**
 * How Seshboard's own blocks are written, after their sentence: fixed, so an edited sentence can't lose what the app
 * reads (a Decision's numbered options, a Deleted block's way back).
 */
const FORMAT: Record<string, string> = {
  DELETED: "Say how to restore it, or that it can't be.",
  DECISION: 'List 2 to 4 options as "1. …", then stop.',
  CHANGED: 'One "- `path`: what (+added -removed)" per file.',
};

/** Blocks the cap leaves out: what the turn did and asks, not commentary. A cap must never hide a delete. */
export const UNCAPPED_HIGHLIGHTS: ReadonlySet<string> = new Set(['DELETED', 'DECISION', 'CHANGED']);

export const DEFAULT_HIGHLIGHT_CAP = 2;
export const MAX_HIGHLIGHT_CAP = 9;

/** What Settings keeps for a built-in block: only what can be changed. */
export interface HighlightOverride {
  token: string;
  when?: string;
  example?: string;
  actions?: HighlightAction[];
  enabled?: boolean;
}

/** A block of the user's own, as kept. */
export interface OwnHighlight {
  token: string;
  name: string;
  icon: HighlightIcon;
  colour: HighlightColour;
  when: string;
  example?: string;
  actions: HighlightAction[];
  enabled: boolean;
}

export interface HighlightSettings {
  /** The main switch. On by default. */
  enabled: boolean;
  /**
   * Set once you changed anything here, so a switch you turned off is told apart from one saved while off was the
   * default (preferences are saved whole). Absent on settings nobody touched; those don't sync (`syncedHighlights`).
   */
  chosen?: true;
  /** At most this many blocks per reply; Deleted, Decision and What I changed don't count. */
  cap: number;
  /** Changes to the built-in blocks, by token. */
  overrides: HighlightOverride[];
  /** The user's own blocks, in their order. */
  own: OwnHighlight[];
}

export const DEFAULT_HIGHLIGHT_SETTINGS: HighlightSettings = { enabled: true, cap: DEFAULT_HIGHLIGHT_CAP, overrides: [], own: [] };

const BUILT_IN_TOKENS = new Set(BUILT_IN_HIGHLIGHTS.map((block) => block.token));

/** A token as the agent writes it: letters first, then letters, digits, `_` or `-`, at most 24. */
export const HIGHLIGHT_TOKEN = /^[A-Z][A-Z0-9_-]{0,23}$/;

/** The token a name gives: `Blocked` is `BLOCKED`, `Needs review` is `NEEDS-REVIEW`. Empty when nothing is left. */
export function tokenFromName(name: string): string {
  const token = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^[^A-Z]+/, '')
    .replace(/-+$/, '')
    .slice(0, 24)
    .replace(/-+$/, '');
  return HIGHLIGHT_TOKEN.test(token) ? token : '';
}

/** Whether a token is one of the built-in blocks'. */
export const isBuiltInHighlight = (token: string): boolean => BUILT_IN_TOKENS.has(token.toUpperCase());

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value);
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const block = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\r\n?/g, '\n').trim().slice(0, max);
  return trimmed || undefined;
};
const actionsOf = (value: unknown): HighlightAction[] => (Array.isArray(value) ? HIGHLIGHT_ACTIONS.filter((action) => value.includes(action)) : []);

/** Settings as stored or sent, made safe: anything unknown or too long is dropped or cut. */
export function sanitizeHighlightSettings(value: unknown): HighlightSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const cap = typeof raw.cap === 'number' && Number.isFinite(raw.cap) ? Math.min(MAX_HIGHLIGHT_CAP, Math.max(0, Math.round(raw.cap))) : DEFAULT_HIGHLIGHT_CAP;
  const overrides: HighlightOverride[] = [];
  for (const entry of Array.isArray(raw.overrides) ? raw.overrides : []) {
    const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const token = typeof item.token === 'string' ? item.token.toUpperCase() : '';
    if (!BUILT_IN_TOKENS.has(token) || overrides.some((o) => o.token === token)) continue;
    const override: HighlightOverride = { token };
    const when = text(item.when, 300);
    if (when) override.when = when;
    const example = block(item.example, 600);
    if (example) override.example = example;
    if (Array.isArray(item.actions)) override.actions = actionsOf(item.actions);
    if (typeof item.enabled === 'boolean') override.enabled = item.enabled;
    overrides.push(override);
  }
  const own: OwnHighlight[] = [];
  for (const entry of Array.isArray(raw.own) ? raw.own : []) {
    const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const token = typeof item.token === 'string' ? item.token.toUpperCase() : '';
    const name = text(item.name, 40);
    const when = text(item.when, 300);
    if (!HIGHLIGHT_TOKEN.test(token) || BUILT_IN_TOKENS.has(token) || own.some((o) => o.token === token) || !name || !when) continue;
    const example = block(item.example, 600);
    own.push({
      token,
      name,
      icon: isOneOf(HIGHLIGHT_ICONS, item.icon) ? item.icon : 'flag',
      colour: isOneOf(HIGHLIGHT_COLOURS, item.colour) ? item.colour : 'caution',
      when,
      ...(example ? { example } : {}),
      actions: actionsOf(item.actions),
      enabled: item.enabled !== false,
    });
    if (own.length >= 20) break;
  }
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_HIGHLIGHT_SETTINGS.enabled;
  const chosen = raw.chosen === true || cap !== DEFAULT_HIGHLIGHT_CAP || overrides.length > 0 || own.length > 0;
  return { enabled, ...(chosen ? { chosen } : {}), cap, overrides, own };
}

/**
 * Settings as saved or synced, or null when they say nothing about a choice: off, with nothing else changed and no
 * mark, is the old default that an earlier version saved with the other preferences.
 */
export function chosenHighlights(value: unknown): HighlightSettings | null {
  if (!value || typeof value !== 'object') return null;
  const settings = sanitizeHighlightSettings(value);
  return settings.enabled || settings.chosen ? settings : null;
}

/** What goes to your other computers: nothing while untouched, so a default never replaces a choice made there. */
export function syncedHighlights(value: unknown): HighlightSettings | null {
  const settings = chosenHighlights(value);
  return settings?.chosen ? settings : null;
}

/** Every block, built-in ones with their changes first, then the user's own. */
export function resolveHighlights(settings: Pick<HighlightSettings, 'overrides' | 'own'>): HighlightBlock[] {
  const builtIn = BUILT_IN_HIGHLIGHTS.map((base) => {
    const override = settings.overrides.find((o) => o.token === base.token);
    if (!override) return base;
    return {
      ...base,
      ...(override.when ? { when: override.when } : {}),
      ...(override.example ? { example: override.example } : {}),
      ...(override.actions ? { actions: override.actions } : {}),
      ...(typeof override.enabled === 'boolean' ? { enabled: override.enabled } : {}),
    };
  });
  return [...builtIn, ...settings.own.map((own): HighlightBlock => ({ ...own, source: 'own' }))];
}

/**
 * The profiles that get the instructions, as this computer keeps them (profile ids don't carry to another computer, so
 * this list doesn't sync): null for all of them.
 */
export function sanitizeHighlightProfiles(value: unknown): string[] | null {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length < 200))] : null;
}

/** Whether a profile gets the instructions. `profiles`: null for all of them. */
export function highlightsOnFor(settings: HighlightSettings, profiles: readonly string[] | null, profileId: string | null | undefined): boolean {
  if (!settings.enabled) return false;
  if (!profiles) return true;
  return profiles.includes(profileId ?? 'default');
}

/** An example on one line, as it goes into the instructions. */
const exampleLine = (example: string): string => example.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The text the agent gets (about 190 tokens with the starter set), or null when no block is on. Settings shows it as
 * it is ("What the agent gets"). The same settings give the same text, so the prompt cache keeps matching.
 */
export function highlightInstructions(settings: Pick<HighlightSettings, 'cap' | 'overrides' | 'own'>): string | null {
  const blocks = resolveHighlights(settings).filter((b) => b.enabled);
  if (blocks.length === 0) return null;
  const uncapped = blocks.filter((b) => UNCAPPED_HIGHLIGHTS.has(b.token)).map((b) => `[!${b.token}]`);
  const limit = settings.cap === 0 ? 'Use them' : `At most ${settings.cap} per reply${uncapped.length > 0 ? ` (not counting ${uncapped.join(', ')})` : ''}`;
  const lines = [
    'Highlight parts of a reply with GitHub alerts: "> [!TOKEN]" alone on a line, then "> " on each line.',
    `${limit}, only when one applies:`,
    ...blocks.map((b) => {
      const format = b.source === 'seshboard' ? FORMAT[b.token] : undefined;
      const example = b.example ? ` Example: ${exampleLine(b.example)}` : '';
      return `- [!${b.token}] ${b.when}${format ? ` ${format}` : ''}${example}`;
    }),
    'Never wrap plain explanations in a block.',
    // Last, where it is followed best: in the list alone, Haiku left Deleted out of most replies that deleted something.
    ...(blocks.some((b) => b.token === 'DELETED') ? ['Before you reply: if this turn removed or overwrote anything, the reply must have a "> [!DELETED]" block.'] : []),
  ];
  return lines.join('\n');
}

/** The instructions for a session on this profile, or null when it gets none. */
export function highlightInstructionsFor(settings: HighlightSettings, profiles: readonly string[] | null, profileId: string | null | undefined): string | null {
  return highlightsOnFor(settings, profiles, profileId) ? highlightInstructions(settings) : null;
}

/** One block in a reply. */
export interface ReplyHighlight {
  /** Upper case, as written: `DECISION`. */
  token: string;
  /** Its text, without the marker and the quote's `>`. */
  body: string;
  /** A Decision's options (2 to 4, as written after "1."), or null for any other block or a Decision without them. */
  options: string[] | null;
}

/** The marker on a blockquote's first line: `[!NOTE]`, any case, anything after it on the same line is the text. */
export const HIGHLIGHT_MARKER = /^\[!([A-Za-z][A-Za-z0-9_-]{0,23})\][ \t]*/;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const QUOTE_LINE = /^ {0,3}>[ \t]?(.*)$/;

/** A Decision's options: the numbered items of its first list of 2 to 4, or null. */
export function decisionOptions(body: string): string[] | null {
  const options: string[] = [];
  let fence: string | null = null;
  for (const line of body.split('\n')) {
    const opener = FENCE.exec(line)?.[1];
    if (fence) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length) fence = null;
      continue;
    }
    if (opener) {
      fence = opener;
      continue;
    }
    const item = /^\s{0,3}(\d{1,2})[.)]\s+(.+)$/.exec(line);
    if (item) {
      options.push(item[2]!.trim());
      continue;
    }
    // A line that continues the last item (indented) stays with it; anything else after the list ends it.
    if (options.length > 0 && line.trim() && !/^\s{2,}/.test(line)) break;
  }
  return options.length >= 2 && options.length <= 4 ? options : null;
}

/**
 * The blocks of a reply, in order: top-level quotes that start with a marker, outside code blocks (a block shown as
 * an example in a fence is not one). The marker is any `[!NAME]`; whether the app knows it is the caller's question.
 */
export function replyHighlights(reply: string): ReplyHighlight[] {
  const out: ReplyHighlight[] = [];
  const lines = reply.replace(/\r\n?/g, '\n').split('\n');
  let fence: string | null = null;
  let current: { token: string; lines: string[] } | null = null;
  let inQuote = false;
  // Whether the quote's last line held text (the marker counts): a line without `>` then continues its paragraph.
  let paragraph = false;
  const close = () => {
    if (!current) return;
    const body = current.lines.join('\n').trim();
    out.push({ token: current.token, body, options: current.token === 'DECISION' ? decisionOptions(body) : null });
    current = null;
  };
  for (const line of lines) {
    if (!inQuote) {
      const opener = FENCE.exec(line)?.[1];
      if (fence) {
        if (opener && opener[0] === fence[0] && opener.length >= fence.length) fence = null;
        continue;
      }
      if (opener) {
        fence = opener;
        continue;
      }
    }
    const quote = QUOTE_LINE.exec(line);
    if (quote) {
      const content = quote[1]!;
      if (!inQuote) {
        inQuote = true;
        const marker = HIGHLIGHT_MARKER.exec(content);
        if (marker) current = { token: marker[1]!.toUpperCase(), lines: [content.slice(marker[0].length)] };
      } else if (current) {
        current.lines.push(content);
      }
      paragraph = content.trim().length > 0;
      continue;
    }
    // A quote ends at a blank line, or at a line without `>` that doesn't continue its paragraph.
    if (inQuote && line.trim() && paragraph && !FENCE.test(line)) {
      current?.lines.push(line);
      continue;
    }
    close();
    inQuote = false;
    paragraph = false;
    // The line that ended the quote may open a fence.
    const opener = FENCE.exec(line)?.[1];
    if (opener) fence = opener;
  }
  close();
  return out;
}

/** How many blocks count against the cap. */
export const cappedCount = (highlights: readonly ReplyHighlight[]): number => highlights.filter((h) => !UNCAPPED_HIGHLIGHTS.has(h.token)).length;

/**
 * A reply's open Decision: its last block, when that is a Decision with 2 to 4 options (a Next step after it doesn't
 * close it). The options, or null.
 */
export function openDecision(reply: string): string[] | null {
  const blocks = replyHighlights(reply).filter((h) => h.token !== 'NEXT');
  const last = blocks.at(-1);
  return last?.token === 'DECISION' ? last.options : null;
}

/** The title of a block the app doesn't know: `[!FOLLOW-UP]` is "Follow up". */
export function highlightTitle(token: string): string {
  const words = token.toLowerCase().replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Note';
}

/** The block a token stands for among these, or null: an unknown one renders as a plain note under its own title. */
export function highlightFor(blocks: readonly HighlightBlock[], token: string): HighlightBlock | null {
  const upper = token.toUpperCase();
  return blocks.find((b) => b.token === upper) ?? null;
}

/** How an unknown block looks: a note with its own title. */
export function fallbackHighlight(token: string): HighlightBlock {
  return { token: token.toUpperCase(), name: highlightTitle(token), icon: 'info', colour: 'link', when: '', actions: [], enabled: true, source: 'own' };
}

/** The reply as a Decision's answer: the option as written, without its Markdown. */
export function decisionReply(option: string): string {
  return option
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();
}
