import { AGENT_LEVEL_LABEL, agentRefusalOf, relayRefusalOf, type AgentLevel, type AgentNeed, type AgentPolicy, type AgentRefusal } from './agentPolicy.ts';
import { BROWSER_TOOL_PREFIX, browserCallDetail, browserToolOf, isScriptTool, type BrowserTool, type BrowserToolResult } from './browserSites.ts';

/**
 * The blocked notice (docs/blocked-notice.md): something a setting, a hidden panel, a login or another computer stopped
 * carries a code, and the app offers the one thing that fixes it right there. An agent's tool call gets a card in the
 * conversation; what you did yourself gets the same fix on the error it shows. Plain TypeScript, shared by the engine
 * and main (the refusal), Seshboard's MCP servers (the marker) and the apps that draw a conversation.
 *
 * To add one: a code here, its entry in `BLOCKED` (or `blockedInfo`, when it names something), and the code on the
 * refusal: `blockedResult(code)` for a browser call, `blocked` on an `OrchestratorToolResult`, or `blockedDetails` on
 * the `RpcError` of something you did.
 */
export const BROWSER_BLOCKED_CODES = ['browser-off', 'scripts-off', 'browser-hidden'] as const;
/** What a setting here, a setting on another computer, or a login stopped in the `seshboard` and `orchestrator` tools. */
export const SESSION_BLOCKED_CODES = ['agents-off', 'refused-there', 'sign-in'] as const;
/** Only ever on something you did yourself: no agent is told of these. */
export const OWN_BLOCKED_CODES = ['clone-off', 'links-off'] as const;
export const BLOCKED_CODES = [...BROWSER_BLOCKED_CODES, ...SESSION_BLOCKED_CODES, ...OWN_BLOCKED_CODES] as const;
export type BrowserBlockedCode = (typeof BROWSER_BLOCKED_CODES)[number];
export type BlockedCode = (typeof BLOCKED_CODES)[number];

/**
 * What to change on another computer (`refused-there`): its switch over all computers, the level or the projects it
 * gives this one, whether its companions take work from here or its sessions your approvals, or its Clone from GitHub.
 */
export const THERE_FIXES = ['switch', 'start', 'read', 'message', 'companions', 'projects', 'approvals', 'clone'] as const;
export type ThereFix = (typeof THERE_FIXES)[number];

/** What a reason names. All of it is shown, so it is short; `profile` is the id the Sign in button uses. */
export interface BlockedAbout {
  /** The other computer's name, this one's, and what to change there. */
  computer?: string;
  here?: string;
  fix?: ThereFix;
  companion?: string;
  /** The provider profile that isn't signed in: its id and name, and its agent's name ("GitHub Copilot CLI"). */
  profile?: string;
  name?: string;
  agent?: string;
}
export interface BlockedReason {
  code: BlockedCode;
  about?: BlockedAbout;
}
const ABOUT_KEYS = ['computer', 'here', 'fix', 'companion', 'profile', 'name', 'agent'] as const;

/** Settings › Browser › Allow Seshboard to control the browser, shared with Settings and its search. */
export const BROWSER_CONTROL_DETAIL =
  'With the browser allowed, the agent in a session (Claude Code, Copilot or Codex) can open, read and click pages in its Browser panel to check its work. Pages on this computer need no approval. Other sites ask first, or you allow them in the project’s settings. For sessions you start or resume after you change it.';

/** Settings › Browser › Agents › Allow scripts in pages, shared with Settings and its search. */
export const BROWSER_SCRIPTS_DETAIL =
  'The agent can also run scripts in its page, such as a call to the site’s API with your login, and read the page’s requests and their responses. Pages on this computer need no approval. Other sites ask first, apart from the sites you allow, which can then read tokens and change data as you. It counts at once, also in sessions that run now.';

/** Settings › Remote › Let agents work across computers, shared with Settings. */
export const AGENTS_ACROSS_DETAIL =
  'Claude in a session here can start sessions on a paired computer and read the ones it started, and agents there can here, as far as each computer allows. With + Read all they can find and read any session there. Off stops every agent call, both ways. Set each computer on its row here and under Paired devices.';

/** A setting a card can switch. Only the app's own window changes one: no tool and no paired device can. */
export type BlockedSetting = 'browserControl' | 'browserScripts' | 'browser' | 'agentsAcross' | 'clone';

