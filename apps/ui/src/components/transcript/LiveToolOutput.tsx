import { useToolOutput, type LiveOutput } from '../../state/toolOutputStore.ts';
import { lastLines } from './liveOutput.ts';

/**
 * What a running tool shows while it runs: the last lines a command printed, or an MCP call's latest status. Gone once
 * the result is in (the card shows that) or the turn ends.
 */
export function LiveToolOutput({ sessionId, toolUseId, lines }: { sessionId: string; toolUseId: string; lines: number }) {
  const output = useToolOutput(sessionId, toolUseId);
  return output ? <LiveOutputView output={output} lines={lines} /> : null;
}

/** The output itself, apart from the store. */
export function LiveOutputView({ output, lines }: { output: LiveOutput; lines: number }) {
  if (output.kind === 'progress') {
    return (
      <p className="truncate text-meta text-muted" data-live-output="progress">
        {output.text}
      </p>
    );
  }
  const text = lastLines(output.text, lines);
  if (!text) return null;
  // A long token wraps in a narrow pane, and wrapped lines never make it taller than `lines` lines: the newest stay in view.
  return (
    <pre
      className="flex flex-col justify-end overflow-hidden rounded bg-code px-2 py-1.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-muted select-text [overflow-wrap:anywhere]"
      style={{ maxHeight: `calc(${lines * 1.625}em + 0.75rem)` }}
      data-live-output="output"
    >
      <span>{text}</span>
    </pre>
  );
}
