import { describe, expect, it } from 'vitest';
import { commandDescription } from './codexCommandDescription.ts';

/** A command as Codex reports it: in a login shell, single-quoted. */
const zsh = (command: string) => `/bin/zsh -lc '${command.replace(/'/g, `'\\''`)}'`;

describe('commandDescription', () => {
  it('leaves a command that reads well alone', () => {
    expect(commandDescription(zsh('git status --short'))).toBeNull();
    expect(commandDescription(zsh('git status --short; git branch --show-current'))).toBe('Run git status, then git branch');
    expect(commandDescription(zsh('cat f.ts | grep x'))).toBeNull();
    expect(commandDescription('')).toBeNull();
  });

  it('drops settings in front, also after env, and noise redirects at the end', () => {
    expect(commandDescription(zsh('COREPACK_HOME=/tmp/c XDG_CACHE_HOME="/tmp/a b" pnpm biome:lint'))).toBe('Run pnpm biome:lint');
    expect(commandDescription(zsh('env CI=1 npm test'))).toBe('Run npm test');
    expect(commandDescription(zsh('pnpm install --frozen-lockfile > /tmp/install.log 2>&1'))).toBe('Run pnpm install --frozen-lockfile');
    expect(commandDescription(zsh('make 2>/dev/null'))).toBe('Run make');
    // A redirect to any other file writes it, so it stays.
    expect(commandDescription(zsh('cat f.ts > g.ts'))).toBeNull();
    expect(commandDescription(zsh('jq . a.json > b.json'))).toBeNull();
  });

  it('says what a heredoc is for', () => {
    expect(commandDescription(zsh("cat > /tmp/review/bundle.cjs <<'JS'\nconst fs = require('fs');\nJS"))).toBe('Write bundle.cjs');
    expect(commandDescription(zsh("cat <<'EOF' > notes.md\nhi\nEOF"))).toBe('Write notes.md');
    expect(commandDescription(zsh("cat >> log.md <<'EOF'\nhi\nEOF"))).toBe('Append to log.md');
    expect(commandDescription(zsh("tee -a out.txt <<'EOF'\nhi\nEOF"))).toBe('Append to out.txt');
    expect(commandDescription(zsh("python - <<'PY'\nimport re\nPY"))).toBe('Run a Python script');
    expect(commandDescription(zsh("python3 <<'PY'\nprint(1)\nPY"))).toBe('Run a Python script');
    expect(commandDescription(zsh("node --input-type=module <<'JS'\nconsole.log(1)\nJS"))).toBe('Run a Node script');
    expect(commandDescription(zsh("psql -d app <<'SQL'\nselect 1;\nSQL"))).toBe('Run a SQL script');
    expect(commandDescription(zsh("wc -l <<'EOF'\na\nEOF"))).toBe('Run wc -l');
  });

  it('skips a heredoc body, so its lines are never parts', () => {
    expect(commandDescription(zsh("mkdir -p /tmp/r; cat > /tmp/r/check.cjs <<'JS'\nif (a) { b(); }\nJS\nnode /tmp/r/check.cjs"))).toBe('Run mkdir, then Write check.cjs, then node');
    expect(commandDescription(zsh("cat > a.sh <<-'EOF'\n\techo hi\n\tEOF\nls"))).toBe('Write a.sh, then ls');
  });

  it('says what a read reads', () => {
    expect(commandDescription(zsh('tail -12 /tmp/review/build.log'))).toBe('Read the last 12 lines of build.log');
    expect(commandDescription(zsh('tail -n 5 f.ts'))).toBe('Read the last 5 lines of f.ts');
    expect(commandDescription(zsh("cat README.md AGENTS.md; sed -n '110,155p' docs/guide.md"))).toBe('Read README.md, AGENTS.md, then Read lines 110-155 of guide.md');
    expect(commandDescription(zsh('head -n 30 a.ts; ls'))).toBe('Read the first 30 lines of a.ts, then ls');
    // Words a shell expands are no file a label can name.
    expect(commandDescription(zsh('cat $F; ls'))).toBe('Run cat, then ls');
    expect(commandDescription(zsh('cat *.ts; ls'))).toBe('Run cat, then ls');
    expect(commandDescription(zsh('cat .; ls'))).toBe('Run cat, then ls');
  });

  it('leaves out set-up parts when more follows, and keeps them when nothing else does', () => {
    expect(commandDescription(zsh('cd apps/web && npm test'))).toBe('Run npm test');
    expect(commandDescription(zsh('export PATH=/x:$PATH\nsource ~/.env.sh\npnpm packages:test > /tmp/t.log 2>&1'))).toBe('Run pnpm packages:test');
    expect(commandDescription(zsh('set -euo pipefail; git fetch origin'))).toBe('Run git fetch origin');
    expect(commandDescription(zsh('cd apps/web'))).toBeNull();
  });

  it('names each of several parts by its program and subcommands, and counts the rest', () => {
    expect(commandDescription(zsh('git -C /r status --short; gh pr view 12 --json labels; pnpm --filter web build'))).toBe('Run git status, then gh pr view, then pnpm build');
    expect(commandDescription(zsh("rg -n 'x' src; ls; git diff; git log -1; ps"))).toBe('Search, then ls, then git diff, and 2 more');
    expect(commandDescription(zsh('./node_modules/.bin/vitest run a.test.ts && echo done'))).toBe('Run vitest run, then echo done');
  });

  it('unwraps nested and double-quoted login shells, and joins continued lines', () => {
    expect(commandDescription(`/bin/zsh -lc "/bin/bash -lc 'A=1 make build'"`)).toBe('Run make build');
    expect(commandDescription('/bin/zsh -lc "mkdir -p /tmp/r; echo \\"$HOME\\""')).toBe('Run mkdir, then echo');
    expect(commandDescription(zsh('A=1 cat f\\\n.ts'))).toBe('Read f.ts');
    expect(commandDescription('A=1 pnpm lint')).toBe('Run pnpm lint');
  });
});
