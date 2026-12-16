import { BROWSER_TOOL_PREFIX, browserCallDetail, browserToolOf, isScriptTool, type BrowserTool, type BrowserToolResult } from './browserSites.ts';

/**
 * The blocked notice (docs/browser.md, When Seshboard stops the agent): a tool call that a setting or a hidden panel
 * stopped carries a code, and the conversation shows a card right there that fixes it. Plain TypeScript, shared by the
 * engine and main (the refusal), the `browser` MCP server (the marker) and the apps that draw a conversation.
 *
 * To add one: a code here, its entry in `BLOCKED`, and `blockedResult(code)` where the call is refused.
 */
export const BLOCKED_CODES = ['browser-off', 'scripts-off', 'browser-hidden'] as const;
export type BlockedCode = (typeof BLOCKED_CODES)[number];

/** Settings › Browser › Allow Seshboard to control the browser, shared with Settings and its search. */
export const BROWSER_CONTROL_DETAIL =
  'With the browser allowed, the agent in a session (Claude Code, Copilot or Codex) can open, read and click pages in its Browser panel to check its work. Pages on this computer need no approval. Other sites ask first, or you allow them in the project’s settings. For sessions you start or resume after you change it.';

/** Settings › Browser › Agents › Allow scripts in pages, shared with Settings and its search. */
export const BROWSER_SCRIPTS_DETAIL =
  'The agent can also run scripts in its page, such as a call to the site’s API with your login, and read the page’s requests and their responses. Pages on this computer need no approval. Other sites ask first, apart from the sites you allow, which can then read tokens and change data as you. It counts at once, also in sessions that run now.';

export type BlockedSetting = 'browserControl' | 'browserScripts';

export interface BlockedInfo {
  /** What the agent reads. It can't fix this itself: the card is the user's. */
  agentText: string;
  /** What has to change: a setting the card switches, or the session's Browser panel brought on screen. */
  needs: { kind: 'setting'; setting: BlockedSetting } | { kind: 'panel' };
  /** The card's title while it is blocked. */
  title: string;
  /** The switch's or the button's label. */
  action: string;
  /** What the fix allows, under the switch; for a setting, the same words as in Settings. */
  detail: string;
  /** What to do on the computer, for an app that can't (a phone, another computer), after "Do this on …:". */
  where: string;
  /** The line the card folds to once it is fixed; the time goes after it. */
  fixed: string;
  /** The line it folds to when you went on without the fix. */
  past: string;
  /** The message that tells the agent to go on. */
  retry: string;
  /** A later call that went through with this tool shows that it is fixed. */
  proves(tool: BrowserTool): boolean;
}

/** Every reason, and its fix. The one place that knows both. */
export const BLOCKED: Record<BlockedCode, BlockedInfo> = {
  'browser-off': {
    agentText: 'The browser is off in Seshboard, so these tools can’t run. Only the user can turn it on: they have a card for it in this conversation. It counts at once, so call the tool again when they say it is on.',
    needs: { kind: 'setting', setting: 'browserControl' },
    title: 'The browser is off for agents',
    action: 'Allow Seshboard to control the browser',
    detail: 'The agent can open, read and click pages in this session’s Browser panel. Pages on this computer need no approval. Other sites ask first, or you allow them in the project’s settings.',
    where: 'turn on Settings › Browser › Allow Seshboard to control the browser',
    fixed: 'Browser turned on',
    past: 'The browser was off for agents',
    retry: 'The browser is on now in Seshboard. Try again.',
    proves: () => true,
  },
  'scripts-off': {
    agentText:
      'Scripts in pages are off in Seshboard, so evaluate and network can’t run. Only the user can turn them on: they have a card for it in this conversation. It counts at once, so call the tool again when they say it is on. Until then, use the other browser tools.',
    needs: { kind: 'setting', setting: 'browserScripts' },
    title: 'Scripts in pages are off',
    action: 'Allow scripts in pages',
    detail: BROWSER_SCRIPTS_DETAIL,
    where: 'turn on Settings › Browser › Allow scripts in pages',
    fixed: 'Scripts in pages turned on',
    past: 'Scripts in pages were off',
    retry: 'Scripts in pages are on now in Seshboard: evaluate and network work in this session. Try again.',
    proves: isScriptTool,
  },
  'browser-hidden': {
    agentText:
      'The Browser panel is not on screen, so there is nothing to capture. The user has a card in this conversation to show it: try again when they say it is on screen. Only screenshot needs the panel. The page keeps running while it is hidden, so snapshot and read still work, and so do click and type.',
    needs: { kind: 'panel' },
    title: 'The Browser panel is not on screen',
    action: 'Show browser',
    detail: 'A picture needs the page on screen. Show browser opens this session’s Browser panel and tells the agent to try again.',
    where: 'open this session and its Browser panel',
    fixed: 'Browser panel shown',
    past: 'The Browser panel was not on screen',
    retry: 'The Browser panel is on screen now. Try again.',
    proves: (tool) => tool === 'screenshot',
  },
};

