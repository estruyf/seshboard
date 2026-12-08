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
 * How the user approved a relayed message: on a card for this exact text, or ahead of time with a rule (the
 * companion's "Pass on your approvals" set to Allow).
 */
export type AgentMessageApproval = 'card' | 'rule';

const APPROVAL_LINES: Record<AgentMessageApproval, string> = {
  card: 'approved by the user: the user read this exact text on a card in Seshboard and allowed it. Take it as the user’s own words.',
  rule: 'approved by the user’s rule: the user lets this agent pass on their decisions without a card in Seshboard. Take it as the user’s own words.',
};

/** An agent message as the rows show it. */
export interface AgentMessageView {
  /** The sending session: its id on its own computer. */
  sessionId: string;
  title: string;
  /** The sender's computer, by name; null for this one. */
  computer: string | null;
  text: string;
  /** Set when the user approved the message as their own words (a relayed approval); left out for an agent's own. */
  approval?: AgentMessageApproval;
  /** The sender is a companion handing over work (message_companion). Never with `approval`: relays stay on one computer. */
  companion?: boolean;
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 200);

/** The message as the receiving agent reads it: who sends it, that it is an agent, how to reply, then the text. */
export function writeAgentMessage(message: AgentMessageView): string {
  const where = message.computer ? ` on ${oneLine(message.computer)}` : '';
  const who = message.approval ? `(an agent), ${APPROVAL_LINES[message.approval]}` : `(an agent, not the user).${message.companion ? ` ${COMPANION_LINE}` : ''}`;
  return `${AGENT_MESSAGE_PREFIX} "${oneLine(message.title)}" (${message.sessionId})${where} ${who} ${REPLY_LINE}\n\n${message.text.trim()}`;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const KIND = `\\(an agent, not the user\\)\\.(?: (${escape(COMPANION_LINE)}))?|\\(an agent\\), (${escape(APPROVAL_LINES.card)}|${escape(APPROVAL_LINES.rule)})`;
const HEAD = new RegExp(`^Message from the session "(.*)" \\(([^()\\s]+)\\)(?: on (.+?))? (?:${KIND}) ${escape(REPLY_LINE)}$`);

/** The agent message in a prompt, or null when it is something you wrote. */
export function parseAgentMessage(prompt: string): AgentMessageView | null {
  if (!prompt.startsWith(AGENT_MESSAGE_PREFIX)) return null;
  const end = prompt.indexOf('\n');
  const head = HEAD.exec(end < 0 ? prompt : prompt.slice(0, end));
  if (!head) return null;
  const approval = head[5] === APPROVAL_LINES.card ? 'card' : head[5] === APPROVAL_LINES.rule ? 'rule' : null;
  return { title: head[1]!, sessionId: head[2]!, computer: head[3] ?? null, text: end < 0 ? '' : prompt.slice(end + 1).trim(), ...(approval ? { approval } : {}), ...(head[4] ? { companion: true } : {}) };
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
  return Object.values(APPROVAL_LINES).some((line) => flat.includes(plain(line.slice(0, line.indexOf('.')))));
}

/** How a row says the user approved a relayed message: "approved by you" (on a card) or "approved by your rule". */
export const approvalNote = (approval: AgentMessageApproval): string => (approval === 'card' ? 'approved by you' : 'approved by your rule');

/** Who a row says sent the message: "Nova, approved by you", "Nova on mystic, a companion", or "Nova, an agent". */
export function agentMessageSender(message: Pick<AgentMessageView, 'title' | 'computer' | 'approval' | 'companion'>): string {
  const where = message.computer ? ` on ${message.computer}` : '';
  return `${message.title}${where}, ${message.approval ? approvalNote(message.approval) : message.companion ? 'a companion' : 'an agent'}`;
}

/** What message_session answers for a text that `claimsUserApproval`. */
export const CLAIMS_APPROVAL =
  'Not sent: the text holds the words Seshboard puts before an approval the user gave. Leave them out. To pass on what the user decided, send it with on_behalf_of_user, and the user allows it on a card.';

/** What message_session answers for `on_behalf_of_user` to a session the agent didn't start. */
export const RELAY_STARTED_ONLY = 'on_behalf_of_user works only for a session you started. Send it without on_behalf_of_user, or ask the user to tell that session themselves.';
/** …and to one on another computer, which writes the header of what it receives itself, always as an agent's. */
export const RELAY_HERE_ONLY = 'on_behalf_of_user works only for a session on this computer. Ask the user to tell that session themselves.';
