import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

// Windows may name the temp folder by its short 8.3 name (C:\Users\RUNNER~1\…, as GitHub's runners do), while git,
// PowerShell and the shell report the same folder by its long name. Tests compare the folders they make with what
// those print, so every test, and every process it starts, uses the long name.
if (process.platform === 'win32') {
  const temp = realpathSync.native(tmpdir());
  process.env.TEMP = temp;
  process.env.TMP = temp;
}

// Git in tests never reads the developer's own git config: a global `core.hooksPath`, commit signing or another
// default branch there broke git tests on one machine and not on CI. Every test, and every git it starts, reads
// vitest.gitconfig as its global config instead (an identity for the commits tests make, signing off), and no system one.
process.env.GIT_CONFIG_GLOBAL = fileURLToPath(new URL('./vitest.gitconfig', import.meta.url));
process.env.GIT_CONFIG_NOSYSTEM = '1';
