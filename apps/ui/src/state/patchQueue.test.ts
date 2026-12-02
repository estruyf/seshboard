import { describe, expect, it } from 'vitest';
import { createPatchQueue } from './patchQueue.ts';

interface Form {
  a: number;
  b: { x: number; y: number };
}

/** A send that answers when told to, in the order it was called. */
function slowSend() {
  const sent: Array<Partial<Form>> = [];
  const answers: Array<() => void> = [];
  const send = (patch: Partial<Form>) => {
    sent.push(patch);
    return new Promise<void>((resolve) => answers.push(resolve));
  };
  return { send, sent, answer: async () => (answers.shift()?.(), await new Promise((r) => setTimeout(r, 0))) };
}

describe('a patch queue', () => {
  it('keeps changes locally until every save has answered, and sends them in order', async () => {
    const { send, sent, answer } = slowSend();
    const shown: Array<Partial<Form>> = [];
    const queue = createPatchQueue<Form>(send, (l) => shown.push(l), () => {});
    queue.push({ a: 1 });
    // The second change is built from the first one, not from what is stored.
    queue.push({ b: { x: 1, y: 2 } });
    queue.push({ b: { ...queue.local().b!, y: 3 } });
    expect(queue.local()).toEqual({ a: 1, b: { x: 1, y: 3 } });
    await Promise.resolve();
    // Only the first save is out: the others wait for it.
    expect(sent).toEqual([{ a: 1 }]);
    await answer();
    expect(sent).toEqual([{ a: 1 }, { b: { x: 1, y: 2 } }]);
    await answer();
    expect(queue.local()).toEqual({ a: 1, b: { x: 1, y: 3 } });
    await answer();
    expect(sent.at(-1)).toEqual({ b: { x: 1, y: 3 } });
    expect(queue.local()).toEqual({});
    expect(shown.at(-1)).toEqual({});
  });

  it('reports a save that fails and goes on with the next', async () => {
    const errors: unknown[] = [];
    const sent: Array<Partial<Form>> = [];
    const queue = createPatchQueue<Form>(
      (patch) => {
        sent.push(patch);
        return sent.length === 1 ? Promise.reject(new Error('no')) : Promise.resolve();
      },
      () => {},
      (e) => errors.push(e),
    );
    queue.push({ a: 1 });
    queue.push({ a: 2 });
    await new Promise((r) => setTimeout(r, 0));
    expect(errors).toHaveLength(1);
    expect(sent).toEqual([{ a: 1 }, { a: 2 }]);
    expect(queue.local()).toEqual({});
  });
});
