import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SESSION_PROVIDERS } from '../../packages/protocol/src/providerConstants.ts';
import { decodeEntities, draftProblems, htmlToText, issueDigest, newNews, newReleases, newsText, parseDraft, parseFeed, readSince, releaseText, safeText, type Issue, type Release } from './lib.ts';
import { WATCHED } from './sources.ts';

const now = new Date('2026-12-16T05:00:00Z');
const release = (over: Partial<Release>): Release => ({ tag_name: 'v1', html_url: 'https://github.com/a/b/releases/tag/v1', published_at: '2026-12-15T20:00:00Z', prerelease: false, draft: false, body: 'Notes', ...over });

describe('readSince', () => {
  it('goes on from the last run that succeeded, however many days ago', () => {
    expect(readSince(now, new Date('2026-12-13T05:00:00Z'), null).toISOString()).toBe('2026-12-13T05:00:00.000Z');
  });
  it('reads a week on the first run, and two weeks at most', () => {
    expect(readSince(now, null, null).toISOString()).toBe('2026-12-09T05:00:00.000Z');
    expect(readSince(now, new Date('2026-10-01T05:00:00Z'), null).toISOString()).toBe('2026-12-02T05:00:00.000Z');
  });
  it('lets a run by hand look further back, never less far', () => {
    const last = new Date('2026-12-13T05:00:00Z');
    expect(readSince(now, last, 5).toISOString()).toBe('2026-12-11T05:00:00.000Z');
    expect(readSince(now, last, 1)).toEqual(last);
  });
});

describe('releases', () => {
  it('keeps the stable ones since the last run, newest first', () => {
    const since = new Date('2026-12-15T05:00:00Z');
    const tags = newReleases(
      [
        release({ tag_name: 'older', published_at: '2026-12-15T08:00:00Z' }),
        release({ tag_name: 'newer', published_at: '2026-12-15T22:00:00Z' }),
        release({ tag_name: 'before', published_at: '2026-12-14T22:00:00Z' }),
        release({ tag_name: 'alpha', prerelease: true }),
        release({ tag_name: 'draft', draft: true, published_at: null }),
      ],
      since,
    ).map((r) => r.tag_name);
    expect(tags).toEqual(['newer', 'older']);
  });
  it('says where the rest of long notes is, and when there are none', () => {
    expect(releaseText('a/b', release({ body: 'x'.repeat(50_000) }))).toContain('[Cut here. The rest: https://github.com/a/b/releases/tag/v1]');
    expect(releaseText('a/b', release({ body: null }))).toContain('No notes.');
  });
});

