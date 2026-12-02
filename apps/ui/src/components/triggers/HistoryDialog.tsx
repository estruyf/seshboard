import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { TRIGGER_VERSIONS_KEPT, type TriggerVersion } from '@seshboard/protocol/client';
import { clearHistory, closeHistory, loadHistory, restoreVersion, useTriggersHistory } from '../../state/triggersHistoryStore.ts';
import { clearHistoryQuestion, firstToShow, restoreChanges, versionRows, versionSummary } from '../../state/triggersHistory.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Notice } from '../ui/Notice.tsx';
import { useDescribeContext } from './CopyParts.tsx';
import { ChangeDiff } from './FitWithAi.tsx';

type Loaded = { state: 'loading' } | { state: 'failed'; message: string } | { state: 'done'; versions: TriggerVersion[] };

/** History… of a trigger, mounted once in the main window: the trigger on screen is the one `openHistory` named. */
export function HistoryDialogHost() {
  const id = useTriggersHistory((s) => s.open);
  const exists = useTriggers((s) => (id ? s.triggers.some((t) => t.id === id) : false));
  useEffect(() => {
    if (id && !exists) closeHistory();
  }, [id, exists]);
  if (!id || !exists) return null;
  return <HistoryDialog key={id} id={id} />;
}

/**
 * A trigger's earlier versions, newest first, each with who made it, when and what changed against the version before.
 * Picking one shows what Restore this version would change in the trigger as it is now; restoring says so with an Undo.
 */
