/** The pure parts of the upstream watch: which days to read, turning releases, feeds and issues into text, and checking drafts. */

const DAY = 24 * 60 * 60 * 1000;
/** The first run, with no earlier one to go on from. */
export const FIRST_RUN_DAYS = 7;
/** After a long stop, older releases are left out: the newest say what matters now. */
export const MAX_DAYS = 14;
/** One release's notes; Claude Code's longest are about 20,000 characters. */
const MAX_NOTES = 40_000;
const MAX_NEWS = 4_000;
const MAX_ISSUE_BODY = 600;

export interface Release {
  tag_name: string;
  html_url: string;
  published_at: string | null;
  prerelease: boolean;
  draft: boolean;
  body: string | null;
}

export interface NewsItem {
  title: string;
  link: string;
  published: Date;
  categories: string[];
  text: string;
}

export interface Issue {
  number: number;
  title: string;
  state: string;
  state_reason?: string | null;
  body: string | null;
  labels: ({ name?: string } | string)[];
  author_association: string;
  pull_request?: unknown;
}

/**
 * From when to read: the last run that succeeded, so a failed or skipped day is read the next time. `days` (a run by
 * hand) can only look further back, or the days between would never be read.
 */
export function readSince(now: Date, lastSuccess: Date | null, days: number | null): Date {
  const from = lastSuccess?.getTime() ?? now.getTime() - FIRST_RUN_DAYS * DAY;
  const asked = days ? now.getTime() - days * DAY : Infinity;
  return new Date(Math.max(Math.min(from, asked), now.getTime() - MAX_DAYS * DAY));
}

const clip = (text: string, max: number, where: string): string => (text.length > max ? `${text.slice(0, max)}\n\n[Cut here. The rest: ${where}]` : text);

/** The stable releases since `since`, newest first. Codex alone has several alphas a day, with no notes. */
export function newReleases(releases: readonly Release[], since: Date): Release[] {
  return releases
    .filter((r) => !r.draft && !r.prerelease && !!r.published_at && new Date(r.published_at) > since)
    .sort((a, b) => b.published_at!.localeCompare(a.published_at!));
}

export function releaseText(repo: string, release: Release): string {
  return `## ${repo} ${release.tag_name}\n\n${release.html_url} (${release.published_at})\n\n${clip(release.body?.trim() || 'No notes.', MAX_NOTES, release.html_url)}\n`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const fromCode = (code: number, otherwise: string): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : otherwise);

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (hex) return fromCode(parseInt(hex, 16), whole);
    if (dec) return fromCode(Number(dec), whole);
    return ENTITIES[name!.toLowerCase()] ?? whole;
  });
}

/** A post's HTML as plain text, with its list items and headings on their own lines. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(?:br|\/p|\/h[1-6]|\/ul|\/ol|\/pre|\/div)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** An element's text: CDATA as it is, anything else with its entities decoded. */
function elementText(item: string, name: string): string | null {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(item);
  return match ? unwrap(match[1]!) : null;
}

function unwrap(raw: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw);
  return (cdata ? cdata[1]! : decodeEntities(raw)).trim();
}

/** The items of an RSS feed; one without a title or a date is left out. */
export function parseFeed(xml: string): NewsItem[] {
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const title = elementText(item!, 'title');
    const published = new Date(elementText(item!, 'pubDate') ?? '');
    if (!title || Number.isNaN(published.getTime())) return [];
    return [
      {
        title: htmlToText(title),
        link: elementText(item!, 'link') ?? '',
        published,
        categories: [...item!.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/g)].map((m) => unwrap(m[1]!)),
        text: htmlToText(elementText(item!, 'content:encoded') ?? elementText(item!, 'description') ?? ''),
      },
    ];
  });
}

/** The feed's new items. Some feeds date a post by its day alone (midnight), so the whole day of `since` counts. */
export function newNews(items: readonly NewsItem[], since: Date, filter: { category?: string; skipLink?: RegExp } = {}): NewsItem[] {
  const day = new Date(since);
  day.setUTCHours(0, 0, 0, 0);
  return items.filter((i) => i.published >= day && (!filter.category || i.categories.includes(filter.category)) && !filter.skipLink?.test(i.link));
}

export function newsText(item: NewsItem): string {
  return `## News: ${item.title}\n\n${item.link} (${item.published.toISOString().slice(0, 10)})\n\n${clip(item.text || 'No text.', MAX_NEWS, item.link)}\n`;
}

const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * The issues the agent compares with. Anyone can open one in a public repository, so it only gets those of people who
 * can write here: a stranger's text can't tell it what to do, or that a change is handled.
 */
