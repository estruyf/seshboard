import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The stores read the window when they load, and the popover renders in `body`: stand-ins, so the row renders in Node.
vi.mock('../../state/projectsStore.ts', () => ({ useProjects: (pick: (s: unknown) => unknown) => pick({ projects: new Map() }) }));
vi.mock('../ProjectIcon.tsx', async () => {
  const react = await import('react');
  return { ProjectIcon: ({ root }: { root: string }) => react.createElement('span', { 'data-project-icon': root }) };
});
vi.mock('../ui/Popover.tsx', async () => {
  const react = await import('react');
  return { Popover: ({ children, ...rest }: { children: ReactNode }) => react.createElement('div', { 'data-popover': true, role: (rest as { role?: string }).role }, children) };
});

const { JobFilterRow, JobsPopover } = await import('./CompanionJobFilter.tsx');
const { fitChips, jobChips, pickerKey, shownJobs, jobGroups } = await import('./companionJobs.ts');

const now = Date.now();
const job = (id: string, status: 'running' | 'needs-you' | 'idle', title = id, at = now - 60_000) => ({ id, title, project: '/p/seshboard', status, at });
const jobs = [job('fix', 'running', 'Simpler companion view'), job('peek', 'idle', 'Companion peek misplaced'), job('sync', 'idle', 'Sync Ignore only works once')];

const row = (picked: string | null) => renderToStaticMarkup(createElement(JobFilterRow, { jobs, picked, onPick: () => {}, active: false }));

describe('the job row', () => {
  it('is a tablist with All, the live chips only, and Jobs ▾ with the count of every job', () => {
    const html = row(null);
    expect(html).toContain('role="tablist" aria-label="Show messages about"');
    expect(html).toContain('data-job-chip="all"');
    expect(html).toContain('data-job-chip="fix"');
    expect(html).not.toContain('data-job-chip="peek"');
    expect(html).toMatch(/aria-haspopup="listbox"[^>]*data-job-picker-open/);
    expect(html).toMatch(/Jobs <span[^>]*>3<\/span>/);
  });

  it('shows a picked done job as a selected chip with ×, and the Showing line', () => {
    const html = row('peek');
    expect(html).toContain('data-job-chip-picked="peek"');
    expect(html).toContain('aria-label="Clear the filter"');
    expect(html).toMatch(/data-reply-filter-line[^>]*>Showing Companion peek misplaced/);
  });

  it('clears the filter: × and Show all go back to All, and that chip leaves the row', () => {
    const html = row(null);
    expect(html).not.toContain('data-job-chip-picked');
    expect(html).not.toContain('data-reply-filter-line');
    expect(jobChips(jobs, null, 5).picked).toBeNull();
  });

  it('keeps a picked live job on its own chip, with no Showing line', () => {
    const html = row('fix');
    expect(html).not.toContain('data-job-chip-picked');
    expect(html).not.toContain('data-reply-filter-line');
  });

  it('at a narrow width folds live chips into Jobs ▾ instead of scrolling', () => {
    const live = [job('a', 'needs-you'), job('b', 'running'), job('c', 'running')];
    const fits = fitChips([180, 200, 160], 260, 4);
    expect(fits).toBe(1);
    expect(jobChips(live, null, fits)).toMatchObject({ folded: 2 });
    expect(jobChips(live, null, fits).chips.map((j) => j.id)).toEqual(['a']);
    // The row clips rather than scrolls, whatever the count says.
    expect(row(null)).toMatch(/role="tablist"[^>]*class="[^"]*overflow-hidden/);
  });
});

describe('Jobs ▾', () => {
  const many = [job('fix', 'running'), ...Array.from({ length: 7 }, (_, i) => job(`d${i}`, 'idle', `Done ${i}`, now - (i + 1) * 60_000)), job('old', 'idle', 'Old one', now - 3 * 86_400_000)];
  const html = renderToStaticMarkup(createElement(JobsPopover, { jobs: many, picked: 'd1', anchor: { current: null }, onPick: () => {}, onClose: () => {} }));

  it('has Find a job with its key, the groups with counts, Show n more and Earlier folded', () => {
    expect(html).toContain('placeholder="Find a job"');
    expect(html).toContain('role="listbox"');
    expect(html).toMatch(/data-job-picker-group="running"/);
    expect(html).toMatch(/Done today <span[^>]*>7<\/span>/);
    expect(html).toContain('Show 2 more');
    expect(html).toContain('This week · 1');
    expect(html).not.toContain('data-job-picker-option="old"');
  });

  it('marks the current filter’s row', () => {
    expect(html).toMatch(/aria-current="true"[^>]*data-job-picker-option="d1"/);
  });

  it('↑ and ↓ move through the rows shown, skipping headings, and Enter picks one', () => {
    const ids = shownJobs(jobGroups(many, '', now), new Set()).map((j) => j.id);
    expect(ids).toEqual(['fix', 'd0', 'd1', 'd2', 'd3', 'd4']);
    expect(pickerKey('ArrowDown', ids, 'fix')).toEqual({ highlight: 'd0' });
    expect(pickerKey('ArrowUp', ids, 'fix')).toEqual({ highlight: 'fix' });
    expect(pickerKey('ArrowDown', ids, 'd4')).toEqual({ highlight: 'd4' });
    expect(pickerKey('ArrowUp', ids, null)).toEqual({ highlight: 'd4' });
    expect(pickerKey('Enter', ids, 'd2')).toEqual({ pick: 'd2' });
    expect(pickerKey('Enter', ids, null)).toBeNull();
    expect(pickerKey('a', ids, 'd2')).toBeNull();
  });

  it('shows a group whole once opened in place', () => {
    const ids = shownJobs(jobGroups(many, '', now), new Set(['done-today', 'earlier'])).map((j) => j.id);
    expect(ids).toHaveLength(9);
    expect(ids.at(-1)).toBe('old');
  });
});
