import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { lastCustomTitle } from './customTitle.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function transcript(lines: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-title-'));
  dirs.push(dir);
  const path = join(dir, 's.jsonl');
  writeFileSync(path, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  return path;
}

describe('lastCustomTitle', () => {
  it('finds the last title given, past the AI titles after it', () => {
    const path = transcript([{ type: 'user' }, { type: 'custom-title', customTitle: 'First' }, { type: 'custom-title', customTitle: 'R1 Mac child' }, { type: 'ai-title', aiTitle: 'List links greeting' }, { type: 'assistant' }, { type: 'ai-title', aiTitle: 'List links greeting' }]);
    expect(lastCustomTitle(path)).toBe('R1 Mac child');
  });

  it('skips a broken line, and is null without a title or a file', () => {
    expect(lastCustomTitle(transcript([{ type: 'custom-title', customTitle: 'Kept' }, '{"type":"custom-title","customTitle":']))).toBe('Kept');
    expect(lastCustomTitle(transcript([{ type: 'ai-title', aiTitle: 'Only AI' }]))).toBeNull();
    expect(lastCustomTitle('/nowhere/s.jsonl')).toBeNull();
  });
});