export interface BlockedInfo {
  /** What has to change: a setting the fix switches, the session's Browser panel, a login, or a setting on another computer. */
  needs: { kind: 'setting'; setting: BlockedSetting } | { kind: 'panel' } | { kind: 'sign-in'; profileId: string } | { kind: 'there' };
  /** The card's title while it is blocked. */
  title: string;
  /** The switch's or the button's label. */
  action: string;
  /** What the fix allows, under the switch; for a setting, the same words as in Settings. For another computer: what to do there. */
  detail: string;
  /** What to do on the computer, for an app that can't (a phone, another computer), after "Do this on …:". */
  where: string;
  /** The line the card folds to once it is fixed; the time goes after it. */
  fixed: string;
  /** The line it folds to when you went on without the fix, or asked for another try that hasn't answered yet. */
  past: string;
  /** The message that tells the agent to go on. */
  retry: string;
}
/** A browser reason: also what the agent reads, as the same words go with every refused call. */
interface BrowserBlockedInfo extends BlockedInfo {
  /** It can't fix this itself: the card is the user's. */
  agentText: string;
  /** A later call that went through with this tool shows that it is fixed. */
  proves(tool: BrowserTool): boolean;
}

const BROWSER: Record<BrowserBlockedCode, BrowserBlockedInfo> = {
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
      'The page did not draw a picture while its Browser panel is not on screen. The user has a card in this conversation to show it: try again when they say it is on screen. The page keeps running while it is hidden, so snapshot and read still work, and so do click and type.',
    needs: { kind: 'panel' },
    title: 'The Browser panel is not on screen',
    action: 'Show browser',
    detail: 'The page did not draw a picture in the background. Show browser opens this session’s Browser panel and tells the agent to try again.',
    where: 'open this session and its Browser panel',
    // The panel is on screen, or a later picture worked without it.
    fixed: 'Pictures of the page work now',
    past: 'The Browser panel was not on screen',
    retry: 'The Browser panel is on screen now. Try again.',
    proves: (tool) => tool === 'screenshot',
  },
};

const AGENTS_OFF: BlockedInfo = {
  needs: { kind: 'setting', setting: 'agentsAcross' },
  title: 'Agents across computers are off',
  action: 'Let agents work across computers',
  detail: AGENTS_ACROSS_DETAIL,
  where: 'turn on Settings › Remote › Let agents work across computers',
  fixed: 'Agents across computers turned on',
  past: 'Agents across computers were off',
  retry: 'Agents may work across computers now. Try again.',
};

const CLONE_OFF: BlockedInfo = {
  needs: { kind: 'setting', setting: 'clone' },
  title: 'Clone from GitHub is off',
  action: 'Clone from GitHub',
  detail: 'Clones a repository into a folder you pick and adds it to your projects. Turning it on asks for the folder first.',
  where: 'turn on Settings › Projects and sessions › Clone from GitHub',
  fixed: 'Clone from GitHub turned on',
  past: 'Clone from GitHub was off',
  retry: 'Clone from GitHub is on now. Try again.',
};

const LINKS_OFF: BlockedInfo = {
  needs: { kind: 'setting', setting: 'browser' },
  title: 'The browser is off',
  action: 'Allow browser',
  detail: 'Opens web pages in Seshboard’s own Browser view. Turning it on here opens this link there.',
  where: 'turn on Settings › General › Allow browser',
  fixed: 'Browser turned on',
  past: 'The browser was off',
  retry: 'The browser is on now in Seshboard. Try again.',
};

/** Every reason that names nothing, and its fix. `blockedInfo` has the rest: use that for a reason you were given. */
export const BLOCKED = { ...BROWSER, 'agents-off': AGENTS_OFF, 'clone-off': CLONE_OFF, 'links-off': LINKS_OFF };

