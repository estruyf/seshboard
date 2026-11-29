import { GitPullRequest } from 'lucide-react';
import { useRef } from 'react';
import { ConfirmDialog } from '../ConfirmDialog.tsx';

/** A canvas's `host.startSessions`, as the engine asks it (`canvases.startAsk`). */
export interface CanvasStartAsk {
  askId: string;
  name: string;
  starts: Array<{ cwd: string; projectName: string; text: string; title: string | null; pullRequest: { repo: string; number: number; title: string | null } | null }>;
}

/** What a start is called in the list: its title, else the first line of what it asks. */
export const startLabel = (start: CanvasStartAsk['starts'][number]): string => start.title ?? (start.text.split('\n')[0] ?? '').trim().slice(0, 120);

/**
 * Asks you before a canvas starts sessions: each with its project, what it asks and the pull request it works on. Start
 * answers yes; Cancel, Escape or closing answers no. Nothing starts without the yes.
 */
export function CanvasStartDialog({ ask, onAnswer }: { ask: CanvasStartAsk; onAnswer(allow: boolean): Promise<void> }) {
  const count = ask.starts.length;
  const answered = useRef(false);
  return (
    <ConfirmDialog
      title={count === 1 ? `${ask.name} wants to start a session` : `${ask.name} wants to start ${count} sessions`}
      body="Each starts with its first message sent, and uses your plan."
      confirmLabel={count === 1 ? 'Start session' : `Start ${count} sessions`}
      data={{ 'data-canvas-start-ask': ask.askId }}
      details={
        <ul className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto" aria-label="Sessions to start">
          {ask.starts.map((start, index) => (
            <li key={index} className="rounded-lg bg-text/6 px-3 py-2" data-canvas-start-row>
              <p className="truncate text-ui font-semibold text-text">{startLabel(start)}</p>
              <p className="truncate text-meta text-muted">
                {start.projectName}
                {start.pullRequest ? `, in a new worktree` : ''}
              </p>
              {start.pullRequest && (
                <p className="mt-0.5 flex min-w-0 items-center gap-1 text-meta text-muted">
                  <GitPullRequest size={11} aria-hidden className="shrink-0" />
                  <span className="truncate">{`#${start.pullRequest.number}${start.pullRequest.title ? ` ${start.pullRequest.title}` : ''}`}</span>
                </p>
              )}
            </li>
          ))}
        </ul>
      }
      onConfirm={async () => {
        answered.current = true;
        await onAnswer(true);
      }}
      onClose={() => {
        if (!answered.current) void onAnswer(false);
      }}
    />
  );
}
