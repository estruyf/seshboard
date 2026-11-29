import { describe, expect, it } from 'vitest';
import { findSecretHits, findSecrets } from './secrets.ts';

describe('findSecrets', () => {
  it('finds a secret written out', () => {
    expect(findSecrets('password: hunter2hunter')).toEqual(['a password or token']);
    expect(findSecrets('DB_PASSWORD=s3cr3t-Value')).toEqual(['a password or token']);
    expect(findSecrets('"apiKey": "q8Zx41LmPp"')).toEqual(['a password or token']);
    expect(findSecrets('postgres://admin:Tr0ub4dor@db.internal/app')).toEqual(['credentials in a URL']);
    expect(findSecrets('token ghp_abcdefghijklmnopqrstuvwxyz0123456789')).toEqual(['a GitHub token']);
  });

  it('leaves out code that reads a secret from elsewhere', () => {
    for (const line of [
      'apiKey: process.env.OPENAI_API_KEY',
      'secret: this.env.EMAIL_SECRET  // Signs headers',
      'api_key=os.environ.get("KEY")',
      'apiKey = config.requireSecret("key")',
      "data={'secret': os.environ['TURNSTILE_SECRET'],",
      'secret: TURNSTILE_SECRET,',
      'print(json.dumps({"secret":secret}))',
      'API_KEY: string;',
      'async function sign(data: string, secret: string): Promise<string> {',
      'postgres://${config.username}:${config.password}@host',
      'secret: ${{ secrets.TOKEN }}',
    ]) expect(findSecrets(line), line).toEqual([]);
  });

  it('leaves out stand-ins and prose', () => {
    for (const line of [
      "apiKey = 'sk_live_abc123'",
      "secret: 'YOUR_SECRET_KEY',",
      '"vars": { "API_KEY": "dev-key" },',
      '--user=dbuser --password=dbpass --database=prod',
      'pdftk in.pdf output out.pdf user_pw password=mypassword',
      'postgres://user:pass@host:5432/db',
      'Password: [optional]',
      '// Set secret: wrangler secret put CALLS_APP_SECRET',
      'echo "fetch-secret: unknown arg $1"',
      'Secret: `1x0000000000000000000000000000000AA`',
    ]) expect(findSecrets(line), line).toEqual([]);
  });

  it('says where each hit is, with the value hidden', () => {
    const hits = findSecretHits('# Notes\n\npassword: hunter2hunter\n');
    expect(hits).toEqual([{ label: 'a password or token', line: 3, excerpt: 'password: hunt•••' }]);
  });
});
