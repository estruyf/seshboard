import type { SessionProvider } from '../../packages/protocol/src/providerConstants.ts';

/** A GitHub repository whose releases are read. */
export interface ReleaseSource {
  repo: string;
  /** What it is, for the agent that reads the notes. */
  what: string;
}

/** An RSS feed with news that is in no release. */
export interface FeedSource {
  url: string;
  /** Only items with this category (a feed about more than the agent). */
  category?: string;
  /** Leaves out items whose link matches (a feed that repeats the GitHub releases). */
  skipLink?: RegExp;
}

export interface WatchedAgent {
  releases: ReleaseSource[];
  feeds: FeedSource[];
}

/**
 * Where each agent Seshboard drives publishes what changed. A new provider gets its entry here (a test checks that
 * every one has a source), and its row in the table of `PROMPT.md`.
 */
export const WATCHED: Record<SessionProvider, WatchedAgent> = {
  claude: {
    releases: [
      { repo: 'anthropics/claude-code', what: 'Claude Code, the CLI' },
      { repo: 'anthropics/claude-agent-sdk-typescript', what: 'the Agent SDK (@anthropic-ai/claude-agent-sdk)' },
    ],
    feeds: [],
  },
  copilot: {
    releases: [
      { repo: 'github/copilot-cli', what: 'GitHub Copilot CLI' },
      { repo: 'microsoft/copilot-sdk', what: 'the Copilot SDK (@microsoft/copilot-sdk)' },
    ],
    feeds: [{ url: 'https://github.blog/changelog/label/copilot/feed/', category: 'Copilot' }],
  },
  codex: {
    releases: [{ repo: 'openai/codex', what: 'Codex CLI and its app-server' }],
    feeds: [{ url: 'https://developers.openai.com/codex/changelog/rss.xml', skipLink: /#github-release-/ }],
  },
  antigravity: {
    releases: [
      { repo: 'google-antigravity/antigravity-cli', what: 'Antigravity CLI (agy)' },
      { repo: 'agentclientprotocol/agent-client-protocol', what: 'the Agent Client Protocol, which Seshboard speaks with `agy acp`' },
    ],
    feeds: [],
  },
  vibe: {
    releases: [{ repo: 'mistralai/mistral-vibe', what: 'Mistral Vibe' }],
    feeds: [{ url: 'https://mistral.ai/rss.xml' }],
  },
};
