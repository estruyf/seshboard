import { trashName } from '../../lib/platform.ts';
import { PanelSize } from '../transcript/PanelSize.tsx';
import { useThemes } from '../../state/themeStore.ts';
import { languageFromPath } from '../../lib/highlight.ts';
import { useHighlightedLines } from '../transcript/useHighlightedLines.ts';
import { ChevronRight, ExternalLink, FileText, MessageSquareText, RefreshCw, TriangleAlert, Undo2, WrapText, X } from 'lucide-react';
import { Fragment, memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { joinPath, sessionFileKind, type ChangedFile, type ChangesBase, type DiffImage, type GitChanges } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { claim, release } from '../../lib/inFlight.ts';
import { formatKeys, keysFor, matches } from '../../lib/shortcuts.ts';
import { parseUnifiedDiff } from '../../lib/unifiedDiff.ts';
import { useComposerTargets } from '../../state/composerTargets.ts';
import { useDiffComments, useSessionComments } from '../../state/diffCommentsStore.ts';
import { useFilesPanel } from '../../state/filesPanelStore.ts';
import { useMemoryView } from '../../state/memoryStore.ts';
import { useOverlay } from '../../state/overlayStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { useOpenIn } from '../OpenInButton.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Notice } from '../ui/Notice.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { useScrollEdge } from '../ui/useScrollEdge.ts';
import { useChangesLayout } from './changesLayout.ts';
import { CHANGES_MAX_SHARE, CHANGES_MIN_WIDTH, changesWidthForKey } from './changesWidth.ts';
import { CommentCard, CommentEditor } from './DiffCommentParts.tsx';
import { commentDraftField, draftPaths, editDraftField, keptDraft, usePanelDrafts } from '../../state/panelDraftsStore.ts';
import { DiffImages } from './DiffImages.tsx';
import { anchorOf, reviewSummary, targetFromRows, type CommentTarget, type DiffComment } from './diffComments.ts';
import { submitReview } from './submitReview.ts';

/** How a changed file shows: its letter, colour and name. */
const STATUS: Record<ChangedFile['status'], { letter: string; tone: string; label: string }> = {
  added: { letter: 'A', tone: 'text-ok', label: 'Added' },
  untracked: { letter: 'U', tone: 'text-ok', label: 'New, not tracked yet' },
  modified: { letter: 'M', tone: 'text-accent-ink', label: 'Modified' },
  renamed: { letter: 'R', tone: 'text-link', label: 'Renamed' },
  deleted: { letter: 'D', tone: 'text-error', label: 'Deleted' },
  conflicted: { letter: '!', tone: 'text-warn', label: 'Conflict' },
};

/** "3 lines added, 1 removed", for screen readers in place of the coloured "+3 −1". */
/** Counts the change lists the panel has been given, so an open diff reloads whenever git was checked again. */
let changesLoads = 0;

const lineCounts = (added: number, removed: number) => `${added} ${added === 1 ? 'line' : 'lines'} added, ${removed} removed`;

/** What Changes of a session on another computer does its own way (#551): git runs there, the rest is here. */
export interface ChangesThere {
  /** That computer's name. */
  name: string;
  /** It gives this one Full access: files can be staged and reverted there. */
  editable: boolean;
  /** The session's own folder in the checkout, kept with each comment. */
  folder?: string;
  /** The same function every time: a new one reads open diffs again. */
  diff(path: string): Promise<{ diff: string; truncated: boolean }>;
  stage(paths: string[], staged: boolean): Promise<unknown>;
  /** Refused when a file changed again since `files` was read (`stamp` in `changes.get`). */
  revert(files: Array<ChangedFile & { stamp?: string }>): Promise<unknown>;
  /** Puts the comments in its message box; null when it has none. */
  submit: (() => void) | null;
  /** Commit there, at the bottom. */
  footer: ReactNode;
}

