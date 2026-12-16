import { describe, expect, it } from 'vitest';
import { allState, findProjects, otherSessionsLabel, projectsCut, projectsHeading, type CountedRow } from './sessionCounts.ts';

const row = (projectRoot: string, updatedAt: number, inApp = false): CountedRow => ({ projectRoot, updatedAt, inApp });

describe('the projects step', () => {
  it('finds the projects, most recent first', () => {
    const found = findProjects([row('/a', 10), row('/b', 30), row('/a', 50), row('/c', 20)]);
    expect(found.projects).toEqual([
      { root: '/a', lastUsed: 50 },
      { root: '/b', lastUsed: 30 },
      { root: '/c', lastUsed: 20 },
    ]);
  });

  it('counts only the sessions from other apps for the switch', () => {
    expect(findProjects([row('/a', 1), row('/a', 2, true), row('/b', 3)]).otherSessions).toBe(2);
    expect(otherSessionsLabel(2)).toBe('Show 2 sessions from other apps');
    expect(otherSessionsLabel(1)).toBe('Show 1 session from other apps');
  });

  it('says what it found, or asks for a first project', () => {
    expect(projectsHeading(16)).toBe('Seshboard found 16 projects');
    expect(projectsHeading(1)).toBe('Seshboard found 1 project');
    expect(projectsHeading(0)).toBe("Let's add your first project");
  });

  it('checks All projects when every one is added, and shows it mixed for some', () => {
    const roots = ['/a', '/b'];
    expect(allState(roots, new Set())).toBe(false);
    expect(allState(roots, new Set(['/a']))).toBe('mixed');
    expect(allState(roots, new Set(['/a', '/b', '/elsewhere']))).toBe(true);
  });

  it('shows six projects, then "+ N more"', () => {
    const projects = findProjects(Array.from({ length: 8 }, (_, i) => row(`/p${i}`, i))).projects;
    expect(projectsCut(projects, false)).toEqual({ shown: projects.slice(0, 6), more: 2 });
    expect(projectsCut(projects, true)).toEqual({ shown: projects, more: 0 });
    expect(projectsCut(projects.slice(0, 6), false)).toEqual({ shown: projects.slice(0, 6), more: 0 });
  });
});