/** A setting on another computer. It can only be changed there, so this says where, and names it exactly. */
function thereInfo({ computer = 'the other computer', here = 'this computer', fix = 'switch', companion }: BlockedAbout): BlockedInfo {
  const devices = 'Settings › Remote › Paired devices';
  const level = (value: AgentLevel) => `in ${devices}, set ${here} to ${AGENT_LEVEL_LABEL[value]}`;
  const of: Record<ThereFix, [title: string, step: string]> = {
    switch: [`Agents across computers are off on ${computer}`, 'turn on Let agents work across computers in Settings › Remote'],
    start: [`${computer} doesn’t let agents on ${here} start sessions`, level('start')],
    read: [`${computer} doesn’t let agents on ${here} read its sessions`, level('read')],
    message: [`${computer} doesn’t let agents on ${here} message its sessions`, level('message')],
    companions: [`${companion ? `${companion} on ${computer} doesn’t` : `Companions on ${computer} don’t`} take work from ${here}`, `${level('message')} and turn on Companions here take work from ${here}`],
    projects: [`${computer} doesn’t let agents on ${here} use this project`, `in ${devices}, add this project for ${here}`],
    approvals: [`${computer} doesn’t take your approvals passed on from ${here}`, `${level('message')} and turn on Accept your approvals passed on from ${here}`],
    clone: [`Clone from GitHub is off on ${computer}`, 'turn on Clone from GitHub in Settings › Projects and sessions'],
  };
  const [title, step] = of[fix];
  return {
    needs: { kind: 'there' },
    title,
    action: 'Try again',
    detail: `On ${computer}, ${step}. It can’t be changed from here.`,
    where: step,
    fixed: `${computer} allows it now`,
    past: `Asked to try ${computer} again`,
    retry: `The setting on ${computer} may have changed. Try again.`,
  };
}

/** Another agent's login. Signing in is its own CLI's, in a terminal: Seshboard never sees the credential. */
function signInInfo({ agent = 'this agent', name, profile = '' }: BlockedAbout): BlockedInfo {
  return {
    needs: { kind: 'sign-in', profileId: profile },
    title: `Not signed in to ${agent}`,
    action: 'Sign in',
    // Two profiles of one agent each have their card, so it says which one this is.
    detail: `${name ? `Profile: ${name}. ` : ''}Sign in opens ${agent}’s own login in a terminal. Seshboard uses that login and never sees it.`,
    where: `use Sign in on ${name ?? 'the profile'} in Settings › Profiles`,
    fixed: `Signed in to ${agent}`,
    past: `Was not signed in to ${agent}`,
    retry: `${agent} is signed in now. Try again.`,
  };
}

/** What a reason says and what fixes it. The one place that knows both. */
export function blockedInfo({ code, about = {} }: BlockedReason): BlockedInfo {
  return code === 'refused-there' ? thereInfo(about) : code === 'sign-in' ? signInInfo(about) : BLOCKED[code];
}

/** A browser call that was stopped, as main and the engine's bridge answer it: the agent's text and the code. */
export const blockedResult = (code: BrowserBlockedCode): BrowserToolResult => ({ text: BLOCKED[code].agentText, error: true, blocked: code });

/** What an agent across computers was refused, as a reason: none for this computer's own level for that one. */
export function policyReason(refusal: AgentRefusal, computer: string, here: string): BlockedReason | undefined {
  if (refusal.side === 'out') return refusal.fix === 'switch' ? { code: 'agents-off' } : undefined;
  return { code: 'refused-there', about: { computer, here, fix: refusal.fix } };
}

/**
 * Why another computer refused `need`, by the policy it says it has for this one (`agents.policy`). Its own sentence
 * is never read for it, so it works with every Seshboard there. Undefined when that policy allows it: something else.
 */
export function reasonThere(policy: AgentPolicy & { enabled: boolean }, need: AgentNeed | 'relay', projectId: string | null, computer: string, here: string): BlockedReason | undefined {
  const refusal = need === 'relay' ? relayRefusalOf(policy, projectId, policy.enabled, computer, here) : agentRefusalOf(policy, need, projectId, policy.enabled, computer);
  return refusal ? policyReason(refusal, computer, here) : undefined;
}

/** A refusal's `RpcError` details, for the app to offer the fix on the error it shows (`blockedIn`). */
export const blockedDetails = (blocked: BlockedReason | undefined) => (blocked ? { blocked } : undefined);

/** The reason in an error's details, or null: an error of another kind, or one this version doesn't know. */
export function blockedIn(error: unknown): BlockedReason | null {
  const blocked = (error as { details?: { blocked?: unknown } } | null)?.details?.blocked as Partial<BlockedReason> | undefined;
  return blocked && typeof blocked === 'object' ? reasonOf(blocked.code, (blocked.about ?? {}) as Record<string, unknown>) : null;
}

/** Only what the app knows how to show, and complete enough to show it. */
function reasonOf(code: unknown, raw: Record<string, unknown>): BlockedReason | null {
  if (!(BLOCKED_CODES as readonly unknown[]).includes(code)) return null;
  const about: Record<string, string> = {};
  for (const key of ABOUT_KEYS) if (typeof raw[key] === 'string' && raw[key]) about[key] = raw[key].slice(0, 120);
  if (about.fix && !(THERE_FIXES as readonly string[]).includes(about.fix)) return null;
  if (code === 'refused-there' && !(about.computer && about.fix)) return null;
  if (code === 'sign-in' && !about.profile) return null;
  return { code: code as BlockedCode, ...(Object.keys(about).length ? { about: about as BlockedAbout } : {}) };
}

