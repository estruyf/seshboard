import { create } from 'zustand';
import type { ToolOutput } from '@seshboard/protocol/client';

export type LiveOutput = Pick<ToolOutput, 'kind'> & { text: string };

interface ToolOutputState {
  /** Running tools' live output (`session.toolOutput`), by session, then by the tool's card (`tool_use` id). */
  outputs: ReadonlyMap<string, ReadonlyMap<string, LiveOutput>>;
}

/**
 * What running tools show while they run, apart from the transcript: the engine sends it a few times a second, and only
 * the running tool's card reads it. A null drops it (the tool ended); a session's turn ending drops all of its own.
 */
export const useToolOutputs = create<ToolOutputState>()(() => ({ outputs: new Map() }));

/** Takes one `session.toolOutput`. */
export function applyToolOutput(output: ToolOutput): void {
  const all = useToolOutputs.getState().outputs;
  const tools = new Map(all.get(output.sessionId));
  if (output.text === null) {
    if (!tools.delete(output.toolUseId)) return;
  } else tools.set(output.toolUseId, { kind: output.kind, text: output.text });
  const next = new Map(all);
  if (tools.size) next.set(output.sessionId, tools);
  else next.delete(output.sessionId);
  useToolOutputs.setState({ outputs: next });
}

/** The session's tools stopped (its turn ended, it closed, the window stopped watching): what they showed goes. */
export function clearToolOutputs(sessionId: string): void {
  const all = useToolOutputs.getState().outputs;
  if (!all.has(sessionId)) return;
  const next = new Map(all);
  next.delete(sessionId);
  useToolOutputs.setState({ outputs: next });
}

/** A new connection to the engine: nothing runs yet. */
export const resetToolOutputs = (): void => useToolOutputs.setState({ outputs: new Map() });

/** What a running tool shows now, or undefined. */
export const useToolOutput = (sessionId: string, toolUseId: string): LiveOutput | undefined => useToolOutputs((s) => s.outputs.get(sessionId)?.get(toolUseId));
