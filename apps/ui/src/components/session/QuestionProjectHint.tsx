import { useEffect, useState } from 'react';
import { FolderInput } from 'lucide-react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { moveProblem, parentOf, placeIn, showHint, type QuestionHint } from '../../lib/questionHint.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';

/** Questions whose hint got Not now in this run of the app. */
const notNow = new Set<string>();

/**
 * Above the message box of a quick question whose own folder has started to look like a project (a `package.json`,
 * source files, several files): a gentle offer to move it to a folder of its own. Move puts the folder where you say
 * (`~/Developer/<name>` to start with), adds it as a project, can start a git repository there, and the session goes
 * on in the new place. Not now hides it until the app starts again; Don't ask for this question for good.
 */
export function QuestionProjectHint({ sessionId, working }: { sessionId: string; working: boolean }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [hint, setHint] = useState<QuestionHint | null>(null);
  const [, setHidden] = useState(0);
  const [moving, setMoving] = useState<{ to: string; gitInit: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState<{ path: string; gitInit: 'done' | 'failed' | 'skipped' } | null>(null);

  // Looked at again after each turn: what Claude made in the folder decides.
  useEffect(() => {
    if (!client || working) return;
    let current = true;
    void client.call('questions.hint', { sessionId }).then(
      (next) => current && setHint(next),
      () => current && setHint(null),
    );
    return () => {
      current = false;
    };
  }, [client, sessionId, working]);

  if (moved) {
    return (
      <Notice tone="success" role="status" data-question-moved onDismiss={() => setMoved(null)}>
        Moved to <span className="font-mono">{moved.path}</span>. The conversation goes on there.
        {moved.gitInit === 'done' && ' It is a git repository now.'}
        {moved.gitInit === 'failed' && ' git init did not work there; run it yourself.'}
      </Notice>
    );
  }
  if (!client || !showHint(hint, { working, notNow: notNow.has(sessionId) })) return null;

  const later = () => {
    notNow.add(sessionId);
    setHidden((n) => n + 1);
  };
  const never = async () => {
    setHint(null);
    await client.call('questions.dismissHint', { sessionId }).catch(() => {});
  };
  const choose = async () => {
    const parent = await window.seshboard?.pickFolder(parentOf(moving?.to.trim() || hint.suggested));
    if (parent && moving) setMoving({ ...moving, to: placeIn(parent, hint.name) });
  };
  const move = async () => {
    if (!moving || pending) return;
    const problem = moveProblem(moving.to, hint.folder);
    if (problem) return setError(problem);
    setPending(true);
    setError(null);
    try {
      const result = await client.call('questions.move', { sessionId, to: moving.to.trim(), gitInit: moving.gitInit });
      setMoved(result);
      setHint(null);
      setMoving(null);
      useProjects.getState().reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setPending(false);
    }
  };

  if (moving) {
    return (
      <Notice tone="info" icon={<FolderInput size={14} aria-hidden />} role="note" data-question-move>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void move();
          }}
        >
          <label className="flex min-w-0 flex-wrap items-center gap-2">
            <span>Move to</span>
            <input
              className={`${FIELD} h-7 min-w-0 flex-1 px-2.5 font-mono text-ui`}
              value={moving.to}
              onChange={(event) => setMoving({ ...moving, to: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setMoving(null);
                }
              }}
              spellCheck={false}
              autoFocus
              data-question-move-to
            />
            <Button size="sm" onClick={() => void choose()}>
              Choose…
            </Button>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Checkbox checked={moving.gitInit} onChange={(gitInit) => setMoving({ ...moving, gitInit })} dataAttrs={{ 'data-question-git-init': true }}>
              Start a git repository there
            </Checkbox>
            <span className="flex-1" />
            <Button size="sm" variant="quiet" onClick={() => setMoving(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" type="submit" aria-busy={pending || undefined} disabled={pending} data-question-move-confirm>
              {pending ? 'Moving…' : 'Move'}
            </Button>
          </div>
          {error && <span className="text-meta text-error">{error}</span>}
        </form>
      </Notice>
    );
  }

  return (
    <Notice
      tone="info"
      icon={<FolderInput size={14} aria-hidden />}
      role="note"
      data-question-project-hint
      actions={
        <>
          <Button size="sm" onClick={() => setMoving({ to: hint.suggested, gitInit: true })} data-question-move-open>
            Move…
          </Button>
          <Button size="sm" variant="quiet" onClick={later} data-question-not-now>
            Not now
          </Button>
          <Button size="sm" variant="quiet" onClick={() => void never()} data-question-never>
            Don't ask for this question
          </Button>
        </>
      }
    >
      This looks like a project. Move it to a folder of its own?
    </Notice>
  );
}