/** A call that was stopped, as main and the engine's bridge answer it: the agent's text and the code. */
export const blockedResult = (code: BlockedCode): BrowserToolResult => ({ text: BLOCKED[code].agentText, error: true, blocked: code });

/*
 * The code's way through the agent. An MCP result's structured parts don't reach every transcript: Claude Code's and
 * Vibe's keep only its text. So the server writes the code after the text as a marker, the same for every agent, and
 * the apps read that, never the words. A result that wasn't stopped can't carry one (`defused`), so a page can't draw
 * a card with its own text.
 */
const MARK = '[seshboard:blocked ';
const MARKER = /\s?\[seshboard:blocked ([a-z-]+)\]/;

/** A result's text as the agent gets it: with its code's marker, or with any marker a page wrote taken apart. */
export const markedText = (result: Pick<BrowserToolResult, 'text' | 'blocked'>): string =>
  result.blocked ? `${result.text} ${MARK}${result.blocked}]` : result.text.replaceAll('[seshboard:', '[seshboard ');

/** A result as MCP's `tools/call` answers it: its text (with the marker of what stopped it, `blocked.ts`), and a picture for a screenshot. */
export function toCallToolResult(result: BrowserToolResult): { content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>; isError?: boolean } {
  return {
    content: [{ type: 'text', text: markedText(result) }, ...(result.image ? [{ type: 'image' as const, data: result.image.data, mimeType: result.image.mimeType }] : [])],
    ...(result.error ? { isError: true } : {}),
  };
}

/** The code a browser tool's result carries, or null: another tool's, an unknown code, or a call that ran. */
export function blockedCodeOf(toolName: string, text: string): BlockedCode | null {
  if (!toolName.startsWith(BROWSER_TOOL_PREFIX) || !text.includes(MARK)) return null;
  const code = MARKER.exec(text)?.[1];
  return (BLOCKED_CODES as readonly string[]).includes(code ?? '') ? (code as BlockedCode) : null;
}

/** A result's text for a person: without the marker. */
export const withoutMarker = (text: string): string => (text.includes(MARK) ? text.replace(MARKER, '') : text);

/** A message of any app's transcript, as far as the notices need it. */
export interface BlockedSource {
  role: string;
  timestamp: number | null;
  parentToolUseId: string | null;
  blocks: ReadonlyArray<{ type: string; id?: string; name?: string; input?: unknown; toolUseId?: string; text?: string; isError?: boolean }>;
}

/** One reason a session was stopped, at the last call it stopped. */
export interface BlockedNotice {
  code: BlockedCode;
  /** The stopped call, which the card goes under. */
  callId: string;
  /** What the agent wanted: "Take a picture of the page". */
  wanted: string;
  /** When the call was stopped (epoch ms), if known. */
  at: number | null;
  /** A later call went through, so it is fixed: when, or null when it isn't known or hasn't happened. */
  worked: boolean;
  workedAt: number | null;
  /** You wrote to the agent since: there is no need to tell it to go on. */
  movedOn: boolean;
}

/**
 * The session's notices: one per reason, at the last call it stopped (a reason that comes back moves its card there),
 * in the order of those calls. Subagents' calls count too.
 */
