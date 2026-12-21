import { describe, expect, it } from 'vitest';
import { writeCompanionReply } from './companionReply.ts';
import { writeGithubStub } from './githubContext.ts';
import { simplePrompt } from './simpleChat.ts';
import { bubbleQuote, replyPrompt, replyToBubble, replyToPart, replyWords } from './simpleReply.ts';

const yours = (text: string, pictures = 0) => replyToBubble({ key: 'u1', side: 'you', text, pictures });
const theirs = (text: string) => replyToBubble({ key: 'a1:0', side: 'companion', text });

describe('replyToBubble', () => {
  it('says whose message it is and quotes its words without markdown', () => {
    expect(theirs('Skip the **hard** ones.\n\n- `Sweet spot`')).toEqual({ key: 'a1:0', who: 'companion', job: null, excerpt: 'Skip the hard ones. Sweet spot' });
    expect(yours('My knee is sore')).toEqual({ key: 'u1', who: 'you', job: null, excerpt: 'My knee is sore' });
  });

  it('quotes a picture without words as Picture, and its words when it has some', () => {
    expect(yours('', 1).excerpt).toBe('Picture');
    expect(yours('', 3).excerpt).toBe('3 pictures');
    expect(yours('My lunch', 1).excerpt).toBe('My lunch');
    expect(theirs('![](/tmp/chart.png)').excerpt).toBe('Picture');
    expect(theirs('![Your week](/tmp/chart.png)').excerpt).toBe('Your week');
  });

  it('quotes a file by its name', () => {
    expect(yours('@/Users/me/plans/week.pdf').excerpt).toBe('week.pdf');
    expect(yours('@"/Users/me/my plans/week 51.pdf" @C:\\plans\\b.txt').excerpt).toBe('week 51.pdf, b.txt');
    expect(yours('Read this\n\n@/Users/me/week.pdf').excerpt).toBe('Read this week.pdf');
    expect(yours('Is @types/node enough?').excerpt).toBe('Is @types/node enough?');
  });

  it('quotes an attached issue by its title', () => {
    expect(yours(writeGithubStub({ type: 'issue', repo: 'me/app', number: 12, title: 'Login fails' })).excerpt).toBe('#12 Login fails');
  });

  it('quotes a reply by its own words, not by what it quotes', () => {
    const reply = replyPrompt(theirs('Two hours on Sunday?'), 'Make it three');
    expect(yours(reply).excerpt).toBe('Make it three');
    expect(yours(replyPrompt(theirs('Two hours on Sunday?'), ''), 1).excerpt).toBe('Picture');
  });
});

describe('a reply in its bubble', () => {
  it('reads back what it quotes and shows only your words', () => {
    const to = theirs('Two hours on Sunday?');
    const prompt = replyPrompt(to, 'Make it three');
    expect(prompt).toContain('Replying to your message:');
    expect(bubbleQuote(prompt)).toEqual(to);
    expect(simplePrompt(prompt)).toBe('Make it three');
    expect(replyWords(prompt)).toBe('Make it three');
  });

  it('survives a prompt trimmed on its way, with only a picture in it', () => {
    const prompt = replyPrompt(yours('', 1), '').trim();
    expect(bubbleQuote(prompt)).toMatchObject({ key: 'u1', who: 'you', excerpt: 'Picture' });
    expect(simplePrompt(prompt)).toBe('');
  });

  it('sends a command, and words that answer nothing, as they are', () => {
    expect(replyPrompt(yours('Hi'), '/compact')).toBe('/compact');
    expect(replyPrompt(null, 'Hello')).toBe('Hello');
    expect(bubbleQuote('Hello')).toBeNull();
    expect(replyWords('Hello')).toBe('Hello');
  });

  it('quotes nothing for a message about a job, and never names one', () => {
    const job = { sessionId: 'job-1', title: 'Fix login' };
    expect(bubbleQuote(writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text: 'Yes' }))).toBeNull();
    expect(bubbleQuote(writeCompanionReply({ to: { key: 'x', who: 'companion', job, excerpt: 'Done' }, text: 'Yes' }))).toEqual({ key: 'x', who: 'companion', job: null, excerpt: 'Done' });
  });

  it('quotes only the part you selected, whole, and leaves a longer one to the plain quote', () => {
    const part = replyToPart({ key: 'a3:0', side: 'companion' }, ' Sweet spot,\n2×20 min ')!;
    expect(part).toEqual({ key: 'a3:0', who: 'companion', job: null, excerpt: 'Sweet spot, 2×20 min' });
    expect(bubbleQuote(replyPrompt(part, 'This one.'))).toEqual(part);
    const long = 'word '.repeat(180).trim();
    expect(bubbleQuote(replyPrompt(replyToPart({ key: 'm1', side: 'you' }, long), 'Why?'))?.excerpt).toBe(long);
    expect(replyToPart({ key: 'm1', side: 'you' }, 'word '.repeat(300))).toBeNull();
    expect(replyToPart({ key: 'm1', side: 'you' }, ' \n ')).toBeNull();
  });
});
