import { useToolOutput } from '../../state/toolOutputStore.ts';
import { lastLines } from './liveOutput.ts';

/**
 * What a running tool shows while it runs: the last lines a command printed, or an MCP call's latest status. Gone once
 * the result is in (the card shows that) or the turn ends.
 */
export function LiveToolOutput({ sessionId, toolUseId, lines }: { sessionId: string; toolUseId: string; lines: number }) {
  const output = useToolOutput(sessionId, toolUseId);
  if (!output) return null;
  if (output.kind === 'progress') {
    return (
      <p className="truncate text-meta text-muted" data-live-output="progress">
        {output.text}
      </p>
    );
  }
  const text = lastLines(output.text, lines);
  if (!text) return null;
  return (
    <pre className="overflow-hidden rounded bg-code px-2 py-1.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-muted select-text" data-live-output="output">
      {text}
    </pre>
  );
}
