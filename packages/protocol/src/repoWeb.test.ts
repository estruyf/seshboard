import { describe, expect, it } from 'vitest';
import { branchWebUrl, repoWebPage } from './repoWeb.ts';

const page = (remote: string) => repoWebPage(remote)?.url ?? null;

describe('repoWebPage', () => {
  it('reads the forms git accepts for GitHub', () => {
    for (const remote of [
      'git@github.com:Acme/Pay.ments.git',
      'github.com:Acme/Pay.ments',
      'git@github.com:/Acme/Pay.ments.git/',
      'https://github.com/Acme/Pay.ments',
      'http://www.github.com/Acme/Pay.ments.git/',
      'ssh://git@github.com:22/Acme/Pay.ments.git',
      'ssh://git@ssh.github.com:443/Acme/Pay.ments.git',
      'git://github.com/Acme/Pay.ments',
      ' git@github.com-work:Acme/Pay.ments.git ',
    ])
      expect(repoWebPage(remote), remote).toEqual({ name: 'Acme/Pay.ments', url: 'https://github.com/Acme/Pay.ments', github: true });
  });

  it('never keeps a user name, password or token', () => {
    for (const remote of ['https://me:ghp_secret@github.com/acme/app.git', 'https://ghp_secret@github.com/acme/app', 'https://me:p@ss@github.com/acme/app', 'https://x-access-token:ghp_secret@github.com:443/acme/app.git', 'ghp_secret@github.com:acme/app.git'])
      expect(repoWebPage(remote), remote).toEqual({ name: 'acme/app', url: 'https://github.com/acme/app', github: true });
    expect(page('https://me:ghp_secret@git.acme.com:8443/acme/app.git')).toBe('https://git.acme.com:8443/acme/app');
    // Written wrong, so the secret could end up in the path: no page at all.
    for (const remote of ['https://me:pa/ss@github.com/acme/app', 'https://me:12/x@github.com/app', 'https://github.com/acme/app?token=secret', 'https://github.com/acme/app#secret']) expect(page(remote), remote).toBeNull();
  });

  it('knows GitHub Enterprise by its name, and takes another server as it is', () => {
    expect(repoWebPage('git@github.acme.com:team/app.git')).toEqual({ name: 'team/app', url: 'https://github.acme.com/team/app', github: true });
    expect(repoWebPage('https://acme.ghe.com/team/app')).toMatchObject({ github: true });
    // An SSH port is not the website's.
    expect(repoWebPage('ssh://git@git.acme.com:7999/team/app.git')).toEqual({ name: 'team/app', url: 'https://git.acme.com/team/app', github: false });
    // Another site that starts like GitHub isn't shown as GitHub.
    expect(repoWebPage('https://github.com.evil.example/acme/app')).toEqual({ name: 'acme/app', url: 'https://github.com.evil.example/acme/app', github: false });
  });

  it('keeps GitLab groups', () => {
    expect(repoWebPage('git@gitlab.com:group/sub/app.git')).toEqual({ name: 'group/sub/app', url: 'https://gitlab.com/group/sub/app', github: false });
  });

  it('has no page for what does not say one', () => {
    for (const remote of [
      '', '/srv/git/app.git', '../app', 'C:\\code\\app', 'C:/code/app', 'file:///srv/git/app.git', 'git@work:acme/app.git', 'https://localhost:3000/acme/app', 'http://127.0.0.1/acme/app',
      'git@ssh.dev.azure.com:v3/org/project/app', 'https://org@dev.azure.com/org/project/_git/app', 'https://org.visualstudio.com/project/app',
      'https://git.acme.com/scm/team/app.git', 'https://github.com/acme', 'https://github.com/acme/..', 'https://github.com/acme/app/tree/main', 'javascript:alert(1)/x',
    ])
      expect(page(remote), remote).toBeNull();
  });

  it('links a branch, encoded but for its slashes', () => {
    expect(branchWebUrl({ url: 'https://github.com/a/b' }, 'feat/løgin#1')).toBe('https://github.com/a/b/tree/feat/l%C3%B8gin%231');
  });
});
