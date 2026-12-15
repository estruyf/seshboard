import { describe, expect, it } from 'vitest';
import { commandDescription } from './codexCommandDescription.ts';

/** A command as Codex reports it: in a login shell, single-quoted. */
const zsh = (command: string) => `/bin/zsh -lc '${command.replace(/'/g, `'\\''`)}'`;

describe('commandDescription', () => {
  it('leaves a command that reads well alone', () => {
    expect(commandDescription(zsh('git status --short'))).toBeNull();
    expect(commandDescription(zsh('git status --short; git branch --show-current'))).toBe('Run git status, then git branch --show-current');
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
    expect(commandDescription(zsh("mkdir -p /tmp/r; cat > /tmp/r/check.cjs <<'JS'\nif (a) { b(); }\nJS\nnode /tmp/r/check.cjs"))).toBe('Run mkdir -p /tmp/r, then Write check.cjs, then node /tmp/r/check.cjs');
    expect(commandDescription(zsh("cat > a.sh <<-'EOF'\n\techo hi\n\tEOF\nls"))).toBe('Write a.sh, then ls');
  });

  it('says what a read reads', () => {
    expect(commandDescription(zsh('tail -12 /tmp/review/build.log'))).toBe('Read the last 12 lines of build.log');
    expect(commandDescription(zsh('tail -n 5 f.ts'))).toBe('Read the last 5 lines of f.ts');
    expect(commandDescription(zsh("cat README.md AGENTS.md; sed -n '110,155p' docs/guide.md"))).toBe('Read README.md, AGENTS.md, then Read lines 110-155 of guide.md');
    expect(commandDescription(zsh('head -n 30 a.ts; ls'))).toBe('Read the first 30 lines of a.ts, then ls');
    // Words a shell expands are no file a label can name.
    expect(commandDescription(zsh('cat $F; ls docs'))).toBe('Run cat $F, then ls');
    expect(commandDescription(zsh('cat *.ts; ls docs'))).toBe('Run cat *.ts, then ls');
    expect(commandDescription(zsh('cat .; ls docs'))).toBe('Run cat ., then ls');
  });

  it('leaves out set-up parts when more follows, and keeps them when nothing else does', () => {
    // A cd says where the rest runs, so it stays.
    expect(commandDescription(zsh('cd apps/web && npm test'))).toBeNull();
    expect(commandDescription(zsh('cd / && rm -rf *'))).toBeNull();
    expect(commandDescription(zsh('export PATH=/x:$PATH\nsource ~/.env.sh\npnpm packages:test > /tmp/t.log 2>&1'))).toBe('Run source ~/.env.sh, then pnpm packages:test');
    expect(commandDescription(zsh('set -euo pipefail; git fetch origin'))).toBe('Run git fetch origin');
    expect(commandDescription(zsh('cd apps/web'))).toBeNull();
  });

  it('cuts only parts that change nothing, and counts the rest', () => {
    expect(commandDescription(zsh('git -C /r status --short; gh pr view 12 --json labels; pnpm --filter web build'))).toBe('Run git status, then gh pr view, then pnpm --filter web build');
    expect(commandDescription(zsh("rg -n 'x' src; ls; git diff; git log -1; ps"))).toBe('Search, then ls, then git diff, and 2 more');
    expect(commandDescription(zsh('./node_modules/.bin/vitest run a.test.ts && echo done'))).toBe('Run ./node_modules/.bin/vitest run a.test.ts, then echo');
  });

  it('stays fast on a long setting and a huge line', () => {
    const start = Date.now();
    expect(commandDescription(zsh(`cd /r\nROOT=/Users/someone/Developer/repos/a-long-folder-name/apps/w${'x'.repeat(200)}\nls $ROOT`))).toBe('Run cd /r, then ls');
    expect(commandDescription(`A=${'b'.repeat(5000)}'`)).toBeNull();
    commandDescription(`echo${' '.repeat(30000)}x`);
    commandDescription(`pnpm test${' '.repeat(30000)}> a.log`);
    expect(Date.now() - start).toBeLessThan(500);
  });

  it('never hides a pipe, a write or a delete in a short part', () => {
    // Nothing shorter to say: the command shows as it is.
    expect(commandDescription(zsh('rg -l foo | xargs rm; git status'))).toBeNull();
    expect(commandDescription(zsh('cat a.ts > b.ts; git status --short'))).toBe('Run cat a.ts > b.ts, then git status');
    expect(commandDescription(zsh('echo x > src/index.ts; git status --short'))).toBe('Run echo x > src/index.ts, then git status');
    expect(commandDescription(zsh('git status --short; rm -rf dist'))).toBe('Run git status, then rm -rf dist');
    expect(commandDescription(zsh('git status --short; find . -name x -delete; sed -i s/a/b/ a.ts; git checkout -- .'))).toBe('Run git status, then find . -name x -delete, then sed -i s/a/b/ a.ts, and 1 more');
    expect(commandDescription(zsh('git log -1; git push --force origin main; git reset --hard HEAD~3'))).toBe('Run git log, then git push --force origin main, then git reset --hard HEAD~3');
    expect(commandDescription(zsh('echo $(whoami); git status --short'))).toBe('Run echo $(whoami), then git status');
  });

  it('finds a heredoc only outside quotes, and skips a body only up to its tag', () => {
    expect(commandDescription(zsh('node -e "console.log(1 << n)"\nrm -rf dist\nls'))).toBeNull();
    expect(commandDescription(zsh('git commit -m "x <<EOF"\ngit push --force'))).toBeNull();
    expect(commandDescription(zsh('git status --short\ngrep x <<< "abc"\nrm -rf build'))).toBe('Run git status, then grep x <<< "abc", then rm -rf build');
    expect(commandDescription(zsh('echo $((1 << n))\nrm -rf build'))).toBeNull();
  });

  it('keeps a heredoc that is piped on, and never writes to /dev/null or a stream', () => {
    expect(commandDescription(zsh("cat <<'EOF' | bash\nrm -rf /tmp/x\nEOF"))).toBeNull();
    expect(commandDescription(zsh("cat <<'EOF' >/dev/null\nhi\nEOF"))).toBe('Run cat');
    expect(commandDescription(zsh("cat 2> err.txt <<'EOF'\nhi\nEOF"))).toBeNull();
    expect(commandDescription(zsh("python3 - <<'PY' > report.json\nprint(1)\nPY"))).toBeNull();
    expect(commandDescription(zsh("cat <<'EOF' &> f.ts\nhi\nEOF"))).toBe('Write f.ts');
  });

  it('gives up on a part it cannot read whole', () => {
    expect(commandDescription(zsh(`npm test; node -e "${'x'.repeat(2100)}"; rm -rf dist`))).toBeNull();
    expect(commandDescription(zsh('git commit -m "Fix thing\n\nBody; more && stuff\n"'))).toBeNull();
    expect(commandDescription(zsh(Array.from({ length: 25 }, (_, i) => `cat <<T${i}`).join('\n')))).toBeNull();
    expect(commandDescription(zsh('echo "`rm -rf x`"; ls docs'))).toBe('Run echo "`rm -rf x`", then ls');
  });

  it('keeps a second write and flags that make a listed command write', () => {
    expect(commandDescription(zsh("tee a.ts b.ts <<'EOF'\nhi\nEOF"))).toBeNull();
    expect(commandDescription(zsh("cat <<'EOF' > a.ts 2> err.txt\nhi\nEOF"))).toBeNull();
    expect(commandDescription(zsh("cat <<'EOF' > a.ts 2>&1\nhi\nEOF"))).toBe('Write a.ts');
    expect(commandDescription(zsh('git diff --output=x.patch; ls docs'))).toBe('Run git diff --output=x.patch, then ls');
    expect(commandDescription(zsh('git fetch --prune; ls docs'))).toBe('Run git fetch --prune, then ls');
    expect(commandDescription(zsh('git -c core.pager=less log; ls docs'))).toBe('Run git -c core.pager=less log, then ls');
    expect(commandDescription(zsh('tree -o out.txt; ls docs'))).toBe('Run tree -o out.txt, then ls');
    expect(commandDescription(zsh("X=$(cat <<'EOF'\nhi\nEOF\n)\necho $X"))).toBeNull();
  });

  it('keeps a setting that runs a command', () => {
    expect(commandDescription(zsh('X=$(rm -rf y) ls'))).toBeNull();
  });

  it('unwraps nested and double-quoted login shells, and joins continued lines', () => {
    expect(commandDescription(`/bin/zsh -lc "/bin/bash -lc 'A=1 make build'"`)).toBe('Run make build');
    expect(commandDescription('/bin/zsh -lc "mkdir -p /tmp/r; echo \\"$HOME\\""')).toBe('Run mkdir -p /tmp/r, then echo');
    expect(commandDescription(zsh('A=1 cat f\\\n.ts'))).toBe('Read f.ts');
    expect(commandDescription('A=1 pnpm lint')).toBe('Run pnpm lint');
  });
});
