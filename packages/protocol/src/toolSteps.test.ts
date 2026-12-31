import { describe, expect, it } from 'vitest';
import { gerund, readRange, toolStepLabel } from './toolSteps.ts';

describe('toolStepLabel', () => {
  it('words a read with the lines it took, so a part of a file is not a whole one', () => {
    expect(toolStepLabel('Read', { file_path: '/r/a.ts' }, '/r')).toEqual({ past: 'Read a.ts', present: 'Reading a.ts' });
    expect(toolStepLabel('Read', { file_path: '/r/a.ts', offset: 1, limit: 240 }, '/r').past).toBe('Read a.ts (lines 1-240)');
    expect(toolStepLabel('Read', { file_path: '/r/a.ts', offset: 7 }, '/r').present).toBe('Reading a.ts (from line 7)');
    expect(readRange({ limit: 5 })).toBe(' (first 5 lines)');
    expect(readRange({ offset: 0 })).toBe('');
  });

  it('words a listing', () => {
    expect(toolStepLabel('LS', { path: '/r/src' }, '/r')).toEqual({ past: 'List src', present: 'Listing src' });
    expect(toolStepLabel('LS', {}, null).past).toBe('List files');
  });
});

describe('a described step while it runs', () => {
  const present = (description: string) => toolStepLabel('Bash', { description }, null).present;
  const words = (cases: Record<string, string>) => expect(Object.fromEntries(Object.keys(cases).map((text) => [text, present(text)]))).toEqual(cases);
  const asWritten = (texts: string[]) => expect(texts.map(present)).toEqual(texts);

  it('keeps punctuation outside the first word', () => {
    words({
      'Build, install to /Applications': 'Building, installing to /Applications',
      'Build: the desktop app': 'Building: the desktop app',
      'Build; then install the app': 'Building; then installing the app',
      'Build. Install the app': 'Building. Installing the app',
      'Build…': 'Building…',
      '(Build the app)': '(Building the app)',
      '"Build the app"': '"Building the app"',
      'Build/install the app': 'Building/installing the app',
      'Re-run the tests': 'Re-running the tests',
      'Dry-run the migration': 'Dry-running the migration',
    });
    // A quoted or bracketed first word is a name, not what the agent does.
    asWritten(['"Build" step output', '`build` script check', '[Build] step two', 'Build/CI check', 'Pre-commit hook check']);
  });

  it('changes every verb of a list', () => {
    words({
      'Build, install and run the app': 'Building, installing and running the app',
      'Build, lint, and test the UI': 'Building, linting, and testing the UI',
      'Commit and push': 'Committing and pushing',
      'Build the app and run the tests': 'Building the app and running the tests',
      'Fix the bug, update the docs and add a test': 'Fixing the bug, updating the docs and adding a test',
      'Run lint and tests': 'Running lint and tests',
    });
  });

  it('leaves the sentence as written when another verb is not certain', () => {
    asWritten([
      'Build the app and run tests',
      'Check lint and test scripts',
      'Build, package.json and docs',
      'Search for open, close and toggle',
      'Search for "build, run the app" in docs',
      'Add a button to open and close the panel',
      'Check that users can sign in and edit the page',
      'Let the user open the menu and close the panel',
    ]);
  });

  it('leaves names, other languages, paths, commands, numbers and emoji alone', () => {
    asWritten([
      'Test results summary', 'Clean install of dependencies', 'TypeScript check', 'Running the tests',
      'Voer de tests uit', 'Open het bestand', 'Führe die Tests aus', 'Lance les tests', 'テストを実行する',
      '/usr/bin/env check', 'src/build scripts', './build.sh, then test', 'npm test', 'make build', 'find . -name package.json',
      '3 files to check', '🔨 Build, install',
    ]);
    expect(present('run the tests')).toBe('running the tests');
  });

  it('spells the -ing form', () => {
    expect(['Re-run', 'Render', 'Ping', 'Bring', 'Format', 'Debug', 'Reset', 'Running'].map(gerund)).toEqual([
      'Re-running', 'Rendering', 'Pinging', 'Bringing', 'Formatting', 'Debugging', 'Resetting', 'Running',
    ]);
  });
});
