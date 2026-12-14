import { describe, expect, it } from 'vitest';
import { readRange, toolStepLabel } from './toolSteps.ts';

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
