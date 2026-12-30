import { namedApart } from '@seshboard/protocol';
import { describe, expect, it } from 'vitest';
import { findComputer, matchProject, matchProjectFollowingRenames, parseRemoteKey, readProjects, writeComputerList } from './remoteStart.ts';

describe('findComputer', () => {
  const computers = [
    { id: 'c1', name: 'mystic', connected: true },
    { id: 'c2', name: 'Windows  Box', connected: false },
  ];
  it('finds one by its name in any case and spacing, or by its id', () => {
    expect(findComputer(computers, ' MYSTIC ')).toEqual({ computer: computers[0] });
    expect(findComputer(computers, 'windows box')).toEqual({ computer: computers[1] });
    expect(findComputer(computers, 'c2')).toEqual({ computer: computers[1] });
    expect(findComputer(computers, 'nowhere')).toEqual({ error: 'No paired computer called "nowhere". Pick one of: mystic, Windows  Box.' });
  });

  it('refuses a name two computers have, and says which ids to pick from', () => {
    // Also one that only looks the same: a joiner nobody sees, letters of another width.
    for (const name of ['Mystic', 'mystic ', 'my\u200dstic', 'ｍystic']) {
      const twins = [...computers, { id: 'c3', name, connected: true }];
      expect(findComputer(twins, 'mystic'), name).toEqual({ error: `More than one paired computer is called "mystic". Pick one by its id: mystic (c1), ${name} (c3). Ask the user which one when you can’t tell.` });
      // By id, or by the name list_computers shows; what comes back has the name that tells it apart.
      expect(findComputer(twins, 'c1')).toMatchObject({ computer: { id: 'c1', name: 'mystic (c1)' } });
      expect(findComputer(twins, `${name} (c3)`)).toMatchObject({ computer: { id: 'c3' } });
      expect(findComputer(twins, 'windows box')).toEqual({ computer: computers[1] });
    }
  });

  it('takes an id before a name, so a computer named after another’s id is never taken for it', () => {
    const sly = [{ id: 'c4', name: 'c1', connected: true }, { id: 'c5', name: 'mystic (c1)', connected: true }, ...computers, { id: 'c3', name: 'mystic', connected: true }];
    expect(findComputer(sly, 'c1')).toMatchObject({ computer: { id: 'c1' } });
    expect(findComputer(sly, 'mystic (c1)')).toMatchObject({ computer: { id: 'c1' } });
    expect(new Set(namedApart(sly).map((c) => c.name)).size).toBe(sly.length);
  });
});

describe('matchProject', () => {
  it('matches by the GitHub repository, whatever the name there', () => {
    const projects = [
      { id: 'a', name: 'app', repo: 'someone/app' },
      { id: 'b', name: 'my-app-clone', repo: 'me/app' },
    ];
    expect(matchProject(projects, { name: 'app', repos: ['me/app'] })).toEqual({ project: projects[1], by: 'repo' });
  });

  it('never matches a project there with another repository by its name', () => {
    expect(matchProject([{ id: 'a', name: 'app', repo: 'someone/app' }], { name: 'app', repos: ['me/app'] })).toBeNull();
    expect(matchProject([{ id: 'a', name: 'app', repo: null }], { name: 'app', repos: ['me/app'] })).toBeNull();
  });

  it('matches by name where there is nothing to compare: no GitHub remote here, or an older Seshboard there', () => {
    expect(matchProject([{ id: 'a', name: 'Notes', repo: null }], { name: 'notes', repos: [] })?.by).toBe('name');
    expect(matchProject([{ id: 'a', name: 'app' }], { name: 'app', repos: ['me/app'] })).toEqual({ project: { id: 'a', name: 'app' }, by: 'name' });
  });
});

describe('matchProjectFollowingRenames', () => {
  // GitHub renamed me/old-name to me/app: one checkout still points at the old name.
  const renamed = async (repo: string) => (repo === 'me/old-name' ? 'me/app' : repo);

  it('matches a project there whose checkout points at the old name of this repository', async () => {
    const projects = [{ id: 'a', name: 'app', repo: 'me/old-name' }];
    expect(await matchProjectFollowingRenames(projects, { name: 'app', repos: ['me/app'] }, renamed)).toEqual({ project: projects[0], by: 'repo' });
  });

  it('follows a rename here too', async () => {
    const projects = [{ id: 'a', name: 'app', repo: 'me/app' }];
    expect(await matchProjectFollowingRenames(projects, { name: 'app', repos: ['me/old-name'] }, renamed)).toEqual({ project: projects[0], by: 'repo' });
  });

  it('still never matches another repository by its name', async () => {
    expect(await matchProjectFollowingRenames([{ id: 'a', name: 'app', repo: 'someone/app' }], { name: 'app', repos: ['me/app'] }, renamed)).toBeNull();
    // GitHub can't tell (offline, private): no match.
    expect(await matchProjectFollowingRenames([{ id: 'a', name: 'app', repo: 'me/old-name' }], { name: 'app', repos: ['me/app'] }, async () => null)).toBeNull();
  });

  it('asks GitHub nothing for a match by repository, or for projects with another name', async () => {
    const asked: string[] = [];
    const ask = async (repo: string) => (asked.push(repo), repo);
    await matchProjectFollowingRenames([{ id: 'a', name: 'other', repo: 'me/app' }], { name: 'app', repos: ['me/app'] }, ask);
    await matchProjectFollowingRenames([{ id: 'b', name: 'web', repo: 'me/web' }], { name: 'app', repos: ['me/app'] }, ask);
    expect(asked).toEqual([]);
  });
});

describe('readProjects', () => {
  it('reads what another computer sends, and nothing from an answer it can’t read', () => {
    const id = '0123456789abcdef';
    expect(readProjects({ projects: [{ id, name: 'app', repo: 'me/app' }] })).toEqual([{ id, name: 'app', repo: 'me/app' }]);
    expect(readProjects({ projects: [{ id, name: 'app' }] })[0]!.repo).toBeUndefined();
    expect(readProjects({ nope: true })).toEqual([]);
  });
});

describe('parseRemoteKey', () => {
  it('reads the computer and session of a remote key, and nothing else', () => {
    expect(parseRemoteKey('remote:c1:abc-1')).toEqual({ computerId: 'c1', sessionId: 'abc-1' });
    expect(parseRemoteKey('abc-1')).toBeNull();
    expect(parseRemoteKey('remote:c1:')).toBeNull();
  });
});

describe('writeComputerList', () => {
  it('says how to pair one when there are none', () => {
    expect(writeComputerList([])).toContain('Settings › Remote › Other computers');
  });
});
