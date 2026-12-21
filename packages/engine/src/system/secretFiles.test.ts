import { describe, expect, it } from 'vitest';
import { holdsPrivateKey, usuallySecret } from './secretFiles.ts';

describe('usuallySecret', () => {
  it.each([
    '.env', 'apps/web/.env.local', '.ENV', '.env.', 'prod.env', '.envrc', '.dev.vars',
    'id_rsa', 'keys/id_ed25519', 'server.pem', 'tls/Server.KEY', 'cert.p12', 'app.jks',
    'credentials', 'credentials.json', '.credentials.json', 'google-credentials.json', 'config/secrets.yml', 'secrets.prod.yaml', 'credentials.yml.enc',
    'client_secret_123.json', 'serviceAccountKey.json', 'service-account.json', 'auth.json', 'terraform.tfvars', 'terraform.tfstate.backup',
    '.npmrc', '.netrc', '.git-credentials', '.htpasswd', '.zsh_history', '.docker/config.json',
    '.git/config', 'sub/.git/HEAD', '.GIT/config', '.git', '.ssh/config', '.aws/notes.md', 'web\\.env', '.kube\\config',
  ])('refuses %s', (path) => expect(usuallySecret(path)).toBe(true));

  it.each([
    '.env.example', '.env.production.sample', '.env.template', 'credentials.example.json', 'secrets.dist.yaml',
    'README.md', 'src/credentials.ts', 'docs/secrets.md', 'secretary.csv', 'src/environment.ts', 'id_ed25519.pub', 'keyboard.ts', '.gitignore', '.github/workflows/check.yml',
    'coach/workouts/2026-W51-zo-rollen-z2-75min.zwo', '.docker/Dockerfile', '.claude/settings.json',
  ])('lets %s through', (path) => expect(usuallySecret(path)).toBe(false));

  it('answers fast for a very long name', () => {
    const started = performance.now();
    usuallySecret(`${'secret-a.'.repeat(450)}!`);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('holdsPrivateKey', () => {
  it('finds one by the start of the file, whatever its name', () => {
    for (const kind of ['', 'RSA ', 'OPENSSH ', 'ENCRYPTED ']) expect(holdsPrivateKey(`-----BEGIN ${kind}PRIVATE KEY-----\nMII`)).toBe(true);
    expect(holdsPrivateKey('-----BEGIN PGP PRIVATE KEY BLOCK-----')).toBe(true);
    expect(holdsPrivateKey('PuTTY-User-Key-File-3: ssh-ed25519')).toBe(true);
    expect(holdsPrivateKey('-----BEGIN CERTIFICATE-----')).toBe(false);
    expect(holdsPrivateKey('<workout_file></workout_file>')).toBe(false);
  });
});
