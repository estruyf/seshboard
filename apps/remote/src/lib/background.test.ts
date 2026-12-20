import { describe, expect, it } from 'vitest';
import { backgroundKind, backgroundLine, backgroundSummary, inBackground, doneQuestion } from './background.ts';

const task = (type: string) => ({ type });

describe('backgroundSummary', () => {
  it('names commands and agents, and counts a mix as tasks', () => {
    expect(backgroundSummary([task('local_bash')])).toBe('1 background command');
    expect(backgroundSummary([task('local_agent'), task('remote_agent')])).toBe('2 background agents');
    expect(backgroundSummary([task('local_bash'), task('local_agent')])).toBe('2 background tasks');
    expect(backgroundKind('something_new')).toBe('other');
  });
});

describe('inBackground', () => {
  it('is true while a task runs after the turn, also unread, and never while Claude works or waits', () => {
    const running = [{ taskId: 'b1', type: 'local_bash', description: 'gh run watch', startedAt: 1 }];
    expect(inBackground({ status: 'background', background: running })).toBe(true);
    expect(inBackground({ status: 'unread', background: running })).toBe(true);
    expect(inBackground({ status: 'unread', background: [] })).toBe(false);
    expect(inBackground({ status: 'working', background: running })).toBe(false);
    expect(inBackground({ status: 'needs-you', background: running })).toBe(false);
    // An older Seshboard sends no list, only the status.
    expect(inBackground({ status: 'background' })).toBe(true);
    expect(inBackground(null)).toBe(false);
  });

  it('says what runs when the computer says', () => {
    expect(backgroundLine([task('local_bash')])).toBe('1 background command running');
    expect(backgroundLine(undefined)).toBe('Running in the background');
  });
});

describe('doneQuestion', () => {
  it('asks for a session that works, waits for you or runs tasks, and not for an idle one', () => {
    expect(doneQuestion({ title: 'Fix login', status: 'working', permissionMode: 'default' })).toBe('Stop it and mark it done? “Fix login” is still working. It is stopped first, then moved to Done.');
    expect(doneQuestion({ title: 'Fix login', status: 'needs-you', permissionMode: 'default' })).toContain('is waiting for you');
    expect(doneQuestion({ title: 'Fix login', status: 'idle', permissionMode: 'default', background: [{ taskId: 't', type: 'shell' } as never] })).toContain('running tasks in the background');
    expect(doneQuestion({ title: 'Fix login', status: 'background', permissionMode: 'default' })).toContain('running tasks in the background');
    expect(doneQuestion({ title: 'Fix login', status: 'working', permissionMode: null })).toBe('Mark it done while it works? “Fix login” is still working in another app. It keeps running there after you mark it done.');
    expect(doneQuestion({ title: 'x'.repeat(61), status: 'working', permissionMode: 'default' })).toContain(`“${'x'.repeat(59)}…”`);
    expect(doneQuestion({ title: 'x'.repeat(60), status: 'working', permissionMode: 'default' })).toContain(`“${'x'.repeat(60)}”`);
    expect(doneQuestion({ title: 'Fix login', status: 'idle', permissionMode: null })).toBeNull();
    expect(doneQuestion(null)).toBeNull();
  });
});
