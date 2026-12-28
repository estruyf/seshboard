import { GitCommitHorizontal } from 'lucide-react';
import { useState } from 'react';
import type { ChangedFile, Computer } from '@seshboard/protocol/client';
import { modKey } from '../../lib/shortcuts.ts';
import { usePanelDraft, usePanelDrafts } from '../../state/panelDraftsStore.ts';
import { Button } from '../ui/Button.tsx';
import { commitNote, whyNoEdits } from './changesThere.ts';

/** Commit at the bottom of a remote session's Changes: a message, and what the hooks said when it fails. `onCommit` rejects with that. */
export function RemoteCommitForm({ sessionId, computer, files, onCommit }: { sessionId: string; computer: Computer; files: ChangedFile[]; onCommit(message: string): Promise<void> }) {
  const connected = computer.state === 'connected';
  const [message, setMessage] = usePanelDraft(sessionId, 'commit');
  const [committing, setCommitting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const commit = async () => {
    if (committing || !message.trim() || !connected || files.length === 0) return;
    setCommitting(true);
    setFailed(null);
    try {
      await onCommit(message.trim());
      usePanelDrafts.getState().clear(sessionId, 'commit', message);
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setCommitting(false);
    }
  };

  return (
    <form
      className="grid shrink-0 gap-2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void commit();
      }}
      data-remote-commit-form
    >
      <textarea
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && modKey(event)) {
            event.preventDefault();
            void commit();
          }
        }}
        rows={2}
        disabled={!connected || files.length === 0}
        readOnly={committing}
        placeholder={files.length ? 'Commit message' : 'Nothing to commit'}
        aria-label="Commit message"
        className="field field-sizing-content max-h-40 min-h-12 w-full resize-none rounded-lg bg-card px-2.5 py-1.5 text-ui outline-none placeholder:text-faint"
        data-remote-commit-message
      />
      {failed && (
        <pre role="alert" className="max-h-32 overflow-auto rounded-md bg-code p-2 font-mono text-meta whitespace-pre-wrap text-error" data-remote-commit-failed>
          {failed}
        </pre>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-meta text-muted" data-remote-commit-note>
          {[commitNote(computer, files), whyNoEdits(computer)].filter(Boolean).join(' ')}
        </span>
        <Button
          type="submit"
          variant="primary"
          icon={committing ? undefined : <GitCommitHorizontal size={14} aria-hidden />}
          kbd="⌘↵"
          disabled={!connected || files.length === 0 || !message.trim()}
          aria-busy={committing || undefined}
          data-remote-commit
        >
          {committing ? 'Committing…' : 'Commit'}
        </Button>
      </div>
    </form>
  );
}
