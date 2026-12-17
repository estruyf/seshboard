import { Bot, ScrollText } from 'lucide-react';
import { useThemes } from '../../state/themeStore.ts';
import { languageFromPath } from '../../lib/highlight.ts';
import { useContext } from 'react';
import { openAgents } from '../../state/agentsPanelStore.ts';
import { openCommands } from '../../state/commandsPanelStore.ts';
import { withoutMarker } from '@seshboard/protocol/bridge';
import { backgroundTaskOf } from './commandRuns.ts';
import { Button } from '../ui/Button.tsx';
import { DiffView } from './DiffView.tsx';
import type { DisplayItem } from './displayItems.ts';
import { SubagentRun } from './SubagentRun.tsx';
import { ReplyImagesContext } from './replyImages.ts';
import { parseTodos, TodoList } from './TodoList.tsx';
import { TranscriptImage } from './TranscriptImage.tsx';
import { editHunks } from './toolSummary.ts';
import { LiveToolOutput } from './LiveToolOutput.tsx';

export type ToolItem = Extract<DisplayItem, { kind: 'tool' }>;

export const isAgentTool = (item: ToolItem) => item.name === 'Task' || item.name === 'Agent';

/** Images a tool returned (e.g. reading a screenshot). */
export function ToolImages({ item, sessionId }: { item: ToolItem; sessionId: string }) {
  const galleries = useContext(ReplyImagesContext);
  if (!item.result || item.result.images.length === 0) return null;
  const images = item.result.images;
  // The whole reply's images when known. A tool call's images sit side by side in that list, so one offset fits them all.
  const gallery = galleries.get(images[0]!.imageId) ?? images;
  const offset = gallery.findIndex((image) => image.imageId === images[0]!.imageId);
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {images.map((image, index) => (
        <TranscriptImage key={image.imageId} sessionId={sessionId} image={image} variant="single" gallery={gallery} index={offset + index} />
      ))}
    </div>
  );
}

/**
 * What a tool did, in full: a subagent's run, or the input and output.
 * `withDiffAndImages` adds the diff and images, which tool cards already show outside this.
 */
/** The language of the file an edit changed (its `file_path`), for its diff's code colours. */
const editedLanguage = (item: ToolItem): string | undefined => {
  const path = (item.input as { file_path?: unknown }).file_path;
  return typeof path === 'string' ? languageFromPath(path) : undefined;
};

export function ToolDetails({ item, cwd, sessionId, withDiffAndImages = false }: { item: ToolItem; cwd: string | null; sessionId: string; withDiffAndImages?: boolean }) {
  const syntaxKey = useThemes((s) => s.syntaxKey);
  if (isAgentTool(item)) {
    return (
      <div className="grid gap-1.5">
        <div>
          <Button variant="quiet" size="sm" icon={<Bot size={12} aria-hidden />} onClick={() => openAgents(sessionId, item.id)} data-open-in-agents>
            Open in Agents panel
          </Button>
        </div>
        <SubagentRun sessionId={sessionId} toolUseId={item.id} running={item.result === null} cwd={cwd} />
      </div>
    );
  }
  if (item.name === 'TodoWrite') return <TodoList todos={parseTodos(item.input)} />;
  const hunks = editHunks(item);
  const failed = item.result?.isError ?? false;
  const command = item.name === 'Bash' && typeof (item.input as { command?: unknown }).command === 'string' ? (item.input as { command: string }).command : null;
  // A command Claude sent to the background: its output is in the Commands panel, not in this call's result.
  const backgroundTask = item.subagent ? null : backgroundTaskOf(item);
  return (
    <div className="grid gap-2 select-text">
      {backgroundTask && (
        <div>
          <Button variant="quiet" size="sm" icon={<ScrollText size={12} aria-hidden />} onClick={() => openCommands(sessionId, backgroundTask)} data-open-in-commands>
            Open in Commands panel
          </Button>
        </div>
      )}
      {withDiffAndImages && hunks && !failed && <DiffView hunks={hunks} truncated={item.inputTruncated} language={editedLanguage(item)} syntaxKey={syntaxKey} />}
      {!hunks && (
        <pre className="max-h-64 overflow-auto rounded bg-code px-2 py-1.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-muted">
          {/* A command reads better as itself than as JSON. */}
          {command !== null ? `$ ${command}` : JSON.stringify(item.input, null, 2)}
          {item.inputTruncated && '\n… (long values shortened)'}
        </pre>
      )}
      {item.result && (!hunks || failed) && (
        <pre
          className={`max-h-80 overflow-auto rounded px-2 py-1.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap ${
            item.result.isError ? 'bg-error/10 text-error' : 'bg-code text-text/85'
          }`}
        >
          {withoutMarker(item.result.text) || '(no output)'}
          {item.result.truncated && '\n… (output shortened)'}
        </pre>
      )}
      {/* While it runs, what it printed so far. */}
      {item.result === null && <LiveToolOutput sessionId={sessionId} toolUseId={item.id} lines={12} />}
      {withDiffAndImages && <ToolImages item={item} sessionId={sessionId} />}
    </div>
  );
}