function HistoryDialog({ id }: { id: string }) {
  const trigger = useTriggers((s) => s.triggers.find((t) => t.id === id));
  const describe = useDescribeContext();
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [picked, setPicked] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  // Read again at every `triggers.changed` (each brings the trigger anew): a save, a restore or Clear history in another
  // window while this is open. The list shown stays until the new one comes, and so does the version picked, while it is
  // still there.
  useEffect(() => {
    let current = true;
    loadHistory(id).then(
      (versions) => current && setLoaded({ state: 'done', versions }),
      (e: unknown) => current && setLoaded({ state: 'failed', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      current = false;
    };
  }, [id, trigger]);

  const versions = loaded.state === 'done' ? loaded.versions : [];
  const now = useMemo(() => Date.now(), [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => versionRows(versions, now), [versions, now]);
  // Open on the newest version that differs from now, until one is picked.
  const shown = versions.find((v) => v.id === picked) ?? (trigger ? firstToShow(trigger, versions) : null);
  const changes = useMemo(() => (trigger && shown ? restoreChanges(trigger, shown, describe) : []), [trigger, shown, describe]);
  const shownRow = rows.find((r) => r.version.id === shown?.id);

  useEffect(() => {
    if (shown) listRef.current?.querySelector(`[data-history-version="${shown.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [shown?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!trigger) return null;

  const move = (event: KeyboardEvent) => {
    if (versions.length === 0) return;
    const at = Math.max(0, versions.findIndex((v) => v.id === shown?.id));
    const to = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? versions.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    setPicked(versions[Math.min(versions.length - 1, Math.max(0, to))]!.id);
  };

  const restore = async () => {
    if (!shown || restoring || changes.length === 0) return;
    setRestoring(true);
    setError(null);
    try {
      await restoreVersion(trigger, shown);
      closeHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRestoring(false);
    }
  };

  const question = clearHistoryQuestion(trigger.name, versions.length);
  const clear = async () => {
    await clearHistory(id);
    // The engine removed them: the list is empty now, as the next read would say.
    setLoaded({ state: 'done', versions: [] });
    setPicked(null);
  };

  return (
    <>
    <Dialog
      title={`History of ${trigger.name}`}
      subtitle={`Each save keeps a version. The last ${TRIGGER_VERSIONS_KEPT} are here.`}
      width="lg"
      // While it restores, Escape, Close and a click outside do nothing, so a failure is never lost with the dialog.
      onClose={restoring ? () => {} : closeHistory}
      dismissable={!restoring}
      onSubmit={() => void restore()}
      footerStart={
        loaded.state === 'done' && versions.length > 0 ? (
          <Button variant="danger" onClick={() => setClearing(true)} disabled={restoring} data-history-clear>
            Clear history…
          </Button>
        ) : undefined
      }
      footer={
        <>
          <Button kbd="Esc" onClick={closeHistory} disabled={restoring} data-history-close>
            Close
          </Button>
          <Button variant="primary" disabled={!shown || changes.length === 0 || restoring} aria-busy={restoring || undefined} kbd="⌘↵" onClick={() => void restore()} data-history-restore>
            {restoring ? 'Restoring…' : 'Restore this version'}
          </Button>
        </>
      }
      data-history-dialog={id}
    >
      <div className="grid gap-3">
        {loaded.state === 'loading' && <p className="text-meta text-muted">Reading its history…</p>}
        {loaded.state === 'failed' && <Notice tone="error">Couldn't read its history: {loaded.message}</Notice>}
        {error && <Notice tone="error">Couldn't restore it: {error}</Notice>}
        {loaded.state === 'done' && versions.length === 0 && (
          <Notice data-history-empty>No earlier versions yet. A version is kept each time the trigger is saved.</Notice>
        )}
        {loaded.state === 'done' && versions.length > 0 && (
          <div className="@container">
            <div className="flex gap-4 @max-[640px]:flex-col">
              <div
                ref={listRef}
                role="listbox"
                tabIndex={0}
                aria-label="Versions, newest first"
                aria-activedescendant={shown ? `${listId}-${shown.id}` : undefined}
                onKeyDown={move}
                className="grid max-h-80 w-64 shrink-0 content-start gap-0.5 overflow-y-auto rounded-md p-0.5 @max-[640px]:max-h-44 @max-[640px]:w-full"
                data-history-list
              >
                {rows.map((row) => {
                  const selected = row.version.id === shown?.id;
                  return (
                    <div
                      key={row.version.id}
                      id={`${listId}-${row.version.id}`}
                      role="option"
                      aria-selected={selected}
                      onClick={() => setPicked(row.version.id)}
                      className={`grid cursor-default gap-0.5 rounded-md px-2.5 py-1.5 ${selected ? 'bg-selected' : 'hover:bg-border/45'}`}
                      data-history-version={row.version.id}
                      data-history-by={row.version.by}
                      data-history-selected={selected || undefined}
                    >
                      <span className="flex items-baseline justify-between gap-2 text-ui text-text">
                        <span className="font-medium">{row.by}</span>
                        <span className="text-meta text-muted">{row.when}</span>
                      </span>
                      <span className="text-meta text-muted" data-history-line>
                        {row.line}
                      </span>
                    </div>
                  );
                })}
              </div>

              <section className="grid min-w-0 flex-1 content-start gap-2" aria-label="What restoring it changes" data-history-changes data-history-shown={shown?.id}>
                {/* The one line a screen reader reads when the pick moves; the diff under it is read by going to it. */}
                {shown && shownRow && (
                  <p className="text-ui font-medium text-text" aria-live="polite" data-history-summary>
                    {versionSummary(shownRow)}
                  </p>
                )}
                {shown && (
                  <p className="text-ui text-text">{changes.length === 0 ? 'It is what the trigger is now.' : 'Restoring it changes:'}</p>
                )}
                {changes.length > 0 && (
                  <ul className="grid gap-2">
                    {changes.map((change) => (
                      <li key={change.key} data-history-change={change.key}>
                        <span className="text-ui font-medium text-text">{change.label}</span>
                        <ChangeDiff change={change} className="pt-1" words={{ now: 'Now: ', next: 'Restored: ' }} />
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-meta text-muted">Its switch, priority and copy link stay as they are. A restore never resumes a trigger.</p>
              </section>
            </div>
          </div>
        )}
      </div>
    </Dialog>
    {clearing && (
      <ConfirmDialog
        title={question.title}
        body={question.body}
        confirmLabel="Clear history"
        danger
        onConfirm={clear}
        onClose={() => setClearing(false)}
        data={{ 'data-history-clear-confirm': true }}
      />
    )}
    </>
  );
}
