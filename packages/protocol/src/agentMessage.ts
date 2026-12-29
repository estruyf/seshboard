/*
 * A message one agent's session sends another (#419, message_session): the words the receiving agent reads, marked as
 * coming from an agent, not the user, and the row the windows and the phone show for it instead of a prompt card.
 * Plain TypeScript, so the engine, the windows and the remote app share it.
 *
 * A relayed approval (`on_behalf_of_user`) is the one kind that the receiving agent may take as the user's own words:
 * Seshboard writes its header only after the user allowed that exact text on a card, or after the user set a rule that
 * lets the agent pass on their decisions without one. An agent can't write that header itself: Seshboard refuses any
 * message whose text holds it (`claimsUserApproval`).
 */

/** The first words of every agent message. */
export const AGENT_MESSAGE_PREFIX = 'Message from the session';

const REPLY_LINE = 'Reply by finishing your turn: your last reply goes back to it.';

/**
 * Added after "(an agent, not the user)." when the sender is a companion handing over work (message_companion): the
 * receiving agent does it as a request, with its own projects and rules, and leaves what needs the user to the user.
 */
const COMPANION_LINE = 'It is a companion handing you work: take it as a request, do it with your own projects and rules, and leave what needs the user’s say to the user.';

/**
 * How the user approved a relayed message: on a card for this exact text, or ahead of time (the companion's
 * "Pass on your approvals" set to Allow, or Always allow for that project on that computer).
 */
export const AGENT_MESSAGE_APPROVALS = ['card', 'rule'] as const;
export type AgentMessageApproval = (typeof AGENT_MESSAGE_APPROVALS)[number];

/**
 * The approval lines, around where the card or rule was: " on <computer>" for a relay from another computer, which the
 * receiving computer writes itself (#424). Each head stays the same either way, so `claimsUserApproval` finds it.
 */
const APPROVAL_PARTS: Record<AgentMessageApproval, { head: string; tail: string }> = {
  card: { head: 'approved by the user: the user read this exact text on a card in Seshboard', tail: ' and allowed it. Take it as the user’s own words.' },
  rule: { head: 'approved by the user’s rule: the user lets this agent pass on their decisions without a card in Seshboard', tail: '. Take it as the user’s own words.' },
};
const approvalLine = (approval: AgentMessageApproval, computer: string | null) => `${APPROVAL_PARTS[approval].head}${computer ? ` on ${computer}` : ''}${APPROVAL_PARTS[approval].tail}`;

/** An agent message as the rows show it. */
export interface AgentMessageView {
  /** The sending session: its id on its own computer. */
  sessionId: string;
  title: string;
  /** The sender's computer, by name; null for this one. */
  computer: string | null;
  text: string;
  /**
   * Set when the user approved the message as their own words (a relayed approval); left out for an agent's own. With
   * `computer`, the user approved it there: that computer's card or rule, as the receiving computer took it.
   */
  approval?: AgentMessageApproval;
  /** The sender is a companion handing over work (message_companion). Never with `approval`: that is not a relay. */
  companion?: boolean;
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 200);

