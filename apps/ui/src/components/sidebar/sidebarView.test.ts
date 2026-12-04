import { describe, expect, it } from 'vitest';
import { groupedByComputer, groupedByProject, viewButtonLabel } from './sidebarView.ts';

describe('viewButtonLabel', () => {
  it('names the grouping', () => {
    expect(viewButtonLabel('state', false)).toMatchObject({ label: 'State', faint: false });
    expect(viewButtonLabel('project', false)).toMatchObject({ label: 'Project', faint: false });
    expect(viewButtonLabel('state', true)).toMatchObject({ label: 'State', faint: false });
    expect(viewButtonLabel('computer', false)).toMatchObject({ label: 'Computer', faint: false });
  });

  it('keeps Computer while one project is picked', () => {
    expect(viewButtonLabel('computer', true)).toMatchObject({ label: 'Computer', faint: false });
    expect(groupedByComputer('computer')).toBe(true);
    expect(groupedByComputer('project')).toBe(false);
  });

  it('says State in faint text while one project is picked, and why', () => {
    expect(viewButtonLabel('project', true)).toEqual({ label: 'State', faint: true, tooltip: 'Grouping by project shows with All projects.' });
  });
});

describe('groupedByProject', () => {
  it('groups by project only with All projects', () => {
    expect(groupedByProject('project', null)).toBe(true);
    expect(groupedByProject('project', '/p/a')).toBe(false);
    expect(groupedByProject('state', null)).toBe(false);
  });
});
