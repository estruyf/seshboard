import { parseActionResults, parseBriefs, parseCompanionReply, parseGithubBlocks, parseRunBriefs, type CompanionReply } from '@seshboard/protocol/client';

/**
 * What your prompt card shows, out of the prompt as it was sent: the text you typed, and the parts drawn as rows or a
 * quote rather than in it (a reply's quote in a companion's chat, linked sessions' briefs, attached issues, a pipeline
 * run's brief, the project actions a step ran first). A subagent's prompt is shown as it is. Pure, so tests import it.
 */
export function promptParts(prompt: string, subagent: boolean) {
  if (subagent) return { reply: null as CompanionReply | null, text: prompt, briefs: [], issues: [], runs: [], actions: [] };
  // A reply's head and quote are drawn from the parsed reply, never as text (#424, board 10).
  const reply = parseCompanionReply(prompt);
  const github = parseGithubBlocks(reply ? reply.text : prompt);
  const parsed = parseBriefs(github.text);
  const run = parseRunBriefs(parsed.text);
  const ran = parseActionResults(run.text);
  return { reply, text: ran.text, briefs: parsed.briefs, issues: github.blocks, runs: run.runs, actions: ran.actions };
}