/*
 * The code's way through the agent. An MCP result's structured parts don't reach every transcript: Claude Code's and
 * Vibe's keep only its text. So the server writes the code (and what it names, as a query string) after the text as a
 * marker, the same for every agent, and the apps read that, never the words. Any other marker in a result is taken
 * apart (`defused`), so a page or another session's words can't draw a card.
 */
const MARK = '[seshboard:blocked ';
const MARKER = /\s?\[seshboard:blocked ([a-z-]+)(?: ([^\s\]]+))?\]/;
const defused = (text: string) => text.replaceAll('[seshboard:', '[seshboard ');

/** A result's text as the agent gets it: any marker in it taken apart, then its own code's marker after it. */
export function markedText({ text, blocked }: { text: string; blocked?: BlockedCode | BlockedReason }): string {
  if (!blocked) return defused(text);
  const { code, about } = typeof blocked === 'string' ? { code: blocked, about: undefined } : blocked;
  const named = new URLSearchParams(Object.entries(about ?? {}).filter((entry): entry is [string, string] => !!entry[1])).toString();
  return `${defused(text)} ${MARK}${code}${named ? ` ${named}` : ''}]`;
}

/** A result as MCP's `tools/call` answers it: its text (with the marker of what stopped it, `blocked.ts`), and a picture for a screenshot. */
export function toCallToolResult(result: BrowserToolResult): { content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>; isError?: boolean } {
  return {
    content: [{ type: 'text', text: markedText(result) }, ...(result.image ? [{ type: 'image' as const, data: result.image.data, mimeType: result.image.mimeType }] : [])],
    ...(result.error ? { isError: true } : {}),
  };
}

/** Seshboard's own servers whose refusals carry a code: the `browser` one, and those of the `seshboard` and `orchestrator` tools. */
function ownTool(name: string): { kind: 'browser' | 'session'; tool: string } | null {
  if (name.startsWith(BROWSER_TOOL_PREFIX)) return { kind: 'browser', tool: name.slice(BROWSER_TOOL_PREFIX.length) };
  const tool = /^mcp__(?:seshboard|orchestrator)__(.+)$/.exec(name)?.[1];
  return tool ? { kind: 'session', tool } : null;
}

