import { describe, expect, it } from 'vitest';
import { agentsLine, countSessions, projectsCut, sessionsHeading, type CountedRow } from './sessionCounts.ts';

const row = (projectRoot: string, updatedAt: number, provider: CountedRow['provider'] = 'claude'): CountedRow => ({ projectRoot, updatedAt, provider });

describe('the sessions step', () => {
  it('groups and counts by project, most recent first', () => {
    const counts = countSessions([row('/a', 10), row('/b', 30), row('/a', 50), row('/c', 20, 'copilot')]);
    expect(counts.total).toBe(4);
    expect(counts.projects).toEqual([
      { root: '/a', sessions: 2, lastUsed: 50 },
      { root: '/b', sessions: 1, lastUsed: 30 },
      { root: '/c', sessions: 1, lastUsed: 20 },
    ]);
  });

  it('counts by agent, naming only the agents with sessions, in their order', () => {
    const counts = countSessions([row('/a', 1, 'copilot'), row('/a', 2), row('/b', 3), row('/b', 4, 'copilot'), row('/b', 5)]);
    expect(counts.byProvider).toEqual([
      { provider: 'claude', sessions: 3 },
      { provider: 'copilot', sessions: 2 },
    ]);
    expect(agentsLine(counts)).toBe('3 Claude Code and 2 GitHub Copilot');
    expect(agentsLine(countSessions([row('/a', 1)]))).toBe('1 Claude Code');
  });

  it('says what it found, or asks for a first project', () => {
    expect(sessionsHeading(countSessions([row('/a', 1), row('/b', 2)]))).toBe('We found 2 sessions in 2 projects');
    expect(sessionsHeading(countSessions([row('/a', 1)]))).toBe('We found 1 session in 1 project');
    expect(sessionsHeading(countSessions([]))).toBe("Let's add your first project");
  });

  it('shows six projects, then "+ N more"', () => {
    const projects = countSessions(Array.from({ length: 8 }, (_, i) => row(`/p${i}`, i))).projects;
    expect(projectsCut(projects, false)).toEqual({ shown: projects.slice(0, 6), more: 2 });
    expect(projectsCut(projects, true)).toEqual({ shown: projects, more: 0 });
    expect(projectsCut(projects.slice(0, 6), false)).toEqual({ shown: projects.slice(0, 6), more: 0 });
  });
});
