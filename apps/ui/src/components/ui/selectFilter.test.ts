import { describe, expect, it } from 'vitest';
import { filterOptions } from './selectFilter.ts';

const options = [{ label: 'intranet' }, { label: 'vscode-demo-time' }, { label: 'Seshboard' }, { label: 'dev-game', hint: '~/code/games' }, { label: 'doctor' }];

describe('filterOptions', () => {
  it('shows every option in its order while the query is empty', () => {
    expect(filterOptions(options, '  ').map((s) => s.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it('keeps the options whose label matches, best first, with the matched letters', () => {
    const shown = filterOptions(options, 'do');
    expect(shown.map((s) => s.option.label)).toEqual(['doctor', 'vscode-demo-time']);
    expect(shown[0]!.indices).toEqual([0, 1]);
  });

  it('is case-insensitive and finds letters across words', () => {
    expect(filterOptions(options, 'VDT').map((s) => s.option.label)).toEqual(['vscode-demo-time']);
  });

  it('finds an option by its hint, after the label matches', () => {
    expect(filterOptions(options, 'games').map((s) => s.option.label)).toEqual(['dev-game']);
    expect(filterOptions(options, 'games')[0]!.indices).toEqual([]);
  });

  it('shows nothing when nothing matches', () => {
    expect(filterOptions(options, 'zzz')).toEqual([]);
  });
});
