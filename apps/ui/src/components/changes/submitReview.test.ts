import { beforeEach, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('window', { addEventListener: () => {}, innerWidth: 1280 });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

const { submitReview, submitReviewThere } = await import('./submitReview.ts');
const { useDiffComments } = await import('../../state/diffCommentsStore.ts');
const { useDrafts } = await import('../../state/draftsStore.ts');

const { useChangesLayout } = await import('./changesLayout.ts');
const { useFilesPanel } = await import('../../state/filesPanelStore.ts');
const { setShownTab, useRightPanel } = await import('../../state/rightPanelStore.ts');
const { useTerminals } = await import('../../state/terminalsStore.ts');
const { useWebPreview } = await import('../../state/webPreviewStore.ts');

const ROW = 'remote:pc:s1';

beforeEach(() => {
  useDiffComments.setState({ comments: { [ROW]: [{ id: 'c1', root: '', path: 'apps/ui/src/a.ts', folder: 'apps/ui', side: 'new', start: 3, end: 3, lines: [{ kind: 'add', text: 'a()' }], body: 'Rename.' }] } } as never);
});

it('Submit for a session there puts the comments in its box as text, with the files from the session’s folder, and takes them out of Changes', () => {
  const quote = vi.fn();
  useDrafts.setState({ requestQuote: quote });
  submitReviewThere(ROW, 'draft');
  expect(quote).toHaveBeenCalledOnce();
  expect(quote.mock.calls[0]![0]).toBe('draft');
  expect(quote.mock.calls[0]![1]).toContain('## src/a.ts');
  expect(useDiffComments.getState().comments[ROW] ?? []).toEqual([]);
  submitReviewThere(ROW, 'draft');
  expect(quote).toHaveBeenCalledOnce();
  // As the panel writes one.
  useDiffComments.getState().add(ROW, '', 'apps/web/b.ts', { side: 'new', start: 1, end: 1, lines: [] }, 'Why?', 'apps/ui');
  submitReviewThere(ROW, 'draft');
  expect(quote.mock.calls[1]![1]).toContain('## ../web/b.ts');
  // The session moved to the top of the checkout since.
  useDiffComments.getState().add(ROW, '', 'apps/web/b.ts', { side: 'new', start: 1, end: 1, lines: [] }, 'Why?', 'apps/ui');
  submitReviewThere(ROW, 'draft', '');
  expect(quote.mock.calls[2]![1]).toContain('## apps/web/b.ts');
});

it('Submit brings the message box back when a panel or the terminal fills the view', () => {
  for (const submit of [() => submitReviewThere(ROW, 'draft'), () => submitReview(ROW, '/work/app')]) {
    useDiffComments.getState().add(ROW, '/work/app', 'a.ts', { side: 'new', start: 3, end: 3, lines: [] } as never, 'Rename.');
    // Ask was picked last and closed again: Changes shows, though its tab isn't the one picked.
    useRightPanel.getState().setTab(ROW, 'ask');
    setShownTab(ROW, 'changes');
    useChangesLayout.getState().toggleExpanded(true);
    useFilesPanel.getState().setFull(ROW, true);
    useRightPanel.getState().setFull(ROW, true);
    useTerminals.getState().setMaximized(ROW, true);
    useWebPreview.getState().setFull(ROW, true);
    let hidden: unknown;
    useDrafts.setState({ requestQuote: () => void (hidden = [useChangesLayout.getState().expanded, useFilesPanel.getState().get(ROW).full, useRightPanel.getState().full.has(ROW), useTerminals.getState().maximizedFor.has(ROW), useWebPreview.getState().full.has(ROW)]) });
    submit();
    expect(hidden).toEqual([false, false, false, false, false]);
  }
});

it('Submit leaves Changes of another session at Full', () => {
  useDrafts.setState({ requestQuote: () => {} });
  useDiffComments.getState().add('s2', '/work/app', 'a.ts', { side: 'new', start: 3, end: 3, lines: [] } as never, 'Rename.');
  // Its last tab was Changes, which is closed.
  useRightPanel.getState().setTab('s2', 'changes');
  setShownTab('s2', 'files');
  useChangesLayout.getState().toggleExpanded(true);
  submitReview('s2', '/work/app');
  expect(useChangesLayout.getState().expanded).toBe(true);
});
