import { describe, expect, it } from 'vitest';
import { parseCompanionReply, replyExcerpt, writeCompanionReply, type ReplyTarget } from './companionReply.ts';
import { writeSessionUpdate } from './orchestrator.ts';

const job = { sessionId: '8f2c1a', title: 'Fix login redirect' };

describe('companion replies', () => {
  it('writes a head the model reads, the quote and your words', () => {
    const text = writeCompanionReply({ to: { key: 'u-1', who: 'companion', job, excerpt: 'Finished. PR #212 opened, 2 tests added, all green.' }, text: 'Can it also cover the expired-token case?' });
    expect(text).toBe(
      'Replying to your update on "Fix login redirect" (session 8f2c1a): <!-- reply-to key=u-1 job=8f2c1a -->\n> Finished. PR #212 opened, 2 tests added, all green.\n\nCan it also cover the expired-token case?',
    );
  });

  const cases: Array<[string, ReplyTarget]> = [
    ['a quote of yours, about a job', { key: 'u-2', who: 'you', job, excerpt: 'Fix the redirect after login' }],
    ['a quote of yours, without a job', { key: 'u-3', who: 'you', job: null, excerpt: 'What is on today?' }],
    ['a quote of the companion, about a job', { key: 'a-1:0', who: 'companion', job, excerpt: 'Started it in acme-web.' }],
    ['a quote of the companion, without a job', { key: 'a-2:1', who: 'companion', job: null, excerpt: 'Morning. Nothing waits for you.' }],
    ['a title with quotes and brackets', { key: 'u-4', who: 'companion', job: { sessionId: 's-9', title: 'Fix "it" (now)' }, excerpt: 'Done' }],
  ];
  for (const [name, to] of cases) {
    it(`reads back ${name}`, () => {
      expect(parseCompanionReply(writeCompanionReply({ to, text: '  Go on.\n\nAnd add a test.  ' }))).toEqual({ to, text: 'Go on.\n\nAnd add a test.' });
    });
  }

  it('reads back a quote of a session update', () => {
    const update = writeSessionUpdate({ sessionId: job.sessionId, title: job.title, end: 'finished', did: ['Opened PR #212', 'Added 2 tests'], need: null, pr: null });
    const to: ReplyTarget = { key: 'upd-1', who: 'companion', job, excerpt: replyExcerpt(update) };
    const reply = parseCompanionReply(writeCompanionReply({ to, text: 'Ship it' }));
    expect(reply?.to.job).toEqual(job);
    expect(reply?.to.excerpt).toBe(to.excerpt);
    expect(reply?.to.excerpt.length).toBeLessThanOrEqual(200);
  });

  it('puts markdown and newlines in the quote on one line, without the markup', () => {
    const quoted = '## Done\n\n- **PR** [#212](https://github.com/x/y/pull/212) opened\n- `npm test` is _green_\n\n```ts\nconst a = 1;\n```\n> quoted';
    const to: ReplyTarget = { key: 'k', who: 'companion', job: null, excerpt: quoted };
    const text = writeCompanionReply({ to, text: 'Thanks' });
    expect(text.split('\n')[1]).toBe('> Done PR #212 opened npm test is green const a = 1; quoted');
    expect(parseCompanionReply(text)?.to.excerpt).toBe('Done PR #212 opened npm test is green const a = 1; quoted');
  });

  it('keeps snake_case and lone stars as they are', () => {
    expect(replyExcerpt('Set max_retries to 3 * 2')).toBe('Set max_retries to 3 * 2');
  });

  it('cuts the excerpt at 200 characters', () => {
    expect(replyExcerpt('a'.repeat(500))).toHaveLength(200);
  });

  it('keeps an empty quote (a picture only)', () => {
    const to: ReplyTarget = { key: 'k', who: 'you', job: null, excerpt: '' };
    expect(parseCompanionReply(writeCompanionReply({ to, text: 'This one' }))).toEqual({ to, text: 'This one' });
  });

  it('leaves out a prompt that is not a reply', () => {
    expect(parseCompanionReply('Replying to your email now')).toBeNull();
    expect(parseCompanionReply('Please fix the login')).toBeNull();
    expect(parseCompanionReply('Replying to your message: <!-- reply-to key=k -->\nno quote line')).toBeNull();
  });
});

describe('a message about a job, from its thread', () => {
  const to: ReplyTarget = { key: null, who: 'you', job: { sessionId: '8f2c1a', title: 'Fix login redirect' }, excerpt: '' };

  it('says which job, quotes nothing, then your words', () => {
    expect(writeCompanionReply({ to, text: ' Can it also cover the expired-token case? ' })).toBe('About the job "Fix login redirect" (session 8f2c1a): <!-- reply-to job=8f2c1a -->\n\nCan it also cover the expired-token case?');
  });

  it('reads back as a reply with that job and no quote, and says when it goes in the overview too', () => {
    expect(parseCompanionReply(writeCompanionReply({ to, text: 'Go on.\n\nAnd add a test.' }))).toEqual({ to, text: 'Go on.\n\nAnd add a test.' });
    expect(parseCompanionReply(writeCompanionReply({ to, text: 'Ship it.', overview: true }))).toEqual({ to, text: 'Ship it.', overview: true });
    const odd: ReplyTarget = { ...to, job: { sessionId: 's-9', title: 'Fix "it" (now)' } };
    expect(parseCompanionReply(writeCompanionReply({ to: odd, text: 'Done?' }))).toEqual({ to: odd, text: 'Done?' });
  });

  it('is a plain message without a job, and leaves one that only starts the same way alone', () => {
    expect(writeCompanionReply({ to: { ...to, job: null }, text: ' Hi ' })).toBe('Hi');
    expect(parseCompanionReply('About the job "x" we talked about')).toBeNull();
  });
});
