import { describe, expect, it } from 'vitest';
import { companionCanvasOptions } from './companionCanvasOptions.ts';

const listed = (id: string, name: string, source: 'project' | 'user' = 'project') => ({ id, name, source });
const nameOf = (root: string) => root.split('/').at(-1)!;

describe('the Its canvas picker', () => {
  it('lists its projects’ canvases with the project, then yours once each', () => {
    const options = companionCanvasOptions(
      [
        { root: '/w/diary', name: 'workouts diary', canvases: [listed('week', 'This week'), listed('~any', 'Any', 'user')] },
        { root: '/w/blog', name: 'blog', canvases: [listed('week', 'This week')] },
      ],
      [{ id: '~any', name: 'Any', settings: {} }, { id: '~none', name: 'Notes', settings: { projects: 'none' } }, { id: '~set', name: 'Set', settings: { projects: [{ folder: '/w/blog', remote: null }] }, projectFolders: ['/w/blog'] }] as never,
      nameOf,
      null,
    );
    expect(options.map((o) => [o.canvas.id, o.canvas.project, o.hint])).toEqual([
      ['week', '/w/diary', 'workouts diary'],
      ['week', '/w/blog', 'blog'],
      ['~any', null, 'Yours'],
      ['~none', null, 'Yours'],
      ['~set', '/w/blog', 'Yours, on blog'],
    ]);
  });

  it('keeps the one picked before while it isn’t found', () => {
    expect(companionCanvasOptions([], [], nameOf, { id: 'week', project: '/w/diary', name: 'This week' })).toEqual([{ canvas: { id: 'week', project: '/w/diary', name: 'This week' }, hint: 'diary' }]);
  });
});