/** One file's diff, loaded when it's opened: by `load` for a session on another computer. */
const FileDiff = memo(function FileDiff({ id, sessionId, root, cwd, base, path, version, load, folder }: { id: string; sessionId: string; root: string; cwd: string; base: ChangesBase; path: string; version: string; load?: ChangesThere['diff']; folder?: string }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [state, setState] = useState<{ diff: string; truncated: boolean; old?: string } | { error: string } | null>(null);
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    (load ? load(path) : client.call('git.diff', { cwd, base, path })).then(
      (result) => !cancelled && setState(result),
      // Read again over a connection that just dropped: the diff stays, with the comment you are writing in it, and says it is old.
      (error: Error) => !cancelled && setState((last) => (load && last && 'diff' in last ? { ...last, old: `This diff may be old, it couldn't be read again: ${error.message}` } : { error: `Couldn't load the diff: ${error.message}` })),
    );
    return () => {
      cancelled = true;
    };
    // `version` changes whenever git is checked again, so an open diff follows new edits.
  }, [client, cwd, base, path, version, load]);
  const rows = useMemo(() => (state && 'diff' in state ? parseUnifiedDiff(state.diff) : []), [state]);
  // The code lines in the theme's code colours: each row's index among them, and their HTML once highlighted.
  const codeRows = useMemo(() => {
    const index = new Map<number, number>();
    const texts: string[] = [];
    rows.forEach((row, i) => {
      if (row.kind === 'hunk' || row.kind === 'note') return;
      index.set(i, texts.length);
      texts.push(row.text);
    });
    return { index, texts };
  }, [rows]);
  const syntaxKey = useThemes((s) => s.syntaxKey);
  const lineHtml = useHighlightedLines(codeRows.texts, languageFromPath(path), syntaxKey);
  // git has no lines for an image: it shows as the image before and after instead (another computer sends lines only).
  const image = !load && rows.length === 1 && rows[0]!.kind === 'note' && rows[0]!.text === 'Binary file' && sessionFileKind(path) === 'image';
  const [images, setImages] = useState<{ before: DiffImage | null; after: DiffImage | null } | 'failed' | null>(null);
  useEffect(() => {
    if (!client || !image) return;
    let cancelled = false;
    client.call('git.diffImages', { cwd, base, path }).then(
      (result) => !cancelled && setImages(result),
      () => !cancelled && setImages('failed'),
    );
    return () => {
      cancelled = true;
    };
  }, [client, cwd, base, path, version, image]);
  const wrap = useOverlay((s) => s.diffWrap);
  const containerRef = useRef<HTMLDivElement>(null);

  // Review comments on this file, each at its lines (wherever Claude's edits moved them), or stale once they are gone.
  const all = useSessionComments(sessionId);
  const comments = useMemo(() => all.filter((c) => c.root === root && c.path === path), [all, root, path]);
  const anchors = useMemo(() => new Map(comments.map((c) => [c.id, rows.length ? anchorOf(c, rows) : null])), [comments, rows]);
  useEffect(() => {
    // The message names the lines where they are now.
    const moves = comments.flatMap((c) => {
      const anchor = anchors.get(c.id);
      return anchor && (anchor.start !== c.start || anchor.end !== c.end) ? [{ id: c.id, start: anchor.start, end: anchor.end }] : [];
    });
    if (moves.length) useDiffComments.getState().move(sessionId, moves);
  }, [anchors, comments, sessionId]);

  // Lines picked for a new comment: dragged over the line numbers (rows, while the button is down), then the lines
  // themselves, so the editor stays with them when the diff reloads. Shift-click extends from where the last pick began.
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  // What you were writing when the panel closed comes back, without taking the keyboard.
  const draftField = commentDraftField(root, path);
  const [kept] = useState(() => {
    const drafts = usePanelDrafts.getState().drafts;
    return { target: keptDraft(drafts, sessionId, draftField)?.at ?? null, editing: comments.find((c) => keptDraft(drafts, sessionId, editDraftField(c.id)))?.id ?? null };
  });
  const [target, setTarget] = useState<CommentTarget | null>(kept.target);
  const [editing, setEditing] = useState<string | null>(kept.editing);
  const [restored, setRestored] = useState(true);
  // The ⌘⇧M listener is from an earlier render.
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** Lines picked, or an Edit: a new comment's text stays with its own lines and goes with them, unless you extend them. */
  const openEditor = (next: CommentTarget | null, edit: string | null, extend = false) => {
    const draft = keptDraft(usePanelDrafts.getState().drafts, sessionId, draftField);
    if (draft && extend && next) usePanelDrafts.getState().write(sessionId, draftField, draft.text, null, next);
    else if (draft?.at && JSON.stringify(draft.at) !== JSON.stringify(next)) usePanelDrafts.getState().drop(sessionId, draftField);
    // A change to the comment whose editor closes is let go.
    const closed = editingRef.current;
    if (closed && closed !== edit) usePanelDrafts.getState().drop(sessionId, editDraftField(closed));
    setRestored(false);
    setTarget(next);
    setEditing(edit);
  };
  const pickFrom = useRef<number | null>(null);
  const targetAnchor = useMemo(() => (target && rows.length ? anchorOf(target, rows) : null), [target, rows]);
  // Read when the button comes up, which can be before the next render.
  const dragRef = useRef(drag);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const dragTo = (next: { from: number; to: number } | null) => {
    dragRef.current = next;
    setDrag(next);
  };
  const pickDown = (event: MouseEvent, index: number) => {
    if (event.button !== 0) return;
    // A drag over the numbers picks lines, not text.
    event.preventDefault();
    // After the panel opened again there is no last click: the kept lines are where Shift extends from.
    const from = event.shiftKey ? (pickFrom.current ?? targetAnchor?.first ?? index) : index;
    pickFrom.current = from;
    dragTo({ from, to: index });
    const up = () => {
      window.removeEventListener('mouseup', up);
      const picked = dragRef.current;
      dragTo(null);
      if (!picked) return;
      openEditor(targetFromRows(rowsRef.current, picked.from, picked.to), null, event.shiftKey);
    };
    window.addEventListener('mouseup', up);
  };

  // ⌘⇧M with lines of this diff selected: a comment on them.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!matches(event, 'changes.comment')) return;
      const selection = window.getSelection();
      const rowOf = (node: Node | null | undefined) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-diff-row]');
      const [a, b] = [rowOf(selection?.anchorNode), rowOf(selection?.focusNode)];
      if (!selection || selection.isCollapsed || !a || !b || !containerRef.current?.contains(a) || !containerRef.current.contains(b)) return;
      const picked = targetFromRows(rows, Number(a.dataset.diffRow), Number(b.dataset.diffRow));
      if (!picked) return;
      event.preventDefault();
      selection.removeAllRanges();
      pickFrom.current = Number(a.dataset.diffRow);
      openEditor(picked, null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows]);

  if (!state)
    return (
      <p id={id} className="px-3 py-2 text-meta text-muted">
        Loading…
      </p>
    );
  if ('error' in state)
    return (
      <p id={id} role="alert" className="px-3 py-2 text-meta text-error">
        {state.error}
      </p>
    );
  // Failed, or neither side is there: the note says it is a binary file.
  if (image && images !== 'failed' && (images === null || images.before || images.after))
    return images ? (
      <DiffImages id={id} before={images.before} after={images.after} />
    ) : (
      <p id={id} className="px-3 py-2 text-meta text-muted">
        Loading…
      </p>
    );
  if (rows.length === 0)
    return (
      <p id={id} className="px-3 py-2 text-meta text-muted">
        No line changes (only the file mode changed, or the file is empty).
      </p>
    );
  // Unwrapped, the inner block is as wide as the longest line, so every row's colour runs the full
  // width while scrolling sideways; the line numbers stay put.
  // The diff sits on the conversation's surface, inset in the panel's darker one (the code surface is the panel's own
  // colour in dark mode): set apart without a line.
  const gutter = 'sticky left-0 z-[1] flex shrink-0 self-stretch bg-bg';
  const picked = drag ? { first: Math.min(drag.from, drag.to), last: Math.max(drag.from, drag.to) } : targetAnchor;
  const { add, edit, remove } = useDiffComments.getState();
  const editor = (t: CommentTarget, gone = false) => (
    <CommentEditor
      key="editor"
      sessionId={sessionId}
      field={draftField}
      target={t}
      at={t}
      stale={gone}
      focus={!restored}
      onFocus={() => setRestored(false)}
      onSave={(body) => {
        add(sessionId, root, path, t, body, folder);
        setTarget(null);
      }}
      onCancel={() => setTarget(null)}
    />
  );
  const card = (comment: DiffComment, stale: boolean) =>
    editing === comment.id ? (
      <CommentEditor
        key={comment.id}
        sessionId={sessionId}
        field={editDraftField(comment.id)}
        stale={stale}
        focus={!restored}
        onFocus={() => setRestored(false)}
        target={comment}
        initial={comment.body}
        onSave={(body) => {
          edit(sessionId, comment.id, body);
          setEditing(null);
        }}
        onCancel={() => setEditing(null)}
      />
    ) : (
      <CommentCard key={comment.id} comment={comment} stale={stale} onEdit={() => openEditor(null, comment.id)} onRemove={() => remove(sessionId, comment.id)} />
    );
  const under = (i: number) => [...comments.filter((c) => anchors.get(c.id)?.last === i).map((c) => card(c, false)), ...(target && targetAnchor?.last === i ? [editor(target)] : [])];
  const stale = comments.filter((c) => !anchors.get(c.id));
  return (
    <div ref={containerRef} id={id} className="@container/diff mx-1 mb-1 overflow-x-auto overscroll-x-contain rounded-md bg-bg font-mono text-ui select-text" data-file-diff data-diff-wrap={wrap}>
      {state.old && (
        <p role="alert" className="sticky left-0 px-3 py-1 font-sans text-meta text-error">
          {state.old}
        </p>
      )}
      <div className={wrap ? '' : 'w-max min-w-full'}>
        {/* Comments whose lines are gone show first, with the lines they quote. */}
        {stale.map((c) => card(c, true))}
        {target && !targetAnchor && editor(target, true)}
        {rows.map((row, i) => (
          <Fragment key={i}>
          {row.kind === 'hunk' ? (
            <div key={i} data-diff-row={i} className={`bg-border/30 px-3 text-faint ${wrap ? 'break-all whitespace-pre-wrap' : 'whitespace-pre'}`}>
              @@ {row.text}
            </div>
          ) : row.kind === 'note' ? (
            <div key={i} data-diff-row={i} className="px-3 text-faint italic">
              {row.text}
            </div>
          ) : (
            <div
              key={i}
              data-diff-row={i}
              data-diff-kind={row.kind}
              data-diff-picked={(picked && i >= picked.first && i <= picked.last) || undefined}
              className={`flex ${row.kind === 'add' ? 'bg-diff-added' : row.kind === 'del' ? 'bg-diff-removed text-text/80' : 'text-muted'}`}
              onMouseEnter={drag ? () => dragRef.current && dragTo({ ...dragRef.current, to: i }) : undefined}
            >
              {/* The gutter is opaque (it covers lines scrolling under it), so it repeats the row's tint. */}
              <span className={gutter}>
                <span className={`flex ${row.kind === 'add' ? 'bg-diff-added' : row.kind === 'del' ? 'bg-diff-removed' : ''} ${picked && i >= picked.first && i <= picked.last ? 'shadow-[inset_2px_0_0_var(--color-accent-ink)]' : ''}`}>
                  <span
                    className={`w-9 shrink-0 cursor-pointer pr-1.5 text-right select-none hover:text-accent-ink ${picked && i >= picked.first && i <= picked.last ? 'font-semibold text-accent-ink' : 'text-faint/70'}`}
                    onMouseDown={(e) => pickDown(e, i)}
                    data-tooltip={`Comment on this line (drag or Shift-click for more, or select lines and press ${formatKeys(keysFor('changes.comment'))})`}
                    data-diff-line
                  >
                    {row.newLine ?? row.oldLine}
                  </span>
                  <span className={`w-4 shrink-0 text-center select-none ${row.kind === 'add' ? 'text-ok' : row.kind === 'del' ? 'text-error' : 'text-faint'}`}>
                    {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
                  </span>
                </span>
              </span>
              {lineHtml && codeRows.index.has(i) && row.text ? (
                // Shiki escapes the code; the HTML is spans with colour variables only.
                <span className={`shiki pr-3 ${wrap ? 'min-w-0 break-all whitespace-pre-wrap' : 'whitespace-pre'}`} dangerouslySetInnerHTML={{ __html: lineHtml[codeRows.index.get(i)!]! }} />
              ) : (
                <span className={`pr-3 ${wrap ? 'min-w-0 break-all whitespace-pre-wrap' : 'whitespace-pre'}`}>{row.text || ' '}</span>
              )}
            </div>
          )}
          {under(i)}
          </Fragment>
        ))}
        {state.truncated && <div className="px-3 py-1 text-muted">… diff shortened (too long to show in full)</div>}
      </div>
    </div>
  );
});

