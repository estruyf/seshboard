import { describe, expect, it } from 'vitest';
import { isMergeableJson, mergeJson, mergeJsonText, sameItemFiles, sameJsonText } from './jsonMerge.ts';

describe('mergeJson', () => {
  it('takes a key changed on one side only, and removes a key removed on one side only', () => {
    const base = { model: 'opus', theme: 'dark', old: 1 };
    expect(mergeJson(base, { model: 'sonnet', theme: 'dark', old: 1 }, { model: 'opus', theme: 'light' }, false)).toEqual({ model: 'sonnet', theme: 'light' });
  });

  it('gives a key changed on both sides to the newer file', () => {
    const base = { model: 'opus' };
    expect(mergeJson(base, { model: 'sonnet' }, { model: 'haiku' }, true)).toEqual({ model: 'sonnet' });
    expect(mergeJson(base, { model: 'sonnet' }, { model: 'haiku' }, false)).toEqual({ model: 'haiku' });
  });

  it('merges nested objects and permission lists as sets', () => {
    const base = { permissions: { allow: ['Bash(npm test:*)', 'Read'], deny: ['Bash(rm:*)'] }, env: { A: '1' } };
    const local = { permissions: { allow: ['Bash(npm test:*)', 'Read', 'Bash(git status)'], deny: ['Bash(rm:*)'] }, env: { A: '1', B: '2' } };
    const remote = { permissions: { allow: ['Bash(npm test:*)', 'WebFetch'], deny: ['Bash(rm:*)', 'Bash(curl:*)'] }, env: { A: '3' } };
    expect(mergeJson(base, local, remote, false)).toEqual({
      // Read was removed over there; each side's addition kept.
      permissions: { allow: ['Bash(npm test:*)', 'Bash(git status)', 'WebFetch'], deny: ['Bash(rm:*)', 'Bash(curl:*)'] },
      env: { A: '3', B: '2' },
    });
  });

  it('without a base, keeps both sides: keys on one side, joined lists, the newer value where both differ', () => {
    const local = { permissions: { allow: ['Read', 'Edit'] }, model: 'opus', hooks: [{ command: 'a' }] };
    const remote = { permissions: { allow: ['Read', 'WebFetch'] }, mcpServers: { github: { command: 'gh' } }, model: 'sonnet', hooks: [{ command: 'b' }] };
    expect(mergeJson(undefined, local, remote, true)).toEqual({
      permissions: { allow: ['Read', 'Edit', 'WebFetch'] },
      model: 'opus',
      hooks: [{ command: 'a' }],
      mcpServers: { github: { command: 'gh' } },
    });
  });

  it('keeps an edit over a removal of the same key', () => {
    expect(mergeJson({ a: 1, b: 1 }, { a: 2, b: 1 }, { b: 1 }, false)).toEqual({ a: 2, b: 1 });
  });

  it('writes merged JSON as the sync writes settings, keeps a side as it is when nothing else changed, and gives up on text that is not JSON', () => {
    expect(mergeJsonText('{"a":1}', '{"a":1,"b":2}', '{"a":1,"c":3}', false)).toBe('{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n');
    expect(mergeJsonText('{"a":1}', '{"a":1}', '{ "a": 2 }', false)).toBe('{ "a": 2 }');
    expect(mergeJsonText(null, '{', '{}', true)).toBeNull();
  });

  it('merges only the JSON settings files of Claude Code and Copilot', () => {
    expect(isMergeableJson('claude/personal/settings.json')).toBe(true);
    expect(isMergeableJson('copilot/work/settings.json')).toBe(true);
    expect(isMergeableJson('copilot/work/mcp-config.json')).toBe(true);
    expect(isMergeableJson('codex/codex/config.toml')).toBe(false);
    expect(isMergeableJson('claude/personal/CLAUDE.md')).toBe(false);
    expect(isMergeableJson('seshboard/preferences')).toBe(false);
  });
});

describe('the same JSON in another format', () => {
  it('ignores key order, spacing and the final newline, never array order', () => {
    expect(sameJsonText('{"a":1,"b":{"c":[1,2]}}', '{\n\t"b": { "c": [1, 2] },\n\t"a": 1\n}\n')).toBe(true);
    expect(sameJsonText('{"a":[1,2]}', '{"a":[2,1]}')).toBe(false);
    expect(sameJsonText('{"a":1}', 'not json')).toBe(false);
  });

  it('compares an item file by file, JSON files once parsed', () => {
    expect(sameItemFiles({ 'settings.json': '{"a":1,"b":2}' }, { 'settings.json': '{\n  "b": 2,\n  "a": 1\n}\n' })).toBe(true);
    expect(sameItemFiles({ 'a.md': '# A' }, { 'a.md': '# A\n' })).toBe(false);
    expect(sameItemFiles({ 'settings.json': '{}' }, { 'settings.json': '{}', 'other.json': '{}' })).toBe(false);
  });

  it('a merge of the same settings in another order keeps this side’s text as it is', () => {
    const local = '{\n  "model": "opus",\n  "env": { "A": "1" }\n}\n';
    expect(mergeJsonText('{"model":"sonnet"}', local, '{"env":{"A":"1"},"model":"opus"}', false)).toBe(local);
  });

  it('merges Claude Code’s plugin marketplaces too', () => {
    expect(isMergeableJson('claude/personal/plugins/marketplaces')).toBe(true);
  });
});