describe('feeds', () => {
  const feed = `<rss><channel><title>Feed</title>
<item><title>CDATA &amp; more</title><link>https://example.com/a</link><pubDate>Tue, 15 Dec 2026 00:00:00 GMT</pubDate>
<category domain="changelog-label"><![CDATA[Copilot]]></category>
<description>Short</description><content:encoded><![CDATA[<p>One &amp; two</p><ul><li>Three</li></ul>]]></content:encoded></item>
<item><title>Escaped</title><link>https://example.com/b#github-release-1</link><pubDate>Mon, 14 Dec 2026 00:00:00 GMT</pubDate><description>&lt;h2&gt;New&lt;/h2&gt;&lt;p&gt;a &amp;lt;b&amp;gt;&lt;/p&gt;</description></item>
<item><title>No date</title></item></channel></rss>`;

  it('reads CDATA and escaped HTML as text, and leaves out an item without a date', () => {
    const items = parseFeed(feed);
    expect(items.map((i) => i.title)).toEqual(['CDATA & more', 'Escaped']);
    expect(items[0]).toMatchObject({ link: 'https://example.com/a', categories: ['Copilot'], text: 'One & two\n\n- Three' });
    expect(items[1]!.text).toBe('New\na <b>');
  });
  it('counts the whole day of the last run, as a post may be dated midnight', () => {
    expect(newNews(parseFeed(feed), new Date('2026-12-15T05:00:00Z')).map((i) => i.title)).toEqual(['CDATA & more']);
  });
  it('filters on the category and the link', () => {
    const items = parseFeed(feed);
    const since = new Date('2026-12-01T00:00:00Z');
    expect(newNews(items, since, { category: 'Copilot' })).toHaveLength(1);
    expect(newNews(items, since, { skipLink: /#github-release-/ }).map((i) => i.title)).toEqual(['CDATA & more']);
    expect(newsText(items[0]!)).toContain('https://example.com/a (2026-12-15)');
  });
  it('keeps an entity it does not know, and drops scripts', () => {
    expect(decodeEntities('&#39;&#x27;&hellip;&#99999999;')).toBe("''&hellip;&#99999999;");
    expect(htmlToText('<script>alert(1)</script><p>Text</p>')).toBe('Text');
  });
});

describe('issueDigest', () => {
  const issue = (over: Partial<Issue>): Issue => ({ number: 1, title: 'T', state: 'open', body: 'B', labels: [{ name: 'bug' }], author_association: 'OWNER', ...over });

  it('leaves out strangers, pull requests and repeats', () => {
    const numbers = issueDigest([
      issue({ number: 1 }),
      issue({ number: 1 }),
      issue({ number: 2, author_association: 'NONE' }),
      issue({ number: 3, author_association: 'COLLABORATOR' }),
      issue({ number: 4, pull_request: {} }),
    ]).map((i) => i.number);
    expect(numbers).toEqual([1, 3]);
  });
  it('says how an issue was closed, so one turned down is not opened again', () => {
    expect(issueDigest([issue({ state: 'closed', state_reason: 'not_planned' })])[0]).toMatchObject({ state: 'closed (not_planned)', labels: ['bug'] });
  });
});

describe('drafts', () => {
  const text = 'kind: breaking\ntitle: Codex: thread/fork drops lastTurnId\n---\nBody\n\n---\n\nMore';
  const known = [
    { number: 5, title: 'Known', state: 'open', labels: ['upstream'] },
    { number: 6, title: 'Closed', state: 'closed (completed)', labels: ['upstream'] },
    { number: 7, title: 'Not ours', state: 'open', labels: ['bug'] },
  ];

  it('reads an issue and a comment, also with a rule in the body', () => {
    expect(parseDraft('1.md', text)).toEqual({ file: '1.md', kind: 'breaking', title: 'Codex: thread/fork drops lastTurnId', commentOn: null, body: 'Body\n\n---\n\nMore' });
    expect(parseDraft('1.md', `---\n${text}`).title).toBe('Codex: thread/fork drops lastTurnId');
    expect(parseDraft('2.md', 'comment-on: #5\n---\nNew')).toMatchObject({ commentOn: 5, title: null });
  });
  it('says what is wrong with a draft', () => {
    expect(() => parseDraft('1.md', 'title: A\nkind: bug\n---\nB')).toThrow('kind is breaking or enhancement');
    expect(() => parseDraft('1.md', 'kind: breaking\n---\nB')).toThrow('title');
    expect(() => parseDraft('1.md', 'just text')).toThrow('---');
    expect(() => parseDraft('1.md', 'comment-on: all\n---\nB')).toThrow('issue number');
  });
  it('comments on the watch’s own open issues only, and repeats no title', () => {
    const on = (n: number) => draftProblems([parseDraft('1.md', `comment-on: ${n}\n---\nB`)], known);
    expect([on(5), on(6).length, on(7).length, on(8).length]).toEqual([[], 1, 1, 1]);
    const titled = (title: string) => parseDraft('1.md', `kind: enhancement\ntitle: ${title}\n---\nB`);
    expect(draftProblems([titled('known')], known)[0]).toContain('#5');
    expect(draftProblems([titled('New'), titled('new')], known)[0]).toContain('another draft');
    expect(draftProblems(Array.from({ length: 7 }, (_, i) => titled(`New ${i}`)), known)).toEqual(['6 issues at most: put the rest in the last one']);
  });
  it('notifies nobody and links to no other repository', () => {
    const safe = (value: string) => safeText(value, 'estruyf/seshboard', new Set([5]));
    expect(safe('Like #5, not #99, openai/codex#7 or @someone.')).toBe('Like #5, not `#99`, `openai/codex#7` or `@someone`.');
    expect(safe('See https://github.com/openai/codex/pull/7 and [the fix](https://github.com/openai/codex/issues/8).')).toBe('See `https://github.com/openai/codex/pull/7` and the fix.');
    const kept = 'A `@decorator`, `#99`, me@example.com, [0.178](https://github.com/openai/codex/releases/tag/rust-v0.178.0)\n```\n@x #99\n```';
    expect(safe(kept)).toBe(kept);
    expect(safe('@microsoft/copilot-sdk 2.0.15')).toBe('`@microsoft/copilot-sdk` 2.0.15');
  });
});

describe('the sources', () => {
  // The prompt says where each agent's code is: a new provider needs its row there too.
  const prompt = readFileSync(new URL('./PROMPT.md', import.meta.url), 'utf8');

  it.each(SESSION_PROVIDERS)('%s has releases to read and a row in the prompt', (provider) => {
    expect(WATCHED[provider].releases.length).toBeGreaterThan(0);
    expect(prompt).toContain(`| \`${provider}.md\` |`);
  });
});