/**
 * The session's changes in git: uncommitted work (stage, unstage, revert), or the
 * whole branch compared with where it left its base branch (what a merge or PR contains).
 * Memoised: it renders again when a prop changes, `changes` by identity (each check is a new load).
 */
export const ChangesPanel = memo(function ChangesPanel({
  sessionId,
  cwd,
  changes,
  base,
  onBase,
  onRefresh,
  onClose,
  tabs,
  shared,
  outside = [],
  there,
}: {
  sessionId: string;
  cwd: string;
  changes: GitChanges | null;
  base: ChangesBase;
  onBase(base: ChangesBase): void;
  onRefresh(): void;
  onClose(): void;
  /** Ask is open too: this row of tabs goes on top, with the close button on its right. */
  tabs?: (actions: ReactNode) => ReactNode;
  /** Ask is open too: the two share the right side's width. */
  shared?: { width: number; setWidth(width: number): void };
  /** Files the last turn changed outside the plan (its catch-up), relative to the checkout: tinted, with a notice. */
  outside?: readonly string[];
  /** The session is on another computer: `cwd` and the list's `root` are empty, and only uncommitted changes show. */
  there?: ChangesThere;
}) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const openIn = useOpenIn();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // A file with a comment you were writing opens again, so what you typed is there. Once the list says which checkout it is.
  const reopened = useRef(false);
  useEffect(() => {
    if (!changes || reopened.current) return;
    reopened.current = true;
    const paths = draftPaths(usePanelDrafts.getState().drafts, sessionId, changes.root, useDiffComments.getState().comments[sessionId] ?? []);
    if (paths.length) setOpen((current) => new Set([...current, ...paths]));
  }, [changes]);
  const [reverting, setReverting] = useState<ChangedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wrap = useOverlay((s) => s.diffWrap);
  const toggleWrap = useOverlay((s) => s.toggleDiffWrap);
  const ownWidth = useChangesLayout((s) => s.width);
  const setOwnWidth = useChangesLayout((s) => s.setWidth);
  const width = shared?.width ?? ownWidth;
  const setWidth = shared?.setWidth ?? setOwnWidth;
  const expanded = useChangesLayout((s) => s.expanded);
  const toggleExpanded = useChangesLayout((s) => s.toggleExpanded);
  const files = changes?.files ?? [];
  const outsideSet = useMemo(() => new Set(outside), [outside]);
  const added = files.reduce((n, f) => n + f.additions, 0);
  const removed = files.reduce((n, f) => n + f.deletions, 0);
  const editable = base === 'uncommitted' && (there?.editable ?? true);
  const allStaged = files.length > 0 && files.every((f) => f.staged);
  // Each check of git gives a new list: open diffs reload then, even when a file's +/− counts stay the same.
  const load = useMemo(() => ++changesLoads, [changes]);
  // File paths have spaces and slashes, which don't make good ids for aria-controls.
  const idBase = useId();
  // The header's and footer's hairlines show only while files scroll under them.
  const listRef = useRef<HTMLDivElement>(null);
  const listEdge = useScrollEdge(listRef);
  const comments = useSessionComments(sessionId);
  const commentsOn = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of comments) if (c.root === changes?.root) counts.set(c.path, (counts.get(c.path) ?? 0) + 1);
    return counts;
  }, [comments, changes?.root]);
  // Submit fills the message box, so it needs one (a session another tool runs may have none).
  const hasBox = useComposerTargets((s) => sessionId in s.boxes);
  const hasComposer = there ? there.submit !== null : hasBox;
  const [clearing, setClearing] = useState(false);

  /**
   * Paths being staged or unstaged right now. A second click (a double click on a box, Stage all twice) waits
   * for the first: two `git add` at once fight over git's index lock, and the second fails.
   */
  const stagingRef = useRef(new Set<string>());
  const [staging, setStaging] = useState<ReadonlySet<string>>(new Set());
  /** Stages or unstages, then refreshes; `what` finishes "Couldn't …" when it fails. */
  const stage = (paths: string[], staged: boolean, what: string) => {
    if (!client || !claim(stagingRef.current, paths)) return;
    setStaging(new Set(stagingRef.current));
    void (there ? there.stage(paths, staged) : client.call('git.stage', { cwd, paths, staged }))
      .then(
        () => setError(null),
        (e: Error) => setError(`Couldn't ${what}: ${e.message}`),
      )
      .finally(() => {
        onRefresh();
        release(stagingRef.current, paths);
        setStaging(new Set(stagingRef.current));
      });
  };
  const toggle = (path: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  // Show in Changes (after sharing a memory): open that file's diff once the list has it.
  const changesFocus = useMemoryView((s) => s.changesFocus);
  useEffect(() => {
    // Only the panel of the session it was asked for: another pane on the same checkout may have Changes open too.
    if (!changesFocus || changesFocus.sessionId !== sessionId || !files.some((f) => f.path === changesFocus.path)) return;
    const { path } = changesFocus;
    useMemoryView.setState({ changesFocus: null });
    setOpen((s) => new Set(s).add(path));
    requestAnimationFrame(() => document.querySelector(`[data-changed-file="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [changesFocus, files, sessionId]);

  // Closing the panel (or moving it to the other pane) brings the conversation back.
  useEffect(() => () => useChangesLayout.getState().toggleExpanded(false), []);

  // Drag the left edge to resize; ← → do the same from the keyboard.
  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    const startX = event.clientX;
    // From the width on screen: the stored one can be wider than the session area lets the panel be.
    const startWidth = Math.min(width, event.currentTarget.parentElement?.getBoundingClientRect().width ?? width);
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => setWidth(startWidth + (startX - e.clientX));
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };
  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = changesWidthForKey(event.key, width, window.innerWidth);
    if (next === null) return;
    event.preventDefault();
    setWidth(next);
  };

  return (
    <aside
      aria-label="Changes"
      // Expanded, it fills the session view; otherwise its own width, leaving the conversation some room in a narrow pane.
      // The sidebar's darker surface sets it apart from the conversation, without a line (it comes back in high contrast).
      // `code-pane`: the diffs sit on their own surface, apart from the panel around them.
      className={`code-pane relative flex min-w-0 flex-col bg-sidebar forced-colors:border-l ${expanded ? 'flex-1' : 'max-w-[min(85%,calc(100%-27.5rem))] shrink-0'}`}
      style={expanded ? undefined : { width }}
      data-changes-panel
      data-changes-expanded={expanded}
    >
      {!expanded && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Changes panel width"
          aria-valuenow={width}
          aria-valuemin={CHANGES_MIN_WIDTH}
          aria-valuemax={Math.round(window.innerWidth * CHANGES_MAX_SHARE)}
          tabIndex={0}
          onPointerDown={startResize}
          onKeyDown={resizeByKey}
          className="absolute inset-y-0 -left-0.5 z-10 w-1 cursor-col-resize hover:bg-accent/40 focus-visible:bg-accent/40"
          data-tooltip="Drag (or use ← →) to resize"
          data-changes-resize
        />
      )}
      {tabs?.(<Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} shortcut="changes.toggle" onClick={onClose} aria-label="Close changes" />)}
      <div className="@container/toolbar edge-b flex h-10 shrink-0 items-center gap-2 px-3" data-scrolled={!listEdge.atTop || undefined} data-changes-header>
        {/* Arrow keys move between the two, like any radio group; only the chosen one is a Tab stop. */}
        {!there && <SegmentedControl
          mode="radio"
          size="sm"
          label="Changes to show"
          value={base}
          onChange={onBase}
          segments={[
            { value: 'uncommitted', label: 'Uncommitted', tooltip: 'Changes not committed yet', data: { 'data-changes-base': 'uncommitted' } },
            { value: 'branch', label: `vs ${changes?.baseBranch ?? 'base'}`, tooltip: `Everything since this branch left ${changes?.baseBranch ?? 'its base'}`, data: { 'data-changes-base': 'branch' } },
          ]}
        />}
        <span className="min-w-0 flex-1 truncate text-meta text-muted">
          <span aria-hidden>
            {files.length} {files.length === 1 ? 'file' : 'files'} <span className="text-ok">+{added}</span> <span className="text-error">−{removed}</span>
          </span>
          <span className="sr-only">
            {files.length} {files.length === 1 ? 'file' : 'files'}, {lineCounts(added, removed)}
          </span>
          {there && ` · on ${there.name}`}
        </span>
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<WrapText size={13} />}
          selected={wrap}
          onClick={toggleWrap}
          aria-pressed={wrap}
          data-tooltip={wrap ? 'Wrapping long lines (click to scroll sideways instead)' : 'Wrap long lines'}
          aria-label="Wrap long lines"
          data-diff-wrap-toggle
        />
        {/* Side, Half or Full (expanded), as every panel on the right. */}
        <PanelSize room="lg" full={expanded} onChange={(full) => toggleExpanded(full)} />
        <Button variant="quiet" size="sm" iconOnly icon={<RefreshCw size={12} />} onClick={onRefresh} data-tooltip="Check git for changes again" aria-label="Refresh changes" />
        {!tabs && <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} shortcut="changes.toggle" onClick={onClose} aria-label="Close changes" />}
      </div>

      {outside.length > 0 && (
        <Notice tone="caution" icon={<TriangleAlert size={13} aria-hidden />} className="m-2" data-changes-outside>
          {outside.length === 1 ? '1 file outside the plan' : `${outside.length} files outside the plan`}
        </Notice>
      )}
      {(error ?? changes?.error) && (
        <p role="alert" className="px-3 py-2 text-meta text-error">
          {error ?? changes?.error}
        </p>
      )}

      <div ref={listRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-1">
        {changes === null ? (
          <p className="p-4 text-ui text-muted">Loading…</p>
        ) : files.length === 0 ? (
          // With an error above it, nothing is known about the changes.
          !changes.error && <p className="p-4 text-ui text-muted">{base === 'uncommitted' ? 'No uncommitted changes.' : `Nothing on ${changes.branch ?? 'this branch'} that isn't on ${changes.baseBranch ?? 'its base'}.`}</p>
        ) : (
          files.map((file, index) => {
            const status = STATUS[file.status];
            const slash = file.path.lastIndexOf('/');
            const isOpen = open.has(file.path);
            const name = file.path.slice(slash + 1);
            const diffId = `${idBase}-diff-${index}`;
            return (
              <div key={file.path} data-changed-file={file.path} data-outside-plan={outsideSet.has(file.path) || undefined}>
                {/* Rows like the sidebar's: a hover and an open background instead of a line between them; files outside the plan keep their caution tint. */}
                <div
                  className={`group mx-1 flex h-8 items-center gap-2 rounded-md pr-1 pl-0.5 text-ui ${
                    outsideSet.has(file.path) ? (isOpen ? 'bg-caution/20' : 'bg-caution/10 hover:bg-caution/15') : isOpen ? 'bg-selected' : 'hover:bg-border/45'
                  }`}
                  data-file-open={isOpen || undefined}
                >
                  {editable && (
                    <Checkbox
                      checked={file.staged}
                      label={file.staged ? `Unstage ${file.path}` : `Stage ${file.path}`}
                      tooltip={file.staged ? 'Staged: click to unstage' : 'Stage'}
                      onChange={(staged) => stage([file.path], staged, `${staged ? 'stage' : 'unstage'} ${name}`)}
                      // Not disabled while git runs (a disabled box drops the keyboard's focus): `stage` ignores the click.
                      className="ml-0.5 shrink-0 p-0.5"
                      dataAttrs={{ 'data-stage-file': file.path, 'data-staging': staging.has(file.path) || undefined }}
                    />
                  )}
                  <button
                    type="button"
                    data-file-toggle
                    onClick={() => toggle(file.path)}
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? diffId : undefined}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <ChevronRight size={12} className={`shrink-0 text-muted transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                    <span aria-hidden className={`w-3 shrink-0 text-center font-mono text-meta font-semibold ${status.tone}`} data-tooltip={status.label}>
                      {status.letter}
                    </span>
                    <span className="sr-only">{status.label}:</span>
                    <span className="min-w-0 truncate">
                      {slash >= 0 && <span className="text-muted">{file.path.slice(0, slash + 1)}</span>}
                      <span className="text-text">{name}</span>
                    </span>
                  </button>
                  <span className="shrink-0 font-mono text-meta tabular-nums">
                    <span aria-hidden>
                      {file.additions > 0 && <span className="text-ok">+{file.additions}</span>} {file.deletions > 0 && <span className="text-error">−{file.deletions}</span>}
                    </span>
                    <span className="sr-only">{lineCounts(file.additions, file.deletions)}</span>
                  </span>
                  {(commentsOn.get(file.path) ?? 0) > 0 && (
                    <span className="flex shrink-0 items-center gap-0.5 text-meta text-accent-ink tabular-nums" data-file-comments={commentsOn.get(file.path)}>
                      <MessageSquareText size={11} aria-hidden />
                      <span aria-hidden>{commentsOn.get(file.path)}</span>
                      <span className="sr-only">{commentsOn.get(file.path) === 1 ? '1 comment' : `${commentsOn.get(file.path)} comments`}</span>
                    </span>
                  )}
                  {/* Shown on hover, and while the row has keyboard focus so Tab can reach them. */}
                  <span className="hidden shrink-0 items-center group-focus-within:flex group-hover:flex">
                    {file.status !== 'deleted' && changes.root && (
                      // Files' viewer, in front of Changes on the right: the whole file, with the lines Claude changed marked.
                      <Button
                        variant="quiet"
                        size="sm"
                        iconOnly
                        icon={<FileText size={12} />}
                        data-tooltip="Open in Files"
                        aria-label={`Open ${name} in Files`}
                        onClick={() => useFilesPanel.getState().openFile(sessionId, joinPath(changes.root, file.path))}
                        data-open-in-files
                      />
                    )}
                    {file.status !== 'deleted' && changes.root && (
                      <Button
                        variant="quiet"
                        size="sm"
                        iconOnly
                        icon={<ExternalLink size={12} />}
                        data-tooltip="Open in editor"
                        aria-label={`Open ${name} in editor`}
                        onClick={() => void openIn(joinPath(changes.root, file.path)).catch((e: Error) => setError(`Couldn't open ${name}: ${e.message}`))}
                      />
                    )}
                    {editable && (
                      <Button variant="quiet" size="sm" iconOnly icon={<Undo2 size={12} />} data-tooltip="Revert this file…" aria-label={`Revert ${name}`} onClick={() => setReverting([file])} className="hover:text-error!" />
                    )}
                  </span>
                </div>
                {isOpen && <FileDiff key={`${sessionId}\0${changes.root}\0${file.path}`} id={diffId} sessionId={sessionId} root={changes.root} cwd={cwd} base={base} path={file.path} version={`${load}:${file.additions}:${file.deletions}:${file.staged}`} load={there?.diff} folder={there?.folder} />}
              </div>
            );
          })
        )}
      </div>

      {comments.length > 0 && (
        <div className="edge-t flex h-10 shrink-0 items-center gap-2 px-3 text-ui" data-scrolled={!listEdge.atBottom || undefined} data-review-bar>
          <MessageSquareText size={13} className="shrink-0 text-accent-ink" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-meta text-muted" data-review-count={comments.length}>
            {reviewSummary(comments)}
          </span>
          <Button variant="quiet" size="sm" onClick={() => setClearing(true)} data-review-clear>
            Clear
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!hasComposer}
            onClick={() => (there ? there.submit?.() : submitReview(sessionId, cwd))}
            data-tooltip={hasComposer ? 'Put the comments in the message box, to read and send' : 'This session has no message box'}
            data-review-submit
          >
            Submit
          </Button>
        </div>
      )}

      {editable && files.length > 0 && client && (
        // Under the review bar, that bar carries the line where files scroll under.
        <div className={`${comments.length > 0 ? '' : 'edge-t'} flex h-10 shrink-0 items-center gap-2 px-3 text-ui`} data-scrolled={!listEdge.atBottom || undefined} data-changes-footer>
          <Button variant="quiet" size="sm" onClick={() => stage(files.map((f) => f.path), !allStaged, allStaged ? 'unstage the files' : 'stage the files')} aria-busy={staging.size > 0 || undefined} data-stage-all>
            {allStaged ? 'Unstage all' : 'Stage all'}
          </Button>
          <span className="flex-1" />
          <Button variant="danger" size="sm" onClick={() => setReverting(files)}>
            Revert all…
          </Button>
        </div>
      )}

      {there?.footer}

      {clearing && (
        <ConfirmDialog
          title={comments.length === 1 ? 'Remove the comment?' : `Remove ${comments.length} comments?`}
          danger
          confirmLabel="Remove"
          body={<p>{comments.length === 1 ? 'It is' : 'They are'} not sent to Claude.</p>}
          onConfirm={async () => useDiffComments.getState().clear(sessionId)}
          onClose={() => setClearing(false)}
        />
      )}

      {reverting && client && (
        <ConfirmDialog
          title={reverting.length === 1 ? `Revert ${reverting[0]!.path}?` : `Revert ${reverting.length} files?`}
          danger
          confirmLabel="Revert"
          body={
            <p>
              {reverting.length === 1 ? 'Its' : 'Their'} uncommitted changes are lost{there && ` on ${there.name}`}. New files go to the {there ? `Trash on ${there.name}` : trashName()}, so you can get them back from there.
            </p>
          }
          onConfirm={async () => {
            try {
              await (there ? there.revert(reverting) : client.call('git.revert', { cwd, paths: reverting.map((f) => f.path) }));
            } finally {
              onRefresh();
            }
          }}
          onClose={() => setReverting(null)}
        />
      )}
    </aside>
  );
});
