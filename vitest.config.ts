import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'website/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    // On Windows, the temp folder by its long name (see the file).
    setupFiles: ['./vitest.setup.ts'],
    // Many tests run real git. Vitest's own 5s is enough on an idle Mac, but with the Mac busy (builds, other agents) a
    // test that takes 1-2s took up to 15s, and some thirty ran into it at once. Windows starts git and PowerShell far
    // slower still, and now and then a CI runner there holds up one process for half a minute (a plain `git commit` in a
    // new repository took 33s, then went through). A hang still fails, only later.
    testTimeout: process.platform === 'win32' ? 120_000 : 30_000,
    hookTimeout: process.platform === 'win32' ? 120_000 : 30_000,
    // The theme tests read styles.css (`?raw`) to check Demo Time against it.
    css: { include: [/styles\.css/] },
  },
});
