/** Vibe's app-server methods Seshboard calls, and their params and results. All keys are camelCase. */

/** `initialize`: who is asking. Every other request before the `initialized` notification fails with `not_initialized`. */
export interface InitializeParams {
  clientInfo: { name: string; version: string };
}

/** `setup/status`: whether Vibe is signed in. Needs no open session. Never hands over the key itself. */
export interface SetupStatus {
  hasApiKey: boolean;
  /** Where the credential lives, for example `os_keyring`. Seshboard never reads it. */
  activeCredentialSource: string | null;
  /** The model new sessions would use. A session's own `model` stands above it: they can differ. */
  activeModel: string | null;
}

/** A session as `session/list` gives it. */
export interface VibeSessionItem {
  id: string;
  /** What the session is called; null when Vibe hasn't named it: the first prompt stands in. */
  title: string | null;
  /** The first prompt. */
  preview: string | null;
  cwd: string | null;
  /** Milliseconds. */
  createdAt: number;
  /** Milliseconds. */
  updatedAt: number;
  /** The session's own model, which can differ from `setup/status`'s `activeModel`. */
  model: string | null;
  /** Set on a subagent's session: it opens from its parent, and stays out of the list. */
  parentSessionId: string | null;
  rootSessionId: string | null;
  /** Set once Vibe archived it: left out of the list. */
  archivedAt: number | null;
  tokenUsage: unknown;
}

/** `session/history/list`'s page. */
export interface HistoryPage {
  cursor: string | null;
  limit: number;
}

/** One turn's text block. */
export interface TextBlock {
  type: 'text';
  text: string;
}

/** An entry of a session's history: a prompt, a reply, or a tool call. */
export interface HistoryItem {
  id: string;
  turnId: string;
  /** Milliseconds. */
  createdAt: number;
  type: 'message' | 'effect';
  /** For `type: 'message'`. */
  role?: 'user' | 'assistant';
  content?: TextBlock[];
  /** For `type: 'effect'`: the tool call (`toolName` like `file_system.bash`) and how it went. */
  detail?: { toolName?: string; input?: unknown };
  state?: { status?: string; outputText?: string };
}

export interface Methods {
  'setup/status': { params: Record<string, never>; result: SetupStatus };
  'session/list': { params: { cursor?: string | null; limit?: number; cwd?: string; includeArchived?: boolean }; result: { items: VibeSessionItem[]; nextCursor: string | null } };
  'session/history/list': { params: { sessionId: string; page?: HistoryPage }; result: { items: HistoryItem[]; nextCursor: string | null } };
}
