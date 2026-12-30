import { Pencil, Trash2 } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { modKey } from '../../lib/shortcuts.ts';
import { panelDraft, usePanelDrafts, type PanelField } from '../../state/panelDraftsStore.ts';
import { Button } from '../ui/Button.tsx';
import { linesLabel, MAX_COMMENT_LENGTH, type CommentTarget, type DiffComment, type QuotedLine } from './diffComments.ts';

/**
 * Comments sit inside the diff, which is as wide as its longest line while lines don't wrap: pinned to the left at the
 * diff's visible width (`@container/diff`), they stay in view while it scrolls sideways.
 */
const BLOCK = 'sticky left-0 w-[100cqw] px-2 py-1.5 font-sans whitespace-normal';

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "Lines 12-15", deleted lines said so. */
const heading = (comment: Pick<DiffComment, 'side' | 'start' | 'end'>) => `${upper(linesLabel(comment))}${comment.side === 'old' ? ', deleted' : ''}`;

/**
 * Writing a comment (`at`: its lines), or changing one (`initial`: its text): ⌘↵ keeps it, Esc lets it go. What you
 * typed is kept in `field` while the panel is closed. `stale`: its lines are gone from the diff. `focus`: false for one
 * that comes back by itself, which leaves the keyboard where it is.
 */
export function CommentEditor({ sessionId, field, target, at, initial = '', stale = false, focus = true, onFocus, onSave, onCancel }: { sessionId: string; field: PanelField; target: Pick<DiffComment, 'side' | 'start' | 'end'>; at?: CommentTarget; initial?: string; stale?: boolean; focus?: boolean; /** You took it up: from here it keeps the keyboard when the diff moves it. */ onFocus?(): void; onSave(body: string): void; onCancel(): void }) {
  const base = at ? null : initial;
  const body = usePanelDrafts((s) => panelDraft(s.drafts, sessionId, field, base));
  const setBody = (text: string) => usePanelDrafts.getState().write(sessionId, field, text, base, at);
  const save = () => {
    if (!body.trim()) return;
    usePanelDrafts.getState().drop(sessionId, field);
    onSave(body.trim());
  };
  const cancel = () => {
    usePanelDrafts.getState().drop(sessionId, field);
    onCancel();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && modKey(event)) {
      event.preventDefault();
      save();
    } else if (event.key === 'Escape') {
      // Not on to the panel or the session: Escape here is only for this comment.
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };
  return (
    <div className={BLOCK} data-diff-comment-editor>
      <div className="rounded-lg border border-border bg-card p-2">
        <label className="flex flex-col gap-1">
          <span className="text-meta text-muted">
            Comment on {heading(target).toLowerCase()}
            {stale && ', changed since'}
          </span>
          <textarea
            autoFocus={focus}
            onFocus={onFocus}
            rows={3}
            value={body}
            maxLength={MAX_COMMENT_LENGTH}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="What should change here?"
            className="field w-full resize-y px-2 py-1.5 text-ui outline-none placeholder:text-faint"
            data-diff-comment-input
          />
        </label>
        <div className="mt-1.5 flex justify-end gap-1.5">
          <Button size="sm" onClick={cancel} kbd="Esc">
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={save} disabled={!body.trim()} kbd="⌘↵" data-diff-comment-save>
            {initial ? 'Save' : 'Comment'}
          </Button>
        </div>
      </div>
    </div>
  );
}

const SIGN: Record<QuotedLine['kind'], string> = { add: '+', del: '−', same: ' ' };

/**
 * A comment written: its lines and text, with Edit and Remove. A stale one (its lines are gone from the diff, after an
 * edit) says so and quotes the lines it was written on.
 */
export function CommentCard({ comment, stale, onEdit, onRemove }: { comment: DiffComment; stale: boolean; onEdit(): void; onRemove(): void }) {
  return (
    <div className={BLOCK} data-diff-comment={comment.id} data-diff-comment-stale={stale || undefined}>
      <div className="group rounded-lg bg-text/6 px-2.5 py-1.5">
        <div className="flex items-center gap-1">
          <span className="min-w-0 flex-1 truncate text-meta text-muted">{stale ? `${heading(comment)}, changed since` : heading(comment)}</span>
          <Button variant="quiet" size="sm" iconOnly icon={<Pencil size={12} />} aria-label="Edit comment" onClick={onEdit} data-diff-comment-edit />
          <Button variant="quiet" size="sm" iconOnly icon={<Trash2 size={12} />} aria-label="Remove comment" onClick={onRemove} data-diff-comment-remove />
        </div>
        {stale && (
          <pre className="my-1 max-h-24 overflow-hidden rounded bg-bg px-2 py-1 font-mono text-meta whitespace-pre text-muted">
            {comment.lines.map((line) => `${SIGN[line.kind]} ${line.text}`).join('\n')}
          </pre>
        )}
        <p className="text-ui break-words whitespace-pre-wrap text-text">{comment.body}</p>
      </div>
    </div>
  );
}