/** The reason a tool's result carries, or null: not one of Seshboard's own tools, a code it doesn't use, or a call that ran. */
export function blockedOf(toolName: string, text: string): BlockedReason | null {
  const own = ownTool(toolName);
  const marker = own && text.includes(MARK) ? MARKER.exec(text) : null;
  if (!own || !marker) return null;
  const codes: readonly string[] = own.kind === 'browser' ? BROWSER_BLOCKED_CODES : SESSION_BLOCKED_CODES;
  return codes.includes(marker[1]!) ? reasonOf(marker[1], Object.fromEntries(new URLSearchParams(marker[2] ?? ''))) : null;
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
export interface BlockedNotice extends BlockedReason {
  /** Which reason: the code and what it names, so two computers (or two profiles) each have their card. */
  key: string;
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

const keyOf = ({ code, about }: BlockedReason): string => [code, about?.computer ?? about?.profile].filter(Boolean).join(':');

interface OwnCall {
  kind: 'browser' | 'session';
  tool: string;
  input: Record<string, unknown>;
}

const named = (input: Record<string, unknown>, key: string) => (typeof input[key] === 'string' ? (input[key] as string).trim() : '');
/** What a session tool's call is about: the same tool with the same target went through, so nothing stops it any more. */
const sameCall = (a: OwnCall, b: OwnCall) => a.tool === b.tool && ['computer', 'session', 'companion', 'agent'].every((key) => named(a.input, key).toLowerCase() === named(b.input, key).toLowerCase());

/** What the agent wanted, for the card's second line. */
function wantedOf({ kind, tool, input }: OwnCall, about: BlockedAbout = {}): string {
  if (kind === 'browser') return browserCallDetail(tool as BrowserTool, input);
  const on = about.computer ?? named(input, 'computer');
  const there = on ? ` on ${on}` : '';
  switch (tool) {
    case 'start_session':
      return `Start ${named(input, 'title') ? `“${named(input, 'title').slice(0, 120)}”` : 'a session'}${there}`;
    case 'find_sessions':
      return `Find sessions${there}`;
    case 'read_session':
      return `Read a session${there}`;
    case 'wait_for_session':
      return `Wait for a session${there}`;
    case 'message_companion':
      return `Hand work to ${named(input, 'companion') || 'a companion'}${there}`;
    case 'link_session':
      return `Link a session${there}`;
    default:
      return tool === 'message_session' ? `Message ${about.companion ?? 'a session'}${there}` : `${tool.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}${there}`;
  }
}

/**
 * The session's notices: one per reason, at the last call it stopped (a reason that comes back moves its card there),
 * in the order of those calls. Subagents' calls count too.
 */
export function blockedNotices(messages: readonly BlockedSource[]): BlockedNotice[] {
  const calls = new Map<string, OwnCall>();
  const found = new Map<string, { notice: BlockedNotice; call: OwnCall }>();
  for (const message of messages) {
    const results = message.blocks.some((b) => b.type === 'tool_result');
    for (const block of message.blocks) {
      if (block.type === 'tool_use' && block.id && block.name) {
        const own = ownTool(block.name);
        if (own && (own.kind === 'session' || browserToolOf(block.name))) calls.set(block.id, { ...own, input: block.input && typeof block.input === 'object' && !Array.isArray(block.input) ? (block.input as Record<string, unknown>) : {} });
        continue;
      }
      if (block.type === 'tool_result' && block.toolUseId) {
        const call = calls.get(block.toolUseId);
        if (!call) continue;
        const reason = blockedOf(`${call.kind === 'browser' ? BROWSER_TOOL_PREFIX : 'mcp__seshboard__'}${call.tool}`, block.text ?? '');
        if (reason) {
          const key = keyOf(reason);
          // Taken out first, so the notices stay in the order of their last calls.
          found.delete(key);
          found.set(key, { call, notice: { ...reason, key, callId: block.toolUseId, wanted: wantedOf(call, reason.about), at: message.timestamp, worked: false, workedAt: null, movedOn: false } });
        } else if (!block.isError) {
          for (const { notice, call: stopped } of found.values()) {
            if (notice.worked || stopped.kind !== call.kind) continue;
            if (call.kind === 'browser' ? !BROWSER[notice.code as BrowserBlockedCode].proves(call.tool as BrowserTool) : !sameCall(stopped, call)) continue;
            notice.worked = true;
            notice.workedAt = message.timestamp;
          }
        }
        continue;
      }
      // Your own words: not a task's report or a command's output, which Claude Code writes as your message.
      if (block.type === 'text' && message.role === 'user' && !results && message.parentToolUseId === null && !/^\s*(<|\[Request interrupted)/.test(block.text ?? '')) {
        for (const { notice } of found.values()) notice.movedOn = true;
      }
    }
  }
  return [...found.values()].map((entry) => entry.notice);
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
  /** The setting is on, or the profile is signed in, now (a panel or another computer: never known). */
  on: boolean;
  /** When it was turned on, if this app saw it. */
  turnedOnAt: number | null;
  /** When you used the card's button for this call. */
  handledAt: number | null;
}

/**
 * How a notice shows. `open`: the card. `fixed`: one line, with when (if known). `past`: one line that promises no fix:
 * the panel's card once you wrote to the agent without showing it, or another computer's once you used Try again and
 * the agent hasn't tried yet.
 *
 * A setting's card follows the setting itself (and a login's the login), so turning it off again opens the card again,
 * whatever turned it off.
 */
export function blockedState(notice: BlockedNotice, live: BlockedLive | null): { state: 'open' | 'fixed' | 'past'; at: number | null; retry: boolean } {
  const { needs } = blockedInfo(notice);
  if ((needs.kind === 'setting' || needs.kind === 'sign-in') && live) {
    if (!live.on) return { state: 'open', at: null, retry: false };
    // Turned on before the call was stopped: off again since, and on by now, so that time says nothing.
    const at = live.turnedOnAt !== null && (notice.at === null || live.turnedOnAt >= notice.at) ? live.turnedOnAt : null;
    return { state: 'fixed', at, retry: !notice.worked && !notice.movedOn && live.handledAt === null };
  }
  if (notice.worked) return { state: 'fixed', at: live?.handledAt ?? notice.workedAt, retry: false };
  if (live?.handledAt != null) return { state: needs.kind === 'panel' ? 'fixed' : 'past', at: live.handledAt, retry: false };
  return { state: needs.kind === 'panel' && notice.movedOn ? 'past' : 'open', at: null, retry: false };
}
