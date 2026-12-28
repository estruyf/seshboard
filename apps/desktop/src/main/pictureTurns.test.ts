import { describe, expect, it } from 'vitest';
import { PictureTurns, type Turn } from './pictureTurns.ts';

/** Calls that end when told, and the order in which they started. */
function calls() {
  const turns = new PictureTurns();
  const started: string[] = [];
  const start = (name: string, turn: Turn, sessionId = 's1') => {
    let end = (_failed?: Error) => {};
    const held = new Promise<string>((resolve, reject) => (end = (failed) => (failed ? reject(failed) : resolve(name))));
    const done = turns.take(sessionId, turn, () => {
      started.push(name);
      return held;
    });
    return { done, end };
  };
  return { turns, started, start, soon: () => new Promise((resolve) => setTimeout(resolve, 0)) };
}

describe('PictureTurns', () => {
  it('lets a click and a script wait for the picture under way, and goes on when it fails', async () => {
    const { started, start, soon } = calls();
    const shot = start('shot', 'picture');
    const click = start('click', 'action');
    const script = start('script', 'script');
    await soon();
    expect(started).toEqual(['shot']);
    shot.end(new Error('gone'));
    await expect(shot.done).rejects.toThrow('gone');
    await soon();
    expect(started).toEqual(['shot', 'click', 'script']);
    click.end();
    script.end();
    expect(await click.done).toBe('click');
  });

  it('says whether a click is under way in that session', async () => {
    const { turns, start } = calls();
    start('script', 'script');
    start('shot', 'picture', 's2');
    expect([turns.acting('s1'), turns.acting('s2')]).toEqual([false, false]);
    const click = start('click', 'action');
    expect([turns.acting('s1'), turns.acting('s2')]).toEqual([true, false]);
    click.end();
    await click.done;
    expect(turns.acting('s1')).toBe(false);
  });

  it('lets a picture wait for a click, not for a script', async () => {
    const { started, start, soon } = calls();
    start('script', 'script');
    const click = start('click', 'action');
    start('shot', 'picture');
    await soon();
    expect(started).toEqual(['script', 'click']);
    click.end();
    await soon();
    expect(started).toEqual(['script', 'click', 'shot']);
  });

  it('never holds back two pictures, two actions, or another session', async () => {
    const { started, start, soon } = calls();
    start('shot', 'picture');
    start('shot 2', 'picture');
    start('click', 'action', 's2');
    start('key', 'action', 's2');
    await soon();
    expect(started).toEqual(['shot', 'shot 2', 'click', 'key']);
  });
});