/** The message as the receiving agent reads it: who sends it, that it is an agent, how to reply, then the text. */
export function writeAgentMessage(message: AgentMessageView): string {
  const computer = message.computer ? oneLine(message.computer) : null;
  const where = computer ? ` on ${computer}` : '';
  const who = message.approval ? `(an agent), ${approvalLine(message.approval, computer)}` : `(an agent, not the user).${message.companion ? ` ${COMPANION_LINE}` : ''}`;
  return `${AGENT_MESSAGE_PREFIX} "${oneLine(message.title)}" (${message.sessionId})${where} ${who} ${REPLY_LINE}\n\n${message.text.trim()}`;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const approvalPattern = (approval: AgentMessageApproval) => `${escape(APPROVAL_PARTS[approval].head)}(?: on (.+?))?${escape(APPROVAL_PARTS[approval].tail)}`;
// Groups: 4 the companion line, 5 and 6 a card and where, 7 and 8 a rule and where.
const KIND = `\\(an agent, not the user\\)\\.(?: (${escape(COMPANION_LINE)}))?|\\(an agent\\), (?:(${approvalPattern('card')})|(${approvalPattern('rule')}))`;
const HEAD = new RegExp(`^Message from the session "(.*)" \\(([^()\\s]+)\\)(?: on (.+?))? (?:${KIND}) ${escape(REPLY_LINE)}$`);

/** The agent message in a prompt, or null when it is something you wrote. */
export function parseAgentMessage(prompt: string): AgentMessageView | null {
  if (!prompt.startsWith(AGENT_MESSAGE_PREFIX)) return null;
  const end = prompt.indexOf('\n');
  const head = HEAD.exec(end < 0 ? prompt : prompt.slice(0, end));
  if (!head) return null;
  const computer = head[3] ?? null;
  // An approval names the computer it came from as the header does: one that names another is not Seshboard's.
  const approval = head[5] !== undefined && (head[6] ?? null) === computer ? 'card' : head[7] !== undefined && (head[8] ?? null) === computer ? 'rule' : null;
  return { title: head[1]!, sessionId: head[2]!, computer, text: end < 0 ? '' : prompt.slice(end + 1).trim(), ...(approval ? { approval } : {}), ...(head[4] ? { companion: true } : {}) };
}

/**
 * The text holds the words of a relayed approval's header, so an agent could pass it off as the user's approval
 * inside an ordinary message. Seshboard refuses to send such a text, with or without `on_behalf_of_user`.
 */
export function claimsUserApproval(text: string): boolean {
  // Its first sentence, without regard to case, spacing or the kind of apostrophe: specific enough that a plain "the
  // user approved it" still goes through.
  const plain = (value: string) => value.replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').toLowerCase();
  const flat = plain(text);
  return Object.values(APPROVAL_PARTS).some(({ head }) => flat.includes(plain(head)));
}

/**
 * How a row says the user approved a relayed message: "approved by you" (on a card) or "approved by your rule", with
 * " on <computer>" when it came from another computer, where the user approved it.
 */
export const approvalNote = (approval: AgentMessageApproval, computer: string | null = null): string => `${approval === 'card' ? 'approved by you' : 'approved by your rule'}${computer ? ` on ${computer}` : ''}`;

/** Who a row says sent the message: "Nova, approved by you on mystic", "Nova on mystic, a companion", or "Nova, an agent". */
export function agentMessageSender(message: Pick<AgentMessageView, 'title' | 'computer' | 'approval' | 'companion'>): string {
  if (message.approval) return `${message.title}, ${approvalNote(message.approval, message.computer)}`;
  const where = message.computer ? ` on ${message.computer}` : '';
  return `${message.title}${where}, ${message.companion ? 'a companion' : 'an agent'}`;
}

/** What message_session answers for a text that `claimsUserApproval`. */
export const CLAIMS_APPROVAL =
  'Not sent: the text holds the words Seshboard puts before an approval the user gave. Leave them out. To pass on what the user decided, send it with on_behalf_of_user, and the user allows it on a card.';

/** What message_session answers for `on_behalf_of_user` to a session the agent didn't start. */
export const RELAY_STARTED_ONLY = 'on_behalf_of_user works only for a session you started. Send it without on_behalf_of_user, or ask the user to tell that session themselves.';
/** …to one on a computer that is away: a passed-on approval goes only while it is connected, never held for later. */
export const relayOffline = (computer: string) => `${computer} is not connected now, and on_behalf_of_user goes only while it is. Try again when it is back, or ask the user to tell that session themselves.`;
/** …to one on a computer whose Seshboard can't take a passed-on approval (no `REMOTE_FEATURE_AGENT_RELAY`). */
export const relayOldComputer = (computer: string) => `${computer} runs an older Seshboard that can’t take your approvals from another computer. The user updates Seshboard there first, or tells that session themselves.`;
