import { createContext, useContext } from 'react';

/**
 * Where a visual's buttons go, and where its code comes from, in a conversation that isn't a local session's own: a
 * session on another computer (`RemoteSessionView`) and a companion's job thread (`JobSessionThread`).
 */
export interface VisualHost {
  /** The other computer's name; null for a session on this one. Set, a visual is drawn by `RemoteVisual`. */
  computer: string | null;
  /** The other computer answers now, so code it left out can be asked for. */
  connected: boolean;
  /** Asks that computer for a call whose code it left out (`session.visual`). */
  load(toolUseId: string): Promise<{ input: unknown; truncated: boolean }>;
  /** `sendPrompt`: puts the text in that session's message box. Never sends it. */
  prompt(text: string): void;
  /** `openLink`, http and https only (`linkToOpen`). */
  link(url: string): void;
  /** A visual got another height: a conversation read at its end stays there. */
  resized(): void;
}

export const VisualHostContext = createContext<VisualHost | null>(null);

export const useVisualHost = () => useContext(VisualHostContext);
