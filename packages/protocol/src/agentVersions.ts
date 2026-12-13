import { compareVersions } from './appUpdate.ts';
import { PROVIDER_NAMES, type SessionProvider } from './providerConstants.ts';

/**
 * The oldest CLI of each agent Seshboard runs (the user's own, never one it ships). One place, and each value says what
 * Seshboard uses that came in that version. A CLI older than this is refused at a session start and named in
 * Settings › Profiles and › About. Kept free of zod for the renderer.
 */
export const MIN_AGENT_VERSIONS: Partial<Record<SessionProvider, string>> = {
  // The Agent SDK sends MCP servers (their tokens in `env`) over the CLI's input, not its command line
  // (`SDK_DELIVERY` in the engine's host/sdkDelivery.ts). The SDK's own note: "Requires Claude Code 2.1.326 or newer".
  claude: '2.1.326',
  // The SDK (`@microsoft/copilot-sdk` 2.0.0 and later) refuses any server that does not report SDK protocol 4 ("SDK
  // protocol version mismatch", `MIN_PROTOCOL_VERSION` in its client.js), and 1.0.113 is the first CLI that does.
  copilot: '1.0.113',
  // Reading every conversation uses `thread/turns/list` (with `itemsView`) and `excludeTurns` on `thread/resume` and
  // `thread/fork`, and only stable methods: "Promote paginated thread history APIs" (openai/codex #40673) made them
  // stable, and rust-v0.151.0 is the first release that has it (before that they needed the experimental API).
  codex: '0.151.0',
  // No `antigravity`: Antigravity publishes no changelog and no older `agy` is known to break (1.5.12 is only the one the
  // ACP driver was checked live with). Add one when a release is found that does.
  // `vibe-app-server`, which Seshboard starts beside `vibe`, is standalone since 2.23.2 and every build ships the Unified
  // Runtime it needs since 2.26.0 (mistral-vibe CHANGELOG). The newer methods it calls (`session/rewind`, `turn/steer`) are not traced to a release.
  vibe: '2.26.0',
};

/**
 * What is wrong when an installed CLI is older than Seshboard needs ("Seshboard needs OpenAI Codex 0.151.0 or newer. You
 * have 0.150.0."), else null. A version that can't be read (a dev build, an odd string) never blocks.
 */
export function tooOldNotice(agent: SessionProvider, installed: string | null | undefined): string | null {
  if (!installed) return null;
  const minimum = MIN_AGENT_VERSIONS[agent];
  if (!minimum) return null;
  // A pre-release of the minimum (`0.151.0-alpha.3`) is older than it to `compareVersions`, but the feature a minimum
  // names is in its builds, so only the numbers count. It says 0 for one it can't read (`nightly`), so that never blocks.
  return compareVersions(installed.replace(/[-+].*$/, ''), minimum) < 0 ? `Seshboard needs ${PROVIDER_NAMES[agent]} ${minimum} or newer. You have ${installed}.` : null;
}

/** `tooOldNotice` with where to go, for a status or a refused start. */
export function tooOldProblem(agent: SessionProvider, installed: string | null | undefined): string | null {
  const notice = tooOldNotice(agent, installed);
  return notice ? `${notice} Update it in Settings › About.` : null;
}
