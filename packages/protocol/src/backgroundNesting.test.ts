import { describe, expect, it } from 'vitest';
import { nestedTasks } from './backgroundNesting.ts';

describe('nestedTasks', () => {
  it('puts the commands an agent started under that agent', () => {
    const t = (taskId: string, parentTaskId?: string) => ({ taskId, ...(parentTaskId ? { parentTaskId } : {}) });
    const order = (tasks: Array<{ taskId: string; parentTaskId?: string }>) => nestedTasks(tasks).map(({ task, depth }) => `${task.taskId}:${depth}`);
    expect(order([t('a1'), t('a2'), t('b1', 'a1'), t('b2', 'a2'), t('b3')])).toEqual(['a1:0', 'b1:1', 'a2:0', 'b2:1', 'b3:0']);
    // An agent that is gone from the list: its command stays at the top level.
    expect(order([t('b1', 'gone'), t('a1')])).toEqual(['b1:0', 'a1:0']);
    // A loop does not hide or repeat a task.
    expect(order([t('x', 'y'), t('y', 'x')])).toEqual(['x:0', 'y:1']);
  });
});