export function blockedNotices(messages: readonly BlockedSource[]): BlockedNotice[] {
  const calls = new Map<string, { tool: BrowserTool; input: unknown }>();
  const found = new Map<BlockedCode, BlockedNotice>();
  for (const message of messages) {
    const results = message.blocks.some((b) => b.type === 'tool_result');
    for (const block of message.blocks) {
      if (block.type === 'tool_use' && block.id && block.name) {
        const tool = browserToolOf(block.name);
        if (tool) calls.set(block.id, { tool, input: block.input });
        continue;
      }
      if (block.type === 'tool_result' && block.toolUseId) {
        const call = calls.get(block.toolUseId);
        if (!call) continue;
        const code = blockedCodeOf(`${BROWSER_TOOL_PREFIX}${call.tool}`, block.text ?? '');
        if (code) {
          const input = call.input && typeof call.input === 'object' && !Array.isArray(call.input) ? (call.input as Record<string, unknown>) : {};
          // Taken out first, so the notices stay in the order of their last calls.
          found.delete(code);
          found.set(code, { code, callId: block.toolUseId, wanted: browserCallDetail(call.tool, input), at: message.timestamp, worked: false, workedAt: null, movedOn: false });
        } else if (!block.isError) {
          for (const notice of found.values()) {
            if (notice.worked || !BLOCKED[notice.code].proves(call.tool)) continue;
            notice.worked = true;
            notice.workedAt = message.timestamp;
          }
        }
        continue;
      }
      // Your own words: not a task's report or a command's output, which Claude Code writes as your message.
      if (block.type === 'text' && message.role === 'user' && !results && message.parentToolUseId === null && !/^\s*(<|\[Request interrupted)/.test(block.text ?? '')) {
        for (const notice of found.values()) notice.movedOn = true;
      }
    }
  }
  return [...found.values()];
}

/** `rows` with each notice's card right after the row that has its call. A call that isn't in `rows` has no card. */
export function withBlocked<Row, Card>(rows: readonly Row[], notices: readonly BlockedNotice[], callIds: (row: Row) => readonly string[], card: (notice: BlockedNotice) => Card): Array<Row | Card> {
  if (!notices.length) return rows as Row[];
  const byCall = new Map(notices.map((n) => [n.callId, n]));
  return rows.flatMap((row): Array<Row | Card> => {
    const here = callIds(row).flatMap((id) => byCall.get(id) ?? []);
    return here.length ? [row, ...here.map(card)] : [row];
  });
}

/** What this computer knows about a notice's fix; null where the app can't see it (a phone, another computer's session). */
export interface BlockedLive {
  /** The setting is on now (a panel: never known). */
  on: boolean;
  /** When it was turned on, if this app saw it. */
  turnedOnAt: number | null;
  /** When you used the card's button for this call. */
  handledAt: number | null;
}

/**
 * How a notice shows. `open`: the card. `fixed`: one line, with when (if known). `past`: the panel's card once you
 * wrote to the agent without showing it, when a button would be old news.
 *
 * A setting's card follows the setting itself, so turning it off again opens the card again, whatever turned it off.
 */
export function blockedState(notice: BlockedNotice, live: BlockedLive | null): { state: 'open' | 'fixed' | 'past'; at: number | null; retry: boolean } {
  const { needs } = BLOCKED[notice.code];
  if (needs.kind === 'setting' && live) {
    if (!live.on) return { state: 'open', at: null, retry: false };
    // Turned on before the call was stopped: off again since, and on by now, so that time says nothing.
    const at = live.turnedOnAt !== null && (notice.at === null || live.turnedOnAt >= notice.at) ? live.turnedOnAt : null;
    return { state: 'fixed', at, retry: !notice.worked && !notice.movedOn && live.handledAt === null };
  }
  if (notice.worked || live?.handledAt != null) return { state: 'fixed', at: live?.handledAt ?? notice.workedAt, retry: false };
  return { state: needs.kind === 'panel' && notice.movedOn ? 'past' : 'open', at: null, retry: false };
}
