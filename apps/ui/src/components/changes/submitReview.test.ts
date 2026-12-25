import { beforeEach, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('window', { addEventListener: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

const { submitReviewThere } = await import('./submitReview.ts');
const { useDiffComments } = await import('../../state/diffCommentsStore.ts');
const { useDrafts } = await import('../../state/draftsStore.ts');

const ROW = 'remote:pc:s1';

beforeEach(() => {
  useDiffComments.setState({ comments: { [ROW]: [{ id: 'c1', root: '', path: 'apps/ui/src/a.ts', side: 'new', start: 3, end: 3, lines: [{ kind: 'add', text: 'a()' }], body: 'Rename.' }] } } as never);
});

it('Submit for a session there puts the comments in its box as text, with the files from the session’s folder, and takes them out of Changes', () => {
  const quote = vi.fn();
  useDrafts.setState({ requestQuote: quote });
  submitReviewThere(ROW, 'draft', 'apps/ui');
  expect(quote).toHaveBeenCalledOnce();
  expect(quote.mock.calls[0]![0]).toBe('draft');
  expect(quote.mock.calls[0]![1]).toContain('## src/a.ts');
  expect(useDiffComments.getState().comments[ROW] ?? []).toEqual([]);
  submitReviewThere(ROW, 'draft', 'apps/ui');
  expect(quote).toHaveBeenCalledOnce();
});
