/*
 * A message one agent's session sends another (#419, message_session): the words the receiving agent reads, marked as
 * coming from an agent, not the user, and the row the windows and the phone show for it instead of a prompt card.
 * Plain TypeScript, so the engine, the windows and the remote app share it.
 */

/** The first words of every agent message. */
export const AGENT_MESSAGE_PREFIX = 'Message from the session';

const REPLY_LINE = 'Reply by finishing your turn: your last reply goes back to it.';

/** An agent message as the rows show it. */
export interface AgentMessageView {
  /** The sending session: its id on its own computer. */
  sessionId: string;
  title: string;
  /** The sender's computer, by name; null for this one. */
  computer: string | null;
  text: string;
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 200);

/** The message as the receiving agent reads it: who sends it, that it is an agent, how to reply, then the text. */
export function writeAgentMessage(message: AgentMessageView): string {
  const where = message.computer ? ` on ${oneLine(message.computer)}` : '';
  return `${AGENT_MESSAGE_PREFIX} "${oneLine(message.title)}" (${message.sessionId})${where} (an agent, not the user). ${REPLY_LINE}\n\n${message.text.trim()}`;
}

const HEAD = /^Message from the session "(.*)" \(([^()\s]+)\)(?: on (.+?))? \(an agent, not the user\)\. Reply by finishing your turn: your last reply goes back to it\.$/;

/** The agent message in a prompt, or null when it is something you wrote. */
export function parseAgentMessage(prompt: string): AgentMessageView | null {
  if (!prompt.startsWith(AGENT_MESSAGE_PREFIX)) return null;
  const end = prompt.indexOf('\n');
  const head = HEAD.exec(end < 0 ? prompt : prompt.slice(0, end));
  if (!head) return null;
  return { title: head[1]!, sessionId: head[2]!, computer: head[3] ?? null, text: end < 0 ? '' : prompt.slice(end + 1).trim() };
}
