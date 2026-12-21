import { describe, expect, it } from 'vitest';
import { rehypeSessionNames } from './sessionNames.ts';

const jobs = [
  { id: 'job-a', title: 'Get dev green', startedAt: 1 },
  { id: 'job-b', title: 'Fix login', startedAt: 2 },
];
const text = (value: string) => ({ type: 'text', value });
const run = (children: object[]) => {
  const tree = { type: 'root', children } as never;
  rehypeSessionNames({ jobs })(tree);
  return (tree as { children: object[] }).children;
};

describe('sessions named in a message', () => {
  it('wraps each name with its session, and keeps the words around it', () => {
    expect(run([{ type: 'element', tagName: 'p', children: [text('I started Get dev green and Fix login.')] }])).toEqual([
      {
        type: 'element',
        tagName: 'p',
        children: [
          text('I started '),
          { type: 'element', tagName: 'span', properties: { dataSessionJob: 'job-a' }, children: [text('Get dev green')] },
          text(' and '),
          { type: 'element', tagName: 'span', properties: { dataSessionJob: 'job-b' }, children: [text('Fix login')] },
          text('.'),
        ],
      },
    ]);
  });

  it('leaves names in code and links alone', () => {
    const code = { type: 'element', tagName: 'code', children: [text('Fix login')] };
    const link = { type: 'element', tagName: 'a', children: [text('Fix login')] };
    expect(run([code, link])).toEqual([code, link]);
  });
});