export function issueDigest(issues: readonly Issue[]) {
  const seen = new Set<number>();
  return issues
    .filter((i) => !i.pull_request && TRUSTED.has(i.author_association) && !seen.has(i.number) && !!seen.add(i.number))
    .map((i) => ({
      number: i.number,
      title: i.title,
      state: i.state_reason ? `${i.state} (${i.state_reason})` : i.state,
      labels: i.labels.map((l) => (typeof l === 'string' ? l : (l.name ?? ''))),
      body: (i.body ?? '').slice(0, MAX_ISSUE_BODY),
    }));
}

export const LABEL = 'upstream';
export const KINDS = ['breaking', 'enhancement'] as const;
export const MAX_ISSUES = 6;
export const MAX_COMMENTS = 4;

/** What the agent wrote for one issue (a title and a kind) or for a comment on one of the watch's own. */
export interface Draft {
  file: string;
  kind: (typeof KINDS)[number] | null;
  title: string | null;
  commentOn: number | null;
  body: string;
}

/** A draft file: `key: value` lines, a line with `---`, then the body in Markdown. Throws with what is wrong. */
export function parseDraft(file: string, text: string): Draft {
  const [, head, body] = /^([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text.replace(/^---\r?\n/, '')) ?? [];
  if (head === undefined || !body?.trim()) throw new Error(`${file}: write the fields, a line with ---, and then the body`);
  const fields = new Map(head.split(/\r?\n/).filter((l) => l.trim()).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
  const commentOn = fields.get('comment-on');
  if (commentOn !== undefined) {
    if (!/^#?\d+$/.test(commentOn)) throw new Error(`${file}: comment-on takes an issue number, not "${commentOn}"`);
    return { file, kind: null, title: null, commentOn: Number(commentOn.replace('#', '')), body: body.trim() };
  }
  const kind = KINDS.find((k) => k === fields.get('kind'));
  if (!kind) throw new Error(`${file}: kind is ${KINDS.join(' or ')}`);
  const title = fields.get('title');
  if (!title || title.length > 200) throw new Error(`${file}: it needs a title, of 200 characters at most`);
  return { file, kind, title, commentOn: null, body: body.trim() };
}

type Known = Pick<ReturnType<typeof issueDigest>[number], 'number' | 'title' | 'state' | 'labels'>;

/** What is wrong with the drafts together; empty when they can be posted. */
export function draftProblems(drafts: readonly Draft[], known: readonly Known[]): string[] {
  const problems: string[] = [];
  const titles = new Map(known.map((i) => [i.title.toLowerCase(), i.number]));
  for (const { file, title, commentOn } of drafts) {
    if (title) {
      const same = titles.get(title.toLowerCase());
      if (same !== undefined) problems.push(`${file}: ${same ? `#${same}` : 'another draft'} has this title already`);
      titles.set(title.toLowerCase(), 0);
    } else if (!known.some((i) => i.number === commentOn && i.state === 'open' && i.labels.includes(LABEL))) {
      problems.push(`${file}: #${commentOn} is not an open issue with the label ${LABEL}`);
    }
  }
  if (drafts.filter((d) => d.title).length > MAX_ISSUES) problems.push(`${MAX_ISSUES} issues at most: put the rest in the last one`);
  if (drafts.filter((d) => d.commentOn).length > MAX_COMMENTS) problems.push(`${MAX_COMMENTS} comments at most`);
  return problems;
}

/**
 * The text as it goes on GitHub. Release notes are full of `@someone` and `#123`: the first would notify a stranger,
 * the second link to an unrelated issue here, and an issue link to another repository posts a link back there. All
 * three become code, except the numbers of issues this repository's digest has. Code stays as it is.
 */
export function safeText(text: string, repository: string, known: ReadonlySet<number>): string {
  const code = (part: string) => `\`${part}\``;
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/)
    .map((part, index) =>
      index % 2
        ? part
        : part
            .replace(/\[([^\]]*)\]\((https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull|discussions)\/\d+[^)\s]*)\)/gi, (whole, label: string, _url, repo: string) => (repo.toLowerCase() === repository.toLowerCase() ? whole : label))
            .replace(/(?<![(\w])https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull|discussions)\/\d+[^\s)]*/gi, (whole, repo: string) => (repo.toLowerCase() === repository.toLowerCase() ? whole : code(whole)))
            .replace(/(?<![\w/`.-])([\w.-]+\/[\w.-]+)?#(\d+)\b/g, (whole, repo: string | undefined, number: string) => ((!repo || repo.toLowerCase() === repository.toLowerCase()) && known.has(Number(number)) ? whole : code(whole)))
            .replace(/(?<![\w`/.])@[a-z\d][\w-]*(?:\/[\w.-]+)?/gi, code),
    )
    .join('');
}
