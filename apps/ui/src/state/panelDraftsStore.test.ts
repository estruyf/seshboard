import { beforeEach, describe, expect, it } from 'vitest';
import { commentDraftField, draftPaths, editDraftField, keptDraft, panelDraft, usePanelDrafts } from './panelDraftsStore.ts';

const store = () => usePanelDrafts.getState();
const shown = (...args: Parameters<typeof panelDraft> extends [unknown, ...infer Rest] ? Rest : never) => panelDraft(store().drafts, ...args);

beforeEach(() => usePanelDrafts.setState({ drafts: new Map() }));

describe('what you typed in a side panel', () => {
  it('is kept per session and field', () => {
    store().write('a', 'ask', 'Why this');
    store().write('a', 'commit', 'fix: totals');
    expect([shown('a', 'ask'), shown('a', 'commit'), shown('b', 'ask')]).toEqual(['Why this', 'fix: totals', '']);
  });

  it('goes once it is sent, unless you typed on', () => {
    store().write('a', 'ask', 'Why this?');
    // A suggestion was asked instead.
    store().clear('a', 'ask', 'What changed so far?');
    expect(shown('a', 'ask')).toBe('Why this?');
    store().clear('a', 'ask', 'Why this?');
    expect(store().drafts.size).toBe(0);
  });

  it('changes the saved note until that is another one', () => {
    store().write('a', 'note', '', 'push after review');
    expect(shown('a', 'note', 'push after review')).toBe('');
    // Saved from the row meanwhile.
    expect(shown('a', 'note', 'waiting on Jan')).toBe('waiting on Jan');
    store().write('a', 'note', 'waiting on Jan', 'waiting on Jan');
    expect(store().drafts.size).toBe(0);
  });

  it('goes along with a session that goes on under another id', () => {
    store().write('a', 'ask', 'Why');
    store().write('a', 'note', 'first note');
    store().write('a', 'commit', 'fix: totals');
    store().moveSession('a', 'b');
    expect([shown('a', 'ask'), shown('b', 'ask'), shown('b', 'commit'), shown('b', 'note')]).toEqual(['', 'Why', 'fix: totals', 'first note']);
    // Nothing typed under the old id takes nothing from the new one.
    store().moveSession('empty', 'b');
    expect(shown('b', 'ask')).toBe('Why');
    // A saved note stays with the old id, so a change to it does too.
    store().write('a', 'note', 'half', 'whole');
    store().moveSession('a', 'c');
    expect([shown('a', 'note', 'whole'), shown('c', 'note', 'whole')]).toEqual(['half', 'whole']);
    // What is typed under the new id already stays.
    store().write('d', 'ask', 'Older');
    store().moveSession('d', 'b');
    expect(shown('b', 'ask')).toBe('Why');
  });

  it('drops a change to a note that is another one now, for good', () => {
    store().write('a', 'note', 'half typed');
    store().noteSaved('a', 'waiting on Jan');
    expect(shown('a', 'note')).toBe('');
    // Typed on while it was saved.
    store().write('a', 'note', 'waiting on Jan and Piet', 'waiting on Jan');
    store().noteSaved('a', 'waiting on Jan');
    expect(shown('a', 'note', 'waiting on Jan')).toBe('waiting on Jan and Piet');
  });
});

describe('a review comment or a mod field you are typing', () => {
  const field = commentDraftField('/repo', 'src/a.ts');
  const at = { side: 'new' as const, start: 2, end: 2, lines: [] };

  it('is kept per session, checkout and file, with its lines', () => {
    store().write('a', field, 'Use a const', null, at);
    expect(keptDraft(store().drafts, 'a', field)).toEqual({ text: 'Use a const', base: null, at });
    expect([shown('b', field), shown('a', commentDraftField('/other', 'src/a.ts')), shown('a', commentDraftField('/repo', 'src/b.ts'))]).toEqual(['', '', '']);
    store().drop('a', field);
    expect(store().drafts.size).toBe(0);
  });

  it('says which files to open again', () => {
    store().write('a', field, 'Use a const', null, at);
    store().write('a', editDraftField('comment-1'), 'Longer', 'Short');
    const comments = [{ id: 'comment-1', path: 'src/b.ts' }, { id: 'comment-2', path: 'src/c.ts' }];
    expect(draftPaths(store().drafts, 'a', comments)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(draftPaths(store().drafts, 'b', comments)).toEqual([]);
  });

  it('goes along after /clear, changes to a comment too', () => {
    store().write('a', field, 'Use a const', null, at);
    store().write('a', editDraftField('comment-1'), 'Longer', 'Short');
    store().moveSession('a', 'b');
    expect([shown('b', field), shown('b', editDraftField('comment-1'), 'Short'), shown('a', field)]).toEqual(['Use a const', 'Longer', '']);
  });

  it('goes for good once the field starts from another value', () => {
    store().write('a', 'mod\nnote', 'half', '');
    expect(store().restore('a', 'mod\nnote', '')).toBe('half');
    expect(store().restore('a', 'mod\nnote', 'from the mod')).toBe('from the mod');
    expect(store().restore('a', 'mod\nnote', '')).toBe('');
  });
});
