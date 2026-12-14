/**
 * Takes the README screenshots: builds a made-up home folder (scripts/screenshot-demo.ts), runs the
 * built app in it through the screenshot tour (src/main/screenshotTour.ts), and frames the results
 * into docs/screenshots (scripts/screenshot-frame.mjs).
 * Usage: npm run screenshots (builds first). The raw captures stay in .screenshots/ for a look.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDemoWorld, linkClaude } from './screenshot-demo.ts';

const appDir = join(import.meta.dirname, '..');
const rawDir = join(appDir, '.screenshots');
const outDir = join(appDir, '..', '..', 'docs', 'screenshots');
const electron = createRequire(import.meta.url)('electron') as unknown as string;
rmSync(rawDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

function run(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  // Set inside VS Code's terminal, where it would start Electron as plain Node.
  const { ELECTRON_RUN_AS_NODE: _, ...rest } = env;
  const child = spawn(electron, args, { env: rest, stdio: 'inherit' });
  return new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
}

const world = createDemoWorld();
linkClaude(world.home);
console.log(`demo home: ${world.home}`);

// The app's throwaway profile, named here so it can be removed once the app has exited.
const profileDir = mkdtempSync(join(tmpdir(), 'seshboard-shots-profile-'));
let code: number;
try {
  // HOME and CLAUDE_CONFIG_DIR both point into the demo, so neither the app nor Claude Code sees real data.
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: world.home, CLAUDE_CONFIG_DIR: join(world.home, '.claude'), SESHBOARD_SCREENSHOTS_OUT: rawDir, SESHBOARD_DRIVEN_PROFILE: profileDir, ELECTRON_ENABLE_LOGGING: '0' };
  code = await run([appDir], env);
} finally {
  world.stop();
}
if (code !== 0) {
  // The app's profile holds its logs (logs/main.log): a failed tour keeps it to look at.
  console.error(`✗ screenshot tour failed: app exited with code ${code}; app profile kept: ${profileDir}`);
  process.exit(1);
}
try {
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5 });
} catch (error) {
  // On Windows one of Electron's processes can still hold a file in it for a moment: a temp folder left, not a failed tour.
  console.log(`could not remove the app profile ${profileDir}: ${(error as Error).message}`);
}
// Start from an empty folder, so a view dropped from the tour doesn't leave its old picture behind.
for (const name of readdirSync(outDir)) if (name.endsWith('.png')) rmSync(join(outDir, name));
console.log(`framing into ${outDir}`);
if ((await run([join(appDir, 'scripts', 'screenshot-frame.mjs'), rawDir, outDir, '1440'], process.env)) !== 0) process.exit(1);
rmSync(world.home, { recursive: true, force: true });
console.log('✓ screenshots written');
